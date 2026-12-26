'use strict';
// Зимний мир: рельеф, лес, посёлок, фонари, ралли-разметка. Саму дорогу, лёд и места деревьев задаёт stage.js.
(() => {
const ND = globalThis.ND, { rng, lerp, clamp, smooth, vnoise, DS, CHUNK, CHUNK_M, PAINT, COATS, NEON, kit } = ND;

/* Свет и воздух по времени суток. zen и hor: небо сверху и у горизонта, glow: зарево и его сторона, amb: рассеянный свет */
const AIR = {
  evening: { zen: [.0125, .0270, .0640], hor: [.0640, .0740, .1060], glow: [.460, .175, .060], stars: .22, aur: 0, fog: [.0340, .0415, .0610], amb: [.0280, .0385, .0610], sig: .0050, scat: .00070, beam: .20, snow: .32, wind: .12, exp: 1.42 },
  dusk: { zen: [.0048, .0112, .0300], hor: [.0225, .0285, .0470], glow: [.160, .060, .032], stars: .65, aur: .22, fog: [.0125, .0165, .0270], amb: [.0112, .0160, .0272], sig: .0056, scat: .00088, beam: .22, snow: .45, wind: .18, exp: 1.62 },
  night: { zen: [.0017, .0033, .0084], hor: [.0054, .0088, .0150], glow: [0, 0, 0], stars: 1, aur: 1, fog: [.0036, .0056, .0090], amb: [.0068, .0126, .0182], sig: .0060, scat: .00098, beam: .17, snow: .42, wind: .15, exp: 1.72 },
  storm: { zen: [.0036, .0043, .0056], hor: [.0060, .0069, .0084], glow: [0, 0, 0], stars: 0, aur: 0, fog: [.0060, .0069, .0084], amb: [.0064, .0076, .0098], sig: .0170, scat: .00165, beam: .42, snow: 1, wind: 1, exp: 1.72 }
};
const air = time => { const a = AIR[time] || AIR.night; return { ...a, cab: { evening: 10, dusk: 19, night: 33, storm: 28 }[time] || 33, // глаз в кабине привыкает к темноте, иначе салон чёрный
    haze: [0, 0, 0], ledL: [1, .5, .2], ledR: [1, .5, .2], rain: 0, wet: 0, hemi: .26, cold: true, sky: new Float32Array([...a.zen, 1, ...a.hor, a.stars, ...a.glow, a.aur, -.62, 0, -.78, 0]) }; };

const IN = [.23, .48, .74, .92], OUT = [0, .22, .45, .7, 1, 1.35, 1.8, 2.4, 3.2, 4.3, 5.8, 7.2], FAR = 74, CELL = 5;
function* ground(road, c, o) {
  const V = [], I = [], i0 = c * CHUNK, s0 = c * CHUNK_M, cols = [...OUT].reverse().map(e => [-1, 1, e]).concat([...IN].reverse().map(f => [-1, 0, f]), [[1, 0, 0]], IN.map(f => [1, 0, f]), OUT.map(e => [1, 1, e])), nc = cols.length, back = c ? 0 : CHUNK_M, rows = CHUNK_M + 1 + back, P = [];
  for (let n = -1; n <= rows; n++) { const r = n - back, s = Math.max(0, s0 + r), q = road.at(s), ch = Math.cos(q.h), sh = Math.sin(q.h), line = []; for (const [g, out, v] of cols) { const d = g * (out ? q.w + v : q.w * v), x = q.x + ch * d, z = q.z + sh * d; line.push([x - o.x, q.y + road.ground(s, d) - o.y, z - o.z - Math.min(0, s0 + r), d, s0 + r, Math.abs(d) - q.w, x, z - Math.min(0, s0 + r)]); } P.push(line); if (n % 28 === 27) yield; }
  const nrm = (r, k) => { const a = P[r + 1][k], b = P[r - 1][k], e = P[r][Math.min(nc - 1, k + 1)], f = P[r][Math.max(0, k - 1)], ux = a[0] - b[0], uy = a[1] - b[1], uz = a[2] - b[2], vx = e[0] - f[0], vy = e[1] - f[1], vz = e[2] - f[2], x = vy * uz - vz * uy, y = vz * ux - vx * uz, z = vx * uy - vy * ux, l = Math.hypot(x, y, z) || 1, g = y < 0 ? -1 : 1; return [x / l * g, y / l * g, z / l * g]; };
  for (let r = 1; r <= rows; r++) for (let k = 0; k < nc; k++) { const p = P[r][k], N = nrm(r, k), ice = Math.max(p[5] < .25 ? road.iceAt(p[4], p[3]) : 0, road.open(p[4], p[3], p[6], p[7])); V.push(p[0], p[1] - (k && k < nc - 1 ? 0 : .9), p[2], N[0], N[1], N[2], p[3], p[4] < 0 ? p[4] : p[4] % 1920 + (r === rows && p[4] % 1920 === 0 && p[4] > 0 ? 1920 : 0), p[5], ice); }
  yield; for (let r = 0; r < rows - 1; r++) for (let k = 0; k < nc - 1; k++) { const a = r * nc + k, b = a + nc; I.push(a, a + 1, b, a + 1, b + 1, b); }
  // Дальняя земля сеткой 5 м. Клетка принадлежит тому участку, чья дорога к ней ближе
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; const last = i0 + CHUNK; for (let i = i0; i <= last; i++) { x0 = Math.min(x0, road.x[i]); x1 = Math.max(x1, road.x[i]); z0 = Math.min(z0, road.z[i]); z1 = Math.max(z1, road.z[i]); } road.ensure(last + 340);
  const memo = new Map(), hgt = (ix, iz) => road.node(ix, iz, i0 + 20);
  const corner = (ix, iz) => { const key = ix * 1e6 + iz; let q = memo.get(key); if (q !== undefined) return q; const x = ix * CELL, z = iz * CELL, t = hgt(ix, iz), e = CELL, dx = hgt(ix + 1, iz).y - hgt(ix - 1, iz).y, dz = hgt(ix, iz + 1).y - hgt(ix, iz - 1).y, l = Math.hypot(dx, 2 * e, dz); q = { i: V.length / 10, e: t.e }; V.push(x - o.x, t.v - o.y, z - o.z, -dx / l, 2 * e / l, -dz / l, t.d, t.s % 1920, t.e, road.open(t.s, t.d, x, z)); memo.set(key, q); return q; };
  for (let ix = Math.floor((x0 - FAR) / CELL); ix <= (x1 + FAR) / CELL; ix++) { if (ix % 4 === 0) yield; for (let iz = Math.floor((z0 - FAR) / CELL); iz <= (z1 + FAR) / CELL; iz++) {
    const x = (ix + .5) * CELL, z = (iz + .5) * CELL; let best = 1e18, bi = 0; for (let i = Math.max(0, i0 - 320); i <= last + 320; i += 2) { const q = (x - road.x[i]) ** 2 + (z - road.z[i]) ** 2; if (q < best) { best = q; bi = i; } } if (bi < i0 || bi >= last || best > FAR * FAR || best < 9) continue;
    const a = corner(ix, iz), b = corner(ix + 1, iz), q = corner(ix, iz + 1), d = corner(ix + 1, iz + 1); if (Math.max(a.e, b.e, q.e, d.e) < 4.6) continue; I.push(a.i, q.i, b.i, b.i, q.i, d.i);
  } }
  return { G: new Float32Array(V), GI: new Uint32Array(I), box: [x0 - FAR, z0 - FAR - back, x1 + FAR, z1 + FAR + back] };
}

const WARM = [1, .60, .26], COLD = [.72, .86, 1], AMBER = [1, .52, .17], LOG = [[.128, .088, .056], [.082, .066, .054], [.052, .088, .098], [.118, .096, .046], [.105, .050, .036]];
function* steps(road, c) {
  const K = kit(road, c), { s0, s1, R, o, L, pick, place, box, raw, glow, rod, sag, light, prop, dark } = K, g = (s, d) => road.ground(s, d), wd = s => road.width(s), zone = s => road.zoneAt(s).type, wood = [.070, .058, .047], snow = [.77, .81, .87];
  const post = (s, d, h, r, col = wood) => rod([s, d, g(s, d) - .3], [s, d, g(s, d) + h], r, col), T = [];
  road.grove(c); yield; let nt = 0; for (const t of road.grove(c)) { if (++nt % 70 === 0) yield; const y = road.at(t.s).y + g(t.s, t.d), k = ND.trees ? ND.trees.VARIANT[t.kind][t.v] : 0; T.push([t.x, y - .12, t.z, t.yaw, t.H / [14, 17, 3.2][t.kind], t.lean, k, (t.v * .31 + t.yaw) % 1]); }
  const D = ND.marks ? yield* ND.marks(road, c) : null, hit = (s, d) => { if (!D) return false; const p = place(s, d, 0); return ND.flattened(D, p.x + o.x, p.z + o.z); }; // где до нас проехали по обочине, там вешка сбита и лежит
  // Вешки вдоль дороги: по ним читается поворот в темноте и чувствуется скорость
  for (let s = Math.ceil(s0 / 25) * 25; s < s1; s += 25) if (s > 8) for (const q of [-1, 1]) { const d = q * (wd(s) + .62), y = g(s, d), t = (R() - .5) * .16; if (hit(s, d)) { const a = s + .7, b = d + q * .5; rod([a, b, g(a, b) + .05], [a + 1.2, b + q * .3, g(a + 1.2, b + q * .3) + .07], .017, [.26, .075, .018]); continue; } rod([s, d, y - .2], [s + t, d + t * .5, y + 1.25], .017, [.26, .075, .018]); const p = place(s + t * .8, d + t * .4, y + 1.05); raw(p, p.h, .052, .11, .052, q > 0 ? [1.5, .55, .10] : [1.2, 1.25, 1.3], 14); }
  // Фонари: в лесу редкие пятна света, в посёлке через каждые 36 м
  const lamp = (s, q, col, I0, h) => { const a = q * (wd(s) + 1.7), b = q * (wd(s) - .1), y = g(s, a); post(s, a, h, .10); rod([s, a, y + h - 1.1], [s, q * (wd(s) + .9), y + h - .12], .030, dark); rod([s, a, y + h - .1], [s, b, y + h + .05], .036, dark); box(s, b, y + h - .02, .62, .11, .26, dark); box(s, b, y + h - .085, .44, .022, .17, col.map(v => v * 26), 2); light(s, b, y + h - .2, col, I0, 34, .0).flare = 1; };
  const hard = road.posts(c); for (const p of hard) if (p.kind === 'lamp') lamp(p.s, Math.sign(p.d), p.cold ? COLD : AMBER, p.I, p.h);
  // Щиты со стрелками на внешней стороне крутых поворотов
  const signs = road.signs(c).filter(S => ![-.55, 0, .55].some(e => hit(S.s, S.d + e))); for (const S of signs) { const { s, k, d } = S, q = Math.sign(d), y = g(s, d); S.b = K.B.length / 13; S.y = K.Y.length / 13; box(s, d, y + .95, 1.5, .52, .04, [1.25, 0, 0], 12, Math.sign(k), q * .30); for (const e of [-.55, .55]) rod([s + e * .16, d + e, y - .2], [s + e * .16, d + e, y + .8], .024); }

  yield; const house = ({ s, d, yaw, len, w: W }) => {
    const b = place(s, d, g(s, d)), a = b.h + yaw, c0 = Math.cos(a), n0 = Math.sin(a), at = (x, y, z) => ({ x: b.x + c0 * x - n0 * z, y: b.y + y, z: b.z + n0 * x + c0 * z }), H = lerp(2.6, 3.0, R()), col = pick(LOG), k = R(), sl = W * .7071, lit = R() < .82;
    raw(at(0, H / 2 - .3, 0), a, len, H + .6, W, col, 10, k); raw(at(0, H, 0), a, len - .08, sl - .02, sl - .02, col, 10, k, Math.PI / 4);
    for (const q of [-1, 1]) { const cy = H + W / 4 - .26, cz = q * (W / 4 + .26), up = (t, l, th, cc, w) => raw(at(0, cy + .7071 * t, cz + q * .7071 * t), a, l, th, w, cc, 0, .4, q * Math.PI / 4); up(.07, len + 1, .10, [.050, .046, .044], sl + .74); up(.27, len + 1.08, .30 + R() * .10, snow, sl + .80); }
    raw(at(len * .22, H + W / 2 + .1, W * .12), a, .55, 1.7, .55, [.17, .10, .075], 0, .3); raw(at(len * .22, H + W / 2 + 1.0, W * .12), a, .66, .16, .66, snow);
    for (const q of [-1, 1]) { const m = len > 8.5 ? [-.32, 0, .32] : [-.25, .25]; for (const f of m) { const on = lit && R() < .72; raw(at(len * f, 1.45, q * (W / 2 + .035)), a, .98, 1.18, .09, on ? (R() < .8 ? WARM : [.75, .80, .72]).map(v => v * 1.5) : [.004, .005, .007], 11, R()); raw(at(len * f, 2.09, q * (W / 2 + .07)), a, 1.16, .07, .16, snow); if (on && f === m[0]) glow(at(len * f, 1.3, q * (W / 2 + 1.3)), WARM, 15, 10); } }
    for (const q of [-1, 1]) if (R() < .6) raw(at(q * (len / 2 + .035), 1.45, W * .1), a + Math.PI / 2, .98, 1.18, .09, (lit ? WARM : [.01, .01, .01]).map(v => v * 1.4), 11, R());
    if (R() < .5) { raw(at(len / 2 + 1.1, .9, -W * .2), a, 2.2, 2.4, 2.2, col, 10, .3); raw(at(len / 2 + 1.1, 2.2, -W * .2), a, 2.6, .30, 2.6, snow); } // сени
  };
  // Посёлок: избы, заборы, провода, сугробы на машинах, люди
  for (let s = Math.ceil(s0 / 27) * 27; s < s1; s += 27) { if (zone(s - 14) !== 'village' || zone(s + 14) !== 'village') continue; for (const q of [-1, 1]) { const w = wd(s), h = ND.hash2(s, road.seed + q); if (h < .16) continue; const f = q * (w + 4.6); let u = null; for (let e = -12; e <= 12; e += 3) { const y = g(s + e, f) - .1, v = [s + e, f, y]; rod(v, [s + e, f, y + 1.25], .045, wood); if (u && !(e > 0 && e < 4)) for (const t of [.45, 1.0]) { rod([u[0], u[1], u[2] + t], [v[0], v[1], v[2] + t], .030, wood); box(s + e - 1.5, f, (u[2] + v[2]) / 2 + t + .05, .09, .05, 2.8, snow); } u = v; }
    if (R() < .6) { const u = s - 6 + R() * 10, e = q * (wd(u) + 3.2); prop('stander', u, e, g(u, e) - .05, -q * Math.PI / 2, pick(COATS)); } } }
  for (const p of hard) if (p.kind === 'house') house(p);
  for (const p of hard) if (p.kind === 'car') prop(p.big ? 'van' : 'sedan', p.s, p.d, g(p.s, p.d) - .12, p.yaw, pick(PAINT));
  for (const { s, next } of hard.filter(p => p.kind === 'pole')) { const f = t => wd(t) + 3.4, y = t => g(t, f(t)); post(s, f(s), 7.6, .12); rod([s, f(s) - .8, y(s) + 7.3], [s, f(s) + .8, y(s) + 7.3], .045, wood); if (next) for (const e of [-.7, .7]) sag([s, f(s) + e, y(s) + 7.4], [s + 40, f(s + 40) + e, y(s + 40) + road.at(s + 40).y * 0 + 7.4], .9, .010); }
  // Озеро: огни дальнего берега
  if (zone(s0 + 40) === 'lake') for (const q of [-1, 1]) for (let j = 0; j < 2; j++) if (R() < .7) { const s = s0 + R() * 80, d = q * lerp(150, 230, R()), p = place(s, d, 2.5 + R() * 3); raw(p, 0, .5, .5, .5, (R() < .7 ? AMBER : COLD).map(v => v * 14), 2); const l = glow(p, R() < .7 ? AMBER : COLD, 40, 16); l.flare = .5; }

  /* Ралли: ворота старта и финиша, щиты отсечек, зрители в поворотах */
  const arch = (s, col, sign, w = wd(s) + 1.5) => { const y = q => g(s, q * w); for (const q of [-1, 1]) { rod([s, q * w, y(q) - .3], [s, q * w, 4.4], .42, col, 13); rod([s, q * w, 4.3], [s, q * (w - 1.0), 5.35], .42, col, 13); } rod([s, -(w - 1.0), 5.3], [s, w - 1.0, 5.3], .42, col, 13); box(s - .48, 0, 5.3, 4.6, .78, .06, [1, 1, 1], 3, sign); for (const q of [-1, 1]) { rod([s - 2.2, q * (w + .3), y(q) - .3], [s - 2.2, q * (w + .3), 4.6], .05, dark); box(s - 2.2, q * (w + .3), 4.7, .5, .34, .14, [22, 21, 19], 2); light(s - 2.6, q * (w - .2), 4.5, [1, .95, .86], 210, 26); } };
  if (road.finish) { if (s0 <= 26 && s1 > 26) arch(26, [.02, .22, .12], 5); if (s0 <= road.finish && s1 > road.finish) arch(road.finish, [.30, .030, .020], 4); for (const [i, f] of (road.splits || []).entries()) if (f >= s0 && f < s1) for (const q of [-1, 1]) { const d = q * (wd(f) + 1.3), y = g(f, d); post(f, d, 1.5, .03); box(f, d, y + 1.6, .62, .62, .04, i % 2 ? [.75, .56, .02] : [.75, .56, .02], 15, i); } }
  if (road.finish) for (let s = s0 + 6; s < s1; s += 16) { const k = road.num(road.k, s), near = Math.abs(s - 26) < 24 || Math.abs(s - road.finish) < 26; if ((Math.abs(k) > 1 / 60 && R() < .34) || (near && R() < .85)) { const q = near ? (R() < .5 ? 1 : -1) : -Math.sign(k), m = 1 + Math.floor(R() * (near ? 4 : 3)); for (let i = 0, j = 0; i < m && j < 24; j++) { const d = q * (wd(s) + 3.0 + R() * 2.4), u = s + (R() - .5) * 7, pl = place(u, d, 0); if (road.grove(c).some(t => t.kind !== 1 && Math.hypot(t.x - pl.x - o.x, t.z - pl.z - o.z) < .7 + t.H * .12)) continue; i++; prop('stander', u, d, g(u, d) - .05, -q * Math.PI / 2 + (R() - .5) * .7, pick(COATS), R()); } if (R() < .5) { const d = q * (wd(s) + 3.4), p = place(s + 1, d, g(s + 1, d) + 1.25); raw(p, 0, .05, .05, .12, [9, 8, 6.5], 2); glow(p, [1, .92, .78], 7, 8); } } }
  const Z = road.zoneAt(s0 + 40).type; return K.done({ type: Z, zone: { forest: 0, village: 1, lake: 2, pass: 3 }[Z], signs, T, D, ...yield* ground(road, c, o) });
}
const buildSnow = (road, c) => { const g = steps(road, c); for (;;) { const r = g.next(); if (r.done) return r.value; } };
Object.assign(ND, { AIR, air, buildSnow, snowSteps: steps });
})();
