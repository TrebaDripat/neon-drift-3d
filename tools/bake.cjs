'use strict';
// Запекает модели из tools/*.cjs в js/models.js: node tools/bake.cjs [часть имени детали, которую пересчитать]
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const S = require('./sdf.cjs'), { V, min, max, abs, clamp, H } = S;
const MODELS = { cabin: require('./cabin.cjs') }; for (const extra of ['street']) if (fs.existsSync(path.join(__dirname, extra + '.cjs'))) MODELS[extra] = require('./' + extra + '.cjs');
const JOBS = Object.entries(MODELS).flatMap(([model, M]) => M.parts.map((p, i) => ({ model, i, key: model + '/' + p.group + '/' + p.name })));
const VB = [-.62, -1.02, -1.36, 1.34, .36, 1.52], VH = .0135, VN = [0, 1, 2].map(i => Math.ceil((VB[i + 3] - VB[i]) / VH) + 1);
const C = MODELS.cabin, G = C.geo;

const solid = n => S.node((x, y, z) => { const o = outside(n.b, x, y, z); return o > 0 ? max(o, n.f(x, y, z)) : n.f(x, y, z); }, n.b);
const outside = (b, x, y, z) => { const a = max(b[0] - x, 0, x - b[3]), c = max(b[1] - y, 0, y - b[4]), d = max(b[2] - z, 0, z - b[5]); return Math.sqrt(a * a + c * c + d * d); };
const scene = S.U(...C.parts.filter(p => p.group === 'static' || p.group === 'outer').map(p => solid(p.n)), ...C.blockers.map(([c, h]) => S.box(c, h, .004)));

/* Положение подвижных деталей в нейтральной позе и во всех, где их может увидеть водитель */
const mulF = (A, B) => { const m = a => V.add(V.add(V.mul(A.X, a[0]), V.mul(A.Y, a[1])), V.mul(A.Z, a[2])); return { o: S.toWorld(A, B.o), X: m(B.X), Y: m(B.Y), Z: m(B.Z) }; };
const wheelAt = a => mulF(C.frames.CF, { o: [0, 0, 0], X: [Math.cos(a), Math.sin(a), 0], Y: [-Math.sin(a), Math.cos(a), 0], Z: [0, 0, 1] });
const handAt = (s, a) => { const p = G.grip, n = [s * Math.cos(p), Math.sin(p), 0]; return mulF(wheelAt(a), { o: V.mul(n, G.rim), X: n, Y: [-s * Math.sin(p), Math.cos(p), 0], Z: [0, 0, 1] }); };
const elbow = s => s < 0 ? [-.285, -.52, -.13] : [.300, -.53, -.13];
const sleeveAt = (s, a) => { const h = handAt(s, a), w = S.toWorld(h, C.wrist), d = V.sub(elbow(s), w), l = H(...d), Z = V.mul(d, 1 / l), X = V.norm(V.cross([0, 1, 0], Z)); return { o: w, X, Y: V.cross(Z, X), Z: V.mul(Z, l / G.sleeve) }; };
const turns = [-1.75, -1.2, -.6, 0, .6, 1.2, 1.75], I = { o: [0, 0, 0], X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
const POSE = { static: { bake: [I], see: [I], trace: true }, outer: { bake: null, see: [I], trace: true }, wheel: { bake: [wheelAt(0)], see: turns.map(wheelAt) }, hand: { bake: [handAt(1, 0), handAt(-1, 0)], see: turns.flatMap(a => [handAt(1, a), handAt(-1, a)]) }, sleeve: { bake: [sleeveAt(1, 0), sleeveAt(-1, 0)], see: null }, blade: { bake: null, see: null }, charm: { bake: [{ ...I, o: G.charm }], see: null }, vol: { bake: [C.frames.VF], see: [C.frames.VF] }, knob: { bake: C.frames.KF, see: C.frames.KF } }, EYES = [...G.eyes, ...G.near];

POSE.classicRings = POSE.static;
POSE.wheelClassic = POSE.wheelMerc = POSE.wheelVw = POSE.wheel;

function build(job, vol) {
  const p = MODELS[job.model].parts[job.i], raw = p.mesh || S.mesh(p.n, p.h), M = p.mesh || S.simplify(raw, p.n.f, { tol: p.tol, maxLen: p.maxLen || .045, eps: p.h * .22, loose: job.model !== 'cabin' }); let { v, n, t } = M; const nv = v.length / 3, inside = job.model === 'cabin', P = inside ? POSE[p.group] : null;
  const dir = (F, a) => V.add(V.add(V.mul(F.X, a[0]), V.mul(F.Y, a[1])), V.mul(F.Z, a[2])), get = (A, i) => [A[i * 3], A[i * 3 + 1], A[i * 3 + 2]];
  // Невидимые водителю треугольники убираем
  if (P && P.see) { const keep = [], blocked = (a, e) => { const d = V.sub(e, a), L = H(...d); for (let s = .02; s < L - .03; s += .007) { if (vol(a[0] + d[0] * s / L, a[1] + d[1] * s / L, a[2] + d[2] * s / L) < -.0030) return true; } return false; };
    for (let i = 0; i < t.length; i += 3) { const a = get(v, t[i]), b = get(v, t[i + 1]), c = get(v, t[i + 2]), N = V.norm(V.cross(V.sub(b, a), V.sub(c, a))), m = V.mul(V.add(V.add(a, b), c), 1 / 3); let ok = false; for (const F of P.see) { const q = S.toWorld(F, m), w = dir(F, N), s = V.dot(V.cross(F.X, F.Y), F.Z) < 0 ? -1 : 1; void s; for (const e of EYES) { if (V.dot(w, V.sub(e, q)) < -.004) continue; if (P.trace && [m, a, b, c].every(k => blocked(k, e))) continue; ok = true; break; } if (ok) break; } if (ok) keep.push(t[i], t[i + 1], t[i + 2]); }
    const map = new Int32Array(nv).fill(-1), nv2 = [], nn2 = []; t = keep.map(a => { if (map[a] < 0) { map[a] = nv2.length / 3; nv2.push(...get(v, a)); nn2.push(...get(n, a)); } return map[a]; }); v = nv2; n = nn2; }
  if (p.mesh && p.mesh.ao && p.mesh.vis && p.mesh.ao.length === v.length / 3) return { v: Float32Array.from(v), n: Float32Array.from(n), t: Uint32Array.from(t), ao: p.mesh.ao, vis: p.mesh.vis, raw: raw.t.length / 3, full: M.t.length / 3 };
  const N2 = v.length / 3, ao = new Uint8Array(N2), vis = []; const near = inside && (p.group === 'static' || p.group === 'outer') ? scene.f : p.n.f, W = [[.004, .34], [.010, .26], [.022, .20], [.045, .13], [.080, .07]];
  for (let i = 0; i < N2; i++) { const a = get(v, i), b = get(n, i); let s = 0; for (const [d, w] of W) s += w * clamp((d - near(a[0] + b[0] * d, a[1] + b[1] * d, a[2] + b[2] * d)) / d, 0, 1); ao[i] = Math.round(255 * clamp(1 - s * 1.02, 0, 1)); }
  if (P && P.bake) for (const F of P.bake) { const out = new Uint8Array(N2 * 4), iz = V.norm(F.Z); // доля полусферы, открытая через каждое стекло
    for (let i = 0; i < N2; i++) { const a = S.toWorld(F, get(v, i)), b0 = get(n, i), b = V.norm(V.add(V.add(V.mul(F.X, b0[0]), V.mul(F.Y, b0[1])), V.mul(iz, b0[2]))), T = V.norm(V.cross(b, abs(b[1]) < .8 ? [0, 1, 0] : [1, 0, 0])), B = V.cross(b, T), c = [0, 0, 0, 0], o = [a[0] + b[0] * .016, a[1] + b[1] * .016, a[2] + b[2] * .016];
      for (const h of S.HEMI) { const dx = T[0] * h[0] + B[0] * h[1] + b[0] * h[2], dy = T[1] * h[0] + B[1] * h[1] + b[1] * h[2], dz = T[2] * h[0] + B[2] * h[1] + b[2] * h[2]; let s = 0; for (let k = 0; k < 70; k++) { const x = o[0] + dx * s, y = o[1] + dy * s, z = o[2] + dz * s; if (y < -1 || y > .34) break; if (x < -.54) { c[1]++; break; } if (x > 1.26) { c[2]++; break; } if (z > 1.45) { c[3]++; break; } if ((y + .235) * -.6768 + (z + 1) * .7361 < -.06) { c[0]++; break; } const d = vol(x, y, z); if (d < .0025) break; s += max(d * .92, .007); } }
      for (let k = 0; k < 4; k++) out[i * 4 + k] = Math.round(255 * clamp(c[k] / S.HEMI.length * 1.35, 0, 1)); } vis.push(out); }
  else { const out = new Uint8Array(N2 * 4); const self = p.n.f, whole = inside ? null : MODELS[job.model].whole[p.group]; // улица: открытость небу
    for (let i = 0; i < N2; i++) { const a = get(v, i), b = get(n, i); if (inside) { out.set([255, 255, 255, 255], i * 4); continue; } const f = whole || self, T = V.norm(V.cross(b, abs(b[1]) < .8 ? [0, 1, 0] : [1, 0, 0])), B = V.cross(b, T); let sky = 0, side = 0, ns = 0, nd = 0; for (let q = 0; q < S.HEMI.length; q += 3) { const h = S.HEMI[q], dx = T[0] * h[0] + B[0] * h[1] + b[0] * h[2], dy = T[1] * h[0] + B[1] * h[1] + b[1] * h[2], dz = T[2] * h[0] + B[2] * h[1] + b[2] * h[2]; let s = .02, open = 1; for (let k = 0; k < 34 && s < 2.5; k++) { const y = a[1] + dy * s; if (y < 0) { open = .35; break; } const d = f(a[0] + dx * s, y, a[2] + dz * s); if (d < .004) { open = 0; break; } s += max(d, .012); } if (dy > .2) { sky += open; ns++; } else { side += open; nd++; } } out.set([ns ? 255 * sky / ns : 0, nd ? 255 * side / nd : 0, 0, 0].map(Math.round), i * 4); } vis.push(out); }
  return { v: Float32Array.from(v), n: Float32Array.from(n), t: Uint32Array.from(t), ao, vis, raw: raw.t.length / 3, full: M.t.length / 3 };
}

if (!isMainThread) {
  const { buf } = workerData, g = new Float32Array(buf), [nx, ny, nz] = VN; let vol = null;
  const sampler = (x, y, z) => { const a = (x - VB[0]) / VH, c = (y - VB[1]) / VH, e = (z - VB[2]) / VH; if (a < 0 || c < 0 || e < 0 || a >= nx - 1 || c >= ny - 1 || e >= nz - 1) return .2; const i = a | 0, j = c | 0, k = e | 0, u = a - i, w = c - j, s = e - k, q = i + nx * (j + ny * k), r = q + nx * ny, l = o => { const p = g[o] + (g[o + 1] - g[o]) * u, t = g[o + nx] + (g[o + nx + 1] - g[o + nx]) * u; return p + (t - p) * w; }, p = l(q); return p + (l(r) - p) * s; };
  parentPort.on('message', m => {
    if (m.slice !== undefined) { for (let k = m.slice; k < min(nz, m.slice + 4); k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) g[i + nx * (j + ny * k)] = scene.f(VB[0] + i * VH, VB[1] + j * VH, VB[2] + k * VH); parentPort.postMessage({ slice: m.slice }); }
    else { const t0 = Date.now(); vol = sampler; try { const r = build(m.job, vol); parentPort.postMessage({ job: m.job, r, ms: Date.now() - t0 }); } catch (e) { parentPort.postMessage({ job: m.job, err: e.stack }); } }
  });
} else (async () => {
  const filter = process.argv[2], cache = path.join(os.tmpdir(), 'neon-drift-bake'); fs.mkdirSync(cache, { recursive: true }); const file = j => path.join(cache, Buffer.from(j.key).toString('base64url') + '.bin');
  const todo = JOBS.filter(j => !filter || filter === 'all' || j.key.includes(filter) || !fs.existsSync(file(j))), [nx, ny, nz] = VN, buf = new SharedArrayBuffer(nx * ny * nz * 4), t0 = Date.now(), count = Math.max(1, Math.min(+process.env.ND_THREADS || 14, os.cpus().length - 2)); try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* приоритет не главное */ } // сборка не должна мешать работать за компьютером
  if (todo.length) {
    const ws = Array.from({ length: count }, () => new Worker(__filename, { workerData: { buf } })), run = (items, pack, done) => new Promise((res, rej) => { let i = 0, left = items.length; if (!left) return res(); for (const w of ws) { w.removeAllListeners('message'); w.on('error', rej); w.on('message', m => { if (m.err) { console.error(m.job.key, m.err); process.exit(1); } done?.(m); if (--left === 0) return res(); if (i < items.length) w.postMessage(pack(items[i++])); }); if (i < items.length) w.postMessage(pack(items[i++])); } });
    if (todo.some(j => j.model === 'cabin')) { await run(Array.from({ length: Math.ceil(nz / 4) }, (_, i) => i * 4), s => ({ slice: s })); console.log('объём сцены', nx + '×' + ny + '×' + nz, ((Date.now() - t0) / 1000).toFixed(1) + ' с'); }
    todo.sort((a, b) => cost(b) - cost(a)); await run(todo, j => ({ job: j }), m => { const r = m.r; console.log(m.job.key.padEnd(44), String(r.raw).padStart(7), '→', String(r.full).padStart(6), '→', String(r.t.length / 3).padStart(6), (m.ms / 1000).toFixed(1) + ' с'); fs.writeFileSync(file(m.job), save(r)); }); ws.forEach(w => w.terminate());
  }
  const groups = {}; for (const j of JOBS) { const p = MODELS[j.model].parts[j.i], r = load(fs.readFileSync(file(j))), k = p.group, g = groups[k] ??= { v: [], n: [], m: [], ao: [], vis: r.vis.map(() => []), t: [], c: 0 }; const N = r.v.length / 3; for (let i = 0; i < N; i++) { g.v.push(r.v[i * 3], r.v[i * 3 + 1], r.v[i * 3 + 2]); g.n.push(r.n[i * 3], r.n[i * 3 + 1], r.n[i * 3 + 2]); g.m.push(p.mat); g.ao.push(r.ao[i]); g.vis.forEach((a, q) => a.push(...r.vis[q].subarray(i * 4, i * 4 + 4))); } for (const a of r.t) g.t.push(a + g.c); g.c += N; }
  // GLB читаются на каждой сборке, даже при частичном пересчёте кэша SDF.
  const readCar = require('./cars/read.cjs');
  for (const id of ['bmw', 'merc', 'vw', 'classic']) groups[id] = readCar(id, MODELS.street.MAT);
  const b64 = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64'), out = {}; let tris = 0, verts = 0;
  for (const [k, g] of Object.entries(groups)) { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; g.v.forEach((x, i) => { lo[i % 3] = min(lo[i % 3], x); hi[i % 3] = max(hi[i % 3], x); }); const size = hi.map((x, i) => max(x - lo[i], 1e-5)), N = g.c, data = new Uint8Array(N * 12), dv = new DataView(data.buffer); for (let i = 0; i < N; i++) { for (let q = 0; q < 3; q++) { dv.setUint16(i * 12 + q * 2, Math.round((g.v[i * 3 + q] - lo[q]) / size[q] * 65535), true); dv.setInt8(i * 12 + 8 + q, Math.round(clamp(g.n[i * 3 + q], -1, 1) * 127)); } dv.setUint16(i * 12 + 6, g.m[i], true); dv.setUint8(i * 12 + 11, g.ao[i]); } const big = N > 65535, idx = big ? Uint32Array.from(g.t) : Uint16Array.from(g.t); out[k] = { n: N, t: g.t.length / 3, lo: lo.map(x => +x.toFixed(5)), size: size.map(x => +x.toFixed(5)), big, v: b64(data), a: g.vis.map(a => b64(Uint8Array.from(a))), i: b64(idx) }; tris += g.t.length / 3; verts += N; console.log(k.padEnd(10), N, 'вершин', g.t.length / 3, 'треугольников'); }
  const text = "'use strict';\n// Собрано командой node tools/bake.cjs из описаний в tools/. Руками не править.\n(globalThis.ND = globalThis.ND || {}).models = " + JSON.stringify({ geo: { ...C.geo, wrist: C.wrist }, panels: C.panels, blockers: C.blockers, mat: C.MAT, groups: out }) + ';\n'; fs.writeFileSync(path.join(__dirname, '..', 'js', 'models.js'), text);
  console.log('Итого', verts, 'вершин,', tris, 'треугольников,', (text.length / 1048576).toFixed(2), 'МБ,', ((Date.now() - t0) / 1000).toFixed(1), 'с');
})();
function cost(j) { const p = MODELS[j.model].parts[j.i], b = p.n.b; return ((b[3] - b[0]) * (b[4] - b[1]) + (b[4] - b[1]) * (b[5] - b[2]) + (b[3] - b[0]) * (b[5] - b[2])) / p.h ** 2; }
function save(r) { const parts = [r.v, r.n, r.t, r.ao, ...r.vis].map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength)), head = Buffer.from(JSON.stringify(parts.map(p => p.length)).padEnd(256)); return Buffer.concat([head, ...parts]); }
function load(b) { const L = JSON.parse(b.subarray(0, 256).toString()); let o = 256; const A = L.map(l => { const q = b.buffer.slice(b.byteOffset + o, b.byteOffset + o + l); o += l; return q; }); return { v: new Float32Array(A[0]), n: new Float32Array(A[1]), t: new Uint32Array(A[2]), ao: new Uint8Array(A[3]), vis: A.slice(4).map(a => new Uint8Array(a)) }; }
