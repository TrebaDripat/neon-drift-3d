'use strict';
// Моделирование функциями расстояния: примитивы, сетка, упрощение, запекание света.
// Узел: { f(x,y,z) → расстояние, b: [x0,y0,z0,x1,y1,z1] }. Границы позволяют не считать далёкие детали.
const { hypot: H, min, max, abs, sqrt, cos, sin, PI } = Math;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smin = (a, b, k) => { if (k <= 0) return min(a, b); const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k * .25; };
const smax = (a, b, k) => -smin(-a, -b, k);
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* 2D-заготовки и выдавливание */
const rr = (x, y, hx, hy, r) => { const a = abs(x) - hx + r, b = abs(y) - hy + r; return H(max(a, 0), max(b, 0)) + min(max(a, b), 0) - r; };
const ext = (d, z, hz, r) => { const a = d + r, b = abs(z) - hz + r; return H(max(a, 0), max(b, 0)) + min(max(a, b), 0) - r; };

/* Векторы и рамки. yaw > 0 поворачивает лицевую сторону влево, pitch > 0 вверх */
const V = { add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], norm: a => { const l = H(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; } };
function frame(o, yaw = 0, pitch = 0, roll = 0) {
  const ca = cos(yaw), sa = sin(yaw), cp = cos(pitch), sp = sin(pitch), Z0 = [-sa, 0, ca]; let X = [ca, 0, sa], Y = [-sp * Z0[0], cp, -sp * Z0[2]]; const Z = [cp * Z0[0], sp, cp * Z0[2]];
  if (roll) { const c = cos(roll), s = sin(roll), X1 = V.add(V.mul(X, c), V.mul(Y, s)), Y1 = V.sub(V.mul(Y, c), V.mul(X, s)); X = X1; Y = Y1; } return { o, X, Y, Z };
}
const toWorld = (F, p) => [0, 1, 2].map(i => F.o[i] + F.X[i] * p[0] + F.Y[i] * p[1] + F.Z[i] * p[2]);
const matrix = (F, z = 0) => { const o = toWorld(F, [0, 0, z]); return [...F.X, 0, ...F.Y, 0, ...F.Z, 0, ...o, 1]; };

/* Узлы */
const node = (f, b) => ({ f, b });
const growB = (b, k) => [b[0] - k, b[1] - k, b[2] - k, b[3] + k, b[4] + k, b[5] + k];
const joinB = bs => { const o = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; for (const b of bs) for (let i = 0; i < 3; i++) { o[i] = min(o[i], b[i]); o[i + 3] = max(o[i + 3], b[i + 3]); } return o; };
const outB = (b, x, y, z) => { const dx = max(b[0] - x, 0, x - b[3]), dy = max(b[1] - y, 0, y - b[4]), dz = max(b[2] - z, 0, z - b[5]); return sqrt(dx * dx + dy * dy + dz * dz); };
const box = (c, h, r = .002) => node((x, y, z) => { const a = abs(x - c[0]) - h[0] + r, b = abs(y - c[1]) - h[1] + r, d = abs(z - c[2]) - h[2] + r; return H(max(a, 0), max(b, 0), max(d, 0)) + min(max(a, b, d), 0) - r; }, [c[0] - h[0], c[1] - h[1], c[2] - h[2], c[0] + h[0], c[1] + h[1], c[2] + h[2]]);
const cap = (A, B, r0, r1 = r0) => { const bx = B[0] - A[0], by = B[1] - A[1], bz = B[2] - A[2], l2 = bx * bx + by * by + bz * bz || 1e-9, R = max(r0, r1); return node((x, y, z) => { const px = x - A[0], py = y - A[1], pz = z - A[2], t = clamp((px * bx + py * by + pz * bz) / l2, 0, 1); return H(px - bx * t, py - by * t, pz - bz * t) - (r0 + (r1 - r0) * t); }, joinB([[A[0] - R, A[1] - R, A[2] - R, A[0] + R, A[1] + R, A[2] + R], [B[0] - R, B[1] - R, B[2] - R, B[0] + R, B[1] + R, B[2] + R]])); };
const ball = (c, r) => node((x, y, z) => H(x - c[0], y - c[1], z - c[2]) - r, [c[0] - r, c[1] - r, c[2] - r, c[0] + r, c[1] + r, c[2] + r]);
const ell = (c, h) => node((x, y, z) => { const a = (x - c[0]) / h[0], b = (y - c[1]) / h[1], d = (z - c[2]) / h[2], k0 = H(a, b, d), k1 = H(a / h[0], b / h[1], d / h[2]); return k1 > 1e-9 ? k0 * (k0 - 1) / k1 : -min(...h); }, [c[0] - h[0], c[1] - h[1], c[2] - h[2], c[0] + h[0], c[1] + h[1], c[2] + h[2]]);
// Плоская фигура d2(x,y) в рамке F, толщина от z0 до z1, скругление кромки r
const slab = (F, d2, half, z0, z1, r = .001) => at(F, node((x, y, z) => ext(d2(x, y), z - (z0 + z1) / 2, (z1 - z0) / 2, r), [-half[0], -half[1], z0, half[0], half[1], z1]));
const disc = (F, R, z0, z1, r = .001) => slab(F, (x, y) => H(x, y) - R, [R, R], z0, z1, r);
const ring = (F, R, t, z0, z1, r = .0008) => slab(F, (x, y) => abs(H(x, y) - R) - t, [R + t, R + t], z0, z1, r);
const chain = (pts, r, k = 0) => SU(k, ...pts.slice(1).map((p, i) => cap(pts[i], p, Array.isArray(r) ? r[i] : r, Array.isArray(r) ? r[i + 1] : r)));
function at(F, n) { // узел, описанный в локальных координатах рамки
  const { o, X, Y, Z } = F, c = []; for (const i of [0, 3]) for (const j of [1, 4]) for (const k of [2, 5]) c.push(toWorld(F, [n.b[i], n.b[j], n.b[k]]));
  return node((x, y, z) => { const a = x - o[0], b = y - o[1], d = z - o[2]; return n.f(a * X[0] + b * X[1] + d * X[2], a * Y[0] + b * Y[1] + d * Y[2], a * Z[0] + b * Z[1] + d * Z[2]); }, joinB(c.map(p => [...p, ...p])));
}
const flipX = (n, s) => node((x, y, z) => n.f(s - x, y, z), [s - n.b[3], n.b[1], n.b[2], s - n.b[0], n.b[4], n.b[5]]);
function U(...a) { a = a.flat(Infinity); return a.length === 1 ? a[0] : node((x, y, z) => { let d = 1e9; for (let i = 0; i < a.length; i++) { const q = a[i]; if (d < 1e8) { const o = outB(q.b, x, y, z); if (o > 0 && o >= d) continue; } const v = q.f(x, y, z); if (v < d) d = v; } return d; }, joinB(a.map(q => q.b))); }
function SU(k, ...a) { a = a.flat(Infinity); if (!k) return U(a); return node((x, y, z) => { let d = 1e9; for (let i = 0; i < a.length; i++) { const q = a[i]; if (d < 1e8) { const o = outB(q.b, x, y, z); if (o > 0 && o >= d + k) continue; } d = d > 1e8 ? q.f(x, y, z) : smin(d, q.f(x, y, z), k); } return d; }, growB(joinB(a.map(q => q.b)), k * .3)); }
function SUB(k, a, ...cuts) { cuts = cuts.flat(Infinity); return node((x, y, z) => { let d = a.f(x, y, z); for (let i = 0; i < cuts.length; i++) { const q = cuts[i], o = outB(q.b, x, y, z); if (o > 0 && -o <= d - k) continue; d = smax(d, -q.f(x, y, z), k); } return d; }, a.b); }
const INT = (k, a, b) => node((x, y, z) => smax(a.f(x, y, z), b.f(x, y, z), k), [0, 1, 2].map(i => max(a.b[i], b.b[i])).concat([3, 4, 5].map(i => min(a.b[i], b.b[i]))));
const bump = (n, g, amp) => node((x, y, z) => { const d = n.f(x, y, z); return d > amp * 4 ? d - amp : d - g(x, y, z); }, growB(n.b, amp));

function grad(f, x, y, z, e, o) { const a = f(x + e, y - e, z - e), b = f(x - e, y - e, z + e), c = f(x - e, y + e, z - e), d = f(x + e, y + e, z + e); let gx = a - b - c + d, gy = -a - b + c + d, gz = -a + b - c + d; const l = H(gx, gy, gz) || 1; o[0] = gx / l; o[1] = gy / l; o[2] = gz / l; return o; }

/* Сетка: surface nets только в блоках рядом с поверхностью */
function mesh(n, h) {
  const f = n.f, b = growB(n.b, h * 2.2), B = 8, nx = Math.ceil((b[3] - b[0]) / h / B) * B + 1, ny = Math.ceil((b[4] - b[1]) / h / B) * B + 1, nz = Math.ceil((b[5] - b[2]) / h / B) * B + 1, size = nx * ny * nz;
  if (size > 3.2e8) throw new Error('Слишком мелкая сетка: ' + size); const g = new Float32Array(size).fill(NaN), id = new Int32Array(size).fill(-1), at3 = (i, j, k) => i + nx * (j + ny * k), P = [], T = [], G = [0, 0, 0], R = B * h * .87, blocks = [];
  for (let k = 0; k < nz - 1; k += B) for (let j = 0; j < ny - 1; j += B) for (let i = 0; i < nx - 1; i += B) if (abs(f(b[0] + (i + B / 2) * h, b[1] + (j + B / 2) * h, b[2] + (k + B / 2) * h)) < R * 1.45 + h) blocks.push(i, j, k);
  const val = (i, j, k) => { const q = at3(i, j, k); let v = g[q]; if (v !== v) v = g[q] = f(b[0] + i * h, b[1] + j * h, b[2] + k * h); return v; }, c = new Float64Array(8), cells = [];
  for (let q = 0; q < blocks.length; q += 3) for (let k = blocks[q + 2]; k < blocks[q + 2] + B; k++) for (let j = blocks[q + 1]; j < blocks[q + 1] + B; j++) for (let i = blocks[q]; i < blocks[q] + B; i++) {
    let m = 0; for (let e = 0; e < 8; e++) { const v = c[e] = val(i + (e & 1), j + (e >> 1 & 1), k + (e >> 2)); if (v < 0) m |= 1 << e; } if (m === 0 || m === 255) continue;
    let sx = 0, sy = 0, sz = 0, s = 0; for (let a = 0; a < 8; a++) for (let bit = 1; bit < 8; bit <<= 1) { const d = a | bit; if (d === a || (c[a] < 0) === (c[d] < 0)) continue; const t = c[a] / (c[a] - c[d]); sx += (a & 1) + (bit === 1 ? t : 0); sy += (a >> 1 & 1) + (bit === 2 ? t : 0); sz += (a >> 2) + (bit === 4 ? t : 0); s++; }
    let x = b[0] + (i + sx / s) * h, y = b[1] + (j + sy / s) * h, z = b[2] + (k + sz / s) * h; const x0 = x, y0 = y, z0 = z;
    for (let it = 0; it < 2; it++) { grad(f, x, y, z, h * .2, G); const d = clamp(f(x, y, z), -h, h) * .85; x -= G[0] * d; y -= G[1] * d; z -= G[2] * d; } if (H(x - x0, y - y0, z - z0) > h) { x = x0; y = y0; z = z0; }
    id[at3(i, j, k)] = P.length / 3; P.push(x, y, z); cells.push(i, j, k);
  }
  const quad = (a, b2, c2, d, flip) => { if (a < 0 || b2 < 0 || c2 < 0 || d < 0) return; if (flip) T.push(a, c2, b2, a, d, c2); else T.push(a, b2, c2, a, c2, d); };
  for (let q = 0; q < cells.length; q += 3) { const i = cells[q], j = cells[q + 1], k = cells[q + 2], s = val(i, j, k) < 0;
    if (j && k && s !== val(i + 1, j, k) < 0) quad(id[at3(i, j - 1, k - 1)], id[at3(i, j, k - 1)], id[at3(i, j, k)], id[at3(i, j - 1, k)], !s);
    if (i && k && s !== val(i, j + 1, k) < 0) quad(id[at3(i - 1, j, k - 1)], id[at3(i, j, k - 1)], id[at3(i, j, k)], id[at3(i - 1, j, k)], s);
    if (i && j && s !== val(i, j, k + 1) < 0) quad(id[at3(i - 1, j - 1, k)], id[at3(i, j - 1, k)], id[at3(i, j, k)], id[at3(i - 1, j, k)], !s); }
  return { v: Float64Array.from(P), t: Int32Array.from(T) };
}

/* Упрощение: схлопывание рёбер по квадрикам. Не ломает форму больше tol и не размазывает нормали */
function simplify(M, f, { tol = .0004, maxLen = .05, eps = .0008, loose = false } = {}) {
  const v = M.v, t = M.t, n = v.length / 3, m = t.length / 3, Q = new Float64Array(n * 10), W = new Float64Array(n), N = new Float64Array(n * 3), ver = new Int32Array(n), dead = new Uint8Array(n), td = new Uint8Array(m), vt = Array.from({ length: n }, () => []), G = [0, 0, 0], T2 = tol * tol;
  const fn = (a, b, c, o) => { const ax = v[b * 3] - v[a * 3], ay = v[b * 3 + 1] - v[a * 3 + 1], az = v[b * 3 + 2] - v[a * 3 + 2], bx = v[c * 3] - v[a * 3], by = v[c * 3 + 1] - v[a * 3 + 1], bz = v[c * 3 + 2] - v[a * 3 + 2]; const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l = H(x, y, z); o[3] = l; if (l > 1e-14) { o[0] = x / l; o[1] = y / l; o[2] = z / l; } return o; }, nn = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) { grad(f, v[i * 3], v[i * 3 + 1], v[i * 3 + 2], eps, G); N.set(G, i * 3); }
  for (let i = 0; i < m; i++) { const a = t[i * 3], b = t[i * 3 + 1], c = t[i * 3 + 2]; fn(a, b, c, nn); if (nn[3] < 1e-14) { td[i] = 1; continue; } const [x, y, z] = nn, d = -(x * v[a * 3] + y * v[a * 3 + 1] + z * v[a * 3 + 2]), w = nn[3], q = [x * x, x * y, x * z, x * d, y * y, y * z, y * d, z * z, z * d, d * d]; for (const e of [a, b, c]) { for (let k = 0; k < 10; k++) Q[e * 10 + k] += q[k] * w; W[e] += w; vt[e].push(i); } }
  // Куча с ленивым удалением
  const hc = [], ha = [], hb = [], hv = [], hp = []; let hn = 0; const swap = (i, j) => { for (const A of [hc, ha, hb, hv, hp]) { const q = A[i]; A[i] = A[j]; A[j] = q; } };
  const push = (c, a, b, p) => { hc[hn] = c; ha[hn] = a; hb[hn] = b; hv[hn] = ver[a] + ver[b]; hp[hn] = p; let i = hn++; while (i) { const q = (i - 1) >> 1; if (hc[q] <= hc[i]) break; swap(i, q); i = q; } };
  const pop = () => { const r = [hc[0], ha[0], hb[0], hv[0], hp[0]]; hn--; if (hn) { swap(0, hn); let i = 0; for (;;) { let c = i * 2 + 1; if (c >= hn) break; if (c + 1 < hn && hc[c + 1] < hc[c]) c++; if (hc[i] <= hc[c]) break; swap(i, c); i = c; } } hc.length = ha.length = hb.length = hv.length = hp.length = hn; return r; };
  const q = new Float64Array(10), err = p => { const [x, y, z] = p; return x * (q[0] * x + 2 * (q[1] * y + q[2] * z + q[3])) + y * (q[4] * y + 2 * (q[5] * z + q[6])) + z * (q[7] * z + 2 * q[8]) + q[9]; };
  const edge = (a, b) => {
    const A = [v[a * 3], v[a * 3 + 1], v[a * 3 + 2]], B = [v[b * 3], v[b * 3 + 1], v[b * 3 + 2]], len = H(A[0] - B[0], A[1] - B[1], A[2] - B[2]); if (len > maxLen * .62) return; for (let k = 0; k < 10; k++) q[k] = Q[a * 10 + k] + Q[b * 10 + k];
    const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2]; let best = mid, e = err(mid); for (const p of [A, B]) { const s = err(p); if (s < e) { e = s; best = p; } }
    const [a0, a1, a2, , b1, b2, , c2] = q, det = a0 * (b1 * c2 - b2 * b2) - a1 * (a1 * c2 - b2 * a2) + a2 * (a1 * b2 - b1 * a2); if (abs(det) > 1e-7 * Math.pow(W[a] + W[b], 3)) { const r0 = -q[3], r1 = -q[6], r2 = -q[8], p = [(r0 * (b1 * c2 - b2 * b2) - a1 * (r1 * c2 - b2 * r2) + a2 * (r1 * b2 - b1 * r2)) / det, (a0 * (r1 * c2 - b2 * r2) - r0 * (a1 * c2 - b2 * a2) + a2 * (a1 * r2 - r1 * a2)) / det, (a0 * (b1 * r2 - r1 * b2) - a1 * (a1 * r2 - r1 * a2) + r0 * (a1 * b2 - b1 * a2)) / det]; if (H(p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]) < len) { const s = err(p); if (s < e) { e = s; best = p; } } }
    const cost = max(e, 0) / (W[a] + W[b]) + len * len * 1e-5; if (max(e, 0) / (W[a] + W[b]) < T2) push(cost, a, b, best);
  };
  const seen = new Set(); for (let i = 0; i < m; i++) if (!td[i]) for (let e = 0; e < 3; e++) { let a = t[i * 3 + e], b = t[i * 3 + (e + 1) % 3]; if (a > b) [a, b] = [b, a]; const k = a * n + b; if (!seen.has(k)) { seen.add(k); edge(a, b); } } seen.clear();
  const old = [0, 0, 0, 0], ring1 = a => { const s = new Set(); for (const i of vt[a]) if (!td[i]) for (let e = 0; e < 3; e++) if (t[i * 3 + e] !== a) s.add(t[i * 3 + e]); return s; };
  while (hn) {
    const [, a, b, vs, p] = pop(); if (dead[a] || dead[b] || ver[a] + ver[b] !== vs) continue; const ra = ring1(a), rb = ring1(b); let com = 0; for (const x of ra) if (rb.has(x)) com++; if (com !== 2) continue;
    const sa = [v[a * 3], v[a * 3 + 1], v[a * 3 + 2]], sb = [v[b * 3], v[b * 3 + 1], v[b * 3 + 2]]; let P = p; grad(f, P[0], P[1], P[2], eps, G); const d = f(P[0], P[1], P[2]); if (abs(d) > tol * 6) continue; P = [P[0] - G[0] * d, P[1] - G[1] * d, P[2] - G[2] * d]; let ok = true;
    for (const [c, o] of [[a, b], [b, a]]) { for (const i of vt[c]) { if (td[i]) continue; const x = t[i * 3], y = t[i * 3 + 1], z = t[i * 3 + 2]; if (x === o || y === o || z === o) continue; fn(x, y, z, old); v[c * 3] = P[0]; v[c * 3 + 1] = P[1]; v[c * 3 + 2] = P[2]; fn(x, y, z, nn); const s = c === a ? sa : sb; v[c * 3] = s[0]; v[c * 3 + 1] = s[1]; v[c * 3 + 2] = s[2];
      if (nn[3] < 1e-10 || nn[0] * old[0] + nn[1] * old[1] + nn[2] * old[2] < (loose ? .15 : .35)) { ok = false; break; } let L = 0; for (const [r, w] of [[x, y], [y, z], [z, x]]) { const u = r === c ? P : [v[r * 3], v[r * 3 + 1], v[r * 3 + 2]], k = w === c ? P : [v[w * 3], v[w * 3 + 1], v[w * 3 + 2]]; L = max(L, H(u[0] - k[0], u[1] - k[1], u[2] - k[2])); } if (L > maxLen) { ok = false; break; }
      const lim = loose ? (L < .035 ? .15 : L < .10 ? .55 : .78) : L < .006 ? .35 : L < .014 ? .74 : .87; for (const r of [x, y, z]) { const X = r === c ? G : [N[r * 3], N[r * 3 + 1], N[r * 3 + 2]]; if (X[0] * nn[0] + X[1] * nn[1] + X[2] * nn[2] < lim) { ok = false; break; } } if (!ok) break; } if (!ok) break; }
    if (!ok) continue; v[a * 3] = P[0]; v[a * 3 + 1] = P[1]; v[a * 3 + 2] = P[2]; N[a * 3] = G[0]; N[a * 3 + 1] = G[1]; N[a * 3 + 2] = G[2]; for (let k = 0; k < 10; k++) Q[a * 10 + k] += Q[b * 10 + k]; W[a] += W[b]; dead[b] = 1; ver[a]++;
    for (const i of vt[b]) { if (td[i]) continue; const o = i * 3; if (t[o] === a || t[o + 1] === a || t[o + 2] === a) { td[i] = 1; continue; } for (let e = 0; e < 3; e++) if (t[o + e] === b) t[o + e] = a; vt[a].push(i); } vt[a] = vt[a].filter(i => !td[i]); vt[b] = []; for (const x of ring1(a)) edge(min(a, x), max(a, x));
  }
  const map = new Int32Array(n).fill(-1), ov = [], on = [], ot = []; for (let i = 0; i < m; i++) if (!td[i]) for (let e = 0; e < 3; e++) { const a = t[i * 3 + e]; if (map[a] < 0) { map[a] = ov.length / 3; ov.push(v[a * 3], v[a * 3 + 1], v[a * 3 + 2]); on.push(N[a * 3], N[a * 3 + 1], N[a * 3 + 2]); } ot.push(map[a]); }
  return { v: Float64Array.from(ov), n: Float64Array.from(on), t: Int32Array.from(ot) };
}

/* Объёмная сетка расстояний всей сцены: по ней быстро пускать лучи */
function volume(f, b, h) {
  const nx = Math.ceil((b[3] - b[0]) / h) + 1, ny = Math.ceil((b[4] - b[1]) / h) + 1, nz = Math.ceil((b[5] - b[2]) / h) + 1, g = new Float32Array(nx * ny * nz); for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) g[q++] = f(b[0] + i * h, b[1] + j * h, b[2] + k * h);
  return (x, y, z) => { const a = (x - b[0]) / h, c = (y - b[1]) / h, e = (z - b[2]) / h; if (a < 0 || c < 0 || e < 0 || a >= nx - 1 || c >= ny - 1 || e >= nz - 1) return .25; const i = a | 0, j = c | 0, k = e | 0, u = a - i, w = c - j, s = e - k, q = i + nx * (j + ny * k), r = q + nx * ny; const l = (o) => { const p = g[o] + (g[o + 1] - g[o]) * u, t = g[o + nx] + (g[o + nx + 1] - g[o + nx]) * u; return p + (t - p) * w; }; const p = l(q); return p + (l(r) - p) * s; };
}
// Равномерные направления по полусфере с весом косинуса
const HEMI = (() => { const o = [], n = 160; for (let i = 0; i < n; i++) { const u = (i + .5) / n, a = i * 2.399963, r = sqrt(u); o.push([r * cos(a), r * sin(a), sqrt(1 - u)]); } return o; })();

module.exports = { H, min, max, abs, cos, sin, PI, clamp, lerp, smooth, smin, smax, rng, rr, ext, V, frame, toWorld, matrix, node, growB, joinB, box, cap, ball, ell, slab, disc, ring, chain, at, flipX, U, SU, SUB, INT, bump, grad, mesh, simplify, volume, HEMI };
