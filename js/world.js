'use strict';
// Содержимое мира: участки дороги с домами, деревьями, столбами, людьми и светом.
(() => {
const ND = globalThis.ND, { rng, lerp, clamp, DS, CHUNK, CHUNK_M } = ND;
const NEON = { mag: [1, .07, .40], cyan: [.07, .72, 1], mint: [.34, 1, .50], coral: [1, .24, .10], violet: [.48, .18, 1], gold: [1, .56, .16] };
const PAL = Object.values(NEON);
const WIDE = ['НЕОНОВЫЙ КВАРТАЛ', 'ТОННЕЛЬ', 'ВАНТОВЫЙ МОСТ', 'ГРУЗОВОЙ ПОРТ', 'ФИНИШ', 'NEON DRIFT', 'ЛАПША 24', 'ОТЕЛЬ ДРЕЙФ', 'КАРАОКЕ', 'РЕМОНТ', 'ПРОКАТ АВТО', 'СЕКТОР 07', 'РАДИО 104.7', 'ШИНОМОНТАЖ', 'КИНО КОМЕТА', 'ПОСЛЕДНИЙ СИГНАЛ'];
const TALL = ['БАР', 'ЧАЙ', 'СУШИ', 'ИГРЫ', 'ТАТУ', 'КЛУБ', 'ОТЕЛЬ', 'САУНА', 'ДЖАЗ', 'РОЙ', 'ИГЛА', 'ШКВАЛ', 'АПТЕКА', 'КОФЕ', 'НОЧЬ', '24'];
const ZONE_SIGN = { district: 0, tunnel: 1, bridge: 2, port: 3 }, ZONE_ID = { district: 0, tunnel: 1, bridge: 2, port: 3 };
const FONT = 'Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif';

// Свет, туман и подсветка отбойников по зонам
const ENV = {
  district: { fog: [.0026, .0025, .0036], haze: [.0125, .0062, .0100], amb: [.0062, .0060, .0082], sig: .0095, scat: .00088, ledL: [.30, 1, .55], ledR: [1, .16, .30], rain: 1, exp: 1.62 },
  tunnel: { fog: [.0020, .0027, .0023], haze: [.002, .003, .0025], amb: [.0056, .0072, .0064], sig: .0075, scat: .00095, ledL: [.30, 1, .55], ledR: [1, .30, .12], rain: 0, exp: 1.35 },
  bridge: { fog: [.0012, .0021, .0038], haze: [.0046, .0092, .0175], amb: [.0044, .0062, .0098], sig: .0066, scat: .00100, ledL: [.12, .70, 1], ledR: [.12, .70, 1], rain: 1, exp: 1.65 },
  port: { fog: [.0038, .0028, .0020], haze: [.0180, .0100, .0046], amb: [.0100, .0085, .0072], sig: .0092, scat: .00118, ledL: [1, .50, .14], ledR: [1, .50, .14], rain: 1, exp: 1.72 }
};

function signAtlas() { // R: сердцевина трубки, G: ореол
  const c = document.createElement('canvas'); c.width = 2048; c.height = 1024; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 2048, 1024); x.textAlign = 'center'; x.textBaseline = 'middle'; x.globalCompositeOperation = 'lighter';
  const neon = path => { x.save(); x.shadowColor = '#0f0'; x.shadowBlur = 16; x.fillStyle = x.strokeStyle = '#009000'; path(0); x.shadowBlur = 0; x.fillStyle = x.strokeStyle = '#ff0000'; path(1); x.restore(); };
  WIDE.forEach((t, i) => { const cx = (i % 2) * 512 + 256, cy = (i >> 1) * 128 + 64; let fs = 78; x.font = `600 ${fs}px ${FONT}`; const w = x.measureText(t).width; if (w > 440) fs *= 440 / w; x.font = `600 ${fs}px ${FONT}`; neon(core => { x.lineWidth = core ? 2.5 : 5; x.strokeText(t, cx, cy + 4); if (!core) x.fillText(t, cx, cy + 4); x.strokeRect(cx - 240, cy - 50, 480, 100); }); });
  TALL.forEach((t, i) => { const cx = 1024 + (i % 8) * 128 + 64, y0 = (i >> 3) * 512, n = t === '24' ? 2 : t.length, st = Math.min(108, 440 / n); x.font = `600 ${Math.min(96, st * .92)}px ${FONT}`; neon(core => { x.lineWidth = core ? 2.5 : 5; [...t].forEach((q, j) => { const y = y0 + 256 + (j - (n - 1) / 2) * st + 4; x.strokeText(q, cx, y); if (!core) x.fillText(q, cx, y); }); x.strokeRect(cx - 52, y0 + 16, 104, 480); }); });
  return c;
}
const h11 = p => { p = (p * .1031) % 1; p *= p + 33.33; p *= p + p; return p % 1; }; // как в шейдере
const crossing = s => { const k = Math.floor(s / 160); return k % 12 && h11(k % 12 + 7) > .30 ? k * 160 + 103 : 0; }; // пешеходный переход
const COATS = [[.020, .022, .026], [.055, .050, .042], [.030, .045, .062], [.10, .020, .018], [.12, .11, .095], [.030, .055, .040], [.16, .105, .025]];
const PAINT = [[.055, .058, .062], [.012, .013, .015], [.24, .24, .235], [.11, .016, .016], [.016, .038, .075], [.085, .080, .070], [.020, .055, .045], [.30, .20, .03]];

// Набор для сборки участка: ленты вдоль дороги, коробки, цилиндры, фонари, предметы. Общий для города и зимы
function kit(road, c) {
  const i0 = c * CHUNK, s0 = i0 * DS, n = CHUNK, s1 = s0 + CHUNK_M; road.ensure(i0 + n + 30);
  const R = rng(road.seed * 977 + c * 131 + 5), o = { x: road.x[i0], y: road.y[i0], z: road.z[i0] };
  const V = [], I = [], B = [], Y = [], F = [], P = [], L = [], pick = a => a[Math.floor(R() * a.length)];
  // Лента вдоль дороги: [d0,y0, d1,y1, материал, u0,u1]
  const strip = (d0, y0, d1, y1, m, u0 = d0, u1 = d1) => {
    const dx = d1 - d0, dy = y1 - y0, l = Math.hypot(dx, dy), nd = -dy / l, nu = dx / l, base = V.length / 9;
    for (let i = 0; i <= n; i++) { const j = i0 + i, ch = Math.cos(road.h[j]), sh = Math.sin(road.h[j]), s = (j * DS) % 1920 + (j * DS >= 1920 && (j * DS) % 1920 === 0 && i > 0 ? 1920 : 0), ex = m === 2 && Math.abs(road.k[j]) > 1 / 75 ? .25 : 0; for (const [d, y, u] of [[d0, y0, u0], [d1, y1, u1]]) V.push(road.x[j] + ch * d - o.x, road.y[j] + y - o.y, road.z[j] + sh * d - o.z, ch * nd, nu, sh * nd, u, s, m + ex); }
    for (let i = 0; i < n; i++) { const a = base + i * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  };
  const S = (q, a, b, d, e, m, ua, ud) => q < 0 ? strip(-a, b, -d, e, m, ua ?? -a, ud ?? -d) : strip(d, e, a, b, m, ud ?? d, ua ?? a); // a,b снаружи, d,e ближе к дороге
  const place = (s, d, y) => { const f = road.at(s); return { x: f.x + Math.cos(f.h) * d - o.x, y: f.y + y - o.y, z: f.z + Math.sin(f.h) * d - o.z, h: f.h }; };
  const box = (s, d, y, w, h, dp, col, ty = 0, k = R(), yaw = 0, pitch = 0) => { const p = place(s, d, y); B.push(p.x, p.y, p.z, p.h + yaw, w, h, dp, pitch, col[0], col[1], col[2], ty, k); return p; };
  const steel = [.050, .052, .057], dark = [.020, .021, .023], wire = [.006, .006, .007];
  const raw = (p, yaw, w, h, dp, col, ty = 0, k = .5, pitch = 0) => B.push(p.x, p.y, p.z, yaw, w, h, dp, pitch, col[0], col[1], col[2], ty, k), glow = (p, col, I0, rad) => { const l = { x: p.x + o.x, y: p.y + o.y, z: p.z + o.z, R: rad, c: col.map(v => v * I0), cos: -2, dir: [0, -1, 0], type: 0 }; L.push(l); return l; };
  // Цилиндр между двумя точками [s, d, y]
  const rod = (a, b, r, col = steel, ty = 0) => { const p = a.x !== undefined ? a : place(...a), q = b.x !== undefined ? b : place(...b), dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z, l = Math.hypot(dx, dy, dz) || 1e-3, t = Math.acos(clamp(dy / l, -1, 1)); Y.push((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2, Math.atan2(-dx, dz), r * 2, l, r * 2, t, col[0], col[1], col[2], ty, .37); };
  const sag = (a, b, drop, r = .011, seg = 6) => { const p = place(...a), q = place(...b); let u = p; for (let i = 1; i <= seg; i++) { const t = i / seg, w = { x: lerp(p.x, q.x, t), y: lerp(p.y, q.y, t) - drop * 4 * t * (1 - t), z: lerp(p.z, q.z, t) }; rod(u, w, r, wire); u = w; } };
  const light = (s, d, y, col, I0, rad, cos = -2, dir = [0, -1, 0]) => { const p = place(s, d, y), l = { x: p.x + o.x, y: p.y + o.y, z: p.z + o.z, R: rad, c: [col[0] * I0, col[1] * I0, col[2] * I0], cos, dir, type: cos > -1.5 ? 1 : 0 }; L.push(l); return l; };
  const free = (s, d, r) => { const p = place(s, d, 0); return road.minDist(p.x + o.x, p.z + o.z, Math.floor(s / DS)) > r; };
  const prop = (g, s, d, y, yaw, col, k = -1) => { const p = place(s, d, y); P.push({ g, x: p.x + o.x, y: p.y + o.y, z: p.z + o.z, h: p.h + yaw, c: col, k }); };
  const lamp = (s, q, col, I0, hgt = 7.4) => { rod([s, q * 6.95, 0], [s, q * 6.95, .55], .115, dark); rod([s, q * 6.95, .5], [s, q * 6.95, hgt - .85], .068); rod([s, q * 6.95, hgt - .87], [s, q * 6.68, hgt - .24], .052); rod([s, q * 6.68, hgt - .25], [s, q * 6.05, hgt + .04], .046); rod([s, q * 6.06, hgt + .035], [s, q * 5.15, hgt + .07], .042); box(s, q * 4.80, hgt + .065, .98, .095, .30, steel); box(s, q * 4.74, hgt + .012, .66, .022, .20, col.map(v => v * 30), 2); light(s, q * 4.74, hgt - .10, col, I0, 32, .02).flare = 1; };
  const gantry = (s, sign, col) => { for (const q of [-1, 1]) rod([s, q * 7.05, 0], [s, q * 7.05, 9.2], .15); for (const y of [8.55, 9.15]) rod([s, -7.05, y], [s, 7.05, y], .060); for (let d = -6.4; d < 6.5; d += 1.6) rod([s, d, 8.55], [s, d + .8, 9.15], .028); box(s, 0, 7.55, 9.6, 2.0, .20, col, 3, sign); light(s + 1.8, 0, 7.2, col, 60, 22); };
  const done = more => ({ c, o, s0, mx: road.x[i0 + (CHUNK >> 1)], mz: road.z[i0 + (CHUNK >> 1)], V: new Float32Array(V), I: new Uint32Array(I), B: new Float32Array(B), nB: B.length / 13, Y: new Float32Array(Y), nY: Y.length / 13, F: new Float32Array(F), nF: F.length / 8, P, L, ...more });
  return { i0, s0, n, s1, R, o, B, Y, F, P, L, pick, strip, S, place, box, raw, glow, rod, sag, light, free, prop, lamp, gantry, steel, dark, wire, done };
}
function buildChunk(road, c) {
  if (road.kind === 'snow') return ND.buildSnow(road, c);
  const K = kit(road, c), { i0, s0, n, s1, R, F, pick, strip, S, place, box, rod, sag, light, free, prop, lamp, gantry, steel, dark, wire } = K, Z = road.zoneAt(s0 + 1), type = Z.type;
  strip(-6.32, 0, 6.32, 0, 0);
  for (const q of [-1, 1]) {
    if (type === 'district') { // стальной отбойник, бордюр, тротуар
      const W = [[6.205, .765], [6.135, .705], [6.135, .665], [6.195, .605], [6.135, .545], [6.135, .505], [6.205, .445]]; for (let i = 0; i < 6; i++) S(q, W[i][0], W[i][1], W[i + 1][0], W[i + 1][1], 6, W[i][1], W[i + 1][1]);
      S(q, 6.36, .15, 6.31, 0, 1); S(q, 17, .16, 6.36, .15, 1);
    } else { S(q, 6.35, .82, 6.1, 0, 2, .999, .001); S(q, 6.55, .82, 6.35, .82, 2, .98, .99); S(q, 6.75, .14, 6.55, .82, 2, .05, .95); if (type !== 'port') S(q, 6.332, .795, 6.302, .705, 3); }
  }
  if (type === 'tunnel') {
    strip(-7.9, .16, -6.75, .16, 1); strip(6.75, .16, 7.9, .16, 1); strip(-7.9, 4.6, -7.9, .16, 4, 4.5, 0); strip(7.9, .16, 7.9, 4.6, 4, 0, 4.5); strip(6.4, 6, -6.4, 6, 4, 6, 6.2); strip(-6.4, 6, -7.9, 4.6, 4, 6, 4.5); strip(7.9, 4.6, 6.4, 6, 4, 4.5, 6);
  } else if (type === 'bridge') { strip(-7.9, .14, -6.75, .14, 1); strip(6.75, .14, 7.9, .14, 1); strip(-7.9, -1.6, -7.9, .14, 2, .01, .9); strip(7.9, .14, 7.9, -1.6, 2, .9, .01); }
  else if (type === 'port') { strip(-17, .16, -6.75, .16, 1); strip(6.75, .16, 17, .16, 1); }


  if (s0 === Z.start && s0 > 0) gantry(s0 + 6, ZONE_SIGN[type], pick([NEON.mint, NEON.cyan, NEON.coral]));
  if (road.sprint && s0 <= road.sprint && s1 > road.sprint) gantry(road.sprint, 4, NEON.mint);
  if (s0 === 0) gantry(46, 5, NEON.mint);
  for (let i = 0; i < n; i += 4) { const k = road.k[i0 + i]; if (Math.abs(k) > 1 / 88) { const out = -Math.sign(k), s = s0 + i * DS; box(s, out * 6.95, 1.55, 1.75, .80, .05, NEON.coral, 5, Math.sign(k), out * .32); for (const e of [-.6, .6]) rod([s + e * .1, out * 6.95 + e, .1], [s + e * .1, out * 6.95 + e, 1.2], .028); if (i % 8 === 0) light(s + 1, out * 6.3, 1.6, NEON.coral, 6, 8); } }

  if (type === 'district') district(); else if (type === 'tunnel') tunnel(); else if (type === 'bridge') bridge(); else port();

  function tree(s, d) {
    const h = lerp(4.4, 6.0, R()), r = lerp(1.25, 1.95, R()), top = h + r * .2, lean = (R() - .5) * .5, b = place(s, d, .14), t1 = place(s + lean * .4, d + lean, h * .52), t2 = place(s + lean, d + lean * .5, top); box(s, d, .175, 1.15, .02, 1.15, [.016, .015, .014]); rod(b, t1, .105, [.050, .042, .034]); rod(t1, t2, .072, [.050, .042, .034]);
    for (let i = 0; i < 7; i++) { const a = i * 2.4 + R(), y = h * (.55 + .35 * R()); rod({ x: lerp(t1.x, t2.x, .3 + i * .08), y: y + b.y, z: lerp(t1.z, t2.z, .3 + i * .08) }, { x: t2.x + Math.cos(a) * r * .75, y: b.y + y + r * (.35 + R() * .5), z: t2.z + Math.sin(a) * r * .75 }, .026, [.050, .042, .034]); }
    const m = 120, cy = b.y + top + r * .10; for (let i = 0; i < m; i++) { const u = R() * 2 - 1, a = R() * 6.283, q = Math.sqrt(1 - u * u), k = Math.cbrt(.30 + .70 * R()) * (.82 + .24 * R()), N = [q * Math.cos(a), u, q * Math.sin(a)]; F.push(t2.x + N[0] * r * k, cy + N[1] * r * .92 * k, t2.z + N[2] * r * k, lerp(.55, 1.0, R()), N[0], N[1] + .15, N[2], R()); }
  }
  function district() {
    const cross = crossing(s0 + 79) >= s0 && crossing(s0 + 79) < s1 ? crossing(s0 + 79) : 0, used = [], ok = (s, d, r) => { if (cross && Math.abs(s - cross) < 4 + r) return false; for (const [a, b, e] of used) if (Math.hypot(a - s, b - d) < e + r) return false; used.push([s, d, r]); return true; };
    for (let s = s0; s < s1; s += 4) for (const q of [-1, 1]) box(s, q * 6.27, .36, .10, .74, .07, [.16, .162, .165]);
    for (let s = s0 + 16; s < s1; s += 32) { const e = Math.floor(s / 32), q = e % 2 ? 1 : -1; used.push([s, q * 6.95, .5]); lamp(s, q, e % 4 < 2 ? [.72, .86, 1] : [1, .68, .38], 270); }
    // Столбы с проводами по правой стороне
    for (const s of [s0 + 4, s0 + 44]) { used.push([s, 7.05, .5]); const H = 9.6; rod([s, 7.05, 0], [s, 7.05, H], .125, [.075, .072, .068]); for (const y of [8.35, 9.1]) { rod([s, 6.25, y], [s, 7.95, y], .045); for (const d of [6.35, 6.75, 7.4, 7.85]) rod([s, d, y], [s, d, y + .16], .030, [.12, .10, .085]); } if (R() < .6) { rod([s, 7.42, 6.7], [s, 7.42, 7.65], .27, [.10, .105, .105]); rod([s, 7.05, 7.2], [s, 7.42, 7.2], .04); } if (R() < .5) box(s, 6.98, 1.75, .34, .52, .20, [.10, .105, .10], 0); if (road.zoneAt(s + 40).type === 'district') for (const [d, y, k] of [[6.35, 9.27, .55], [6.75, 9.27, .62], [7.4, 9.27, .50], [7.85, 9.27, .66], [6.35, 8.52, .7], [7.85, 8.52, .58], [7.05, 6.4, .85]]) sag([s, d, y], [s + 40, d, y], k, d === 7.05 ? .020 : .010); sag([s, 7.05, 6.5], [s + lerp(-6, 6, R()), 11.0, lerp(5, 8, R())], .35, .009, 4); }
    for (const q of [-1, 1]) for (let s = s0 + R() * 3; s < s1 - 4;) {
      const w = lerp(9, 19, R()), dp = lerp(11, 16, R()), tall = R() < .36, h = tall ? lerp(28, 72, R()) : lerp(9, 24, R()), mid = s + w / 2, d = q * (11.1 + dp / 2 + R() * .5), fr = Math.abs(d) - dp / 2;
      if (mid < s1 && free(mid, d, dp / 2 + 7.6)) {
        const k = R(), t = pick([[.95, .86, .72], [.82, .80, .78], [.70, .80, .82], [.95, .72, .60], [.74, .70, .66], [1, .94, .84]]); box(mid, d, h / 2 + .1, dp, h, w, t, 1, k);
        if (tall && R() < .6) { const h2 = lerp(6, 16, R()); box(mid, d + q * 1.5, h + h2 / 2, dp * .7, h2, w * .7, t, 1, R()); }
        for (let i = 0; i < 3; i++) box(mid + (R() - .5) * w * .7, d + (R() - .5) * dp * .6, h + .7, lerp(.8, 2.4, R()), lerp(.8, 1.6, R()), lerp(.8, 2.2, R()), [.10, .10, .098]); if (h < 30) rod([mid + 1, d - q * 2, h], [mid + 1, d - q * 2, h + lerp(2, 5, R())], .025); if (R() < .35) rod([mid - 2, d, h], [mid - 2, d, h + 2.1], .95, [.11, .105, .10]);
        if (tall) { rod([mid, d, h], [mid, d, h + 5], .06); box(mid, d, h + 5, .28, .28, .28, [7, .4, .25], 2); }
        rod([s + .25, q * (fr - .06), .15], [s + .25, q * (fr - .06), Math.min(h, 22)], .052, [.075, .073, .070]);
        for (let e = s + 2.6; e < s + w - 2; e += 5.4) if (R() < .42) box(e, q * (fr - .52), 2.98, 4.7, .045, 1.10, pick([[.20, .035, .028], [.030, .11, .075], [.035, .06, .13], [.16, .10, .025]]), 8, R(), q * Math.PI / 2, .30);
        if (R() < .62) { const c1 = pick(PAL), y = lerp(5.6, Math.max(5.8, Math.min(h - 2.6, 9.0)), R()), e = s + lerp(1, w - 1, R()), dd = q * (fr - .82); box(e, dd, y, 1.10, 4.2, .22, c1, 3, 16 + Math.floor(R() * 16)); for (const z of [-1.5, 1.5]) rod([e, q * fr, y + z], [e, q * (fr - .3), y + z], .028); light(e + 1.4, q * 9.6, y, c1, 24, 15); }
        if (R() < .50) { const c2 = pick(PAL); box(mid, q * (fr - .16), 4.05, Math.min(w * .6, 5.0), 1.02, .16, c2, 3, 5 + Math.floor(R() * 11), q * Math.PI / 2); light(mid, q * 9.8, 3.7, c2, 13, 11); }
        if (R() < .11 && h > 15) { const c3 = pick([NEON.cyan, NEON.mag, NEON.violet]); box(mid, q * (fr - .5), lerp(10, 14, R()), 8.0, 4.5, .35, c3, 7, R(), q * .55); light(mid + 3, q * 8.5, 11, [.6, .55, .9], 70, 28); }
        if (R() < .75) light(mid, q * (fr - 1.1), 2.1, pick([[1, .82, .58], [.86, .95, 1], [1, .70, .42]]), 15, 9);
        if (R() < .36 && ok(s + w * .8, q * 10.6, .6)) { const v = R() < .6 ? 0 : 1; box(s + w * .8, q * (fr - .42), 1.10, 1.02, 1.90, .74, v ? [.25, .03, .025] : [.40, .41, .42], 6, v + .45, q * Math.PI / 2); light(s + w * .8, q * 9.8, 1.3, [.9, .96, 1], 5, 6); }
        if (R() < .5) box(s + w * .45, q * (fr - .03), 1.95, .95, 1.35, .05, dark, 6, pick([4, 5, 6, 7, 15]) + .16, q * Math.PI / 2); if (R() < .30 && ok(s + w * .15, q * 10.7, .5)) box(s + w * .15, q * (fr - .24), .80, .82, 1.28, .42, [.13, .15, .14], 6, 3, q * Math.PI / 2);
      }
      s += w + (R() < .16 ? lerp(2, 5, R()) : .3);
    }
    if (cross) { for (const q of [-1, 1]) { const s = cross + 3.4 * -q; rod([s, q * 6.85, 0], [s, q * 6.85, 3.6], .06, [.09, .09, .092]); box(s, q * 6.85, 3.05, .74, .74, .04, [.09, .09, .092], 6, 10.02, 0); rod([s, q * 6.85, 3.5], [s, q * 4.6, 5.3], .045, [.09, .09, .092]); box(s, q * 4.45, 5.3, .36, .36, .24, dark); box(s + .13, q * 4.45, 5.3, .24, .24, .03, [9, 3.6, .3], 9, 0); light(s + .6, q * 4.45, 5.1, [1, .45, .06], 9, 12); } for (let i = 0; i < 4; i++) { const q = i % 2 ? 1 : -1; prop(R() < .6 ? 'walker' : 'stander', cross + (R() - .5) * 2.6, q * (7.1 + R() * .7), .15, q > 0 ? -Math.PI / 2 : Math.PI / 2, pick(COATS), R()); } }
    if (c % 3 === 1) { const q = c % 2 ? 1 : -1, s = s0 + 27; if (ok(s, q * 8.6, 3.2)) { box(s, q * 8.4, 2.62, 1.9, .09, 4.4, [.045, .048, .050]); box(s, q * 9.2, 1.4, .05, 2.2, 4.0, [.012, .015, .017]); for (const e of [-2, 2]) for (const d of [7.6, 9.2]) rod([s + e, q * d, .15], [s + e, q * d, 2.6], .035); box(s, q * 8.95, .55, .42, .06, 3.0, [.10, .075, .05]); box(s - 2.12, q * 8.45, 1.45, 1.30, 1.90, .14, dark, 6, pick([4, 5, 6, 7]) + .42, 0); light(s - 2.8, q * 8.2, 1.5, [.9, .8, 1], 9, 8); light(s, q * 8.3, 2.45, [.95, .98, 1], 14, 7, .0); prop('stander', s + .8, q * 8.7, .15, -q * Math.PI / 2, pick(COATS)); prop('walker', s - .7, q * 8.5, .15, -q * Math.PI / 2, pick(COATS), R()); } }
    for (const q of [-1, 1]) for (let s = s0 + 9 + R() * 5; s < s1 - 2; s += lerp(11, 19, R())) if (R() < .66 && ok(s, q * 7.95, 1.1)) tree(s, q * 7.95);
    for (let i = 0; i < 3; i++) { const q = R() < .5 ? -1 : 1, s = s0 + 5 + R() * 70, d = q * 9.25; if (R() < .72 && ok(s, d, 2.7)) prop(R() < .78 ? 'sedan' : 'van', s, d, .15, (R() < .5 ? Math.PI : 0) + (R() - .5) * .08, pick(PAINT)); }
    for (let i = 0; i < 7; i++) { const q = R() < .5 ? -1 : 1, s = s0 + R() * 80, d = q * (R() < .4 ? lerp(7.0, 7.5, R()) : lerp(9.6, 10.5, R())); if (ok(s, d, .55)) prop(R() < .62 ? 'walker' : 'stander', s, d, .15, (R() < .5 ? 0 : Math.PI) + (R() - .5) * .9, pick(COATS), R()); }
    if (c % 5 === 2) { const s = s0 + 70; for (const q of [-1, 1]) rod([s, q * 7.05, 0], [s, q * 7.05, 7.3], .12); rod([s, -7.05, 7.1], [s, 7.05, 7.1], .07); box(s, 2.6, 6.25, 3.6, 1.7, .09, [.05, .06, .06], 6, 11.16); }
    for (let s = s0 + R() * 30; s < s1; s += lerp(30, 70, R())) if (R() < .5) { const y = lerp(8.6, 11, R()), a = pick([NEON.coral, NEON.gold, NEON.mint]), b = pick([NEON.coral, NEON.gold]); sag([s, -11.1, y + .7], [s, 11.1, y + .7], .9, .010, 8); for (let d = -9; d <= 9; d += 1.5) { const t = (d + 11.1) / 22.2; box(s, d, y + .7 - .9 * 4 * t * (1 - t) - .12, .13, .16, .13, (Math.round(d / 1.5) & 1 ? a : b).map(v => v * 2.6), 2); } }
  }
  function tunnel() {
    for (let s = s0 + 5; s < s1; s += 10) { const cold = Math.floor(s / 10) % 9 === 4, k = cold ? [1, .16, .08] : [.80, 1, .90]; for (const q of [-1, 1]) { box(s, q * 3.1, 5.93, .34, .08, 3.6, [.06, .06, .06]); box(s, q * 3.1, 5.885, .20, .03, 3.3, k.map(v => v * 9), 2); } light(s, 0, 5.5, k, cold ? 26 : 40, 15, -.25); }
    for (const q of [-1, 1]) { box(s0 + 40, q * 7.8, 2.6, .12, .50, 1.05, NEON.mint.map(v => v * 1.6), 2); for (const y of [3.40, 3.62, 3.84]) for (let s = s0; s < s1; s += 8) rod([s, q * 7.78, y], [s + 8, q * 7.78, y], .045, [.045, .045, .046]); for (let s = s0 + 2; s < s1; s += 4) box(s, q * 7.80, 3.62, .16, .62, .06, [.07, .07, .07]); rod([s0 + 58, q * 1.9, 5.30], [s0 + 61, q * 1.9, 5.30], .42, [.085, .087, .09]); for (const e of [58.6, 60.4]) rod([s0 + e, q * 1.9, 5.6], [s0 + e, q * 1.9, 6], .03); box(s0 + 20, q * 7.7, 1.45, .28, .95, .62, [.22, .025, .02], 0); }
    for (const end of [Z.start, Z.end - .1]) if (end >= s0 && end < s1 + .1 && end > 0) { for (const q of [-1, 1]) box(end, q * 17.9, 8, 20, 18, 1.4, [.12, .118, .114], 0, .4); box(end, 0, 11.6, 16.2, 11, 1.4, [.12, .118, .114], 0, .4); for (const q of [-1, 1]) box(end, q * 7.95, 3.2, .10, 6, 1.7, NEON.coral.map(v => v * 1.8), 2); box(end, 0, 6.25, 16, .10, 1.7, NEON.coral.map(v => v * 1.8), 2); light(end + (end === Z.start ? -3 : 3), 0, 5.5, NEON.coral, 40, 18); }
  }
  function bridge() {
    for (let s = s0 + 20; s < s1; s += 40) for (const q of [-1, 1]) if ((Math.floor(s / 40) + (q > 0 ? 1 : 0)) % 2 === 0) lamp(s, q, [.70, .86, 1], 330);
    for (let s = s0; s < s1; s += 4) for (const q of [-1, 1]) rod([s, q * 7.75, .1], [s, q * 7.75, 1.3], .035); for (const q of [-1, 1]) for (const y of [.85, 1.28]) for (let s = s0; s < s1; s += 8) rod([s, q * 7.75, y], [s + 8, q * 7.75, y], .028);
    if (c % 2 === 0) { const s = s0 + 40; for (const q of [-1, 1]) { box(s, q * 8.9, 9, 1.7, 50, 2.4, [.13, .135, .14], 0, .3); box(s, q * 8.02, 17, .06, 30, .10, NEON.cyan.map(v => v * 1.5), 2); box(s, q * 8.9, 34.4, .5, .5, .5, [9, .5, .3], 2); light(s, q * 8.9, 34, NEON.coral, 60, 22);
      for (let j = 1; j <= 8; j++) for (const e of [-1, 1]) { const ds = j * 4.6, y = 33 - j * 1.1; rod([s, q * 8.0, y], [s + e * ds, q * 8.0, .6], .055, [.13, .13, .135]); } }
      for (const y of [12.5, 25]) box(s, 0, y, 17.4, 1.5, 1.6, [.13, .135, .14], 0, .3); light(s, 0, 11.5, NEON.cyan, 55, 24); }
    for (const q of [-1, 1]) for (let j = 0; j < 3; j++) { const s = s0 + R() * 80, d = q * lerp(70, 230, R()), w = lerp(18, 34, R()), h = lerp(40, 130, R()); if (free(s, d, 48)) box(s, d, h / 2 - 28, w, h, lerp(18, 30, R()), [.55, .58, .64], 1, R() * .89, R()); }
  }
  function port() {
    const rust = [[.22, .060, .035], [.035, .11, .14], [.17, .13, .035], [.055, .13, .085], [.14, .14, .145], [.19, .045, .06], [.03, .05, .11]];
    for (let s = s0 + 16; s < s1; s += 32) { const e = Math.floor(s / 32); lamp(s, e % 2 ? -1 : 1, e % 4 === 1 ? [.75, .88, 1] : [1, .54, .20], 280, 8.3); }
    for (const q of [-1, 1]) for (let s = s0 + R() * 5; s < s1 - 3;) { const long = R() < .55 ? 12.2 : 6.1, st = Math.floor(R() * 4.4), mid = s + long / 2; if (R() < .80 && mid < s1 + 4) for (let row = 0; row < 3; row++) { const d = q * (9.9 + row * 2.75), top = clamp(st + row - (R() < .3 ? 1 : 0), 0, 5); if (free(mid, d, 7.9)) for (let y = 0; y <= top; y++) box(mid, d, .16 + 1.3 + y * 2.62, 2.44, 2.6, long, pick(rust), 4, R(), (R() - .5) * .02); } else if (R() < .5) prop(R() < .5 ? 'van' : 'sedan', mid, q * 9.4, .16, (R() - .5) * .5, pick(PAINT)); s += long + lerp(.3, 1.6, R()) + (R() < .12 ? 6 : 0); }
    const yel = [.32, .205, .035];
    if (c % 2 === 0) { const s = s0 + 40; for (const e of [-7, 7]) for (const q of [-1, 1]) { box(s + e, q * 8.1, 8.5, .8, 17, .8, yel, 0, .2); rod([s + e * .98, q * 7.7, 2], [s + e * .98, q * 7.7, 16], .03); } for (const e of [-7, 7]) box(s + e, 0, 16.8, 26, 1.4, 1, yel, 0, .2); for (const q of [-1, 1]) { box(s, q * 8.1, 16.8, .7, .9, 14, yel, 0, .2); rod([s - 7, q * 8.1, 3], [s + 7, q * 8.1, 9], .10, yel); box(s - 7, q * 12.8, 17.9, .35, .35, .35, [9, .5, .3], 2); } box(s + 7.6, 0, 15.6, 5.6, 1.4, .2, NEON.gold, 3, 11); for (const d of [-4, 4]) { box(s, d, 15.95, 1.3, .16, .6, steel); box(s, d, 15.86, 1.1, .03, .45, [20, 16, 10], 2); light(s, d, 15.5, [1, .80, .54], 440, 38, .25).flare = 1; } box(s, 2.2, 12.6, 2.44, 2.6, 6.1, pick(rust), 4); for (const e of [-2, 2]) for (const d of [1.2, 3.2]) rod([s + e, d, 13.9], [s + e, d, 16.2], .02, wire); }
    if (c % 3 === 1) for (const q of [-1, 1]) if (free(s0 + 60, q * 70, 45)) { box(s0 + 60, q * 70, 26, 3, 52, 3, [.16, .06, .05]); box(s0 + 60, q * 58, 46, 62, 2.6, 2.6, [.16, .06, .05]); rod([s0 + 60, q * 70, 60], [s0 + 60, q * 30, 47], .15, [.10, .05, .045]); rod([s0 + 60, q * 70, 52], [s0 + 60, q * 70, 60], .3, [.10, .05, .045]); box(s0 + 60, q * 70, 60.4, .7, .7, .7, [11, .6, .35], 2); }
  }
  return K.done({ type, zone: ZONE_ID[type] });
}
Object.assign(ND, { ENV, NEON, PAINT, COATS, kit, buildChunk, signAtlas, FONT });
})();
