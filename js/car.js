'use strict';
// Физика машины, трафик, автопилот и подсчёт заноса. Без WebGL и DOM, шаг фиксированный.
// В плане машина это две оси; каждая делит один круг сцепления между тягой и боковой силой. Вес на колёсах считает кузов
// на четырёх пружинах по высотам под колёсами, поэтому клевок, крен, гребни и трамплины сами меняют сцепление. Режимов и переключателей нет.
(() => {
const ND = globalThis.ND, { clamp, lerp, smooth, TAU, rng, DS, CHUNK_M } = ND;
const STEP = 1 / 120, SUB = 2, G = 9.81;
const P = { // всё, чем настраивается машина
  // масса, моменты инерции, оси от центра масс, высота центра масс, полуколея, радиус колеса, полугабариты
  m: 1300, Iz: 2050, Ix: 520, Iy: 1850, lf: 1.26, lr: 1.28, h: .43, tw: .71, rw: .31, hx: .86, hz: 2.12,
  // пружины и стабилизаторы (перед, зад), амортизатор на сжатие и отбой, ход до отбойника, его жёсткость и вязкость
  kf: 22500, kr: 21000, af: 15000, ar: 8500, cb: 1900, cr: 3400, bump: .075, ks: 90000, kd: 60000,
  // шина (h твёрдая дорога, l рыхлый снег): форма кривой, где 1,5 это пик и спад, а 1 плато; жёсткость; доля тяги в общем скольжении, запаздывание в метрах, потеря от перегруза, запас зада, увод к цепкому борту, скорость, ниже которой скольжение не делим
  Ch: 1.5, Cl: 1.02, ch: 18, cl: 4.5, kx: 2.9, lag: .46, sens: .17, rear: .985, skew: .7, V0: 2.6,
  // руль: доворот за сносом и за рысканием, сколько его глушит нажатая клавиша, увод колёс при полном нажиме в долях кривой и в радианах, темп нажатия, отпускания и самих колёс, предел угла на месте, темп привыкания рук к покрытию, жёсткость шины, с которой оно считается скользким
  gb: .845, gr: .41, gh: 1, ax: 1.78, amin: .085, press: 4.6, back: 12, rate: 4.2, lock: .58, learn: 4, gk: 14,
  // мотор: момент, торможение, темп педали вниз и вверх, инерция колёс и мотора; коробка: главная пара, передачи, КПД, сцепление, время и провал тяги при переключении (автомат, ручная), тяга назад
  tq: 300, eb: 30, gu: 2.5, gd: 22, Iw: 2.4, Ie: .03, fd: 3.55, gears: [3.35, 2.18, 1.56, 1.2, .97], eff: .9, clutch: 2.1, sh: .16, cut: .36, shm: .15, cutm: .9, rear0: 3400,
  // тормоза: доля переда, сколько круга им отдаём спереди и сзади, увод в долях кривой, на котором АБС отпускает перед и зад, ручник
  bf: .62, bmf: .965, bmr: .94, absf: 4.6, absr: 1, hb: 1.3,
  // помощь: разрешённое буксование, м/с (своё, от скорости, от сноса, ширина, доля на твёрдом), гашение вращения вообще и на скорости; обратный хлыст: терпимый темп возврата, момент против него и доворот колёс навстречу на твёрдом
  tc0: .9, tc1: .15, tc2: .235, tcw: .6, tch: .5, yd0: .55, yd1: 1.7, wk: 3, wd: .7, ws: .12,
  // качение, воздух; снег: на сколько тонет колесо, сопротивление на малом ходу вперёд и по своей колее, опора, плуг кузова (на месте и от скорости), выталкивание из вала
  roll: .004, aero: .42, sink: .16, creep: .32, track: .10, soft: .38, plow: 2500, dig: 150, push: 21000,
  // удары: во сколько раз слабее крутит машину угол, смятый о стену; сколько секунд касания считаются одной аварией
  crush: 4, calm: .7
};
const L = P.lf + P.lr, X = [P.lf, P.lf, -P.lr, -P.lr], Y = [-P.tw, P.tw, -P.tw, P.tw], W = P.m * G, N0 = [P.lr, P.lr, P.lf, P.lf].map(l => W * l / L / 2), S0 = N0.map((n, i) => n / (i < 2 ? P.kf : P.kr));
const HURT = { wall: [2.2, 1.55], car: [2.2, 1.55], tree: [2, 1.6], bank: [9, .5], land: [4.8, 2.4] }; // с какой скорости удар портит машину и насколько
const CAR_LIST = ['bmw', 'merc', 'vw', 'classic'];
const PAINTS = [
  { id: 'blue', name: 'Синий', rgb: [.10, .28, .64] },
  { id: 'silver', name: 'Серебро', rgb: [.60, .63, .67] },
  { id: 'red', name: 'Красный', rgb: [.72, .11, .12] },
  { id: 'black', name: 'Чёрный', rgb: [.055, .060, .068] },
  { id: 'white', name: 'Белый', rgb: [.78, .80, .82] },
  { id: 'green', name: 'Зелёный', rgb: [.07, .26, .16] }
];
const CARS = {
  bmw: { id: 'bmw', name: 'BMW E36', sub: 'M3 Coupé', drive: 'задний', split: 0, hp: 192, kg: 1300, motor: 'bmw', model: 'bmw', paint: 'blue',
    text: 'Задний привод, острая рулёжка и понятный занос под газом.',
    color: [.10, .28, .64], dash: '#ff9638', dim: '#9e4e18', pale: '#ffe8d2', glow: [1, .50, .14], stitch: [.95, .42, .16], badge: 'BMW', engine: '2,5 R6', red: 6800, p: {} },
  merc: { id: 'merc', name: 'Mercedes 190E', sub: '2.5-16 Evo', drive: 'полный', split: .42, hp: 235, kg: 1460, motor: 'merc', model: 'merc', paint: 'silver',
    text: 'Полный привод и тяжёлая база. Уверенно гребёт по снегу и льду.',
    color: [.60, .63, .67], dash: '#ffe0a3', dim: '#8c764c', pale: '#fff6e4', glow: [1, .84, .54], stitch: [.66, .64, .58], badge: '190E', engine: '2,5 4M', red: 7000,
    p: { m: 1460, Iz: 2320, Ix: 580, Iy: 2100, lf: 1.30, lr: 1.34, hx: .87, hz: 2.18, kf: 24500, kr: 23000, tq: 365, fd: 3.65, gears: [3.45, 2.25, 1.62, 1.24, .98], rear: 1.01, yd0: .68, tc0: 1.15 } },
  vw: { id: 'vw', name: 'VW Golf II GTI', sub: '16V', drive: 'передний', split: 1, hp: 165, kg: 1120, motor: 'vw', model: 'vw', paint: 'red',
    text: 'Короткий и лёгкий хэтчбек. Вытягивает носом, в поворот идёт от сброса газа и ручника.',
    color: [.72, .11, .12], dash: '#68b2ff', dim: '#285a9e', pale: '#e2f1ff', glow: [.32, .64, 1], stitch: [.92, .18, .18], badge: 'GTI', engine: '2,0 T', red: 6700,
    p: { m: 1120, Iz: 1620, Ix: 450, Iy: 1480, lf: 1.02, lr: 1.38, hx: .84, hz: 1.92, kf: 21000, kr: 19500, tq: 268, fd: 3.72, gears: [3.42, 2.12, 1.48, 1.13, .91], rear: .90, hb: 1.8, tc0: .85 } },
  classic: { id: 'classic', name: 'Купе ND', sub: 'Acura RSX', drive: 'задний', split: 0, hp: 192, kg: 1300, motor: 'bmw', model: 'classic', paint: 'green',
    text: 'Оригинальный салон и физика Neon Drift в кузове Acura RSX.',
    color: [.07, .26, .16], dash: '#8affbe', dim: '#2f8a5f', pale: '#e6fff1', glow: [.30, 1, .56], stitch: [.85, .94, .82], badge: 'ND', engine: '3,0 R6', red: 6800, p: {} }
};
const hasCar = id => typeof id === 'string' && Object.hasOwn(CARS, id);
const paintOf = (carId, paintId) => PAINTS.find(q => q.id === paintId)?.rgb || (hasCar(carId) ? CARS[carId] : CARS.bmw).color;
const torqueOf = (q, r) => q.tq * clamp(.55 + .52 * smooth(900, 4200, r) - .35 * smooth(5200, 7400, r), 0, 1.1);
const quad = () => new Float64Array(4), len = (a, b) => Math.sqrt(a * a + b * b), peak = C => Math.min(2.6, Math.tan(Math.PI / 2 / Math.max(C, 1.05)));
const ease = (k, x, A) => lerp(1, k / len(k, x), A); // АБС: какую долю круга оставить тормозу, когда колесо идёт боком на x своей кривой

class Car {
  // Поля объявлены заранее: иначе объект уходит в медленный словарный режим и шаг дорожает вдвое
  road; kind = 'bmw'; spec = CARS.bmw; split = 0; P = P; L = L; X = X; Y = Y; W = W; N0 = N0; S0 = S0;
  assist = 1; x = 0; z = 0; y = 0; h = 0; u = 0; v = 0; r = 0; st = 0; si = 0; gas = 0; brk = 0; gear = 0; rpm = 900; w = 0; wf = 0; clutch = 1; shift = 0; spin = 0; spinf = 0; hull = 100; ax = 0; ay = 0; skid = 0; beta = 0; pitch = 0; roll = 0; air = false; wrecked = false; hits = []; wheels = null; loc = null;
  sh = 0; ch = 1; rx = 1; rz = 0; vy = 0; p = 0; q = 0; dp = 0; dq = 0; sf = 0; sr = 0; J = 1; fx = 0; fy = 0; tx = 0; ty = 0; used = 0; ret = 0; feel = 12; fly = 0; fall = 0; rev = false; still = 0; held = false; bank = 0; lean = 0; dent = 0; calm = 0; wood = null; manual = false; since = 9; want = 0; foot = 0; over = 0; bite = 200; tick = 0;
  N = quad(); mu = quad(); lo = quad(); dr = quad(); gy = quad(); gd = quad(); e = quad(); o = { x: 0, z: 0, s: 0, d: 0, mu: 1, loose: 0, drag: 0, kind: '' }; F = { lo: 0, C: 1.5, B: 12, x: 0 }; R = { lo: 0, C: 1.5, B: 12, x: 0 };
  constructor(road, s = 12, d = 0, kind = 'bmw') {
    this.road = road; this.setKind(kind); this.reset(s, d);
  }
  setKind(kind) {
    const sp = hasCar(kind) ? CARS[kind] : CARS.bmw, q = Object.keys(sp.p).length ? { ...P, ...sp.p } : P, l = q.lf + q.lr, w = q.m * G;
    this.kind = sp.id; this.spec = sp; this.split = sp.split; this.P = q; this.L = l; this.W = w;
    this.X = [q.lf, q.lf, -q.lr, -q.lr]; this.Y = [-q.tw, q.tw, -q.tw, q.tw];
    this.N0 = [q.lr, q.lr, q.lf, q.lf].map(v => w * v / l / 2); this.S0 = this.N0.map((n, i) => n / (i < 2 ? q.kf : q.kr));
  }
  reset(s, d = 0) {
    const c = this.road.at(s); Object.assign(this, { x: c.x + Math.cos(c.h) * d, z: c.z + Math.sin(c.h) * d, h: c.h, u: 0, v: 0, r: 0, st: 0, si: 0, gas: 0, brk: 0, gear: 0, hull: 100, ax: 0, ay: 0, skid: 0, beta: 0, hits: [], wrecked: false, rev: false, still: 0, held: false, since: 9, want: 0, foot: 0, over: 0, bank: 0, lean: 0, dent: 0, calm: 0, wood: new Map() });
    this.wheels = this.X.map(() => ({ x: this.x, z: this.z, load: 0, slip: 0, spin: 0, kind: '', loose: 0, travel: 0 })); this.loc = this.road.locate(this.x, this.z, Math.floor(s / DS)); this.sync();
  }
  get speed() { return len(this.u, this.v); }
  sync() { // u и v поставили вручную: колёса, мотор и подвеска принимают их как давно установившиеся
    const c = this, q = c.P, g = c.gy, n = Math.max(Math.abs(c.u), q.V0); c.probe(0); c.axle(0, c.F); c.feel = c.F.B; c.p = (g[0] + g[1] - g[2] - g[3]) / (2 * c.L); c.q = (g[1] + g[3] - g[0] - g[2]) / (4 * q.tw); c.y = (g[0] + g[1] + g[2] + g[3]) / 4 + c.p * (q.lr - q.lf) / 2;
    c.vy = c.u * c.p + c.v * c.q; c.dp = c.dq = c.fly = c.shift = c.spin = c.spinf = c.ret = 0; c.air = false; c.pitch = Math.atan(c.p); c.roll = -Math.atan(c.q); for (let i = 0; i < 4; i++) { c.gd[i] = c.vy; c.N[i] = c.wheels[i].load = c.N0[i]; c.wheels[i].travel = 0; }
    c.w = c.wf = c.u / q.rw; c.clutch = 1; c.rpm = Math.max(900, Math.abs(c.w) * q.gears[Math.max(0, c.gear)] * q.fd * 60 / TAU); c.sf = (c.v + q.lf * c.r) / n; c.sr = (c.v - q.lr * c.r) / n;
  }
  /* spot: точка кузова (вперёд a, вправо b) в координатах дороги; aim перед этим запоминает курсы. Стык отрезков оси сглажен: иначе в поворотах высота под колесом прыгает */
  aim() { const c = this; c.sh = Math.sin(c.h); c.ch = Math.cos(c.h); c.rx = Math.cos(c.loc.h); c.rz = Math.sin(c.loc.h); }
  spot(a, b) {
    const c = this, l = c.loc, k = l.k || 0, dx = c.sh * a + c.ch * b, dz = c.sh * b - c.ch * a, e = (c.x - l.x + dx) * c.rz - (c.z - l.z + dz) * c.rx, o = c.o;
    o.x = c.x + dx; o.z = c.z + dz; o.d = l.d + dx * c.rx + dz * c.rz - k * e * e / 2; o.s = Math.max(0, l.s + e / Math.max(.3, 1 - k * o.d)); return o;
  }
  probe(dt) { // земля под каждым колесом
    const c = this, q = c.P, R = c.road; c.aim();
    for (let i = 0; i < 4; i++) {
      const o = c.spot(c.X[i], c.Y[i]), w = c.wheels[i], s = o.s, d = o.d; w.x = o.x; w.z = o.z; const t = R.grip(s, d, o); w.kind = t.kind; w.loose = c.lo[i] = t.loose; c.mu[i] = Math.max(.02, t.mu); c.dr[i] = t.drag;
      const y = R.at(s).y + R.ground(s, d) - q.sink * smooth(.74, 1, t.loose); c.gd[i] = dt ? clamp((y - c.gy[i]) / dt, -9, 9) : 0; c.gy[i] = y; // в рыхлом колесо тонет
    }
  }
  axle(i, a) { // кривая шины для покрытия под осью, среднее по весу колёс. Твёрдое держит резко, рыхлое тянет дольше и не отпускает
    const c = this, q = c.P, t = (c.N[i + 1] + .5) / (c.N[i] + c.N[i + 1] + 1), mu = lerp(c.mu[i], c.mu[i + 1], t); a.lo = lerp(c.lo[i], c.lo[i + 1], t); a.C = lerp(q.Ch, q.Cl, a.lo); a.B = q.ch * Math.pow(q.cl / q.ch, a.lo) / (mu * a.C);
  }
  hold(i) { const q = this.P; let f = 0; for (let j = i; j < i + 2; j++) { const n = Math.min(this.N[j], this.N0[j] * 2.2); f += this.mu[j] * n * (1 - q.sens * (n / this.N0[j] - 1)); } return f; } // сколько держит ось, Н: перегруженное колесо добавляет меньше, чем теряет разгруженное

  step(dt, inp) {
    const c = this, q = c.P, H = dt / SUB, dead = c.wrecked, spd = c.speed, gas = dead ? 0 : inp.gas, brake = dead ? .8 : inp.brake, hand = !dead && !!inp.hand;
    c.gas += clamp(gas - c.gas, -q.gd * dt, q.gu * dt); c.brk += clamp(brake - c.brk, -10 * dt, 8 * dt); c.probe(dt); c.axle(0, c.F); c.axle(2, c.R); c.steer(dt, dead ? 0 : inp.steer);
    // С автоматом педаль тормоза на месте включает задний ход, ручник его не пускает. Если ею только что тормозили, сначала постоим: остановка не должна сама переходить в езду назад
    const back = c.rev && !c.manual; if (brake < .1) c.held = false; else if (spd > 2 && !back) c.held = true; c.still = spd < .9 ? c.still + dt : 0; if (c.manual) c.rev = c.gear === -2; else if (brake < .1 && c.u > -.5 || gas > .1 || hand || dead) c.rev = false; /* пока катимся назад, новое нажатие везёт дальше, а не тормозит */ else if (c.still > (c.held ? .45 : .06)) { c.rev = true; c.gear = 0; } // по полной скорости: летящая боком машина не стоит, хотя u у неё ноль
    const pull = c.rev && !c.manual, T = c.motor(dt, hand), Fb = pull ? 0 : c.brk * 1.12 * c.W, stop = spd < .4 && (hand || !gas && !pull && c.gas < .05 && (c.gear !== -1 || brake > .1));
    for (let n = 0; n < SUB; n++) { c.plan(H, T, Fb, hand, stop); c.body(H, n * H); }
    const k = Math.min(1, dt * 18); c.ax = lerp(c.ax, c.fx / q.m, k); c.ay = lerp(c.ay, c.fy / q.m, k); c.loc = c.road.locate(c.x, c.z, c.loc.i ?? 0); if ((c.calm -= dt) < 0) c.dent = 0; c.contacts(dt); c.beta = c.speed > 1.5 ? Math.atan2(c.v, Math.abs(c.u)) : 0; c.pitch = Math.atan(c.p); c.roll = -Math.atan(c.q);
    // Для звука и брызг: 1 это полное скольжение. Рабочая пробуксовка на твёрдом, пока она в пределах сцепления, не слышна
    const on = smooth(.5, 3, spd), f = c.split > 0 && c.used < .05 ? Math.min(2, len(Math.max(0, c.F.B * q.kx * Math.abs(c.spinf) - 2.1 * (1 - smooth(.1, .5, c.F.lo))), c.F.B * c.sf) / peak(c.F.C)) : Math.min(2, len(c.F.x / peak(c.F.C), c.used * c.used)), b = Math.min(2, len(Math.max(0, c.R.B * q.kx * Math.abs(c.spin) - 2.1 * (1 - smooth(.1, .5, c.R.lo))), c.R.B * c.sr) / peak(c.R.C));
    for (let i = 0; i < 4; i++) { const w = c.wheels[i], a = c.N[i] > 0 ? 1 : 0; w.slip = a * on * (i < 2 ? f : b); w.spin = a * (i < 2 ? (c.split > 0 && c.used < .05 ? c.spinf : -.3 * c.used * c.used) : c.spin); }
    const side = Math.abs(c.sr), cry = c.spin > 0 ? lerp(.3, 1, side / (side + c.spin + .02)) : 1, sidef = Math.abs(c.sf), cryf = c.spinf > 0 ? lerp(.3, 1, sidef / (sidef + c.spinf + .02)) : 1; // пробуксовка на прямой почти не визжит
    c.skid = lerp(c.skid, clamp(Math.max((b - .8) * cry, (f * .8 - .7) * cryf) * .8, 0, 1) * smooth(2, 8, spd) * (c.air ? 0 : 1), Math.min(1, dt * 12));
  }
  /* Руль. Клавиша задаёт увод передних колёс, а не угол к кузову: полный нажим на любом покрытии берёт почти всё сцепление переда и не больше.
     Отпустил: колёса сами встают по движению, поэтому занос ловится. Зажал в поворот: руки держат руль, и доворота нет.
     На снегу отпущенные колёса чуть не доворачивают, и занос под газом стоит сам. На льду и под тормозом этот остаток забрал бы всё сцепление переда и раскрутил машину: там встают точно */
  steer(dt, si) {
    const c = this, q = c.P, spd = c.speed, A = c.assist, B = c.feel += (c.F.B - c.feel) * Math.min(1, dt * q.learn), back = si * c.si < 0 || Math.abs(si) < Math.abs(c.si), n = dt * (back ? q.back : q.press); c.si += clamp(si - c.si, -n, n);
    const gb = 1 - (1 - q.gb) * Math.min(1, q.gk / B) ** 1.5 * (1 - c.brk), cast = smooth(.8, 3.5, spd) * smooth(0, 1.2, c.u) * lerp(.55, 1, A) * (gb * Math.atan2(c.v, Math.max(c.u, 1)) + q.gr * q.lf * c.r / Math.max(spd, 3)), free = cast * c.si < 0 ? 1 - q.gh * Math.abs(c.si) : 1;
    const turn = lerp(lerp(q.lock, .3, smooth(3, 9, -c.u)), lerp(.42, Math.max(q.amin, q.ax / B), A), smooth(3, 8, spd) * smooth(0, 2, c.u)); c.st += clamp(clamp(cast * free + c.si * turn + A * q.ws * (1 - smooth(.05, .5, c.F.lo)) * c.ret, -.62, .62) - c.st, -q.rate * dt, q.rate * dt);
  }
  motor(dt, hand) { // обороты и коробка; возвращает момент на ведущих колёсах, Н·м
    const c = this, q = c.P, sp = c.split, M = c.manual, g = c.gear, R = c.rev, free = g === -1, thr = R && !M ? c.brk : c.gas, ratio = free ? 0 : q.gears[R ? 0 : g] * q.fd, k = ratio * 60 / TAU, wDrv = sp === 0 ? c.w : sp === 1 ? c.wf : lerp(c.w, c.wf, sp), er = Math.abs(wDrv) * k, sh = M ? q.shm : q.sh;
    c.shift = Math.max(0, c.shift - dt); c.since += dt; c.clutch = hand && sp < .9 ? 0 : Math.min(1, c.clutch + dt * q.clutch); c.J = q.Iw + q.Ie * ratio * ratio * c.clutch;
    if (!M && !R && !hand && !c.air) c.box(dt, er, Math.abs(c.u) / q.rw * k);
    let to = free ? 950 + thr * 6300 : lerp(950 + thr * 3600, Math.max(er, 950 + thr * 1500), c.clutch); if (to > 7050 && thr > .4) to = (c.tick = (c.tick + dt * 14) % 1) < .5 ? 7300 : 6700; // отсечка: стрелка дрожит
    c.rpm += (clamp(to, 900, 7300) - c.rpm) * Math.min(1, dt * (free ? 7 : 20)); if (free) return 0; if (R) return c.u > -8 ? -q.rear0 * q.rw * thr : 0;
    const lug = M && g ? lerp(g > 1 ? .5 : .85, 1, smooth(500, 1700, er)) : 1; // внатяг мотор почти не тянет
    return (torqueOf(q, Math.max(er, 1500)) * c.gas * lug * (1 - (M ? q.cutm : q.cut) * Math.sin(Math.PI * Math.min(1, c.shift / sh))) * (1 - smooth(6700, 7200, er)) - q.eb * er / 7000 * (1 - c.gas) * Math.sign(wDrv)) * ratio * q.eff * c.clutch;
  }
  /* Автомат. Передачу готовит заранее: на торможении и на сбросе газа. В дуге и в заносе держит её: скачок тяги посреди поворота срывал корму от простого нажатия на газ.
     Вверх уходит, когда следующей передачи хватает сорвать колёса: на снегу это рано, на асфальте у красной черты */
  box(dt, er, road) {
    const c = this, q = c.P, sp = c.split, g = c.gear, gas = c.gas, G = q.gears, slide = Math.abs(c.beta) > .13 && c.speed > 4, turn = slide || Math.abs(c.si) > .3 || Math.abs(c.ay) > 2; let n = 0;
    const grip = sp === 0 ? c.hold(2) * q.rear : sp === 1 ? c.hold(0) : Math.min(c.hold(0) / sp, c.hold(2) * q.rear / (1 - sp));
    c.want += (gas - c.want) * Math.min(1, dt * (gas > c.want ? 8 : .4)); c.bite += (grip * q.rw / (q.fd * q.eff) - c.bite) * Math.min(1, dt * 1.2); c.over = er > 6500 ? c.over + dt : 0; c.foot += (gas - c.foot) * Math.min(1, dt * 8); if (c.shift) return;
    if (g < 4 && c.u > 0) { const r = road * G[g + 1] / G[g]; if (c.over > .06 && (road > 5500 || c.over > .4 && r > 2200) || !turn && gas > .1 && Math.abs(gas - c.foot) < .05 && c.since > 1 && r > (g ? 3000 : 2700) && torqueOf(q, r) * G[g + 1] >= 1.1 * Math.max(.75, c.want) * Math.min(torqueOf(q, road) * G[g], c.bite)) n = 1; }
    if (!n && g) {
      const r = road * G[g - 1] / G[g]; if (slide) n = gas > .5 && Math.max(er, road) < 2700 && /* после ручника колёса стоят, но машина летит */ c.since > .6 || c.u < 0 ? -1 : 0; else if (road < 1500) n = c.since > .3 ? -1 : 0;
      else if (c.brk > .3) n = c.since > .3 && r < (g > 1 ? 3700 : 3000) ? -1 : 0; else if (gas < .1) n = c.since > .8 && r < (g > 1 ? 3000 : 2500) ? -1 : 0;
      else if (!turn && gas > .5 && c.since > .9 && r < 4900 && torqueOf(q, road) * G[g] < .85 * Math.max(.75, c.want) * Math.min(torqueOf(q, r) * G[g - 1], c.bite)) n = -1;
    }
    if (n) { c.gear += n; c.shift = q.sh; c.since = 0; }
  }
  // Ручная: n +1 или −1; −2 это задний ход, −1 нейтраль, дальше передачи с нуля. false: коробка не пустила
  change(n) {
    const c = this, q = c.P, g = c.gear, to = g + n, k = to < 0 ? 0 : q.gears[to] * q.fd; if (!c.manual || c.wrecked || to < -2 || to > 4 || to === -2 && c.u > 1.5 || to >= 0 && (g < 0 && c.u < -6 || Math.abs(c.u) / q.rw * k * 60 / TAU > 7600)) return false;
    if (n < 0 && g > 0 && c.clutch > .5) { const J = q.Ie * k * k, d = 1 - (1 - q.gears[g] / q.gears[to]) * J / (q.Iw + J) * (1 - .75 * c.assist) * (1 - c.gas); if (c.split < 1) c.w *= d; if (c.split > 0) c.wf *= d; }
    c.gear = to; c.shift = q.shm; c.since = 0; return true;
  }
  setManual(on) { const c = this; if (c.manual === !!on) return; c.manual = !!on; if (on) { if (c.rev) c.gear = -2; } else { c.gear = Math.max(0, c.gear); c.rev = false; c.since = 0; } }
  /* Движение в плане за H секунд: шины, снег и склон под колёсами, помощь */
  plan(H, T0, Fb, hand, stop) {
    const c = this, q = c.P, sp = c.split, N = c.N, m = c.mu, g = c.gy, F = c.F, R = c.R, A = c.assist, rw = q.rw, spd = c.speed, cs = Math.cos(c.st), sn = Math.sin(c.st), Df = c.hold(0), Dr = c.hold(2) * q.rear;
    const vf = c.v + q.lf * c.r, vr = c.v - q.lr * c.r, wx = c.u * cs + vf * sn, wy = vf * cs - c.u * sn, nf = Math.max(Math.abs(wx), q.V0), nr = Math.max(Math.abs(c.u), q.V0), vs = c.w * rw - c.u, lag = 80 * (1 - smooth(1.5, 7, spd));
    c.sf += (wy / nf - c.sf) * Math.min(1, H * (nf / q.lag + lag)); c.sr += (vr / nr - c.sr) * Math.min(1, H * (Math.max(nr, Math.abs(c.w) * rw) / q.lag + lag)); // боковая сила набирается за пройденные доли метра
    F.x = F.B * c.sf; const drift = R.B * c.sr, bf = Math.min(Fb * q.bf, Df * Math.min(lerp(.995, q.bmf, A), ease(q.absf, F.x, A)) * ease(q.absf, drift, A));
    let Xf, Yf;
    const Tf0 = T0 * sp;
    if (sp > 0 && !stop && (bf <= 0 || Tf0 > bf * rw)) { // ведущая передняя ось под тягой: тяга и бок делят общий круг сцепления
      const vsf = c.wf * rw - wx, sxf = vsf / nf, rhof = len(q.kx * sxf, c.sf); F.x = F.B * rhof;
      const ff = rhof > 1e-5 ? Df * Math.sin(F.C * Math.atan(F.x)) / rhof : Df * F.C * F.B, Kf = ff * q.kx / nf; c.spinf = clamp(sxf, -1, 1);
      const limf = (q.tc0 + q.tc1 * Math.abs(wx) + q.tc2 * Math.abs(wy)) * lerp(q.tch, 1, smooth(0, .55, F.lo)) * Math.sqrt(Math.min(1, q.gk / F.B)), Tf = Tf0 * (1 - A * smooth(limf * (1 - q.tcw), limf * (1 + q.tcw), vsf * Math.sign(Tf0))) - bf * rw;
      const Jf0 = q.Iw + (c.J - q.Iw) * sp, Jf = Jf0 + H * Kf * rw * rw;
      c.wf = (Jf0 * c.wf + H * (Tf + Kf * rw * wx)) / Jf; Xf = Kf * (c.wf * rw - wx); Yf = -ff * c.sf; c.used = Df > 1 ? bf / Df : 0;
    } else { // торможение передней оси с АБС или задний привод
      const bfe = sp > 0 && !stop ? Math.max(0, bf - Math.max(0, Tf0) / rw) : bf;
      Xf = -clamp(wx / .3, -1, 1) * bfe; Yf = -Math.sqrt(Math.max(0, Df * Df - Xf * Xf)) * Math.sin(F.C * Math.atan(F.x)); c.used = Df > 1 ? bfe / Df : 0; c.wf = stop ? 0 : wx / rw; c.spinf = 0;
    }
    // Зад: тяга и бок берут силу из одного скольжения, поэтому газ сам ведёт корму. Обороты колёс считаются неявно: шаг не бывает велик
    const sx = vs / nr, rho = len(q.kx * sx, c.sr); R.x = R.B * rho; const f = rho > 1e-5 ? Dr * Math.sin(R.C * Math.atan(R.x)) / rho : Dr * R.C * R.B, K = f * q.kx / nr; c.spin = clamp(sx, -1, 1);
    const lim = (q.tc0 + q.tc1 * Math.abs(c.u) + q.tc2 * Math.abs(vr)) * lerp(q.tch, 1, smooth(0, .55, R.lo)) * Math.sqrt(Math.min(1, q.gk / R.B)), Tr0 = T0 * (1 - sp), T = Tr0 * (1 - A * smooth(lim * (1 - q.tcw), lim * (1 + q.tcw), vs * Math.sign(Tr0))), Tb = (stop ? 1e5 : hand ? Dr * q.hb * rw : 0) + Math.min(Fb * (1 - q.bf), Dr * Math.min(q.bmr, ease(q.absr, drift, A))) * rw;
    const Jr0 = sp === 0 ? c.J : q.Iw + (c.J - q.Iw) * (1 - sp), J = Jr0 + H * K * rw * rw, w = (Jr0 * c.w + H * (T + K * rw * c.u)) / J, b = H * Tb / J; c.w = Math.abs(w) <= b ? 0 : w - Math.sign(w) * b; const Xr = K * (c.w * rw - c.u), Yr = -f * c.sr;
    c.tx = Xr + Xf * cs - Yf * sn; c.ty = Yr + Yf * cs + Xf * sn; let Fx = c.tx, Fy = c.ty, M = q.lf * (Yf * cs + Xf * sn) - q.lr * Yr - q.tw * q.skew * (Xf * (m[1] - m[0]) / (m[1] + m[0]) + Xr * (m[3] - m[2]) / (m[3] + m[2])); // борт на луже или льду тянет слабее
    // Качение и снег: против хода каждого колеса, поэтому вал разворачивает к себе. На малом ходу и по своей колее рыхлый снег держит слабее
    const slow = c.u < 0 ? q.track : q.creep; for (let i = 0; i < 4; i++) { const a = c.u - c.r * c.Y[i], b2 = c.v + c.r * c.X[i], V = len(a, b2), k = N[i] * (c.dr[i] * lerp(1, slow + (1 - slow) * smooth(0, 9, V), c.lo[i]) + q.roll) / (V + .4); Fx -= k * a; Fy -= k * b2; M -= k * (c.X[i] * b2 - c.Y[i] * a); }
    const yf = -(N[0] + N[1]) * (g[1] - g[0]) / (2 * q.tw), yr = -(N[2] + N[3]) * (g[3] - g[2]) / (2 * q.tw), xl = -(N[0] + N[2]) * (g[0] - g[2]) / c.L, xr = -(N[1] + N[3]) * (g[1] - g[3]) / c.L; Fx += xl + xr; Fy += yf + yr; M += q.lf * yf - q.lr * yr + q.tw * (xl - xr); // склон под колёсами скатывает
    c.ret = 0; if (Df + Dr > 1) { // помощь: гасит вращение и обратный хлыст, когда корма возвращается быстрее, чем успевает водитель
      const b2 = Math.atan2(c.v, Math.max(Math.abs(c.u), 2)), db = c.ty / q.m / Math.max(spd, 4) - c.r, x = b2 > 0 ? Math.min(0, db + q.wk * b2) : Math.max(0, db + q.wk * b2); c.ret = c.u > 0 ? x * smooth(4, 9, spd) : 0; M -= q.Iz * A * (c.r * (q.yd0 + q.yd1 * smooth(8, 35, spd)) - q.wd * c.ret);
    }
    c.fx = Fx; c.fy = Fy; c.r += M / q.Iz * H; const t = c.r * H, u = c.u + (Fx - q.aero * c.u * Math.abs(c.u)) / q.m * H, v = c.v + (Fy - 2 * q.aero * c.v * Math.abs(c.v)) / q.m * H; c.u = u * (1 - t * t / 2) + v * t; c.v = v * (1 - t * t / 2) - u * t;
    const dry = (Df + Dr) * .9; if (stop && len(xl + xr, yf + yr) + c.lean < dry) { const k = Math.max(0, 1 - dry / q.m * H / (c.speed + 1.2 * Math.abs(c.r) + 1e-6)); c.u *= k; c.v *= k; c.r *= k; } // сухое трение: стоим на уклоне и в снегу и не ползём
    c.h += c.r * H; const sh = Math.sin(c.h), ch = Math.cos(c.h); c.x += (c.u * sh + c.v * ch) * H; c.z += (-c.u * ch + c.v * sh) * H;
  }
  /* Кузов на пружинах: высота y, наклоны p (вперёд) и q (вправо) как тангенсы углов. Отсюда берётся вес на каждом колесе */
  body(H, tau) {
    const c = this, q = c.P, N = c.N, e = c.e, g = c.gy, p = c.p, pg = (g[0] + g[1] - g[2] - g[3]) / (2 * c.L), qg = (g[1] + g[3] - g[0] - g[2]) / (4 * q.tw); let F = 0, low = 0, Mp = q.h * c.tx, Mq = q.h * c.ty; for (let i = 0; i < 4; i++) { e[i] = c.S0[i] + g[i] + c.gd[i] * tau - c.y - p * c.X[i] - c.q * c.Y[i]; low = Math.max(low, e[i] - c.S0[i] - .45); }
    for (let i = 0; i < 4; i++) {
      const a = i < 2, v = c.gd[i] - c.vy - c.dp * c.X[i] - c.dq * c.Y[i], over = e[i] - c.S0[i] - q.bump; let f = 0;
      if (e[i] > 0) f = clamp((a ? q.kf : q.kr) * e[i] + (a ? q.af : q.ar) * (e[i] - Math.max(0, e[i ^ 1])) + (v > 0 ? q.cb * v / (1 + v / 1.5) : q.cr * v) + (over > 0 ? over * (v > 0 ? q.ks + q.kd * v : q.ks * .12) : 0), 0, c.W * lerp(1.6, Math.min(1.6, q.soft + 3 * Math.max(0, over - .35)), smooth(.8, 1, c.lo[i]))); // отбойник гасит удар и не подбрасывает; рыхлый снег держит вполсилы, пока не слежится
      N[i] = c.wheels[i].load = f; F += f; Mp += f * c.X[i]; Mq += f * c.Y[i]; c.wheels[i].travel = clamp(e[i] - c.S0[i], -c.S0[i], .16); if (c.air && f > 0) c.fall = Math.max(c.fall, v);
    }
    if (F > 0) { if (c.air && c.fly > .1) c.hurt(c.fall, 0, 'land'); c.air = false; c.fly = 0; }
    else { c.air = true; c.fall = 0; c.fly += H; Mp += q.Iy * c.assist * (5 * (pg - p) - 2.5 * c.dp); Mq += q.Ix * c.assist * (5 * (qg - c.q) - 2.5 * c.dq); } // в полёте помощь держит кузов вдоль дороги
    c.vy += (F / q.m - G) * H; c.dp += Mp / q.Iy * H; c.dq += Mq / q.Ix * H; c.y += c.vy * H; c.p += (c.dp + c.r * c.q) * H; c.q += (c.dq - c.r * p) * H;
    // Кузов лёг на землю: ниже не провалится и на бок не ляжет
    if (low > 0) { c.y += low; c.vy = Math.max(c.vy, (c.gd[0] + c.gd[1] + c.gd[2] + c.gd[3]) / 4); } if (Math.abs(c.p - pg) > .7) { c.p = pg + clamp(c.p - pg, -.7, .7); c.dp = 0; } if (Math.abs(c.q - qg) > .7) { c.q = qg + clamp(c.q - qg, -.7, .7); c.dq = 0; }
  }

  impulse(ox, oz, jx, jz, I = this.P.Iz) { // импульс в мировых осях в точке со смещением (ox, oz), I сопротивляется вращению
    const c = this, q = c.P, sh = Math.sin(c.h), ch = Math.cos(c.h), X = c.u * sh + c.v * ch + jx / q.m, Z = -c.u * ch + c.v * sh + jz / q.m;
    c.u = X * sh - Z * ch; c.v = X * ch + Z * sh; c.r = clamp(c.r + (ox * jz - oz * jx) / I, -4, 4);
  }
  bounce(ox, oz, nx, nz, e, fr, I = this.P.Iz) { // удар о неподвижное в точке (ox, oz), нормаль n к машине: отскок (от лёгкого касания его нет), трение, поворот. Возвращает скорость сближения
    const c = this, q = c.P, sh = Math.sin(c.h), ch = Math.cos(c.h), vx = c.u * sh + c.v * ch - c.r * oz, vz = -c.u * ch + c.v * sh + c.r * ox, vn = -(vx * nx + vz * nz); if (vn <= 0) return 0;
    const cr = ox * nz - oz * nx, j = (1 + e * smooth(1, 4, vn)) * vn / (1 / q.m + cr * cr / I), tx = -nz, tz = nx, vt = vx * tx + vz * tz, jt = -Math.sign(vt) * Math.min(fr * j, Math.abs(vt) * q.m * .3); c.impulse(ox, oz, nx * j + tx * jt, nz * j + tz * jt, I); return vn;
  }
  fence(nx, nz, gap, e, fr) { // прямая ограда: нормаль n к машине, gap от неё до центра. Самый глубокий угол кузова выходит наружу. Мнётся он весь, а не в точке, и крутит слабее: иначе хвост бил бы следом сильнее носа
    const c = this, q = c.P, { sh, ch } = c; let pen = 0, ox = 0, oz = 0; for (let i = 0; i < 4; i++) { const a = i & 1 ? q.hx : -q.hx, b = i & 2 ? q.hz : -q.hz, px = ch * a + sh * b, pz = sh * a - ch * b, qv = -px * nx - pz * nz - gap; if (qv > pen) { pen = qv; ox = px; oz = pz; } }
    c.x += nx * pen; c.z += nz * pen; return pen && c.bounce(ox, oz, nx, nz, e, fr, q.Iz * q.crush);
  }
  contacts(dt) {
    const c = this, q = c.P, l = c.loc, R = c.road; c.aim(); const { sh, ch, rx, rz } = c, wide = R.width(l.s), out = Math.abs(l.d) + 2.4 - wide, side = Math.sign(l.d) || 1, rail = R.rail(l.s, side);
    if (Math.abs(l.d) + 2.3 > rail) { const vn = c.fence(-side * rx, -side * rz, rail - Math.abs(l.d), .22, .16); if (vn) c.hurt(vn, side, 'wall'); }
    if (l.s < 3) c.fence(rz, -rx, l.s + (c.x - l.x) * rz - (c.z - l.z) * rx, 0, .2); // за стартом дороги нет
    c.bank = Math.max(0, c.bank - dt); c.lean = 0; if (out < 0 || rail - wide < 2) return;
    // Снег выше бампера: углы кузова пашут его (тем тяжелее, чем быстрее) и отталкиваются к дороге. Стоящую машину снег не двигает
    for (let i = 0; i < 4; i++) {
      const a = i & 1 ? q.hx : -q.hx, b = i & 2 ? -q.hz : q.hz, o = c.spot(b, a), s = o.s, d = o.d; if (Math.abs(d) < R.width(s)) continue; const deep = R.at(s).y + R.ground(s, d) - c.y - c.p * b - c.q * a - .24; if (deep <= 0) continue;
      const sg = Math.sign(d), nu = -sg * (rx * sh - rz * ch), nv = -sg * (rx * ch + rz * sh), vu = c.u - c.r * a, vv = c.v + c.r * b, V = len(vu, vv), f = q.push * Math.min(deep, .6) * smooth(0, .6, V), k = deep * (q.plow + q.dig * V * V) / (V + .5), z = Math.min(1, 18000 / (k * len(vu, 2.4 * vv) + 1)), fu = f * nu - z * k * vu, fv = f * nv - 2.4 * z * k * vv; c.lean += f;
      if (!c.bank) c.hurt(-(vu * nu + vv * nv), sg, 'bank'); c.bank = .5; c.u += fu / q.m * dt; c.v += fv / q.m * dt; c.r = clamp(c.r + (b * fv - a * fu) / q.Iz * dt, -4, 4);
    }
    if (out > 1.4) c.trees(sh, ch);
  }
  trees(sh, ch) { // стволы: круг против прямоугольника кузова
    const c = this, q = c.P, f = c.loc.s / CHUNK_M, i = Math.floor(f);
    for (const k of f - i < .17 && i ? [i, i - 1] : f - i > .87 ? [i, i + 1] : [i]) { // предмет соседнего участка может выступать сюда на 12 м: это стоящая машина
      if (!c.wood.has(k)) { if (c.wood.size > 5) c.wood.clear(); c.wood.set(k, c.road.solids(k)); }
      for (const t of c.wood.get(k)) {
        const dx = t.x - c.x, dz = t.z - c.z; if (dx * dx + dz * dz > 7) continue; const a = dx * sh - dz * ch, b = dx * ch + dz * sh; let pa = clamp(a, -q.hz, q.hz), pb = clamp(b, -q.hx, q.hx), na = pa - a, nb = pb - b, dist = len(na, nb); if (dist >= t.r) continue;
        if (dist > 1e-6) { na /= dist; nb /= dist; } else if (q.hx - Math.abs(b) < q.hz - Math.abs(a)) { na = 0; nb = -Math.sign(b) || 1; pb = -nb * q.hx; dist = Math.abs(b) - q.hx; } else { nb = 0; na = -Math.sign(a) || 1; pa = -na * q.hz; dist = Math.abs(a) - q.hz; }
        const nx = na * sh + nb * ch, nz = -na * ch + nb * sh; c.x += nx * (t.r - dist); c.z += nz * (t.r - dist); const vn = c.bounce(pa * sh + pb * ch, -pa * ch + pb * sh, nx, nz, .12, .35); if (vn) { c.vy -= clamp(c.vy, -.5 * vn, .5 * vn); c.hurt(vn, Math.abs(nb) > .7 ? -Math.sign(nb) : 0, 'tree'); }
      }
    }
  }
  hurt(vn, side, kind) { // нос, следом корма, следом снова нос: это одна авария, и портит она машину один раз, по самому сильному удару
    const c = this, [a, k] = HURT[kind] || HURT.wall; if (vn > 1.1) c.hits.push({ vn, side, kind }); const d = vn > a && !c.wrecked ? Math.pow(vn - a, 1.5) * k - c.dent : 0; if (d <= 0) return;
    c.dent += d; c.calm = c.P.calm; c.hull = Math.max(0, c.hull - d); c.wrecked = !c.hull;
  }
}

// Мягкий контакт с напарником в P2P: две сферы вдоль кузова, упругое отталкивание без телепортов и мгновенного схода
function peerContact(car, peer, dt) {
  if (!peer || !peer.live || car.wrecked || Math.abs(car.y - peer.y) > 1.6) return 0;
  const dx0 = car.x - peer.x, dz0 = car.z - peer.z; if (dx0 * dx0 + dz0 * dz0 > 26) return 0;
  const qa = car.P, qb = (hasCar(peer.car) ? CARS[peer.car] : CARS.bmw).p, ra = qa.hx, rb = qb.hx || P.hx, la = qa.hz - ra, lb = (qb.hz || P.hz) - rb, R = ra + rb;
  const sa = Math.sin(car.h), ca = Math.cos(car.h), sb = Math.sin(peer.h), cb = Math.cos(peer.h);
  let best = 0, nx = 0, nz = 0, ox = 0, oz = 0;
  for (const a of [-la, la]) for (const b of [-lb, lb]) {
    const ax = car.x + sa * a, az = car.z - ca * a, bx = peer.x + sb * b, bz = peer.z - cb * b, dx = ax - bx, dz = az - bz, d = len(dx, dz), pen = R - d;
    if (pen > best) { best = pen; const k = d > 1e-4 ? 1 / d : 1; nx = d > 1e-4 ? dx * k : ca; nz = d > 1e-4 ? dz * k : sa; ox = sa * a; oz = -ca * a; }
  }
  if (best <= 0) return 0;
  const push = Math.min(best * .55, .45); car.x += nx * push; car.z += nz * push;
  const vax = car.u * sa + car.v * ca, vaz = -car.u * ca + car.v * sa, vbx = peer.u * sb + peer.v * cb, vbz = -peer.u * cb + peer.v * sb;
  const vn = -((vax - vbx) * nx + (vaz - vbz) * nz);
  const j = clamp(Math.max(0, vn) * .48 + best * 2.4, 0, 7.5) * qa.m;
  if (j > 0) car.impulse(ox * .45, oz * .45, nx * j, nz * j, qa.Iz * 3.5);
  return Math.max(vn, best * 3);
}

// Попутный трафик. Едет по полосам, держит дистанцию до соседей и до игрока, иногда перестраивается
const LANES = [-3.7, 0, 3.7], lane = d => Math.round(d / 3.7) + 1, tail = q => q.big ? 3.4 : 2.15;
// Скорость, с которой q ещё успеет затормозить за тем, кто впереди на его пути: место s, d и куда он смещается, ход, полудлина, просвет вбок
const keep = (q, s, d, to, v, l, w) => { const gap = s - q.s - l - tail(q); return s <= q.s || gap > 75 || Math.min(Math.abs(d - q.d), Math.abs(d - q.to), Math.abs(to - q.d)) > w ? 99 : Math.max(0, Math.sqrt(v * v + 7 * Math.max(0, gap - 4 - q.cur * .4)) - Math.max(0, 4 - gap)); };
class Traffic {
  constructor(road, seed = 5, density = 1) { this.road = road; this.rand = rng(seed); this.density = density; this.cars = []; this.next = 260; }
  step(dt, car, onPass) {
    const l = car.loc, s = l.s, R = this.rand, C = Math.cos(car.h - l.h), S = Math.sin(car.h - l.h), v = Math.max(0, car.u * C - car.v * S), long = 2.1 * Math.abs(C) + .9 * Math.abs(S), half = .92 + 1.2 * Math.abs(S); // игрок глазами потока: ход вдоль дороги и полугабариты
    const free = (at, d, r, q) => !this.cars.some(o => o !== q && Math.abs(o.s - at) < r && Math.min(Math.abs(o.d - d), Math.abs(o.to - d)) < 2);
    while (this.density && this.next < s + 430) {
      const d = LANES[Math.floor(R() * 3)], q = { s: this.next, d, to: d, v: lerp(12, 19, R()), hue: R(), brake: 0, passed: false, big: R() < .18, t: lerp(4, 14, R()) }; if (free(q.s, d, 24)) this.cars.push(q);
      this.next += lerp(75, 190, R()) * lerp(1.15, .62, clamp(s / 8000, 0, 1)) / this.density;
    }
    for (const q of this.cars) {
      q.cur ??= q.v; const me = w => keep(q, s, l.d, l.d, v, long, half + w); let row = 1 << lane(q.d), last = true;
      let vt = Math.min(q.v, Math.sqrt(3.4 / Math.max(Math.abs(this.road.at(q.s + 14).k), 1e-4)), me(q.big ? 1.25 : 1.05), v < 5 ? Math.max(5, me(3.65)) : 99); // мимо вставшего игрока проезжает медленно: он может сдать назад
      for (const o of this.cars) if (o !== q) { vt = Math.min(vt, keep(q, o.s, o.d, o.to, o.cur ?? o.v, tail(o), 2)); if (Math.abs(o.s - q.s) < 16) { row |= 1 << lane(o.d); if (o.s < q.s) last = false; } }
      if (row === 7 && last) vt *= .7; // трое в ряд перекрыли бы всю дорогу: последний отстаёт
      const dv = clamp(vt - q.cur, -7 * dt, 2 * dt); q.cur += dv; q.lit = dv < -.8 * dt ? .3 : Math.max(0, (q.lit || 0) - dt); q.brake = q.lit ? 1 : 0; q.s += q.cur * dt; const ds = q.s - s;
      if ((q.t -= dt * (vt < q.v * .5 ? 3 : 1)) < 0) { // перед носом игрока не перестраивается, а сзади не лезет в его полосу
        q.t = lerp(6, 16, R()); const to = LANES[clamp(lane(q.to) + (R() < .5 ? -1 : 1), 0, 2)], shy = ds > -8 ? ds < 26 + 3 * Math.max(0, v - q.cur) : ds > -26 && Math.abs(to - l.d) < 2.6; if (!shy && free(q.s, to, 14, q)) q.to = to;
      }
      const m = Math.min(1.1, q.cur * .3); q.w = clamp((q.to - q.d) / dt, -m, m); q.d += q.w * dt; const hl = long + tail(q), hw = half + (q.big ? 1.15 : .95), dd = q.d - l.d;
      if (Math.abs(ds) < hl && Math.abs(dd) < hw) this.hit(car, q, ds, dd, hl, hw);
      if (!q.passed && ds < -hl) { q.passed = true; if (Math.abs(dd) < 2.75 && car.u - q.cur > 7 && !q.touched) onPass?.(Math.abs(dd), Math.sign(dd)); }
    }
    this.cars = this.cars.filter(q => q.s > s - 90 && q.s < s + 640); // уехавшие далеко вперёд уже не нужны
  }
  hit(car, q, ds, dd, hl, hw) { // касание с той стороны, где заход меньше: борт не отбрасывает вдоль дороги
    const c = car.loc, fx = Math.sin(c.h), fz = -Math.cos(c.h), rx = Math.cos(c.h), rz = Math.sin(c.h), vx = car.u * Math.sin(car.h) + car.v * Math.cos(car.h), vz = -car.u * Math.cos(car.h) + car.v * Math.sin(car.h), side = Math.sign(dd) || 1, along = hl - Math.abs(ds), over = hw - Math.abs(dd), front = along < over;
    const nx = front ? -Math.sign(ds) * fx : -side * rx, nz = front ? -Math.sign(ds) * fz : -side * rz, vn = -((vx - fx * q.cur - rx * q.w) * nx + (vz - fz * q.cur - rz * q.w) * nz); let p = along;
    if (!front) { const d = clamp(q.d + side * over / 2, -4.9, 4.9); p = Math.max(0, over - Math.abs(d - q.d)); q.d = d; q.to = clamp(d + side * 1.2, -4.4, 4.4); q.t = Math.min(q.t, 4); } car.x += nx * p; car.z += nz * p; // борта расходятся поровну
    if (vn <= 0) return; q.touched = true;
    const j = vn * car.P.m * .72; car.impulse(-nx * 1.6, -nz * 1.6, nx * j, nz * j); if (front) q.cur = Math.max(0, q.cur + Math.sign(ds) * vn * .5); car.hurt(vn * 1.05, front ? 0 : side, 'car');
  }
}

// Занос: очки за угол и скорость, множитель растёт, пока держишь. На снегу едут тише, там считаем с меньшей скорости
class Drift {
  constructor() { this.total = 0; this.run = 0; this.time = 0; this.mult = 1; this.idle = 0; this.best = 0; this.bank = null; }
  step(dt, car) {
    const a = Math.abs(car.beta), low = car.road?.kind === 'snow' ? 6 : 9, on = a > .16 && car.u > 0 && car.speed > low && !car.wrecked && !car.air; this.active = on;
    if (on) { this.time += dt; this.idle = 0; this.run += Math.min(a, .9) * car.speed * dt * 9; this.mult = Math.min(8, 1 + Math.floor(this.time / 1.4)); }
    else if (this.run > 0 && (this.idle += dt) > .85) this.settle();
  }
  settle() { const v = Math.round(this.run * this.mult); if (v >= 40) { this.total += v; this.best = Math.max(this.best, v); this.bank = v; } this.run = this.time = this.idle = 0; this.mult = 1; }
  lose() { const had = this.run > 60; this.run = this.time = this.idle = 0; this.mult = 1; return had; }
}

// Автопилот: меню, тесты и времена соперников. О машине знает только видимое снаружи: место, курс, скорость, снос и рыскание
const eye = {}, wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
function pilot(car, road, { pace = .86, traffic = null } = {}) {
  const l = car.loc, s = l.s, v = Math.max(car.speed, 1), wide = road.width(s), beta = car.speed > 3 ? car.beta : 0, slide = Math.abs(beta), turn = wrap(car.h - l.h), hold = (q, d = 0) => Math.max(.25, road.grip(s + q, d, eye).mu) * 9.81;
  // Нос в снегу или у стены и смотрит наружу: назад, пока не повернётся к дороге. В остальных случаях выезжает вперёд
  const nose = l.d + 2.1 * Math.sin(turn), side = Math.sign(nose), out = Math.sin(turn) * side; if (car.u < 1.2 && (Math.abs(nose) > wide - .4 && out > .12 || car.u < -.6 && Math.abs(nose) > wide - 1.8 && out > -.3)) return { steer: clamp((turn + .5 * side) * 2, -1, 1), gas: 0, brake: 1, hand: false };
  let lane = clamp((road.at(s + v * .9 + 4).k + l.k) * 15, -.5, .5) * Math.max(.3, wide - 1.35), lim = 62 * pace; // в повороте прижимается внутрь
  if (traffic) { // полоса, где дольше всего свободно; пересекать путь соседней машины нельзя
    let best = -1e9, to = lane; for (const a of [lane, -3.5, 0, 3.5]) { let free = 6; for (const q of traffic.cars) { const ds = q.s - s, t = (ds - 7) / Math.max(1, v - (q.cur ?? q.v)), across = Math.max(Math.min(l.d, a) - q.d, q.d - Math.max(l.d, a)); if (ds > -7 && (Math.min(Math.abs(q.d - a), Math.abs(q.to - a)) < 2.4 || across < 2 && t < 2)) free = Math.min(free, Math.max(0, t)); } const val = free * 2 - Math.abs(a - l.d) * .5 - Math.abs(a - lane) * .3; if (val > best) { best = val; to = a; } } lane = to;
    const g = hold(v * .5, l.d); for (const q of traffic.cars) { const ds = q.s - s; if (ds > 0 && Math.abs(q.d - l.d) < 2.1) lim = Math.min(lim, (q.cur ?? q.v) + Math.sqrt(Math.max(0, ds - 7 - v * .3) * g)); }
  }
  // Руль: направление на точку впереди с упреждением по рысканию. В глубоком заносе руль отпускает: колёса сами встанут по движению
  const far = 6.5 + v * .68, T = road.at(s + far), e = wrap(Math.atan2(T.x + Math.cos(T.h) * lane - car.x, car.z - T.z - Math.sin(T.h) * lane) - car.h - beta * .68); let steer = 3.3 * (e + .36 * (2 * v * Math.sin(e) / far - car.r)); if (steer * beta < 0) steer *= 1 - .8 * smooth(.12, .4, slide); steer = clamp(steer, -1, 1);
  // Скорость: повороты и гребни впереди с учётом тормозного пути, узкая дорога требует запаса
  const room = lerp(.92, 1, smooth(3.4, 5.4, wide)) * .9 * pace * pace, fly = 9.81 * lerp(.55, 1.5, smooth(.6, 1, pace)); let g0 = l.g;
  for (let q = 0; q < v * v / 5 + v + 14; q += 4) { const f = road.at(s + q), k = Math.abs(f.k), g = hold(q), slow = 1.16 * g * Math.max(0, q - 5 - v * .2), hill = (g0 - f.g) / 4; g0 = f.g; if (k > 1e-4) lim = Math.min(lim, Math.sqrt(room * g / k + slow)); if (hill > .004) lim = Math.min(lim, Math.sqrt(fly / hill + slow)); }
  const dv = lim - car.u, ease = Math.max(.2, 1 - smooth(.45, 1.2, slide * 2.5 + Math.abs(steer) * .6)); return { steer, gas: dv > 0 ? clamp(dv * .5, .12, 1) * ease : 0, brake: dv < -.8 ? clamp(-dv * .28, 0, 1) : 0, hand: false }; // тяга и поворот делят одно сцепление
}

Object.assign(ND, { Car, Traffic, Drift, pilot, peerContact, STEP, CAR: P, CARS, CAR_LIST, PAINTS, paintOf });
})();
