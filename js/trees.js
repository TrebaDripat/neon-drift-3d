'use strict';
// Зимний лес: геометрия елей и сосен, рисунок ветвей под снегом, фактура снега. Всё создаётся при запуске.
(() => {
const ND = globalThis.ND, { rng, lerp, clamp, smooth, noisePixels } = ND, TAU = Math.PI * 2;

/* Рисунок ветвей: четыре полосы 1024×512. 0–1: ветка сверху, 2–3: сбоку, хвоя свисает, снег лежит на верхнем крае */
const TW = 1024, TH = 512;
function paint() {
  const mk = () => { const c = document.createElement('canvas'); c.width = TW; c.height = TH * 4; const x = c.getContext('2d', { willReadFrequently: true }); x.lineCap = 'butt'; return x; }, C = mk(), Z = mk();
  const line = (x, y, a, l, w, c) => { C.strokeStyle = c; C.lineWidth = w; C.beginPath(); C.moveTo(x, y); C.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); C.stroke(); };
  const blob = (x, y, rx, ry, a, k) => { // ком снега: белый верх, голубая тень снизу
    for (const [q, stops] of [[C, [[0, '#f6f9fd'], [.55, '#e4ebf4'], [.92, '#b4c2d3'], [1, 'rgba(147,163,182,.4)']]], [Z, [[0, `rgba(255,255,255,${k})`], [.6, `rgba(205,205,205,${k})`], [1, 'rgba(120,120,120,0)']]]]) { q.save(); q.translate(x, y); q.rotate(a); q.scale(rx, ry); const g = q.createRadialGradient(-.15, -.2, 0, 0, 0, 1); stops.forEach(([t, c]) => g.addColorStop(t, c)); q.fillStyle = g; q.beginPath(); q.arc(0, 0, 1, 0, TAU); q.fill(); q.restore(); } };
  for (let row = 0; row < 4; row++) {
    const R = rng(row * 71 + 5), top = row < 2, y0 = row * TH, cy = y0 + (top ? TH / 2 : TH * .30), tint = Array.from({ length: 24 }, () => `hsl(${92 + R() * 34},${22 + R() * 14}%,${9 + R() * 13}%)`), half = u => (top ? 232 : 300) * smooth(-.03, .16, u) * Math.pow(1 - smooth(.30, 1.06, u), .62), twigs = [];
    const stem = u => cy + (top ? Math.sin(u * 5 + row) * 7 : u * u * 40);
    for (let i = 0; i < 60; i++) { const u = .02 + i / 60 * .96; line(u * TW, stem(u), (stem(u + .017) - stem(u)) / 17, 19, lerp(11, 3, u), `hsl(26,22%,${13 + R() * 6}%)`); }
    for (let i = 0; i < 78; i++) for (const g of top ? [-1, 1] : [1, 1]) {
      const u = .02 + (i + R() * 1.6) / 78 * .95, l = half(u) * (R() < .22 ? lerp(.30, .60, R()) : lerp(.66, 1.12, R())), a = top ? g * lerp(.42, 1.12, R()) : lerp(.35, 1.5, R()), x = u * TW, y = stem(u) + (top ? (R() - .5) * 14 : 0); if (l < 12 || R() < .10) continue; twigs.push([x, y, a, l]);
      line(x, y, a, l * .96, 3.2, 'hsl(28,20%,14%)'); const n = Math.round(l / 4.6); for (let j = 0; j < n; j++) { const t = (j + R()) / n, px = x + Math.cos(a) * l * t, py = y + Math.sin(a) * l * t, nl = lerp(22, 11, t) * lerp(.7, 1.25, R()); for (const s of [-1, 1]) line(px, py, a + s * lerp(.40, .95, R()), nl, 2.0, tint[(i * 7 + j * 3 + s + 25) % 24]); }
    }
    // Снег: на ветке сверху закрывает почти всё, кроме кончиков; сбоку лежит валиком и клочьями
    for (const [x, y, a, l] of twigs) { const load = lerp(.45, 1, R()); if (top ? R() > .74 : R() > .34) continue; const m = Math.max(1, Math.round(l / (top ? 21 : 34))); for (let j = 0; j < m; j++) { const t = (j + .2 + R() * .6) / m; if (t > .60 + .34 * load) continue; const r = lerp(27, 12, t) * lerp(.55, 1.35, R()) * (top ? 1 : .8); blob(x + Math.cos(a) * l * t, y + Math.sin(a) * l * t - (top ? 0 : r * .3), r * 1.35, r * .85, a, .85); } }
    for (let i = 0; i < (top ? 46 : 40); i++) { const u = .01 + i / 46 * lerp(.86, 1, top ? 0 : 1), r = lerp(30, 10, u) * lerp(.7, 1.2, R()); blob(u * TW, stem(u) + (top ? (R() - .5) * 26 : -r * .45), r * 1.5, r * (top ? .95 : .62), (R() - .5) * .5, 1); }
  }
  // Наклон поверхности из высоты, B: где снег, A: высота
  const w = TW, h = TH * 4, c = C.getImageData(0, 0, w, h).data, z = Z.getImageData(0, 0, w, h).data, col = new Uint8Array(w * h * 4), nrm = new Uint8Array(w * h * 4), H = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) H[i] = Math.max(c[i * 4 + 3] * .26, z[i * 4] * z[i * 4 + 3] / 255);
  for (let y = 0, i = 0; y < h; y++) { const u = Math.max(0, y - 2) * w, d = Math.min(h - 1, y + 2) * w, m = y * w; for (let x = 0; x < w; x++, i += 4) { const a = c[i + 3], l = (c[i] + c[i + 1] + c[i + 2]) / 3; if (a > 8) { col[i] = c[i]; col[i + 1] = c[i + 1]; col[i + 2] = c[i + 2]; } else { col[i] = 109; col[i + 1] = 119; col[i + 2] = 114; } col[i + 3] = a; nrm[i] = clamp(127.5 - (H[m + Math.min(w - 1, x + 2)] - H[m + Math.max(0, x - 2)]) * .55, 0, 255); nrm[i + 1] = clamp(127.5 - (H[d + x] - H[u + x]) * .55, 0, 255); nrm[i + 2] = a > 8 ? clamp((l - 95) * 2.4, 0, 255) : 90; nrm[i + 3] = H[m + x]; } }
  return { col, nrm, w, h };
}

/* Вершина: место 3, нормаль 3, рисунок 2, вид (0 кора ели, 1 хвоя, 2 кора сосны), затенение */
function tree({ seed, H, trunk, from, whorl, n, len, rise, sag, pine = false, bush = 1 }) {
  const R = rng(seed), v = [], ix = [], put = (p, N, u, w, m, a) => { const l = Math.hypot(...N) || 1; v.push(p[0], p[1], p[2], N[0] / l, N[1] / l, N[2] / l, u, w, m, a); return v.length / 10 - 1; }, K = 7, bend = [(R() - .5) * .5, (R() - .5) * .5], axis = y => [bend[0] * Math.sin(y / H * 3), bend[1] * Math.sin(y / H * 2.4)];
  const ys = [0, .02, .10, .28, .5, .74, 1]; ys.forEach((t, j) => { const y = t * H * .985, r = trunk * (1 - .90 * t) * (j ? 1 : 1.45) + .008, o = axis(y); for (let i = 0; i <= K; i++) { const a = i / K * TAU; put([o[0] + Math.cos(a) * r, y - (j ? 0 : .35), o[1] + Math.sin(a) * r], [Math.cos(a), .08, Math.sin(a)], i / K, y, pine ? 2 : 0, lerp(.55, 1, Math.min(1, t * 4))); } if (j) for (let i = 0; i < K; i++) { const a = (j - 1) * (K + 1) + i, b = a + K + 1; ix.push(a, b, a + 1, a + 1, b, b + 1); } });
  const card = (pts, side, row, half, up, N, sh) => { const b = v.length / 10; pts.forEach((p, k) => { const u = clamp(k / (pts.length - 1), .004, .996); for (const s of [0, 1]) { const w = s ? half : -up, q = [p[0] + side[0] * w, p[1] + side[1] * w, p[2] + side[2] * w]; put(q, [N[0] + side[0] * (s - .5) * .7, N[1] + side[1] * (s - .5) * .7, N[2] + side[2] * (s - .5) * .7], u, (row + clamp(s, .008, .992)) / 4, 1, sh * lerp(.55, 1, k / (pts.length - 1))); } }); for (let k = 0; k < pts.length - 1; k++) { const a = b + k * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } };
  const branch = (y, a, L, t) => {
    const D = [Math.cos(a), 0, Math.sin(a)], S = [-D[2], 0, D[0]], e0 = lerp(rise[0], rise[1], t) + (R() - .5) * .22, e1 = e0 - sag * lerp(1, .45, t) + (R() - .5) * .18, o = axis(y), P0 = [o[0], y, o[1]], go = (p, e, l) => [p[0] + D[0] * Math.cos(e) * l, p[1] + Math.sin(e) * l, p[2] + D[2] * Math.cos(e) * l], P1 = go(P0, e0, L * .5), P2 = go(P1, e1, L * .5), roll = (R() - .5) * .7, sd = [S[0] * Math.cos(roll), Math.sin(roll), S[2] * Math.cos(roll)], sh = lerp(.62, 1, t);
    card([P0, P1, P2], sd, Math.floor(R() * 2), L * .27 * bush, L * .27 * bush, [D[0] * .45, .85, D[2] * .45], sh); card([P0, P1, P2], [0, -1, 0], 2 + Math.floor(R() * 2), L * .30 * bush, L * .13, [D[0] * .9, .35, D[2] * .9], sh * .82);
  };
  let az = R() * TAU; for (let y = from; y < H - .3;) { const t = y / H, q = pine ? Math.sin(Math.PI * clamp((y - from) / (H - from) * .86 + .12, 0, 1)) : Math.pow(1 - t, .82) * (1 - .35 * Math.exp(-(y - from) * 1.2)), m = n + (R() < .4 ? 1 : 0); for (let i = 0; i < m; i++) branch(y + (R() - .5) * whorl * .7, az + i / m * TAU + (R() - .5) * .7, Math.max(.28, len * q * lerp(.70, 1.16, R())), t); az += 1.3 + R(); y += whorl * lerp(.8, 1.2, R()) * lerp(1.12, .60, t); }
  const o = axis(H); for (let i = 0; i < 3; i++) { const a = i * 1.05, S = [Math.cos(a), 0, Math.sin(a)], l = Math.min(1.1, H * .09); card([[o[0], H - l, o[1]], [o[0], H - l * .5, o[1]], [o[0], H + l * .15, o[1]]], S, i % 2, l * .24, l * .24, [S[0] * .3, .8, S[2] * .3], 1); }
  let W = 0; for (let i = 0; i < v.length; i += 10) W = Math.max(W, Math.hypot(v[i], v[i + 2])); return { v: new Float32Array(v), i: new Uint16Array(ix), H, W: W + .05 };
}
const spruce = (seed, H, len, sag) => tree({ seed, H, trunk: .20, from: lerp(.5, 1.5, rng(seed)()), whorl: .43, n: 6, len, rise: [-.24, .55], sag, bush: .88 });
const FOREST = () => [spruce(3, 14, 2.9, .62), spruce(8, 14, 2.45, .75), spruce(21, 14, 3.25, .50),
  tree({ seed: 5, H: 17, trunk: .21, from: 8.6, whorl: .82, n: 4, len: 2.7, rise: [.05, .60], sag: .55, pine: true, bush: 1.15 }), tree({ seed: 14, H: 17, trunk: .19, from: 10.2, whorl: .74, n: 4, len: 2.3, rise: [-.05, .65], sag: .45, pine: true, bush: 1.2 }),
  tree({ seed: 9, H: 3.2, trunk: .045, from: .22, whorl: .26, n: 5, len: 1.05, rise: [-.10, .60], sag: .55, bush: 1.1 }), tree({ seed: 17, H: 3.2, trunk: .040, from: .16, whorl: .24, n: 6, len: .85, rise: [.0, .70], sag: .70, bush: 1.15 })];
const VARIANT = [[0, 1, 2], [3, 4, 3], [5, 6, 5]]; // по kind из Stage.grove

/* Фактура снега, плитка 4×4 м. Слой 0: укатанная дорога со следами шин, слой 1: нетронутый снег, слой 2: комья. RG наклон, B высота, A зерно. Числа дробные: 256 ступеней высоты на пологой глыбе видны рябью */
function snowTex(N = 512) {
  const out = new Float32Array(N * N * 4 * 3), P = noisePixels(256), n = (x, y, ch) => P[((y & 255) * 256 + (x & 255)) * 4 + ch] / 255, fb = (x, y, k, ch) => { const X = x * k, Y = y * k, i = Math.floor(X), j = Math.floor(Y), a = X - i, b = Y - j; return lerp(lerp(n(i, j, ch), n(i + 1, j, ch), a), lerp(n(i, j + 1, ch), n(i + 1, j + 1, ch), a), b); }, H = new Float32Array(N * N), R = rng(31);
  const put = (layer, k) => { const o = layer * N * N * 4; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x, dx = H[y * N + (x + 1) % N] - H[y * N + (x + N - 1) % N], dy = H[(y + 1) % N * N + x] - H[(y + N - 1) % N * N + x], q = o + i * 4; out[q] = clamp(.5 - dx * k * .5, 0, 1); out[q + 1] = clamp(.5 - dy * k * .5, 0, 1); out[q + 2] = clamp(H[i], 0, 1); out[q + 3] = n(x, y, 2); } };
  const tracks = Array.from({ length: 17 }, () => ({ x: R() * N, w: lerp(8, 11.5, R()), a: lerp(1.5, 9, R()), p: R() * TAU, f: Math.ceil(R() * 2), d: lerp(.10, .34, R()), t: Math.round(lerp(38, 64, R())), v: R() < .5 }));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) H[y * N + x] = .52 + (fb(x, y, .5, 0) - .5) * .34 + (fb(x, y, .125 * 8, 1) - .5) * .20 + (fb(x, y, 2, 1) - .5) * .12;
  for (const t of tracks) for (let y = 0; y < N; y++) { const X = t.x + Math.sin(y / N * TAU * t.f + t.p) * t.a; for (let i = -14; i <= 14; i++) { const x = (Math.floor(X) + i + N * 2) % N, e = Math.abs(Math.floor(X) + i - X), q = y * N + x; if (e > t.w + 2.5) continue; if (e > t.w) { H[q] += t.d * .30 * (1 - (e - t.w) / 2.5); continue; } const u = y / N * t.t + (t.v ? e / t.w * .9 : 0), b = (u % 1) < .55 && e % 4.2 > .9 ? 1 : 0; H[q] = lerp(H[q], .40 + b * .20 + (fb(x, y, 2, 0) - .5) * .10, t.d * 2.4); } } put(0, 1.5);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) H[y * N + x] = .5 + (fb(x, y, .5, 0) - .5) * .62 + (fb(x, y, 1, 1) - .5) * .26 + (fb(x, y, 2, 3) - .5) * .16; put(1, 1.25);
  // Слой 2: обломки снега из-под грейдера. Каждый повёрнут, скошен и помят, поэтому не похож на шар
  const K = 20, px = Array.from({ length: K * K }, () => { const a = R() * TAU, r = R() < .42 ? 0 : lerp(.34, 1.12, R() ** 1.7), q = lerp(.62, 1, R()); return [R(), R(), r, Math.cos(a), Math.sin(a), q, (R() - .5) * .9, (R() - .5) * .9, lerp(2, 3.6, R())]; });
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const wx = x / N * K + (fb(x, y, .5, 0) - .5) * .85 + (fb(x, y, 1, 1) - .5) * .30, wy = y / N * K + (fb(x + 64, y, .5, 1) - .5) * .85 + (fb(x, y + 64, 1, 3) - .5) * .30, ix = Math.floor(wx), iy = Math.floor(wy); let h = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const c = px[((iy + j + K) % K) * K + (ix + i + K) % K], r = c[2]; if (!r) continue; const dx = (wx - ix - i - c[0]) / (r * .86), dy = (wy - iy - j - c[1]) / (r * .86), u = dx * c[3] + dy * c[4], v = (dy * c[3] - dx * c[4]) / c[5], d = Math.abs(u) ** c[8] + Math.abs(v) ** c[8]; if (d < 1) h = Math.max(h, r * Math.min(1, (1 - d) * 1.7) ** .7 * (.80 + u * c[6] * .5 + v * c[7] * .5)); }
    H[y * N + x] = .24 + h * .54 + (fb(x, y, .5, 0) - .5) * .30 + (fb(x, y, 1, 0) - .5) * .22 + (fb(x, y, 2, 1) - .5) * .13; } put(2, 1.0); return { data: out, size: N, layers: 3 };
}
ND.trees = { paint, FOREST, VARIANT, snowTex };
})();
