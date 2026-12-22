'use strict';
// Процедурная дорога. Чистая логика без WebGL и DOM: одинаковый seed всегда даёт одинаковую трассу.
// Оси: x вправо, y вверх, вперёд при h=0 это −z. Курс h растёт при повороте направо.
(() => {
const ND = globalThis.ND, { rng, clamp, lerp, smooth, vnoise, noiseAt } = ND;
const DS = 2, CHUNK = 40, CHUNK_M = DS * CHUNK;
const ORDER = ['district', 'tunnel', 'bridge', 'port', 'tunnel'];
const ZONE = { district: { name: 'Неоновый квартал', len: [8, 12] }, tunnel: { name: 'Тоннель', len: [4, 6] }, bridge: { name: 'Вантовый мост', len: [7, 10] }, port: { name: 'Грузовой порт', len: [8, 11] } };

class Road {
  constructor(seed = 1, opts = {}) { this.setup(seed, opts); this.ensure(400); }
  setup(seed, { sprint = 0 }) {
    this.kind = 'city'; this.seed = seed; this.sprint = sprint; this.rand = rng(seed); this.hw = 5.6; this.wall = 6.1;
    this.x = [0]; this.y = [0]; this.z = [0]; this.h = [0]; this.k = [0]; this.g = [0];
    this.zones = []; this.segs = [{ len: 130, k0: 0, k1: 0 }]; this.segPos = 0; this.grade = 0; this.gradeTo = 0; this.planH = 0; this.lastSign = 1;
  }
  zoneAt(s) {
    while (!this.zones.length || this.zones[this.zones.length - 1].end <= s) {
      const n = this.zones.length, type = ORDER[n % ORDER.length], z = ZONE[type], start = n ? this.zones[n - 1].end : 0;
      const len = this.sprint ? { district: 10, tunnel: 5, bridge: 8, port: 9 }[type] : Math.round(lerp(z.len[0], z.len[1], rng(this.seed * 31 + n * 7919)()));
      this.zones.push({ type, name: z.name, start, end: start + len * CHUNK_M, n });
    }
    let i = this.zones.length - 1; while (this.zones[i].start > s) i--;
    return this.zones[i];
  }
  plan() { // добавляет прямую и поворот, учитывая характер зоны
    const R = this.rand, s = (this.x.length - 1) * DS, type = this.zoneAt(s + 60).type, hard = this.sprint ? .55 : clamp(s / 9000, 0, 1);
    const corner = (radius, angle, sign) => {
      angle = Math.max(.12, Math.min(angle, 1.05 - sign * this.planH)); // общий курс не уходит назад, дорога не пересекает себя
      const k = sign / radius; let ramp = Math.min(clamp(radius * .32, 9, 34), angle * radius * .48); const hold = Math.max(0, angle * radius - ramp);
      this.segs.push({ len: ramp, k0: 0, k1: k }, { len: hold, k0: k, k1: k }, { len: ramp, k0: k, k1: 0 }); this.planH += angle * sign; this.lastSign = sign;
    };
    const pick = angle => { let sign = R() < .62 ? -this.lastSign : this.lastSign; if (Math.abs(this.planH + angle * sign) > .98) sign = -Math.sign(this.planH) || 1; return sign; };
    const straight = (a, b) => this.segs.push({ len: lerp(a, b, R()) * lerp(1, .72, hard), k0: 0, k1: 0 });
    if (type === 'tunnel') { straight(40, 110); const a = lerp(.25, .7, R()); corner(lerp(95, 180, R()), a, pick(a)); }
    else if (type === 'bridge') { straight(60, 150); const a = lerp(.3, .8, R()); corner(lerp(120, 230, R()), a, pick(a)); }
    else {
      const port = type === 'port', q = R(); straight(port ? 30 : 45, port ? 95 : 140);
      if (q < .30 + hard * .22) { const a = lerp(.95, 1.5, R()); corner(lerp(27, 42, R()) * lerp(1.12, .95, hard), a, pick(a)); }
      else if (q < .72) { const a = lerp(.5, 1.05, R()); corner(lerp(50, 95, R()), a, pick(a)); }
      else { const a = lerp(.45, .75, R()), sg = pick(a), r = lerp(44, 72, R()); corner(r, a, sg); this.segs.push({ len: lerp(6, 22, R()), k0: 0, k1: 0 }); corner(r * lerp(.9, 1.2, R()), a * lerp(.85, 1.1, R()), -sg); }
    }
    this.gradeTo = type === 'tunnel' ? lerp(-.035, .02, R()) : lerp(-.04, .042, R());
  }
  ensure(n) {
    while (this.x.length <= n) {
      let sg = this.segs[0];
      while (!sg || this.segPos >= sg.len) { if (sg) { this.segPos -= sg.len; this.segs.shift(); } if (this.segs.length < 2) this.plan(); sg = this.segs[0]; }
      const i = this.x.length - 1, k = this.sprint && i * DS >= this.sprint - 10 ? 0 : lerp(sg.k0, sg.k1, sg.len ? this.segPos / sg.len : 1); this.segPos += DS;
      const h = this.h[i] + k * DS, hm = (h + this.h[i]) / 2; this.grade += clamp(this.gradeTo - this.grade, -.0011, .0011);
      this.x.push(this.x[i] + Math.sin(hm) * DS); this.z.push(this.z[i] - Math.cos(hm) * DS); this.y.push(this.y[i] + this.grade * DS); this.h.push(h); this.k.push(k); this.g.push(this.grade);
    }
  }
  at(s) {
    s = Math.max(0, s); const f = s / DS, i = Math.floor(f), t = f - i; this.ensure(i + 2);
    const L = a => a[i] + (a[i + 1] - a[i]) * t;
    return { s, x: L(this.x), y: L(this.y), z: L(this.z), h: L(this.h), k: L(this.k), g: L(this.g) };
  }
  // Ближайшая точка оси дороги; hint ускоряет поиск и не даёт перескочить на соседний виток
  locate(x, z, hint = 0) {
    let best = 1e18, bi = 0, bt = 0; const a = Math.max(0, hint - 10), b = hint + 16; this.ensure(b + 2);
    for (let i = a; i < b; i++) {
      const dx = this.x[i + 1] - this.x[i], dz = this.z[i + 1] - this.z[i], t = clamp(((x - this.x[i]) * dx + (z - this.z[i]) * dz) / (dx * dx + dz * dz), 0, 1);
      const ex = x - this.x[i] - dx * t, ez = z - this.z[i] - dz * t, d = ex * ex + ez * ez; if (d < best) { best = d; bi = i; bt = t; }
    }
    const c = this.at((bi + bt) * DS); c.i = bi; c.d = (x - c.x) * Math.cos(c.h) + (z - c.z) * Math.sin(c.h); return c;
  }
  // Подсказка о следующем повороте: сторона, расстояние, рекомендованная скорость
  note(s, range = 260) {
    let i = Math.floor(s / DS) + 2; const end = i + range / DS; this.ensure(Math.ceil(end) + 60);
    const lim = 1 / 210; while (i < end && Math.abs(this.k[i]) < lim) i++;
    if (i >= end) return null;
    const sign = Math.sign(this.k[i]), start = i; let peak = 0, ang = 0; while (Math.sign(this.k[i]) === sign && Math.abs(this.k[i]) >= lim * .8 && i < this.k.length - 1) { peak = Math.max(peak, Math.abs(this.k[i])); ang += Math.abs(this.k[i]) * DS; i++; }
    return { sign, dist: Math.max(0, start * DS - s), radius: 1 / peak, angle: ang, speed: Math.sqrt(8.2 / peak) };
  }
  /* Поверхность под колёсами. Физика, картинка и звук берут одни и те же данные */
  width() { return this.hw; }
  rail() { return this.wall; } // жёсткая стена, м от оси; q — сторона
  ground(s, d) { // высота над осью: мелкие неровности и стыки моста
    const z = this.zoneAt(s).type, r = z === 'tunnel' ? .4 : z === 'port' ? 1.5 : 1; let y = ((vnoise(s * .31, d * .5) - .5) * .012 + (vnoise(s * 1.1 + 40, d * 1.3) - .5) * .005) * r;
    if (z === 'bridge') { const j = Math.abs((s + 20) % 40 - 20); if (j < .5) y += .011 * (.5 + .5 * Math.cos(j * Math.PI * 2)); } return y;
  }
  // mu: сцепление; loose: 0 твёрдая дорога, 1 рыхлая; drag: сопротивление, доля веса; kind: для звука и брызг
  grip(s, d, o = {}) {
    const z = this.zoneAt(s), dry = z.type === 'tunnel' ? smooth(0, 60, s - z.start) * smooth(0, 40, z.end - s) : 0, q = s % 1920, a = Math.abs(d), rut = Math.exp(-(((Math.abs(((d / 3.7 + .5) % 1 + 1) % 1 - .5) * 3.7 - .8) * 2.2) ** 2));
    const pud = smooth(.535, .625, noiseAt(d * .015625, q * .015625, 0) * .62 + noiseAt(d * .140625, q * .140625, 1) * .30 + rut * .09 + smooth(4.6, 6, a) * .13) * (1 - dry); // та же формула, что рисует лужи
    o.mu = lerp(lerp(.92, 1.06, dry), .58, pud); o.loose = .06 + .10 * pud; o.drag = .022 * pud; o.kind = pud > .5 ? 'puddle' : dry > .5 ? 'dry' : 'wet'; return o;
  }
  solids() { return []; } // стволы и столбы у дороги: [{x, z, r}]
  minDist(x, z, i0, span = 90) { // расстояние от точки до ближайшего участка дороги
    let m = 1e9; const a = Math.max(0, i0 - span), b = i0 + span; this.ensure(b + 1);
    for (let i = a; i <= b; i++) { const d = (x - this.x[i]) ** 2 + (z - this.z[i]) ** 2; if (d < m) m = d; } return Math.sqrt(m);
  }
}
Object.assign(ND, { Road, DS, CHUNK, CHUNK_M });
})();
