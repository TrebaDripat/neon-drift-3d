'use strict';
// Снежные трассы: лес, посёлок, озеро, перевал. Чистая логика без WebGL: ось дороги, рельеф, сцепление, деревья.
// Физика, картинка и штурман берут данные отсюда, поэтому лёд под колёсами и лёд на экране всегда в одном месте.
(() => {
const ND = globalThis.ND, { rng, clamp, lerp, smooth, vnoise, hash2, Road, DS, CHUNK, CHUNK_M } = ND;
const SNOW = {
  forest: { name: 'Северный лес', w: 3.6, bank: 1, hill: 1, grove: 1, grade: .050 },
  village: { name: 'Посёлок', w: 4.1, bank: .75, hill: .25, grove: .30, grade: .020 },
  lake: { name: 'Ледовая переправа', w: 6.4, bank: .30, hill: 0, grove: 0, grade: 0 },
  pass: { name: 'Перевал', w: 3.9, bank: 1.1, hill: 1.7, grove: .55, grade: .085 }
};
const LOOP = ['forest', 'village', 'forest', 'lake', 'forest', 'pass'];

class Stage extends Road {
  // zones: [[тип, метры], …] для допа с финишем; без них дорога бесконечная. ice: сколько голого льда, 0..1
  setup(seed, { zones = null, time = 'night', ice = .25, hard = .5 }) {
    this.kind = 'snow'; this.seed = seed; this.rand = rng(seed); this.time = time; this.ice = ice; this.hard = hard; this.plan0 = zones; this.length = zones ? zones.reduce((a, z) => a + z[1], 0) : 0; this.sprint = 0; this.hw = 3.6; this.wall = 60;
    this.x = [0]; this.y = [0]; this.z = [0]; this.h = [0]; this.k = [0]; this.g = [0]; this.w = [SNOW[zones ? zones[0][0] : 'forest'].w];
    this.zones = []; this.segs = [{ len: 70, k0: 0, k1: 0 }]; this.segPos = 0; this.grade = 0; this.gradeTo = 0; this.lastSign = 1; this.crests = []; this.woods = new Map(); this.down = new Set(); this.nodes = new Map(); this.base = 0;
  }
  zoneAt(s) {
    while (!this.zones.length || this.zones[this.zones.length - 1].end <= s) {
      const n = this.zones.length, start = n ? this.zones[n - 1].end : 0, q = this.plan0?.[n], R = rng(this.seed * 31 + n * 7919), type = q ? q[0] : this.plan0 ? 'forest' : LOOP[n % LOOP.length];
      this.zones.push({ type, name: SNOW[type].name, start, end: start + (q ? q[1] : this.plan0 ? 1e6 : { forest: lerp(700, 1100, R()), village: lerp(320, 480, R()), lake: lerp(420, 640, R()), pass: lerp(700, 1000, R()) }[type]), n });
    }
    let i = this.zones.length - 1; while (i && this.zones[i].start > s) i--; return this.zones[i];
  }
  /* Следующий кусок трассы. Поворот сначала пробуется «на бумаге»: дорога не должна задеть саму себя */
  plan() {
    const R = this.rand, i0 = this.x.length - 1, s = i0 * DS, zn = this.zoneAt(s + 40), type = zn.type, Z = SNOW[type], hard = this.hard; let L = [];
    const line = (a, b) => ({ len: lerp(a, b, R()), k0: 0, k1: 0 }), pick = a => { let g = R() < .66 ? -this.lastSign : this.lastSign; if (Math.abs(this.h[i0] + g * a) > 1.95) g = -Math.sign(this.h[i0]) || 1; return g; };
    const corner = (r, a, g, late = 0) => { const k = g / r, ramp = Math.min(clamp(r * .30, 6, 30), a * r * .45), hold = Math.max(0, a * r - ramp), k2 = k * (1 + late); this.lastSign = g; return [{ len: ramp, k0: 0, k1: k }, { len: hold / (1 + late * .5), k0: k, k1: k2 }, { len: ramp * (1 - late * .3), k0: k2, k1: 0 }]; };
    const make = () => {
      const q = R(), o = [];
      if (type === 'lake') { o.push(line(60, 130)); const a = lerp(.25, .75, R()); o.push(...corner(lerp(90, 210, R()), a, pick(a))); return o; }
      if (type === 'village') { o.push(line(30, 80)); const a = lerp(.35, 1.0, R()); o.push(...corner(lerp(34, 80, R()), a, pick(a))); return o; }
      const tight = type === 'pass' ? .34 : .10 + hard * .10, mid = type === 'pass' ? .72 : .56;
      o.push(line(type === 'pass' ? 14 : 18, type === 'pass' ? 60 : 92));
      if (q < tight) { const a = lerp(1.7, 2.75, R()), g = pick(a); o.push(...corner(lerp(13.5, 21, R()), Math.min(a, 1.95 + Math.abs(this.h[i0])), g)); }
      else if (q < mid) { const a = lerp(.65, 1.45, R()); o.push(...corner(lerp(27, 58, R()), a, pick(a), R() < .30 ? lerp(.25, .55, R()) : 0)); }
      else if (q < mid + .17) { const a = lerp(.45, .9, R()), g = pick(a), r = lerp(30, 62, R()); o.push(...corner(r, a, g), line(2, 16), ...corner(r * lerp(.85, 1.2, R()), a * lerp(.9, 1.2, R()), -g)); }
      else { const a = lerp(.25, .70, R()); o.push(...corner(lerp(75, 190, R()), a, pick(a))); }
      return o;
    };
    for (let n = 0; n < 24; n++) { L = make(); if (this.fits(L, n > 12 ? 30 : 38)) break; if (n > 14) L = [line(30, 60), ...corner(lerp(50, 90, R()), .5, -Math.sign(this.h[i0]) || 1)]; }
    this.segs.push(...L);
    // Трамплины и гребни: только на прямых, где есть место приземлиться
    const p = L[0].len; if (s > 160 && type !== 'lake' && p > 46 && R() < .55) { const jump = R() < .35 && p > 62, len = jump ? lerp(25, 29, R()) : lerp(28, 42, R()), h = jump ? lerp(.80, 1.05, R()) : lerp(.40, .75, R()), a = s + p * .46; if (![a - len / 2, a + len / 2].some(q => this.zoneAt(q).type === 'lake')) this.crests.push({ s: a, h, len, jump }); }
    this.gradeTo = lerp(-Z.grade, Z.grade, R());
  }
  fits(L, gap) { // место для будущего куска: расстояние до уже построенной дороги
    let i = this.x.length - 1, x = this.x[i], z = this.z[i], h = this.h[i], far = 0, first = i; const from = Math.max(0, i - 700);
    for (const q of [...L, { len: 26, k0: 0, k1: 0 }]) for (let p = 0; p < q.len; p += DS * 2) { h += lerp(q.k0, q.k1, p / q.len) * DS * 2; x += Math.sin(h) * DS * 2; z -= Math.cos(h) * DS * 2; far += DS * 2; if (Math.abs(h) > 2.05) return false; if (far < 16) continue; const to = first - Math.max(0, Math.ceil((44 - far) / DS)); for (let j = from; j < to; j += 3) if ((this.x[j] - x) ** 2 + (this.z[j] - z) ** 2 < gap * gap) return false; }
    return true;
  }
  ensure(n) {
    while (this.x.length <= n) {
      let sg = this.segs[0]; while (!sg || this.segPos >= sg.len) { if (sg) { this.segPos -= sg.len; this.segs.shift(); } if (!this.segs.length) this.plan(); sg = this.segs[0]; }
      const i = this.x.length - 1, s = (i + 1) * DS, k = lerp(sg.k0, sg.k1, sg.len ? this.segPos / sg.len : 1), Z = SNOW[this.zoneAt(s).type]; this.segPos += DS;
      const h = this.h[i] + k * DS, hm = (h + this.h[i]) / 2, lake = this.zoneAt(s + 60).type === 'lake' || this.zoneAt(Math.max(0, s - 20)).type === 'lake'; this.grade += clamp((lake ? 0 : this.gradeTo) - this.grade, lake ? -.0050 : -.0026, lake ? .0050 : .0026); this.base += this.grade * DS;
      let y = this.base, g = this.grade; for (let j = this.crests.length - 1; j >= 0 && j > this.crests.length - 4; j--) { const c = this.crests[j], e = (s - c.s) / c.len; if (Math.abs(e) < .5) { y += c.h * (.5 + .5 * Math.cos(e * Math.PI * 2)); g -= c.h * Math.PI / c.len * Math.sin(e * Math.PI * 2); } }
      const want = Z.w + 1.1 * smooth(1 / 30, 1 / 15, Math.abs(k)) + .25 * (vnoise(s * .02, this.seed) - .5); this.w.push(this.w[i] + clamp(want - this.w[i], -.10, .16));
      this.x.push(this.x[i] + Math.sin(hm) * DS); this.z.push(this.z[i] - Math.cos(hm) * DS); this.y.push(y); this.h.push(h); this.k.push(k); this.g.push(g);
    }
  }
  at(s) { // высота по кубической кривой: колёса не чувствуют стыков между точками
    s = Math.max(0, s); const f = s / DS, i = Math.floor(f), t = f - i; this.ensure(i + 2); const L = a => a[i] + (a[i + 1] - a[i]) * t, a = this.y[i], b = this.y[i + 1], m = this.g[i] * DS, n = this.g[i + 1] * DS, t2 = t * t, t3 = t2 * t;
    return { s, x: L(this.x), y: a * (2 * t3 - 3 * t2 + 1) + m * (t3 - 2 * t2 + t) + b * (3 * t2 - 2 * t3) + n * (t3 - t2), z: L(this.z), h: L(this.h), k: L(this.k), g: L(this.g), w: L(this.w) };
  }
  num(a, s) { const f = Math.max(0, s) / DS, i = Math.floor(f); this.ensure(i + 2); return a[i] + (a[i + 1] - a[i]) * (f - i); }
  width(s) { return this.num(this.w, s); }
  rail() { return 60; }

  /* ── Поверхность ── */
  mix(s, f) { // значение f(тип зоны), сглаженное у границы зон
    const z = this.zoneAt(s), e = 25; let o = null, t = 0; if (z.end - s < e) { o = this.zoneAt(z.end + 1); t = .5 + (s - z.end) / (2 * e); } else if (z.start > 0 && s - z.start < e) { o = this.zoneAt(z.start - 1); t = .5 - (s - z.start) / (2 * e); } return o ? lerp(f(z.type), f(o.type), t * t * (3 - 2 * t)) : f(z.type);
  }
  bankAt(s, q) { return this.mix(s, t => SNOW[t].bank) * lerp(.45, .98, vnoise(s * .021 + 9, q * 37 + this.seed)) * (.85 + .3 * vnoise(s * .16, q * 11 + 5)); }
  slopeAt(s, q) { const n = lerp(-.30, .40, vnoise(s * .0085 + q * 31, this.seed)), p = lerp(-.55, .95, smooth(-.12, .12, q * (vnoise(s * .0021 + 77, this.seed) - .5))); return this.mix(s, t => t === 'pass' ? p : SNOW[t].hill * n); }
  // Высота над осью дороги. До 5,8 м за бровкой точный профиль, дальше узлы той же сетки 5 м, что на экране: что видно, по тому и едем
  ground(s, d) {
    const y = this.profile(s, d), e = Math.abs(d) - this.width(s); if (e < 5.8) return y; const f = this.at(s), x = (f.x + Math.cos(f.h) * d) / 5, z = (f.z + Math.sin(f.h) * d) / 5, a = Math.floor(x), b = Math.floor(z), u = x - a, v = z - b, n = (p, q) => this.node(p, q, Math.round(s / DS)).v, B = n(a + 1, b), Q = n(a, b + 1), A = u + v < 1 ? n(a, b) : n(a + 1, b + 1), g = u + v < 1 ? A + (B - A) * u + (Q - A) * v : A + (Q - A) * (1 - u) + (B - A) * (1 - v); return lerp(y, g - f.y, smooth(5.8, 6.8, e));
  }
  // Узел сетки дальней земли: у дороги профиль, дальше плавный переход между витками и холмы. i: номер точки дороги неподалёку. v: та же высота, но под лентой опущена, чтобы сетка не вылезала
  node(ix, iz, i) {
    const key = ix * 1e6 + iz; let t = this.nodes.get(key); if (t) return t; const x = ix * 5, z = iz * 5, X = this.x, Z = this.z, Y = this.y; let m = 1e18, k = i; this.ensure(i + 700); for (let j = Math.max(0, i - 340); j <= i + 340; j += 2) { const q = (x - X[j]) ** 2 + (z - Z[j]) ** 2; if (q < m) { m = q; k = j; } }
    const l = super.locate(x, z, k), f = Math.abs(l.d), e = f - l.w, c = l.i - l.i % 2; let sw = 0, sy = 0; for (let j = Math.max(0, c - 340); j <= c + 340; j += 2) { const w = 1 / ((x - X[j]) ** 2 + (z - Z[j]) ** 2 + 30) ** 2; sw += w; sy += Y[j] * w; }
    const y = lerp(l.y, sy / sw, smooth(7, 18, f)) + this.profile(l.s, l.d) + (vnoise(x * .011 + 3, z * .011) - .5) * 15 * smooth(22, 80, f) * this.mix(l.s, t => t === 'lake' ? 0 : t === 'village' ? .3 : 1);
    t = { y, v: y - .45 * (1 - smooth(4.4, 5.9, e)) - 1.3 * Math.abs(this.slopeAt(l.s, l.d < 0 ? -1 : 1)) * (1 - smooth(2.6, 5.2, e)), s: l.s, d: l.d, e }; if (this.nodes.size > 40000) this.nodes.clear(); this.nodes.set(key, t); return t;
  }
  locate(x, z, hint = 0) { // далеко от оси ближе может быть другой виток, а окно поиска цепляет только его край
    const c = super.locate(x, z, hint), D = (x - c.x) ** 2 + (z - c.z) ** 2; if (D < 144) return c; let m = D - 1, k = -1; const b = c.i + 340; this.ensure(b + 18); for (let j = Math.max(0, c.i - 340); j <= b; j += 2) { const q = (x - this.x[j]) ** 2 + (z - this.z[j]) ** 2; if (q < m) { m = q; k = j; } } return k < 0 ? c : super.locate(x, z, k);
  }
  profile(s, d) { // вираж, колеи, снежный вал, склон
    const q = d < 0 ? -1 : 1, a = Math.abs(d), w = this.width(s), e = a - w, k = this.num(this.k, s), in1 = Math.min(a, w + .4) * q; let y = -in1 * clamp(k * 2.4, -.055, .055);
    if (e < .4) { const r = (a - .84) / .27, m = a / .30; y += -.034 * Math.exp(-r * r) + .012 * Math.exp(-m * m); }
    y += (vnoise(s * .23, d * .42 + 3) - .5) * .036 + (vnoise(s * .95 + 60, d * .9) - .5) * .013;
    if (e > -.5) {
      const hb = this.bankAt(s, q), up = smooth(-.20, 1.25, e), lump = (vnoise(s * .75 + q * 9, a * .9) - .5) * .30 + (vnoise(s * 2.1, a * 2.1 + q * 7) - .5) * .11; y += hb * (up - .52 * smooth(1.5, 4.4, e)) + lump * up * Math.min(1, hb * 1.4);
      const out = e - 2.0; if (out > 0) y += this.slopeAt(s, q) * (out < 3 ? out * out / 6 : out - 1.5) * (out < 26 ? 1 : 26 / out);
    }
    return y;
  }
  iceAt(s, d) { const a = Math.abs(d), n = vnoise(s * .045 + 31, d * .16 + this.seed) * .72 + vnoise(s * .21, d * .55) * .28; return smooth(.0, .16, n - this.mix(s, t => t === 'lake' ? .36 : lerp(.86, .56, this.ice)) + .05 * Math.exp(-(((a - .84) / .35) ** 2))); }
  // Открытый лёд озера за бровкой, 0..1. Дальше 14–26 м от дороги его снова закрывает снег: он и останавливает машину
  open(s, d, x, z) {
    const e = Math.abs(d) - this.width(s), k = e > -.3 && e < 26 ? this.mix(s, t => t === 'lake' ? 1 : 0) : 0; if (k <= 0) return 0; if (x === undefined) { const f = this.at(s); x = f.x + Math.cos(f.h) * d; z = f.z + Math.sin(f.h) * d; }
    return k * (1 - smooth(14, 26, e)) * smooth(.30, .58, vnoise(x * .045, z * .045) * .7 + vnoise(x * .17, z * .17) * .3);
  }
  grip(s, d, o = {}) {
    const a = Math.abs(d), e = a - this.width(s), rut = Math.exp(-(((a - .84) / .33) ** 2)), bare = this.open(s, d), ice = Math.max(e < .2 ? this.iceAt(s, d) : 0, bare), deep = smooth(-.55, .85, e) * (1 - bare);
    o.mu = lerp(lerp(lerp(.60, .56, rut), .30, ice), .46, deep); o.loose = lerp(lerp(lerp(.70, .45, rut), .08, ice), 1, deep); o.drag = lerp(.012 * (1 - ice), .30, deep) + .30 * smooth(.9, 2.4, e) * (1 - bare); o.kind = deep > .5 ? 'powder' : ice > .5 ? 'ice' : 'snow'; return o;
  }

  /* ── Лес ── Деревья известны заранее: их видит и картинка, и физика */
  grove(c) {
    let o = this.woods.get(c); if (o) return o; o = []; const s0 = c * CHUNK_M, R = rng(this.seed * 613 + c * 97 + 11); this.ensure((c + 3) * CHUNK); if (this.woods.size > 40) this.woods.delete(this.woods.keys().next().value);
    for (const q of [-1, 1]) for (let row = 0, e = 2.5; e < 62; row++, e += 2.7 + row * .55) for (let s = s0 + R() * 3; s < s0 + CHUNK_M; s += lerp(3.0, 5.6, R()) + row * .22) {
      const r = R(), t = clamp(s + (R() - .5) * 2.2, s0, s0 + CHUNK_M - .01), Z = SNOW[this.zoneAt(t).type], ee = e + (R() - .5) * 2.0, k1 = R(), k2 = R(), k3 = R(), k4 = R(), thin = smooth(.30, .62, vnoise(t * .013 + q * 50, ee * .03 + this.seed)); if (Z.grove <= 0 || r > Z.grove * (.42 + .56 * thin) || ee < 2.2) continue;
      if (Z === SNOW.village && ee < 24) continue; const d = q * (this.width(t) + ee), f = this.at(t), x = f.x + Math.cos(f.h) * d, z = f.z + Math.sin(f.h) * d; if (ee > 6 && this.minDist(x, z, Math.floor(t / DS), 320) < Math.abs(d) - 1.5) continue; if (ee <= 6 && Math.abs(f.k) > 1 / 40 && this.minDist(x, z, Math.floor(t / DS), 40) < f.w + 2.0) continue;
      const young = k1 < (row < 2 ? .30 : .16), pine = !young && k2 < .22, H = young ? lerp(1.6, row < 3 ? 2.7 : 4.6, k3) : pine ? lerp(13, 21, k3) : lerp(9, 19, k3); o.push({ s: t, d, x, z, H, r: young ? .035 + H * .012 : lerp(.13, .26, k3), kind: young ? 2 : pine ? 1 : 0, yaw: k4 * 6.283, lean: (k2 - .5) * .07, v: Math.floor(k1 * 1000) % 3 });
    }
    this.woods.set(c, o); return o;
  }
  // Щиты со стрелками на внешней стороне крутых поворотов. Лёгкие: машина их сбивает, down помнит сбитые
  signs(c) { const o = [], s0 = c * CHUNK_M; for (let s = Math.ceil(s0 / 7) * 7; s < s0 + CHUNK_M; s += 7) { const k = this.num(this.k, s), d = -Math.sign(k) * (this.width(s) + 1.75), f = this.at(s); if (Math.abs(k) >= 1 / 44 && !this.down.has(s)) o.push({ s, k, d, x: f.x + Math.cos(f.h) * d, z: f.z + Math.sin(f.h) * d }); } return o; }
  // Твёрдое у дороги, кроме деревьев. Картинка ставит предметы по этому же списку, поэтому сквозь них не проехать
  posts(c) {
    const s0 = c * CHUNK_M, s1 = s0 + CHUNK_M, o = [], vil = s => s >= 0 && this.zoneAt(s).type === 'village', put = (kind, s, d, r, more) => o.push({ kind, s, d, r, ...more });
    for (let s = Math.ceil(s0 / 36) * 36; s < s1; s += 36) { const n = Math.round(s / 36), z = this.zoneAt(s).type, h = hash2(n, this.seed); if (s < 20) continue; if (z === 'village') put('lamp', s, (n % 2 ? 1 : -1) * (this.width(s) + 1.7), .10, { cold: n % 3 === 0, I: 300, h: 6.6 }); else if (z === 'forest' ? h < .20 : z === 'pass' ? h < .14 : false) put('lamp', s, (h * 100 % 1 < .5 ? 1 : -1) * (this.width(s) + 1.7), .10, { cold: h * 1000 % 1 >= .55, I: 330, h: 7.2 }); }
    for (let s = Math.ceil(s0 / 40) * 40; s < s1; s += 40) if (vil(s) && (vil(s + 40) || vil(s - 40))) put('pole', s, this.width(s) + 3.4, .12, { next: vil(s + 40) });
    for (let s = Math.ceil(s0 / 27) * 27; s < s1; s += 27) if (vil(s - 14) && vil(s + 14)) for (const q of [-1, 1]) if (hash2(s, this.seed + q) >= .16 && hash2(s + 5, this.seed + q * 3) < .45 && !(q > 0 && Math.abs((s + 28) % 40 - 20) < 3)) put('car', s + 8, q * (this.width(s) + 2.9), .34, { big: hash2(s + 7, this.seed + q * 3) >= .8, yaw: (hash2(s + 9, this.seed + q * 3) < .5 ? Math.PI : 0) + (hash2(s + 11, this.seed + q * 3) - .5) * .16 });
    for (let s = Math.ceil(s0 / 27) * 27; s < s1; s += 27) if (vil(s - 14) && vil(s + 14)) for (const q of [-1, 1]) { const h = n => hash2(s + n, this.seed + q * 5), u = s + (h(2) - .5) * 5, d = q * (this.width(s) + lerp(10, 14, h(1))), f = this.at(u); if (hash2(s, this.seed + q) >= .16 && this.minDist(f.x + Math.cos(f.h) * d, f.z + Math.sin(f.h) * d, Math.floor(s / DS), 120) > this.width(s) + 7) put('house', u, d, .34, { yaw: (h(3) < .35 ? 0 : Math.PI / 2) + (h(4) - .5) * .16, len: lerp(7, 10.5, h(5)), w: lerp(5.4, 7, h(6)) }); }
    if (this.finish) for (const s of [26, this.finish]) if (s >= s0 && s < s1) for (const q of [-1, 1]) put('arch', s, q * (this.width(s) + 1.5), .42);
    return o;
  }
  solids(c) {
    const o = this.grove(c).filter(t => t.kind !== 2).map(t => ({ x: t.x, z: t.z, r: t.r + .04, kind: 'tree' })), add = (x, z, r) => o.push({ x, z, r, kind: 'post' });
    for (const p of this.posts(c)) { const f = this.at(p.s), x = f.x + Math.cos(f.h) * p.d, z = f.z + Math.sin(f.h) * p.d; const a = f.h + (p.yaw || 0), S = Math.sin(a), C = Math.cos(a), L = p.big ? 2.5 : 1.85;
      if (p.kind === 'house') { const A = p.len / 2 - p.r, B = p.w / 2 - p.r; for (let i = 0; i <= 20; i++) { const t = i / 10 - 1; for (const q of [-1, 1]) { add(x + C * A * t - S * B * q, z + S * A * t + C * B * q, p.r); add(x + C * A * q - S * B * t, z + S * A * q + C * B * t, p.r); } } }
      else if (p.kind === 'car') for (let u = -L; u <= L + .01; u += L / 8) for (const v of [-.5, .5]) add(x + S * u + C * v, z - C * u + S * v, p.r); else add(x, z, p.r); } // круги почти вплотную: в просветах между ними машина цеплялась углом
    return o;
  }

  /* Подсказка о повороте: крутизна по-раллийному, от 1 (шпилька) до 6 (почти прямо) */
  note(s, range = 260) {
    let i = Math.floor(s / DS) + 2; const end = i + range / DS, lim = 1 / 260; this.ensure(Math.ceil(end) + 90); while (i < end && Math.abs(this.k[i]) < lim) i++; if (i >= end) return null;
    const sign = Math.sign(this.k[i]), start = i; let peak = 0, ang = 0, at = i; while (Math.sign(this.k[i]) === sign && Math.abs(this.k[i]) >= lim * .8 && i < this.k.length - 1) { if (Math.abs(this.k[i]) > peak) { peak = Math.abs(this.k[i]); at = i; } ang += Math.abs(this.k[i]) * DS; i++; }
    const radius = 1 / peak; return { sign, dist: Math.max(0, start * DS - s), radius, angle: ang, speed: Math.sqrt(5.6 * radius), level: radius < 17 && ang > 1.5 ? 1 : radius < 25 ? 2 : radius < 38 ? 3 : radius < 66 ? 4 : radius < 125 ? 5 : 6, s: start * DS, end: i * DS, peakAt: (at - start) / Math.max(1, i - start) };
  }
}
Object.assign(ND, { Stage, SNOW });
})();
