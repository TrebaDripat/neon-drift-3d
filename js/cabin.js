'use strict';
// Салон во время игры: чтение запечённых моделей, фактуры, рисунок приборов и экранов, положение подвижных деталей.
// Сами формы описаны в tools/cabin.cjs. Координаты от глаз водителя: x вправо, y вверх, −z вперёд.
(() => {
const ND = globalThis.ND, { mat, v3, clamp, smooth, rng, FONT } = ND, M = ND.models, G = M.geo, TAU = Math.PI * 2;
const bytes = s => { const b = atob(s), o = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) o[i] = b.charCodeAt(i); return o; };
const decode = name => { const g = M.groups[name]; return { n: g.t * 3, big: g.big, lo: g.lo, size: g.size, v: bytes(g.v), a: g.a.map(bytes), i: bytes(g.i) }; };
const blockerMesh = () => { // невидимый кузов, нужен только для теней
  const o = []; for (const [c, h] of M.blockers) for (const [n, u, v] of [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 0], [1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [1, 0, 0], [0, 1, 0]]]) for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) for (let i = 0; i < 3; i++) o.push(c[i] + h[i] * (n[i] + u[i] * a + v[i] * b)); return new Float32Array(o);
};

/* Фактуры: RG наклон, B высота. Слои: 0 кожа, 1 пластик, 2 ткань, 3 трикотаж */
function detail(N = 512) {
  const out = new Uint8Array(N * N * 4 * 4), H = new Float32Array(N * N);
  const cells = (K, seed, f) => { const R = rng(seed), px = new Float32Array(K * K), py = new Float32Array(K * K); for (let i = 0; i < K * K; i++) { px[i] = R(); py[i] = R(); } for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const wx = x / N * K + .22 * Math.sin(y / N * TAU * 3), wy = y / N * K + .22 * Math.sin(x / N * TAU * 4), ix = Math.floor(wx), iy = Math.floor(wy); let a = 9, b = 9; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const c = ((iy + j + K) % K) * K + (ix + i + K) % K, dx = ix + i + px[c] - wx, dy = iy + j + py[c] - wy, d = dx * dx + dy * dy; if (d < a) { b = a; a = d; } else if (d < b) b = d; } H[y * N + x] = f(Math.sqrt(a), Math.sqrt(b)); } };
  const put = (layer, k) => { const o = layer * N * N * 4; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x, dx = H[y * N + (x + 1) % N] - H[y * N + (x + N - 1) % N], dy = H[(y + 1) % N * N + x] - H[(y + N - 1) % N * N + x], q = o + i * 4; out[q] = clamp(127.5 - dx * k * 127, 0, 255); out[q + 1] = clamp(127.5 - dy * k * 127, 0, 255); out[q + 2] = clamp(H[i], 0, 1) * 255; out[q + 3] = 255; } };
  cells(38, 7, (a, b) => smooth(.02, .30, b - a) * (.80 + .20 * (1 - a))); put(0, 1.15); cells(74, 19, a => 1 - smooth(.10, .62, a)); put(1, 1.05);
  const T = 40; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const u = x / N * T, v = y / N * T, over = (Math.floor(u) + Math.floor(v)) & 1, a = Math.sin((u % 1) * Math.PI), b = Math.sin((v % 1) * Math.PI); H[y * N + x] = over ? .35 + .65 * Math.sqrt(a) * (.6 + .4 * b) : .30 + .55 * Math.sqrt(b) * (.6 + .4 * a); } put(2, .95);
  const C = 24; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const u = x / N * C, s = (u % 1) - .5, v = y / N * C * 1.25 + Math.abs(s) * 1.1, a = 1 - Math.abs(Math.abs(s) - .24) / .25, b = Math.abs(Math.sin((v % 1) * Math.PI)); H[y * N + x] = clamp(a, 0, 1) * (.45 + .55 * Math.sqrt(b)); } put(3, .85); return { data: out, size: N, layers: 4 };
}

/* ── Рисунок приборов. Холст в метрах, начало в центре, y вниз ── */
const MINT = '#8affbe', DIM = '#2f8a5f', CORAL = '#ff5630', PALE = '#e6fff1', AMBER = '#ffab3d';
function board(w, h, k) { const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); x.setTransform(k, 0, 0, k, c.width / 2, c.height / 2); x.lineCap = 'butt'; return { c, x, k }; }
const text = (x, t, px, py, s, col, { w = 600, al = 'center', glow = 0 } = {}) => { x.save(); x.translate(px, py); x.scale(s / 100, s / 100); x.font = `${w} 100px ${FONT}`; x.textAlign = al; x.textBaseline = 'middle'; x.fillStyle = col; if (glow) { x.shadowColor = col; x.shadowBlur = glow; } x.fillText(t, 0, 6); x.restore(); };
const arc = (x, cx, cy, r, a, b, w, col) => { x.strokeStyle = col; x.lineWidth = w; x.beginPath(); x.arc(cx, cy, r, a - Math.PI / 2, b - Math.PI / 2); x.stroke(); };
const tick = (x, cx, cy, a, r0, r1, w, col) => { x.strokeStyle = col; x.lineWidth = w; x.beginPath(); x.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0); x.lineTo(cx + Math.sin(a) * r1, cy - Math.cos(a) * r1); x.stroke(); };
const lamp = x => { x.beginPath(); x.moveTo(.05, -.62); x.bezierCurveTo(1, -.62, 1, .62, .05, .62); x.bezierCurveTo(-.16, .25, -.16, -.25, .05, -.62); x.stroke(); };
const path = (x, pts, close) => { x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); if (close) x.closePath(); x.stroke(); };
const ICON = {
  low: x => { lamp(x); for (const y of [-.42, 0, .42]) path(x, [[-.28, y], [-.95, y + .22]]); },
  high: x => { lamp(x); for (const y of [-.45, -.15, .15, .45]) path(x, [[-.28, y], [-.95, y]]); },
  fog: x => { ICON.low(x); x.beginPath(); x.moveTo(-.62, -.75); x.bezierCurveTo(-.35, -.4, -.85, -.1, -.6, .2); x.bezierCurveTo(-.4, .45, -.75, .6, -.6, .85); x.stroke(); },
  rear: x => { x.strokeRect(-.85, -.6, 1.7, 1.2); for (const a of [-.45, 0, .45]) { x.beginPath(); x.moveTo(a, .85); x.bezierCurveTo(a - .28, .45, a + .28, .1, a, -.35); x.stroke(); } },
  hazard: x => { for (const s of [1, .52]) path(x, [[0, -.85 * s], [.92 * s, .72 * s], [-.92 * s, .72 * s]], true); },
  snow: x => { for (let i = 0; i < 3; i++) { x.save(); x.rotate(i * Math.PI / 3); path(x, [[0, -.9], [0, .9]]); for (const s of [-1, 1]) path(x, [[-.25, s * .82], [0, s * .55], [.25, s * .82]]); x.restore(); } },
  fan: x => { for (let i = 0; i < 4; i++) { x.save(); x.rotate(i * Math.PI / 2); x.beginPath(); x.moveTo(0, -.12); x.bezierCurveTo(-.55, -.35, -.42, -.95, .05, -.9); x.bezierCurveTo(.4, -.85, .3, -.4, 0, -.12); x.fill(); x.restore(); } },
  face: x => { x.beginPath(); x.arc(.35, -.55, .22, 0, TAU); x.stroke(); path(x, [[.35, -.3], [.3, .35], [-.25, .4], [-.3, .9]]); path(x, [[-.95, -.3], [-.25, -.3]]); path(x, [[-.45, -.5], [-.22, -.3], [-.45, -.1]]); },
  turn: x => { x.beginPath(); x.moveTo(-.9, 0); x.lineTo(-.05, -.75); x.lineTo(-.05, -.32); x.lineTo(.9, -.32); x.lineTo(.9, .32); x.lineTo(-.05, .32); x.lineTo(-.05, .75); x.closePath(); x.fill(); },
  bat: x => { x.strokeRect(-.85, -.42, 1.7, 1); x.fillRect(-.62, -.66, .34, .22); x.fillRect(.28, -.66, .34, .22); path(x, [[-.6, .08], [-.25, .08]]); path(x, [[.25, .08], [.6, .08]]); path(x, [[.425, -.1], [.425, .26]]); },
  oil: x => { path(x, [[-.55, -.15], [.2, -.15], [.8, -.45], [.35, .5], [-.55, .5]], true); path(x, [[-.55, .02], [-.95, -.18]]); path(x, [[-.2, -.15], [-.2, -.42]]); path(x, [[-.4, -.42], [0, -.42]]); x.beginPath(); x.arc(.92, .12, .10, 0, TAU); x.fill(); },
  eng: x => { path(x, [[-.75, -.1], [-.55, -.1], [-.55, -.38], [-.2, -.38], [-.05, -.52], [.35, -.52], [.5, -.3], [.5, -.05], [.72, -.05], [.72, -.25], [.95, -.25], [.95, .5], [.72, .5], [.72, .28], [.5, .28], [.35, .55], [-.35, .55], [-.55, .3], [-.75, .3]], true); path(x, [[-.1, -.72], [.4, -.72]]); path(x, [[.15, -.72], [.15, -.52]]); path(x, [[-.92, -.3], [-.92, .5]]); },
  brake: x => { x.beginPath(); x.arc(0, 0, .56, 0, TAU); x.stroke(); for (const s of [0, Math.PI]) { x.beginPath(); x.arc(0, 0, .86, s - .7, s + .7); x.stroke(); } path(x, [[0, -.3], [0, .08]]); x.beginPath(); x.arc(0, .28, .075, 0, TAU); x.fill(); },
  slip: x => { path(x, [[-.55, -.05], [-.4, -.5], [.4, -.5], [.55, -.05]], true); x.strokeRect(-.65, -.05, 1.3, .32); for (const s of [-.35, .35]) { x.beginPath(); x.moveTo(s, .38); x.bezierCurveTo(s - .3, .55, s + .3, .7, s, .92); x.stroke(); } },
  wiper: x => { x.beginPath(); x.arc(0, .6, 1.05, -Math.PI * .82, -Math.PI * .18); x.stroke(); path(x, [[0, .7], [-.55, -.25]]); },
  usb: x => { path(x, [[0, .8], [0, -.75]]); path(x, [[-.2, -.45], [0, -.85], [.2, -.45]]); path(x, [[0, .35], [-.42, .05], [-.42, -.2]]); path(x, [[0, .1], [.42, -.2], [.42, -.4]]); }
};
const icon = (x, name, px, py, s, col, lw = .15, glow = 6) => { x.save(); x.translate(px, py); x.scale(s, s); x.strokeStyle = x.fillStyle = col; x.lineWidth = lw; x.lineJoin = 'round'; x.lineCap = 'round'; x.shadowColor = col; x.shadowBlur = glow; ICON[name](x); x.restore(); };

// Четыре тройки (центр X, центр Y вверх, радиус) и линейный RGB стрелок.
// Щиток и FS_PANEL используют одни координаты, в порядке sc.dials.
const clusters = {
  bmw:  [-.065, .006, .055,  .065, .006, .055,  -.151, -.008, .026, .151, -.008, .026,  1, .085, .018],
  merc: [    0, .006, .061,  .111, .000, .046,  -.102,  .023, .024, -.102, -.029, .024,  1, .41, .032],
  vw:   [ .092, .006, .058, -.092, .006, .058,      0,  .032, .025,     0, -.023, .025,  1, .025, .008]
};
const SWEEP = 2.3;
function classicDials() {
  const p = M.panels.dials, { c, x } = board(p.w, p.h, 2048 / p.w), at = (i, n) => -SWEEP + 2 * SWEEP * i / n;
  const face = (cx, cy, r) => { const g = x.createRadialGradient(cx, cy, r * .1, cx, cy, r); g.addColorStop(0, '#040706'); g.addColorStop(.66, '#07110d'); g.addColorStop(.88, '#0c2219'); g.addColorStop(1, '#040907'); x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fill(); };
  const big = (cx, n, sub, half, lab, red) => {
    const cy = -.002, r = .0530; face(cx, cy, r); arc(x, cx, cy, r * .935, -SWEEP, SWEEP, .0004, DIM); if (red < 1) arc(x, cx, cy, r * .905, -SWEEP + 2 * SWEEP * red, SWEEP + .02, .0036, '#d63a1c');
    for (let i = 0; i <= n * sub; i++) { const a = at(i, n * sub), m1 = i % sub === 0, m2 = i % half === 0, hot = i / (n * sub) >= red; tick(x, cx, cy, a, r * (m1 ? .81 : m2 ? .845 : .885), r * .945, m1 ? .00115 : m2 ? .0007 : .0004, hot ? '#ffb09a' : m1 ? PALE : MINT); if (m1) { const t = lab(i / sub); if (t !== '') text(x, t, cx + Math.sin(a) * r * .655, cy - Math.cos(a) * r * .655, .0083, hot ? '#ff9478' : PALE, { glow: 9 }); } }
    arc(x, cx, cy, r * .40, 0, TAU, .00025, '#173d2c');
  };
  big(-.066, 13, 4, 2, i => i % 2 ? '' : i * 20, 2); big(.066, 8, 10, 5, i => i, 7 / 8);
  text(x, 'км/ч', -.066, -.0205, .0052, MINT); text(x, '×1000', .066, -.0235, .0046, MINT); text(x, 'об/мин', .066, -.0180, .0040, MINT);
  // Одометр и суточный пробег
  const odo = (cy, t, col) => { const w = .0042, n = t.length; for (let i = 0; i < n; i++) { const X = -.066 + (i - (n - 1) / 2) * w; x.fillStyle = '#0b1210'; x.fillRect(X - w * .46, cy - .0031, w * .92, .0062); text(x, t[i], X, cy, .0052, i === n - 1 && n < 6 ? '#ffb09a' : col, { w: 500 }); } }; odo(.0205, '104728', PALE); odo(.0285, '0326', PALE);
  text(x, 'ND', .066, .0225, .0062, MINT, { w: 700 }); text(x, 'двигатель 3,0', .066, .0290, .0034, DIM);
  for (const [cx, ic, red] of [[-.151, 'eng', -.8], [.151, 'oil', .82]]) { const cy = .012, r = .0265, A = 1.25; face(cx, cy, r); if (red > 0) arc(x, cx, cy, r * .86, -A + 2 * A * red, A, .0022, '#d63a1c'); else arc(x, cx, cy, r * .86, -A, -A + 2 * A * .22, .0022, '#d63a1c'); for (let i = 0; i <= 8; i++) tick(x, cx, cy, -A + 2 * A * i / 8, r * (i % 4 ? .82 : .72), r * .93, i % 4 ? .0004 : .0009, i % 4 ? MINT : PALE); icon(x, ic, cx, cy + .0125, .0048, MINT, .17, 4); }
  return c;
}
function dials(th = ND.CARS.bmw) {
  if (th.id === 'classic') return classicDials();
  const p = M.panels.dials, { c, x } = board(p.w, p.h, 2048 / p.w);
  const { id, dash, dim, pale } = th, layout = clusters[id], merc = id === 'merc', vw = id === 'vw';
  const angle = u => -2.3 + 4.6 * u, hot = '#ff4325';
  for (let j = 0; j < 4; j++) {
    const cx = layout[j * 3], cy = -layout[j * 3 + 1], r = layout[j * 3 + 2];
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, '#08090b'); g.addColorStop(.68, vw ? '#091431' : '#11100e');
    g.addColorStop(.88, vw ? '#123376' : merc ? '#252117' : '#361808'); g.addColorStop(1, '#050609');
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fill();
    if (j > 1) {
      const a = j === 2 ? -1.25 : .8;
      arc(x, cx, cy, r * .86, a, a + .45, .0022, hot);
      for (let i = 0; i <= 8; i++) tick(x, cx, cy, -1.25 + 2.5 * i / 8, r * (i % 4 ? .82 : .68), r * .93, i % 4 ? .0006 : .0012, i % 4 ? dash : pale);
      icon(x, j === 2 ? 'eng' : 'oil', cx, cy + r * .47, .0054, dash, .19, 4);
      continue;
    }
    const rpm = j === 1, n = rpm ? 8 : 13, sub = rpm ? (merc ? 5 : 10) : 4;
    const red = rpm ? th.red / 8000 : 2;
    arc(x, cx, cy, r * .95, angle(0), angle(1), vw ? .0016 : .0006, vw ? dash : dim);
    if (rpm) arc(x, cx, cy, r * .88, angle(red), angle(1) + .02, r * .11, hot);
    for (let i = 0; i <= n * sub; i++) {
      const u = i / (n * sub), a = angle(u), major = i % sub === 0, half = (i * 2) % sub === 0;
      const color = u >= red ? '#ffb491' : merc ? pale : dash;
      tick(x, cx, cy, a, r * (major ? .78 : half ? .83 : .88), r * .94, major ? (vw ? .0024 : .0017) : half ? .001 : .00055, color);
      if (!major || (!rpm && !merc && (i / sub) % 2)) continue;
      const value = i / sub * (rpm ? 1 : 20);
      text(x, value, cx + Math.sin(a) * r * .64, cy - Math.cos(a) * r * .64, r * (merc && !rpm ? .126 : .175),
        u >= red ? hot : id === 'bmw' ? '#ffb060' : pale, { w: merc ? 500 : 700, glow: 6 });
    }
    if (vw) arc(x, cx, cy, r * .47, angle(0), angle(1), .0007, dim);
    text(x, rpm ? '×1000' : 'км/ч', cx, cy - r * .34, .0062, dash);
    text(x, rpm ? th.engine : th.badge, cx, cy + r * .50, rpm ? .0060 : .0088, vw && !rpm ? hot : dash, { w: 700, glow: 5 });
  }
  return c;
}
const LAMPS = [['turn', '#7dffb0'], ['high', '#5aa2ff'], ['bat', '#ff4326'], ['oil', '#ff4326'], ['eng', AMBER], ['brake', '#ff3a20'], ['slip', AMBER], ['turn', '#7dffb0']];
function lamps() { const { c, x } = board(8, 1, 128); LAMPS.forEach(([n, col], i) => { x.save(); x.translate(i - 3.5, 0); if (i === 7) x.scale(-1, 1); icon(x, n, 0, 0, .34, col, .16, 10); x.restore(); }); return c; }

/* Подсветка кнопок и шкал: один общий лист, у каждой панели своя область */
const SHEET = { w: 2048, h: 1024, k: 5000, at: { keys: [0, 0], radio: [0, 128], obc: [1010, 0], climate: [0, 390], light: [1010, 128], stalkL: [1440, 0], stalkR: [1440, 80] } };
function sheet() {
  const c = document.createElement('canvas'); c.width = SHEET.w; c.height = SHEET.h; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); const uv = {};
  const into = (name, f) => { const p = M.panels[name], [ox, oy] = SHEET.at[name], w = p.w * SHEET.k, h = p.h * SHEET.k; uv[name] = [ox / SHEET.w, oy / SHEET.h, (ox + w) / SHEET.w, (oy + h) / SHEET.h]; x.save(); x.beginPath(); x.rect(ox, oy, w, h); x.clip(); x.setTransform(SHEET.k, 0, 0, SHEET.k, ox + w / 2, oy + h / 2); f(x); x.restore(); };
  into('keys', x => ['fog', 'rear', 'hazard', 'snow', 'face'].forEach((n, i) => icon(x, n, (i - 2) * .0396, 0, .0058, n === 'hazard' ? CORAL : MINT, .15, 8)));
  into('radio', x => { text(x, 'ND АУДИО', -.0452, -.0212, .0036, PALE, { al: 'left', w: 700 }); text(x, 'FM · USB · AUX', .0510, -.0212, .0028, DIM, { al: 'right' }); for (let i = 0; i < 6; i++) text(x, String(i + 1), -.0372 + i * .0165, .0157, .0044, CORAL, { glow: 6 }); ['▲', '▼', '≡'].forEach((t, i) => text(x, t, .0660, -.0155 + i * .0105, .0040, CORAL, { glow: 6 })); text(x, '⏏', .0830, -.0105, .0052, CORAL); icon(x, 'usb', .0835, .0190, .0024, DIM, .2, 3); arc(x, -.0705, -.001, .0186, 0, TAU, .0006, '#ff6a40'); for (let i = 0; i < 9; i++) tick(x, -.0705, -.001, -2.2 + i * .55, .0198, .0212, .0004, DIM); });
  into('obc', x => ['ЧАС', 'ПУТЬ', 'РАСХОД', 'ТЕМП', 'КРУГ', 'СБРОС'].forEach((t, i) => text(x, t, (i % 3 - 1) * .0275, (i < 3 ? -1 : 1) * .0051, .0040, MINT, { glow: 4 })));
  into('climate', x => { [-1, 0, 1].forEach(q => { const cx = q * .0655; for (let i = 0; i <= 10; i++) { const a = -2.25 + .45 * i, u = i / 10, col = q ? MINT : u < .5 ? `rgb(${90 + u * 220},${170 + u * 120},255)` : `rgb(255,${190 - (u - .5) * 220},${150 - (u - .5) * 230})`; tick(x, cx, 0, a, .0208, i % 5 ? .0232 : .0246, i % 5 ? .0007 : .0011, col); } }); icon(x, 'fan', -.0655 - .0205, .0205, .0026, MINT, .15, 3); icon(x, 'fan', -.0655 + .0205, .0205, .0040, MINT, .15, 3); icon(x, 'face', .0655 - .0215, .0200, .0038, MINT, .16, 3); icon(x, 'rear', .0655 + .0215, .0200, .0038, MINT, .16, 3); });
  into('light', x => { for (const [a, n] of [[-.95, 'o'], [0, 'low'], [.95, 'fog']]) { const X = Math.sin(a) * .0262, Y = -Math.cos(a) * .0262; if (n === 'o') text(x, '0', X, Y, .0062, MINT); else icon(x, n, X, Y, .0034, MINT, .17, 4); tick(x, 0, 0, a, .0192, .0210, .0008, MINT); } });
  into('stalkL', x => { icon(x, 'turn', -.0075, 0, .0030, PALE, .2, 0); x.save(); x.scale(-1, 1); icon(x, 'turn', -.0075, 0, .0030, PALE, .2, 0); x.restore(); icon(x, 'low', 0, 0, .0024, PALE, .2, 0); }); into('stalkR', x => { icon(x, 'wiper', -.004, 0, .0032, PALE, .2, 0); text(x, 'II', .0055, 0, .0046, PALE); }); return { c, uv };
}

/* Дисплей магнитолы: точечная матрица 120×32. Ниже на том же холсте семисегментный бортовой компьютер */
const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g', L: 'fed', H: 'fbceg', C: 'afed', E: 'afged' };
const PIX = { usb: ['..#..', '.#.#.', '..#..', '#.#.#', '#.###', '.###.', '..#..'], fm: ['###.#...#', '#...##.##', '##..#.#.#', '#...#...#', '#...#...#'], rep: ['.####.', '#....#', '#...##', '......', '##...#', '#....#', '.####.'], one: ['.#', '##', '.#', '.#', '.#'], shuf: ['##...##', '..#.#.#', '...#...', '..#.#.#', '##...##'], mute: ['..#...', '.##.#.#', '###..#.', '.##.#.#', '..#...'], play: ['#..', '##.', '###', '##.', '#..'], pause: ['#.#', '#.#', '#.#', '#.#', '#.#'] };
class Screen {
  constructor() { this.c = document.createElement('canvas'); this.c.width = 1024; this.c.height = 512; this.x = this.c.getContext('2d'); this.m = document.createElement('canvas'); this.m.width = 120; this.m.height = 32; this.mx = this.m.getContext('2d', { willReadFrequently: true }); this.bars = new Float32Array(16); this.t = 0; this.key = ''; }
  // st: title, sub, msg, prog 0…1, icons, level(i); big: четыре знака, dots: 0 нет, 1 двоеточие, 2 запятая; small: двузначное число или null; dim: выключена
  draw(st) {
    const x = this.x, m = this.mx, ic = st.icons || {}, pix = (n, px, py) => PIX[n].forEach((r, j) => [...r].forEach((q, i) => q === '#' && m.fillRect(px + i, py + j, 1, 1))); this.t++; m.fillStyle = '#000'; m.fillRect(0, 0, 120, 32); m.fillStyle = '#fff'; m.textBaseline = 'alphabetic';
    const run = (t, y, w, font, h) => { m.font = font; const full = Math.ceil(m.measureText(t).width), long = full > w - 1, line = t + '   ·   ', lw = Math.ceil(m.measureText(line).width), off = long ? Math.max(0, this.t - 14) * 2 % lw : 0; m.save(); m.beginPath(); m.rect(0, y - h, w, h + 3); m.clip(); m.fillText(long ? line + line : t, 1 - off, y); m.restore(); };
    const key = st.msg || st.title; if (key !== this.key) { this.key = key; this.t = 0; }
    if (st.off) { /* экран погашен */ } else if (st.msg) { m.font = `700 15px ${FONT}`; let k = 15; while (m.measureText(st.msg).width > 118 && k > 9) m.font = `700 ${--k}px ${FONT}`; m.textAlign = 'center'; m.fillText(st.msg, 60, 21); m.textAlign = 'left'; }
    else {
      run(st.title, 13, 83, `700 15px ${FONT}`, 13); run(st.sub || '', 27, 86, `600 11px ${FONT}`, 10); pix(ic.src === 'USB' ? 'usb' : 'fm', ic.src === 'USB' ? 113 : 110, 18); let X = 104; if (ic.mute) { pix('mute', X - 3, 18); X -= 10; } if (ic.src === 'USB' && ic.rep) { pix('rep', X - 2, 18); if (ic.rep === 'one') { pix('one', X + 6, 20); } X -= 10; } if (ic.src === 'USB' && ic.shuf) { pix('shuf', X - 3, 19); X -= 10; } if (ic.src === 'USB') pix(ic.play ? 'play' : 'pause', X, 19);
      for (let i = 0; i < 16; i++) { this.bars[i] += (st.level(i) - this.bars[i]) * .55; const h = Math.round(this.bars[i] * 13); for (let q = 0; q <= h; q++) if (q % 2 === 0) m.fillRect(86 + i * 2, 14 - q, 1, 1); } if (st.prog != null) for (let i = 0; i < 118; i++) if (i / 118 <= st.prog ? 1 : i % 4 === 0) m.fillRect(1 + i, 31, 1, 1);
    }
    const g = x.createLinearGradient(0, 0, 0, 274); g.addColorStop(0, st.off ? '#020504' : '#0a1a18'); g.addColorStop(1, st.off ? '#030706' : '#0f2723'); const full = this.off !== !!st.off; if (full) { this.off = !!st.off; x.fillStyle = g; x.fillRect(0, 0, 1024, 274); } const d = m.getImageData(0, 0, 120, 32).data, k = 8.25, ox = 17, oy = 5, dim = st.off ? '#07100e' : '#16322c'; const L = this.lit ??= new Uint8Array(3840); for (let j = 0, n = 0; j < 32; j++) for (let i = 0; i < 120; i++, n++) { const on = d[n * 4] > 110 ? 1 : 0; if (!full && L[n] === on) continue; L[n] = on; const X = ox + i * k, Y = oy + j * k; if (!full) { x.fillStyle = g; x.fillRect(X | 0, Y | 0, 8, 8); } x.fillStyle = on ? '#dffff0' : dim; x.fillRect(X, Y, k - 1.6, k - 1.6); } // только сменившиеся точки
    x.fillStyle = '#0b0403'; x.fillRect(0, 288, 640, 173); const digit = (ch, X, Y, W, h) => { const T = W * .19, P = { a: [T, 0, W - 2 * T, T], g: [T, h / 2 - T / 2, W - 2 * T, T], d: [T, h - T, W - 2 * T, T], f: [0, T * .8, T, h / 2 - T], b: [W - T, T * .8, T, h / 2 - T], e: [0, h / 2 + T * .3, T, h / 2 - T], c: [W - T, h / 2 + T * .3, T, h / 2 - T] }; for (const s in P) { x.fillStyle = (SEG[ch] || '').includes(s) ? '#ff6238' : '#1c0905'; x.fillRect(X + P[s][0], Y + P[s][1], P[s][2], P[s][3]); } };
    [...st.big.padStart(4)].forEach((q, i) => digit(q, 40 + i * 74 + (i > 1 ? 34 : 0), 320, 52, 108)); const on = c => c ? '#ff6238' : '#1c0905'; x.fillStyle = on(st.dots === 1); x.fillRect(192, 350, 13, 13); x.fillRect(192, 388, 13, 13); x.fillStyle = on(st.dots === 2); x.fillRect(280, 418, 12, 12);
    const v = st.small; (v == null ? '  ' : String(Math.abs(Math.round(v))).padStart(2, st.deg ? ' ' : '0')).slice(-2).split('').forEach((q, i) => digit(q, 430 + i * 62, 334, 44, 90)); x.fillStyle = on(v != null && v < 0); x.fillRect(384, 374, 30, 10); x.strokeStyle = on(v != null && st.deg); x.lineWidth = 6; x.beginPath(); x.arc(574, 344, 10, 0, TAU); x.stroke();
  }
}

/* Что в салоне можно нажать. at: место в рамке m, метры; hint видит игрок при наведении */
const KEYS = ['fog', 'rear', 'hazard', 'ac', 'face'], OBC = ['hour', 'trip', 'fuel', 'temp', 'lap', 'reset'], KNOB = ['fan', 'heat', 'flow'];
const TARGETS = [
  { id: 'vol', m: G.cs, at: [-.0705, .023, .012], r: .0168, turn: true, zone: 'radio' }, ...[0, 1, 2, 3, 4, 5].map(i => ({ id: 'p' + (i + 1), m: G.cs, at: [-.0372 + i * .0165, .0063, .0028], h: [.0076, .0044], zone: 'radio' })), ...['up', 'down', 'menu'].map((id, i) => ({ id, m: G.cs, at: [.0660, .0375 - i * .0105, .0028], h: [.0074, .0046], zone: 'radio' })), { id: 'eject', m: G.cs, at: [.0830, .0325, .0028], h: [.0056, .0092], zone: 'radio' }, { id: 'lcd', m: G.cs, at: [.004, .0285, .0006], h: [.0455, .0118], zone: 'radio' }, { id: 'deck', m: G.cs, at: [0, -.005, -.0008], h: [.100, .088], zone: 'radio' }, // deck: вся консоль позади кнопок, чтобы приблизить мог и щелчок мимо
  ...KEYS.map((id, i) => ({ id, m: G.cs, at: [(i - 2) * .0396, .068, .0044], h: [.0180, .0112], zone: 'keys' })), ...OBC.map((id, i) => ({ id, m: G.cs, at: [.0130 + (i % 3) * .0275, -.0245 + (i < 3 ? .0051 : -.0051), .0024], h: [.0120, .0040], zone: 'obc' })), ...KNOB.map((id, i) => ({ id, m: G.cs, at: [(i - 1) * .0655, -.072, .013], r: .0170, turn: true, zone: 'climate' })),
  { id: 'lights', m: M.panels.light.m, at: [0, 0, .006], r: .026, zone: 'car' }, { id: 'horn', m: null, at: [0, 0, .02], r: .046, zone: 'car' }, { id: 'high', m: M.panels.stalkL.m, at: [0, 0, 0], h: [.024, .012], zone: 'car' }, { id: 'wiper', m: M.panels.stalkR.m, at: [0, 0, 0], h: [.024, .012], zone: 'car' }, { id: 'charm', m: null, ball: [G.charm[0], G.charm[1] - .075, G.charm[2]], r: .034, zone: 'car' }
];
// Луч из глаз: ближайшая кнопка на его пути. Колонка руля наклонена, поэтому её рамка приходит из позы
function hit(eye, dir, wheel) {
  let best = null, bt = 1.6; for (const t of TARGETS) {
    if (t.ball) { const v = v3.sub(t.ball, eye), b = v3.dot(v, dir), d2 = v3.dot(v, v) - b * b; if (b > 0 && b < bt && d2 < t.r * t.r) { best = t; bt = b; } continue; }
    const m = t.m || wheel; if (!m) continue; const X = [m[0], m[1], m[2]], Y = [m[4], m[5], m[6]], Z = [m[8], m[9], m[10]], o = [0, 1, 2].map(i => m[12 + i] + X[i] * t.at[0] + Y[i] * t.at[1] + Z[i] * t.at[2]), dn = v3.dot(dir, Z); if (dn > -.05) continue; const k = v3.dot(v3.sub(o, eye), Z) / dn; if (k <= 0 || k >= bt) continue; const p = v3.sub(v3.add(eye, v3.mul(dir, k)), o), u = v3.dot(p, X), v = v3.dot(p, Y); if (t.r ? u * u + v * v < t.r * t.r : Math.abs(u) < t.h[0] && Math.abs(v) < t.h[1]) { best = t; bt = k; }
  } return best;
}
class Charm { constructor() { this.a = 0; this.b = 0; this.va = 0; this.vb = 0; this.tw = 0; this.vt = 0; } step(dt, ax, ay) { const w = 88; this.va += (-w * Math.sin(this.a) - ay * 5.6 * Math.cos(this.a) - this.va * 2.0) * dt; this.vb += (-w * Math.sin(this.b) + ax * 5.6 * Math.cos(this.b) - this.vb * 2.2) * dt; this.a = clamp(this.a + this.va * dt, -1.3, 1.3); this.b = clamp(this.b + this.vb * dt, -1.05, 1.05); this.vt += (-14 * this.tw - this.vt * .9 + this.va * .35) * dt; this.tw += this.vt * dt; } }

/* ── Положение подвижных деталей ── */
const rotX = a => mat.basis([1, 0, 0], [0, Math.cos(a), Math.sin(a)], [0, -Math.sin(a), Math.cos(a)]), rotY = a => mat.basis([Math.cos(a), 0, -Math.sin(a)], [0, 1, 0], [Math.sin(a), 0, Math.cos(a)]), rotZ = a => mat.basis([Math.cos(a), Math.sin(a), 0], [-Math.sin(a), Math.cos(a), 0], [0, 0, 1]), move = p => mat.basis([1, 0, 0], [0, 1, 0], [0, 0, 1], p);
const column = mat.basis([1, 0, 0], [0, Math.cos(G.tilt), -Math.sin(G.tilt)], [0, Math.sin(G.tilt), Math.cos(G.tilt)], G.wheel), W0 = .05, W1 = 1.78, WT = 1.15;
const wipeAngle = t => t > WT ? W0 : W0 + (W1 - W0) * (.5 - .5 * Math.cos(t / WT * TAU));
function pose(st) {
  const wm = mat.mul(column, rotZ(-st.wheel)), out = { wheel: wm, hands: [], sleeves: [], blades: [], charm: null };
  for (const s of [1, -1]) {
    const p = G.grip, n = [s * Math.cos(p), Math.sin(p), 0], t = [-s * Math.sin(p), Math.cos(p), 0]; let m = mat.mul(wm, mat.basis(n, t, [0, 0, 1], v3.mul(n, G.rim)));
    const go = Math.max(st.hand, st.stick || 0); if (s > 0 && go > .001) { // правая рука уходит на ручник или рычаг коробки по дуге
      const e = smooth(0, 1, go), T = mat.basis([.80, .52, .30], [0, .5, -.866], [-.60, .693, .40], st.hand > (st.stick || 0) ? [.352, -.475 + .035 * st.pull, -.235 + .02 * st.pull] : [.345, -.385, -.320]); m = m.map((v, i) => v + (T[i] - v) * e); m[13] += Math.sin(e * Math.PI) * .05; for (const c of [0, 4, 8]) { const l = Math.hypot(m[c], m[c + 1], m[c + 2]) || 1; m[c] /= l; m[c + 1] /= l; m[c + 2] /= l; }
    }
    const w = G.wrist, W = [0, 1, 2].map(i => m[i] * w[0] + m[4 + i] * w[1] + m[8 + i] * w[2] + m[12 + i]), E = s < 0 ? [-.285, -.52, -.13] : [.300, -.53, -.13], d = v3.sub(E, W), l = v3.len(d), Z = v3.mul(d, 1 / l), X = v3.norm(v3.cross([0, 1, 0], Z)), Y = v3.cross(Z, X); out.hands.push(m); out.sleeves.push({ m: mat.basis(X, Y, v3.mul(Z, l / G.sleeve), W), n: [...X, ...Y, ...v3.mul(Z, G.sleeve / l)] });
  }
  const { P, S, N } = G.WS, O = v3.mul(N, -1), a = wipeAngle(st.wipe[0] * st.wipe[1]); for (const px of G.wiper.x) { const dir = [-Math.cos(a), S[1] * Math.sin(a), S[2] * Math.sin(a)], X = v3.cross(dir, O); out.blades.push(mat.basis(X, dir, O, [px + O[0] * .003, P[1] + S[1] * G.wiper.v + O[1] * .003, P[2] + S[2] * G.wiper.v + O[2] * .003])); }
  out.vol = mat.mul(G.vol, rotZ(-(st.vol || 0))); out.knobs = G.knobs.map((k, i) => mat.mul(k, rotZ(-(st.knobs ? st.knobs[i] : 0))));
  out.charm = mat.mul(mat.mul(move(G.charm), mat.mul(rotX(st.charm.b), rotZ(st.charm.a))), rotY(st.charm.tw + .12)); return out;
}

/* Проёмы стёкол: те же формулы, что в модели. По ним видно, какой фонарь светит внутрь */
const sm = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * .25; };
const aperture = (u, v) => sm(sm((Math.abs(u) - (.735 - .1523 * v)) * .989, v - (.560 + .034 * (1 - (u / .64) ** 2)), .13), .012 - v, .06);
const PROBES = [[0, -.15, -.62], [.36, -.15, -.68], [.85, -.18, -.62], [0, -.27, -.52], [-.38, -.24, -.45], [.36, -.33, -.58], [-.12, -.42, -.32]];
function through(L, p) {
  const d = v3.sub(L, p), { P, S, N } = G.WS, t = v3.dot(N, v3.sub(P, p)) / (v3.dot(N, d) || 1e-6); if (t > 0 && t < 1) { const h = v3.add(p, v3.mul(d, t)); if (aperture(h[0] - .36, v3.dot(v3.sub(h, P), S)) < 0) return 1; }
  for (const x of [-.41, 1.13]) { const q = (x - p[0]) / (d[0] || 1e-6); if (q > 0 && q < 1) { const y = p[1] + d[1] * q, z = p[2] + d[2] * q; if (y > -.19 && y < .2 && z > -.80 + Math.max(0, y + .19) * .9 && z < .34) return 1; } }
  const q = (1.35 - p[2]) / (d[2] || 1e-6); if (q > 0 && q < 1) { const y = p[1] + d[1] * q, x = p[0] + d[0] * q; if (y > -.12 && y < .24 && x > -.25 && x < .95) return .35; } return 0;
}
const enters = L => PROBES.reduce((s, p) => s + through(L, p), 0) / PROBES.length; // доля точек салона, куда свет из L попадает через стекло
ND.cabin = { decode, blockerMesh, detail, dials, clusters, lamps, sheet, Screen, Charm, pose, enters, hit, TARGETS, geo: G, panels: M.panels };
})();
