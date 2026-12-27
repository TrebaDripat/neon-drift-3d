'use strict';
// Следы на снегу: что оставляют колёса и днище машины игрока и что лежало на дороге до неё. Без WebGL и DOM.
// Отпечаток, 16 чисел: [xL0,zL0,xR0,zR0, xL1,zL1,xR1,zR1, глубина0,глубина1, путь0,путь1, занос0,занос1, вид, перекос]. Занос: насколько смазан рисунок; перекос −1…1: насколько снег навален на одну сторону (заблокированное колесо смазывает, но прямо едет без перекоса). Концы 0 и 1 по ходу движения, высоту берёт рисовальщик.
// Вид: 0 след шины, 1 полоса от кузова, 2 лунка у ствола, 3 ботинок, 4 заяц, 5 старый след шины.
(() => {
const ND = globalThis.ND, { clamp, lerp, smooth, vnoise, hash2, rng, DS, CHUNK_M, CAR: P } = ND;
const PAD = .14, HW = .105, HL = .13, CLEAR = .24, WRAP = 64, GROUP = 256, L = P.lf + P.lr; // поле под валик, полуширина и полудлина пятна контакта, просвет под днищем
const X = [P.lf, P.lf, -P.lr, -P.lr], Y = [-P.tw, P.tw, -P.tw, P.tw], N0 = [P.lr, P.lr, P.lf, P.lf].map(l => P.m * 9.81 * l / L / 2);
// Глубина колеи: на льду почти ничего, в рыхлом колесо тонет ровно так, как в car.js. dig 0..1: насколько роет, load: доля обычного веса
const tread = (loose, dig, load) => { const l = smooth(.74, 1, loose); return (lerp(.012 * smooth(.10, .80, loose), P.sink, l) * (.92 + .08 * Math.min(load, 2)) + (lerp(.002, .012, smooth(.15, .6, loose)) + .018 * l) * dig) * smooth(0, .25, load); };
const side = q => smooth(.05, .42, Math.abs(q)); // насколько смазан рисунок, если колесо идёт боком: q синус угла
// Кромка кузова в пяти точках: насколько каждая ниже снега. Отсюда зарытая часть кромки (−1..1) и средняя глубина
const D5 = new Float64Array(5), E3 = new Float64Array(3);
function cut() {
  let a = 2, b = -2, sum = 0, n = 0; for (let i = 0; i < 5; i++) { const v = D5[i], t = i / 2 - 1; if (v <= 0) continue; sum += v; n++; a = Math.min(a, i ? t - .5 * (D5[i - 1] > 0 ? 1 : v / (v - D5[i - 1])) : t); b = Math.max(b, i < 4 ? t + .5 * (D5[i + 1] > 0 ? 1 : v / (v - D5[i + 1])) : t); }
  E3[0] = a; E3[1] = b; E3[2] = n ? Math.min(.35, sum / n) : 0; return n > 0;
}

/* ── Следы машины игрока ── Кольцо отпечатков. Шесть верениц: четыре колеса, передняя (или задняя) кромка кузова, борт */
// Поля вереницы в s: 0 идёт ли, дальше последняя точка, нормаль поперечины, её концы, глубина, занос, путь, сторона валика, насколько вырыта яма, глубина ямы, сколько секунд назад ямка
const PX = 1, PZ = 2, TX = 3, TZ = 4, LX = 5, LZ = 6, RX = 7, RZ = 8, DEP = 9, SL = 10, V = 11, SG = 12, DIG = 13, PIT = 14, T = 15, K = 16;
// Не вывернут ли отрезок: обход L0, R0, R1, L1 идёт в одну сторону
const left = (ax, az, bx, bz, cx, cz) => (bz - az) * (cx - bx) - (bx - ax) * (cz - bz) > 1e-5, flat = (ax, az, bx, bz, cx, cz, dx, dz) => left(ax, az, bx, bz, dx, dz) && left(bx, bz, dx, dz, cx, cz) && left(dx, dz, cx, cz, ax, az) && left(cx, cz, ax, az, bx, bz);
const LONG = .5, SHORT = .12, BEND = .05, TURN = .342, LEAP = 2.6, EPS = .012, NONE = [Infinity, Infinity, -Infinity, -Infinity];
class Tracks {
  constructor(N = 24576) { this.N = N = Math.max(1, Math.ceil(N / GROUP)) * GROUP; this.group = GROUP; this.data = new Float32Array(N * 16); this.box = new Float32Array(N / GROUP * 4); this.old = new Float32Array(4); this.now = new Float32Array(4); this.s = new Float64Array(10 * K); this.g = {}; this.peerLi = 0; this.age = -1; this.clear(); }
  clear() { this.total = 0; this.age++; this.data.fill(0); for (let i = 0; i < this.box.length; i++) this.box[i] = NONE[i & 3]; this.old.set(NONE); this.now.set(NONE); this.lift(); }
  lift() { this.s.fill(0); this.peerLi = 0; }
  liftPeer() { this.s.fill(0, 6 * K); this.peerLi = 0; }
  // Живые отпечатки от старых к новым: f(первая ячейка, сколько, группа). В начатой группе новые лежат перед ещё не стёртыми старыми, поэтому она выходит дважды
  live(f) {
    const N = this.N, t = this.total, c = t % N, g = c >> 8, G = N / GROUP, m = c & 255; if (t < N) { for (let i = 0; i <= g; i++) { const n = i < g ? GROUP : m; if (n) f(i * GROUP, n, i); } return; }
    f(c, GROUP - m, g); for (let i = g + 1; i < G; i++) f(i * GROUP, GROUP, i); for (let i = 0; i < g; i++) f(i * GROUP, GROUP, i); if (m) f(g * GROUP, m, g);
  }
  push(ax, az, bx, bz, cx, cz, dx, dz, d0, d1, v0, v1, s0, s1, kind, skew) {
    const i = this.total % this.N, j = i * 16, D = this.data, B = this.box, O = this.old, F = this.now, g = (i >> 8) * 4; if (!(i & 255)) for (let n = 0; n < 4; n++) { O[n] = B[g + n]; F[n] = NONE[n]; }
    D[j] = ax; D[j + 1] = az; D[j + 2] = bx; D[j + 3] = bz; D[j + 4] = cx; D[j + 5] = cz; D[j + 6] = dx; D[j + 7] = dz; D[j + 8] = d0; D[j + 9] = d1; D[j + 10] = v0; D[j + 11] = v1; D[j + 12] = s0; D[j + 13] = s1; D[j + 14] = kind; D[j + 15] = skew;
    for (let n = j; n < j + 8; n += 2) { const x = D[n], z = D[n + 1]; if (x < F[0]) F[0] = x; if (z < F[1]) F[1] = z; if (x > F[2]) F[2] = x; if (z > F[3]) F[3] = z; }
    if ((i & 255) === 255) for (let n = 0; n < 4; n++) B[g + n] = F[n]; else for (let n = 0; n < 4; n++) B[g + n] = n < 2 ? Math.min(F[n], O[n]) : Math.max(F[n], O[n]); // пока группа не дописана, охват держит и старый хвост
    this.total++;
  }
  // Новая точка вереницы k. Поперечина L–R, t: её нормаль по ходу. link: тянуть от прошлой точки, иначе начать заново
  point(k, link, x, z, tx, tz, lx, lz, rx, rz, dep, sl, kind, skew) {
    const S = this.s; if (link) { // на тугой дуге внутренний край не пятится: полоса поворачивает веером, а не бантиком
      const ax = S[k + LX], az = S[k + LZ], cx = S[k + RX], cz = S[k + RZ], hx = S[k + TX], hz = S[k + TZ], w = Math.sqrt((rx - lx) * (rx - lx) + (rz - lz) * (rz - lz)), q = 1 / Math.sqrt((hx + tx) * (hx + tx) + (hz + tz) * (hz + tz)), bx = (hx + tx) * q, bz = (hz + tz) * q, a = EPS - (lx - ax) * bx - (lz - az) * bz, b = EPS - (rx - cx) * bx - (rz - cz) * bz; if (a > 0) { lx += bx * a; lz += bz * a; } if (b > 0) { rx += bx * b; rz += bz * b; }
      let ok = flat(ax, az, cx, cz, lx, lz, rx, rz); if (!ok && (k < 4 * K || k >= 6 * K)) { if (hx * tz > hz * tx) { rx = cx + hx * EPS; rz = cz + hz * EPS; lx = rx + tz * w; lz = rz - tx * w; } else { lx = ax + hx * EPS; lz = az + hz * EPS; rx = lx - tz * w; rz = lz + tx * w; } ok = flat(ax, az, cx, cz, lx, lz, rx, rz); } // колесо повернуло почти на месте: внутренний край стоит. Кромка кузова просто начнёт полосу заново
      if (ok) { const dx = x - S[k + PX], dz = z - S[k + PZ], v = S[k + V], e = v + Math.sqrt(dx * dx + dz * dz); this.push(ax, az, cx, cz, lx, lz, rx, rz, S[k + DEP], dep, v, e, S[k + SL], sl, kind, skew); S[k + V] = e >= WRAP ? e - WRAP : e; }
    }
    const w = 1 / Math.sqrt((rx - lx) * (rx - lx) + (rz - lz) * (rz - lz)); S[k] = 1; S[k + PX] = x; S[k + PZ] = z; S[k + TX] = (rz - lz) * w; S[k + TZ] = (lx - rx) * w; S[k + LX] = lx; S[k + LZ] = lz; S[k + RX] = rx; S[k + RZ] = rz; S[k + DEP] = dep; S[k + SL] = sl; S[k + PIT] = dep;
  }
  // После каждого шага машины
  step(dt, car) {
    if (!car.wheels || car.road.kind !== 'snow') return; const S = this.s, CX = car.X || X, CY = car.Y || Y, CN0 = car.N0 || N0, sh = Math.sin(car.h), ch = Math.cos(car.h), cs = Math.cos(car.st), sn = Math.sin(car.st); this.body(car, sh, ch);
    for (let i = 0; i < 4; i++) {
      const k = i * K, w = car.wheels[i], load = w.load / CN0[i]; S[k + T] += dt; if (!(load > 0)) { if (S[k]) this.leave(k, w.x - S[k + PX], w.z - S[k + PZ]); S[k] = 0; continue; }
      const u = car.u - car.r * CY[i], v = car.v + car.r * CX[i], v2 = Math.sqrt(u * u + v * v), spin = Math.abs(w.spin), D = S[k + DIG] += (smooth(.08, .7, spin) - S[k + DIG]) * Math.min(1, dt * (1.5 + v2 * 2.5)); // на месте яма роется около секунды
      if (v2 < .35 && (i > 1 || (car.split || 0) > 0) && spin > .15 && S[k + T] > .125) this.pit(k, w, tread(w.loose, D, load), sh, ch, D); if (v2 < .15) continue;
      const a = i < 2 ? u * cs + v * sn : u, q = (i < 2 ? v * cs - u * sn : v) / v2, m = side(q), tx = (u * sh + v * ch) / v2, tz = (v * sh - u * ch) / v2, x = w.x, z = w.z, was = S[k + SG], fresh = !S[k], g = was && Math.min(Math.abs(q), Math.abs(a) / v2) < .06 ? was : q * a < 0 ? -1 : 1; // куда сгребает: задним ходом первой идёт корма, и сторона обратная. У катящегося прямо или ровно боком сторона прежняя
      const dx = x - S[k + PX], dz = z - S[k + PZ], l2 = dx * dx + dz * dz, link = S[k] && l2 < LEAP && S[k + TX] * tx + S[k + TZ] * tz > TURN, flip = link && g !== was, sl = (flip ? was : g) * (1 - (1 - m) * (1 - D)), dep = tread(w.loose, Math.max(D, m * .6), load), W = HW * Math.abs(a) / v2 + HL * Math.abs(q) + PAD;
      if (link) { if (l2 < SHORT * SHORT) continue; const l = Math.sqrt(l2), t = Math.abs(S[k + TX] * tz - S[k + TZ] * tx); if (!flip && l < LONG && l * t < BEND && Math.abs(dep - S[k + DEP]) < (dep > .03 ? .012 : .004) && Math.abs(sl - S[k + SL]) < .22) continue; }
      this.point(k, link, x, z, tx, tz, x + tz * W, z - tx * W, x - tz * W, z + tx * W, dep, sl, 0, (flip ? was : g) * m); S[k + SG] = g; if (fresh) S[k + DEP] = 0; // перед сменой стороны точка со старой: иначе занос прошёл бы через ноль на длинном отрезке
    }
  }
  stepPeer(dt, peer, road, ref) { // следы машины напарника в мультиплеере
    if (!peer || !peer.live || peer.air || road.kind !== 'snow' || !Number.isFinite(peer.x) || !Number.isFinite(peer.z)) return this.liftPeer();
    if (ref && Math.hypot(peer.x - ref.x, peer.z - ref.z) > 120) return this.liftPeer();
    const S = this.s, sp = (typeof peer.car === 'string' && ND.CARS && Object.hasOwn(ND.CARS, peer.car) ? ND.CARS[peer.car].p : null) || P, lf = sp.lf || P.lf, lr = sp.lr || P.lr, tw = sp.tw || P.tw;
    const CX = [lf, lf, -lr, -lr], CY = [-tw, tw, -tw, tw], sh = Math.sin(peer.h), ch = Math.cos(peer.h), v2 = Math.hypot(peer.u, peer.v);
    if (v2 < .4) return;
    const loc = road.locate(peer.x, peer.z, this.peerLi); this.peerLi = loc.i;
    const rx = Math.cos(loc.h), rz = Math.sin(loc.h), lk = loc.k || 0;
    const tx = (peer.u * sh + peer.v * ch) / v2, tz = (peer.v * sh - peer.u * ch) / v2, q = peer.v / v2, m = side(q), g = q * peer.u < 0 ? -1 : 1, sk = peer.skid || 0;
    for (let i = 0; i < 4; i++) {
      const k = (6 + i) * K, ox = sh * CX[i] + ch * CY[i], oz = -ch * CX[i] + sh * CY[i], x = peer.x + ox, z = peer.z + oz;
      const dx = x - S[k + PX], dz = z - S[k + PZ], l2 = dx * dx + dz * dz, link = S[k] && l2 < LEAP * 2 && S[k + TX] * tx + S[k + TZ] * tz > TURN;
      if (link && l2 < SHORT * SHORT * 2) continue;
      const e = (peer.x - loc.x + ox) * rz - (peer.z - loc.z + oz) * rx, wd = loc.d + ox * rx + oz * rz - lk * e * e / 2, ws = Math.max(0, loc.s + e / Math.max(.3, 1 - lk * wd));
      const loose = road.grip(ws, wd, this.g).loose, dep = tread(loose, Math.max(sk, m * .6), 1), sl = g * m;
      if (link) { const l = Math.sqrt(l2), t = Math.abs(S[k + TX] * tz - S[k + TZ] * tx); if (l < LONG && l * t < BEND && Math.abs(dep - S[k + DEP]) < (dep > .03 ? .012 : .004) && Math.abs(sl - S[k + SL]) < .22) continue; }
      const W = HW + HL * Math.abs(q) + PAD;
      this.point(k, link, x, z, tx, tz, x + tz * W, z - tx * W, x - tz * W, z + tx * W, dep, sl, 0, sl);
    }
  }
  leave(k, dx, dz) { // колесо оторвалось: дотянуть след до места отрыва и свести на нет. Так же, с нуля, он начинается после приземления
    const S = this.s, l = dx * S[k + TX] + dz * S[k + TZ]; if (l > .04 && dx * dx + dz * dz < LEAP) this.point(k, true, S[k + PX] + dx, S[k + PZ] + dz, S[k + TX], S[k + TZ], S[k + LX] + dx, S[k + LZ] + dz, S[k + RX] + dx, S[k + RZ] + dz, 0, S[k + SL], 0, 0);
  }
  // Колесо буксует на месте: нарисованного не исправить, поэтому яма растёт короткими отпечатками, каждый чуть сдвинут
  pit(k, w, dep, sh, ch, D) {
    const S = this.s; if (dep < S[k + PIT] + .0025) return; const n = Math.round(dep * 400) % 3 - 1, a = HL + n * .03, b = HL - n * .03, W = HW + PAD, sl = (S[k + SG] || 1) * D, x = w.x, z = w.z; S[k + PIT] = dep; S[k + T] = 0;
    this.push(x - sh * b - ch * W, z + ch * b - sh * W, x - sh * b + ch * W, z + ch * b + sh * W, x + sh * a - ch * W, z - ch * a - sh * W, x + sh * a + ch * W, z - ch * a + sh * W, dep, dep, 0, HL * 2, sl, sl, 0, 0);
  }
  /* Кузов зарылся в вал: полосу оставляют кромка, идущая первой (нос или корма), и борт, если машина летит боком. Полоса шириной с зарытую часть кромки: над чистой дорогой днище ничего не режет */
  body(car, sh, ch) {
    const S = this.s, Q = car.P || P, l = car.loc, R = car.road, E = 4 * K, B = 5 * K, room = R.width(l.s) - Math.abs(l.d), v2 = car.speed; if (room > 2.3) { S[E] = S[B] = 0; return; } if (v2 < .3) return;
    car.aim(); if (Q.hx * Math.abs(ch * car.rx + sh * car.rz) + Q.hz * Math.abs(sh * car.rx - ch * car.rz) < room) { S[E] = S[B] = 0; return; }
    if (Math.abs(car.u) > .25 * v2) { const g = car.u < 0 ? -1 : 1; this.edge(E, car, true, g, sh * g, -ch * g, LONG * .8); } else S[E] = 0;
    const g = car.v < 0 ? -1 : 1, q = Math.abs(car.v) / v2; if (q > .08) this.edge(B, car, false, g, ch * g, sh * g, clamp(.07 / q, .08, LONG * .8)); else S[B] = 0; // борт заметает косо: точки чаще, чтобы полоса легла раньше заднего колеса
  }
  edge(k, car, end, g, tx, tz, step) {
    const S = this.s, Q = car.P || P, x = car.x + tx * (end ? Q.hz : Q.hx), z = car.z + tz * (end ? Q.hz : Q.hx), dx = x - S[k + PX], dz = z - S[k + PZ], l2 = dx * dx + dz * dz; if (l2 < step * step) return; const R = car.road, half = end ? Q.hx : Q.hz, v2 = car.speed;
    for (let i = 0; i < 5; i++) { // t от левого конца кромки к правому, если смотреть по ходу
      const t = (i / 2 - 1) * half, a = end ? g * Q.hz : -g * t, b = end ? g * t : g * Q.hx; D5[i] = -1; if ((end ? car.u - car.r * b : car.v + car.r * a) * g < .06 * v2) continue; const o = car.spot(a, b), s = o.s, d = o.d; if (Math.abs(d) >= R.width(s)) D5[i] = R.at(s).y + R.ground(s, d) - car.y - car.p * a - car.q * b - CLEAR;
    }
    const near = l2 < LEAP; if (!cut()) { if (S[k] && near && !car.air) this.point(k, true, x, z, tx, tz, S[k + LX] + dx, S[k + LZ] + dz, S[k + RX] + dx, S[k + RZ] + dz, 0, S[k + SL], 1, 0); S[k] = 0; S[k + PX] = x; S[k + PZ] = z; return; } // полоса сходит на нет, а не обрывается стенкой
    const a = E3[0] * half - PAD, b = E3[1] * half + PAD, lx = x - tz * a, lz = z + tx * a, rx = x - tz * b, rz = z + tx * b, q = car.v * g / v2, sl = end ? Math.sign(q) * side(q) : car.u < 0 ? -.8 * g : .8 * g; if (!S[k] && near) this.point(k, false, x - dx, z - dz, tx, tz, lx - dx, lz - dz, rx - dx, rz - dz, 0, sl, 1, 0);
    this.point(k, S[k] && near && S[k + TX] * tx + S[k + TZ] * tz > TURN, x, z, tx, tz, lx, lz, rx, rz, E3[2], sl, 1, 0);
  }
}

/* ── Кто проехал раньше ── Траектория: чистая функция номера машины и места, поэтому на стыке участков следы сходятся сами */
const sat = k => (k *= 24) / Math.sqrt(1 + k * k), bell = n => { const a = Array.from({ length: n }, (_, i) => Math.sin((i + 1) / (n + 1) * Math.PI) ** 2), s = a.reduce((p, q) => p + q, 0); return a.map(v => v / s); }, AIM = bell(13), YAW = bell(11), NEXT = bell(17), PAST = bell(15);
const ROAM = 560, hits = new WeakMap(), crew = road => road.finish ? 3 : 2, Q = { d: 0, b: 0 };
const clash = (S, x, z, sh, ch, m) => S.some(t => { const dx = t.x - x, dz = t.z - z; return Math.abs(dx * sh - dz * ch) < P.hz + t.r + m && Math.abs(dx * ch + dz * sh) < P.hx + t.r + m; }); // предмет внутри прямоугольника кузова
// Раз в несколько сотен метров, на выходе крутого поворота, кто-то цепляет вал: кто, где, на сколько метров и как глубоко
function slip(road, m) {
  let M = hits.get(road); if (!M) hits.set(road, M = new Map()); let e = M.get(m); if (e !== undefined) return e; e = null; const a = m * ROAM, R = rng(road.seed * 977 + m * 131 + 5), who = Math.floor(R() * crew(road)), want = a + ROAM * lerp(.3, .7, R()), half = lerp(3, 7, R()), over = lerp(.5, 1.15, R()), K = road.k; road.ensure((a + ROAM) / DS + 40); let peak = 0, best = 1e9;
  for (let i = Math.ceil(Math.max(a, 80) / DS); i * DS < a + ROAM; i++) {
    const k = Math.abs(K[i]); if (k >= 1 / 75) { peak = Math.max(peak, k); continue; } const tight = peak >= 1 / 55; peak = 0; if (!tight) continue; const s = Math.ceil((i * DS - 9.5) / 25) * 25 + 12.5, far = Math.abs(s - want); // между вешками, они через 25 м
    if (far > best || s < a + 30 || s > a + ROAM - 30 || ['lake', 'village'].includes(road.zoneAt(s).type) || road.finish && Math.abs(s - road.finish) < 45) continue; let ok = true; for (let j = Math.floor((s - half - 8) / DS); j * DS < s + half + 8; j++) ok &&= Math.abs(K[j]) < 1 / 46; /* у более крутых стоят щиты */ if (ok) { best = far; e = { who, s, half, over, side: -Math.sign(K[i - 1]), free: null }; }
  }
  M.set(m, e); return e;
}
function free(road, e) { // деревья и столбы смотрим, только когда до места дошла очередь
  if (e.free !== null) return e.free; const S = []; for (let c = Math.floor((e.s - 30) / CHUNK_M); c <= Math.floor((e.s + 30) / CHUNK_M); c++) S.push(...road.solids(c)); e.free = true;
  for (let s = e.s - e.half - 8; s <= e.s + e.half + 8; s++) { const f = road.at(s), d = e.side * (f.w + e.over - P.tw), h = f.h - e.side * .1; if (clash(S, f.x + Math.cos(f.h) * d, f.z + Math.sin(f.h) * d, Math.sin(h), Math.cos(h), .12)) e.free = false; } return e.free;
}
// Место машины i у точки дороги n: d от оси, b занос кузова. Перед поворотом наружу, в повороте внутрь, на выходе снова наружу
function node(road, i, n) {
  road.ensure(n + 24); const A = road.k, w = road.w[n], s = n * DS, sd = road.seed, me = hash2(sd, i * 71 + 3), at = j => j < 0 ? 0 : sat(A[j]), z = n + Math.round(me * 2); let a = 0, t = 0, f = 0, p = 0; for (let j = 0; j < 13; j++) a += at(z + j - 6) * AIM[j]; for (let j = 0; j < 11; j++) t += at(n + j - 4) * YAW[j]; for (let j = 0; j < 17; j++) f += at(n + 6 + j) * NEXT[j]; for (let j = 0; j < 15; j++) p += at(n - 5 - j) * PAST[j];
  let b = Math.sign(t) * .45 * smooth(.30, .76, Math.abs(t)) * lerp(.6, 1, hash2(sd + 9, i * 31)) * (.8 + .4 * vnoise(s * .03, i * 9 + sd)); b = clamp(b, -.45, .45); const room = Math.max(.3, w - 1.1 - 1.7 * Math.abs(b)), on = Math.min(1, 1.25 * Math.abs(a)); // в заносе нос и корма торчат в стороны
  let d = room * Math.tanh(1.3 * a - (1 - on) * (.9 * f + .75 * p)) + (1 - on) * ((vnoise(s * .016 + i * 37.7, sd + i * 13) - .5) * 1.3 + (vnoise(s * .06 + i * 11, sd + i * 5) - .5) * .25); d = clamp(d, -room, room);
  const e = slip(road, Math.floor(s / ROAM)); if (e && e.who === i && Math.abs(s - e.s) < e.half + 22 && free(road, e)) { const g = 1 - smooth(e.half, e.half + 22, Math.abs(s - e.s)); d = lerp(d, e.side * (w + e.over - P.tw), g); b = lerp(b, -.10 * e.side, g); } Q.d = d; Q.b = b;
}
// Поза на пути s по таблице узлов (сплайн по четырём соседним): место, курс дороги h, кузов к дороге a, занос b. Ось дороги скруглена: сама она ломаная с шагом 2 м
function pose(road, D, B, n0, s, o) {
  const f = s / DS, i = Math.floor(f), t = f - i, u = 1 - t, j = i - n0, a = u * u * u / 6, c = t * t * t / 6, b = (3 * t * t * t - 6 * t * t + 4) / 6, e = 1 - a - b - c, X = road.x, Z = road.z, H = road.h, t2 = t * t, t3 = t2 * t, m = (t3 - 2 * t2 + t) * DS, n = (t3 - t2) * DS, p = 3 * t2 - 2 * t3, h = lerp(H[i], H[i + 1], t);
  o.s = s; o.h = h; o.k = lerp(road.k[i], road.k[i + 1], t); o.d = D[j - 1] * a + D[j] * b + D[j + 1] * e + D[j + 2] * c; o.b = B[j - 1] * a + B[j] * b + B[j + 1] * e + B[j + 2] * c; o.x = lerp(X[i], X[i + 1], p) + m * Math.sin(H[i]) + n * Math.sin(H[i + 1]) + Math.cos(h) * o.d; o.z = lerp(Z[i], Z[i + 1], p) - m * Math.cos(H[i]) - n * Math.cos(H[i + 1]) + Math.sin(h) * o.d;
  o.a = Math.atan2((-u * u * D[j - 1] + (3 * t2 - 4 * t) * D[j] + (1 + 2 * t - 3 * t2) * D[j + 1] + t2 * D[j + 2]) / 2 / DS, 1 - o.k * o.d) + o.b; return o;
}
function lineAt(road, i, s, o = {}) { const n0 = Math.max(0, Math.floor(s / DS) - 1), D = [], B = []; for (let n = n0; n < n0 + 4; n++) { node(road, i, n); D.push(Q.d); B.push(Q.b); } return pose(road, D, B, n0, Math.max(DS, s), o); }

const quad = (E, x, z, h, w, l, dep, kind) => { const s = Math.sin(h), c = Math.cos(h); E.push(x - s * l - c * w, z + c * l - s * w, x - s * l + c * w, z + c * l + s * w, x + s * l - c * w, z - c * l - s * w, x + s * l + c * w, z - c * l + s * w, dep, dep, 0, l * 2, 0, 0, kind, 0); };
/* Следы четырёх колёс и кузова одной машины. where(u, o): поза на пути u, next(u): следующая точка, tail(u): насколько смазан зад без заноса, deep(u): доля глубины. Полосы кузова ложатся в E раньше колёс */
function* trail(road, E, where, from, to, next, kind, deep, tail = null) {
  const o = {}, a = {}, b = {}, G = {}, C = new Float64Array(5 * 7), F = [], y = [0, 0, 0, 0]; let was = 0, nose = false, px = 0, pz = 0, v = ((from % WRAP) + WRAP) % WRAP, n = 0;
  const put = (A, j, k, u) => { const q = j * 7, w = v + u; A.push(C[q], C[q + 1], C[q + 2], C[q + 3], N[0], N[1], N[2], N[3], C[q + 4], N[4], v, w, C[q + 5], N[5], k, N[6]); }, keep = j => { for (let i = 0; i < 6; i++) C[j * 7 + i] = N[i]; }, N = new Float64Array(7);
  for (let u = from, u0 = from; ; n++) {
    where(u + L, a); const far = Math.abs(a.b); where(u - .2, a); where(u + .2, b); where(u, o); const h = o.h + o.a, sh = Math.sin(h), ch = Math.cos(h), s1 = Math.sin(a.h + a.a), c1 = Math.cos(a.h + a.a), s2 = Math.sin(b.h + b.a), c2 = Math.cos(b.h + b.a), sa = Math.sin(o.a), ca = Math.cos(o.a), age = deep(u), wide = road.width(o.s), off = Math.max(Math.abs(o.b), far), low = Math.abs(o.d) + P.hx * Math.abs(ca) + P.hz * Math.abs(sa) > wide + .05; let la = 0;
    for (let j = 0; j < 4; j++) {
      const A = X[j], B = Y[j]; let tx = b.x - a.x + (s2 - s1) * A + (c2 - c1) * B, tz = b.z - a.z - (c2 - c1) * A + (s2 - s1) * B; const l = Math.hypot(tx, tz); tx /= l; tz /= l; la = tx * ch + tz * sh; const q = j < 2 ? la * .3 : la; // перед доворачивает по ходу, зад идёт боком
      const x = o.x + sh * A + ch * B, z = o.z - ch * A + sh * B, along = A * ca - B * sa, d = o.d + A * sa + B * ca - o.k * along * along / 2, s = Math.max(0, o.s + along / Math.max(.3, 1 - o.k * d)), loose = road.grip(s, d, G).loose, sl = clamp(Math.sign(q) * side(q) + (j > 1 && tail ? tail(u) : 0), -.8, .8), W = HW * Math.sqrt(1 - q * q) + HL * Math.abs(q) + PAD;
      if (low) y[j] = road.at(s).y + road.ground(s, d) - P.sink * smooth(.74, 1, loose); N[0] = x + tz * W; N[1] = z - tx * W; N[2] = x - tz * W; N[3] = z + tx * W; N[4] = tread(loose, Math.abs(sl) * .6, 1) * age; N[5] = sl; N[6] = Math.sign(q) * side(q);
      if (n && (j > 1 || Math.max(was, off) > .018) && Math.max(N[4], C[j * 7 + 4]) > .0012) put(F, j, kind, u - u0); keep(j); // на прямой зад пройдёт ровно по переду (u + L: его очередь): второй раз не кладём. На льду следа нет
    }
    const x = o.x + sh * P.hz, z = o.z - ch * P.hz, dx = x - px, dz = z - pz; let dug = false; px = x; pz = z; if (low) { // днище лежит на плоскости колёс, как у стоящей машины
      const p = (y[0] + y[1] - y[2] - y[3]) / (2 * L), r = (y[1] + y[3] - y[0] - y[2]) / (4 * P.tw), y0 = (y[0] + y[1] + y[2] + y[3]) / 4 + p * (P.lr - P.lf) / 2 + p * P.hz + CLEAR; for (let i = 0; i < 5; i++) { const B = (i / 2 - 1) * P.hx, along = P.hz * ca - B * sa, d = o.d + P.hz * sa + B * ca - o.k * along * along / 2, s = Math.max(0, o.s + along / Math.max(.3, 1 - o.k * d)); D5[i] = Math.abs(d) < road.width(s) ? -1 : road.at(s).y + road.ground(s, d) - y0 - r * B; }
      if (dug = cut()) { const l = E3[0] * P.hx - PAD, r = E3[1] * P.hx + PAD; if (!nose) for (let i = 0; i < 6; i++) C[28 + i] = i < 4 ? (i & 1 ? z + sh * (i < 2 ? l : r) - dz : x + ch * (i < 2 ? l : r) - dx) : 0; N[0] = x + ch * l; N[1] = z + sh * l; N[2] = x + ch * r; N[3] = z + sh * r; N[4] = E3[2] * age; N[5] = Math.sign(la) * side(la); N[6] = 0; }
    }
    if (!dug && nose) for (let i = 0; i < 7; i++) N[i] = i < 4 ? C[28 + i] + (i & 1 ? dz : dx) : 0; if (n && (dug || nose)) put(E, 4, 1, u - u0); if (dug) keep(4); nose = dug; // полоса начинается и кончается нулевой глубиной
    was = off; v = (v + u - u0) % WRAP; if (u >= to) break; u0 = u; const e = next(u); u = to - e < .4 ? to : e; if (n % 24 === 23) yield;
  }
  for (const q of F) E.push(q);
}

/* ── Отпечатки участка c: 80 м дороги ── */
function* marks(road, c) {
  const s0 = c * CHUNK_M, s1 = s0 + CHUNK_M, E = [], R = rng(road.seed * 409 + c * 61 + 23), n0 = c * CHUNK_M / DS - 3, n = CHUNK_M / DS + 8, storm = road.time === 'storm', cars = crew(road), old = storm ? .4 : 1, S = []; road.ensure(n0 + n + 24); road.grove(c); yield; for (const k of [c - 1, c + 1]) if (k >= 0) { road.grove(k); yield; } for (const k of [c - 1, c, c + 1]) if (k >= 0) S.push(...road.solids(k)); yield; for (const s of [s0, s1 + 20]) { const e = slip(road, Math.floor(s / ROAM)); yield; if (e && e.s > s0 - 40 && e.s < s1 + 40 && e.free === null) { free(road, e); yield; } }
  // Лунка у ствола: под кроной снега меньше
  for (const t of road.grove(c)) if (Math.abs(t.d) - road.width(t.s) < 16) { const y = t.kind === 2, r = y ? .35 : .55 + 6 * t.r; quad(E, t.x, t.z, t.yaw, r, r, y ? lerp(.06, .09, t.yaw / 6.3) : lerp(.09, .16, t.yaw / 6.3), 2); }
  yield; if (!['village'].includes(road.zoneAt(s0 + 40).type) && R() < .35) hare(road, c, R, S, E, old); yield;
  for (let i = 0; i < cars; i++) {
    const D = new Float64Array(n), B = new Float64Array(n); for (let j = Math.max(0, -n0); j < n; j++) { node(road, i, n0 + j); D[j] = Q.d; B[j] = Q.b; } yield; const last = i === cars - 1, from = Math.max(8, s0), bend = j => Math.abs(road.k[n0 + j]) + Math.abs(D[j - 1] - 2 * D[j] + D[j + 1]) / DS / DS + 1.3 * Math.abs(B[j - 1] - 2 * B[j] + B[j + 1]) / DS / DS, w = u => Math.abs(D[Math.round(u / DS) - n0]) > road.width(u) - 1.05;
    yield* trail(road, E, (u, o) => pose(road, D, B, n0, u, o), from, s1, u => { const j = Math.floor(u / DS) - n0; return u + (w(u) ? 1 : clamp(Math.sqrt(.055 / Math.max(bend(j), bend(j + 1), 1e-4)), .9, 2.5)); }, last ? 0 : 5, u => (last ? 1 : lerp(.55, .8, i / cars) * old) * smooth(6, 12, u), u => { let p = 0; const k = Math.floor(u / DS); for (let j = 0; j < 15; j++) p += k - 5 - j < 0 ? 0 : lerp(sat(road.k[k - 5 - j]), sat(road.k[k - 4 - j]), u / DS - k) * PAST[j]; return -.35 * p; }); yield; // на выходе из поворота под газом зад смазывает рисунок
  }
  yield* yards(road, c, R, S, E, old); return new Float32Array(E);
}
// Заяц: пересекает дорогу или бежит вдоль опушки, петляет, стволы обходит. На укатанной дороге и на льду следа не видно
function hare(road, c, R, S, E, old) {
  let near; const s0 = c * CHUNK_M, all = [...S], wrap = a => Math.atan2(Math.sin(a), Math.cos(a)); for (const k of [c - 1, c, c + 1]) if (k >= 0) for (const t of road.grove(k)) if (t.kind === 2) all.push(t);
  let cross = R() < .6, back = R() < .5 ? -1 : 1, s = s0 + lerp(18, 62, R()), q = R() < .5 ? -1 : 1, turn = 0, i = Math.floor(s / DS); const f = road.at(s), d = q * (f.w + (cross ? lerp(6, 11, R()) : lerp(3.5, 7, R()))), clear = (x, z, a, b) => near.every(t => { const dx = a - x, dz = b - z, u = clamp(((t.x - x) * dx + (t.z - z) * dz) / (dx * dx + dz * dz), 0, 1); return Math.hypot(x + dx * u - t.x, z + dz * u - t.z) > t.r + .4; });
  let x = f.x + Math.cos(f.h) * d, z = f.z + Math.sin(f.h) * d, h = f.h + (cross ? -q * Math.PI / 2 + (R() - .5) * 1.1 : back > 0 ? 0 : Math.PI);
  for (let n = 18 + Math.floor(R() * 22); n > 0; n--) {
    const l = road.locate(x, z, i), e = Math.abs(l.d) - l.w, g = Math.sign(l.d) || 1; i = l.i; if (l.s < s0 + 3 || l.s > s0 + CHUNK_M - 3 || e > 16) break; if (cross && g !== q && e > 2.5) cross = false;
    turn = clamp(turn * .6 + (R() - .5) * .5, -.5, .5); h += turn + (R() < .07 ? (R() < .5 ? -1.3 : 1.3) : 0); if (!cross) h += wrap(l.h + (back > 0 ? 0 : Math.PI) + clamp((5.5 - e) * .14, -.7, .7) * g * back - h) * .28;
    near = all.filter(t => Math.abs(t.x - x) < 4 && Math.abs(t.z - z) < 4); const st = lerp(1.1, 2.2, R()), a = [0, .35, -.35, .7, -.7, 1.1, -1.1, 1.7, -1.7].find(a => clear(x, z, x + Math.sin(h + a) * st, z - Math.cos(h + a) * st)); if (a === undefined) break; h += a; x += Math.sin(h) * st; z -= Math.cos(h) * st;
    const t = road.locate(x, z, i); if (road.grip(t.s, t.d).loose > .8 && clear(x, z, x + 1e-3, z)) quad(E, x, z, h, .17, .25, lerp(.03, .05, R()) * Math.sqrt(old), 4);
  }
}
/* ── Посёлок: заезды к стоящим машинам и тропинки ── Дома, заборы и калитки там же, где их ставит snow.js */
function* yards(road, c, R, S, E, old) {
  const s0 = c * CHUNK_M, s1 = s0 + CHUNK_M, posts = road.posts(c), vil = s => road.zoneAt(s).type === 'village', me = crew(road) - 1, spot = (s, d) => { const f = road.at(s); return [f.x + Math.cos(f.h) * d, f.z + Math.sin(f.h) * d]; };
  for (const p of posts) if (p.kind === 'car') { // дуга от колеи через вал: носом вперёд, а если мешает столб, то задом с другой стороны
    const [px, pz] = spot(p.s, p.d), other = S.filter(t => { const l = Math.hypot(t.x - px, t.z - pz); return l < 34 && (t.r !== .34 || l > 2.75); }), face = Math.cos(p.yaw) > 0 ? 1 : -1, off = Math.sin(p.yaw) * face, n = E.length;
    const way = (g, len) => (u, o) => { const t = clamp(u / len, 0, 1), w = t * t * t * (10 - 15 * t + 6 * t * t), v = 30 * t * t * (1 - t) * (1 - t) / len; lineAt(road, me, p.s - g * (len - u), o); const far = p.d - o.d, dd = g * Math.tan(o.a - o.b) * (1 - o.k * o.d) * (1 - w) + far * v, c = Math.cos(o.h), s = Math.sin(o.h), d = lerp(o.d, p.d, w); o.x += c * (d - o.d); o.z += s * (d - o.d); o.d = d; o.b = P.lr * g * far * 60 * t * (1 - t) * (1 - 2 * t) / len / len / (1 + dd * dd); /* на малом ходу зад срезает угол */ o.a = Math.atan2(dd, g * (1 - o.k * d)) + o.b + off * w; return o; };
    let where = null, far = 0; const o = {}; for (const g of [face, -face]) for (const len of [19, 16.5, 22, 25]) { if (where || p.s - g * len < 10) continue; const w = way(g, len); let ok = true; for (let u = 0; ok && u <= len; u += .8) { w(u, o); ok = !clash(other, o.x, o.z, Math.sin(o.h + o.a), Math.cos(o.h + o.a), .10); } if (ok) { where = w; far = len; } } yield;
    if (where) yield* trail(road, E, where, 0, far, u => u + .9, 5, () => .85 * old); yield;
  }
  const homes = []; for (const k of [c - 1, c, c + 1]) if (k >= 0) for (const p of road.posts(k)) if (p.kind === 'house') { const [x, z] = spot(p.s, p.d), a = road.at(p.s).h + p.yaw; homes.push({ ...p, x, z, c: Math.cos(a), n: Math.sin(a) }); }
  const inside = (x, z, m) => homes.some(p => { const dx = x - p.x, dz = z - p.z, a = dx * p.c + dz * p.n, b = dz * p.c - dx * p.n; return Math.abs(a) < p.len / 2 + m && Math.abs(b) < p.w / 2 + m || Math.abs(a - p.len / 2 - 1.1) < 1.2 + m && Math.abs(b + p.w * .2) < 1.2 + m; }); // второй прямоугольник: сени, они бывают не у всех
  function walk(pts, near, s) { // шаги по точкам пути; путь сквозь дом или столб не годится целиком
    let [x, z] = pts[0], i = 1, foot = R() < .5 ? -1 : 1, h = Math.atan2(pts[1][0] - x, z - pts[1][1]); const A = [];
    for (let n = 0; n < 44 && i < pts.length; n++) { let dx = pts[i][0] - x, dz = pts[i][1] - z; if (Math.hypot(dx, dz) < .9) { i++; continue; } const w = Math.atan2(dx, -dz) - h, st = lerp(.62, .72, R()); h += clamp(Math.atan2(Math.sin(w), Math.cos(w)), -.8, .8) + (R() - .5) * .10; x += Math.sin(h) * st; z -= Math.cos(h) * st; if (inside(x, z, .25) || near.some(t => Math.hypot(t.x - x, t.z - z) < t.r + .22)) return false; A.push([x + Math.cos(h) * .09 * foot, z + Math.sin(h) * .09 * foot, h + foot * .10]); foot = -foot; }
    if (A.length < 5) return false; for (const [x, z, h] of A) { const l = road.locate(x, z, Math.floor(s / DS)), t = road.grip(l.s, l.d).loose; if (l.s > 6 && t > .8) quad(E, x, z, h, .104, .248, lerp(.05, .12, smooth(.8, 1, t) * lerp(.5, 1, R())) * Math.sqrt(old), 3); } return true;
  }
  for (let s = Math.max(27, Math.ceil(s0 / 27) * 27); s < s1; s += 27) if (vil(s - 14) && vil(s + 14)) for (const q of [-1, 1]) {
    if (hash2(s, road.seed + q) < .16) continue; const W = road.width(s), gate = spot(s + 1.5, q * (W + 4.6)), near = S.filter(t => Math.hypot(t.x - gate[0], t.z - gate[1]) < 26), home = homes.find(p => p.d * q > 0 && Math.abs(p.s - s) < 3), go = (n, f) => { for (let i = 0; i < n && !walk(f(), near, s); i++); };
    let door = spot(s + 1.5 + (R() - .5) * 8, q * (W + 8.5)); if (home) for (let t = 1; t > 0; t -= .04) { const x = lerp(home.x, gate[0], t), z = lerp(home.z, gate[1], t); if (inside(x, z, .4)) break; door = [x, z]; }
    if (R() < .85) go(5, () => { const a = s + 1.5 + (R() - .5) * 9; return [door, gate, spot(a, q * (road.width(a) - .3))]; });
    if (R() < .65) go(5, () => { const g = R() < .5 ? -1 : 1, m = 2 + Math.floor(R() * 4), A = [gate]; for (let i = 1; i <= m; i++) { const a = s + 1.5 + g * i * 4; A.push(spot(a, q * (road.width(a) + 4.12 + (R() - .5) * .1))); } return A; });
    if (R() < .4) go(4, () => { const a = s + (R() < .5 ? -1 : 1) * lerp(7, 11, R()); return [door, spot((s + a) / 2, q * (W + lerp(5.6, 7, R()))), spot(a, q * (W + lerp(6, 13, R())))]; }); yield;
  }
}
// Прошлась ли по точке (x, z) чужая машина: глубокая колея или борозда. D: отпечатки участка
const flattened = (D, x, z) => { for (let i = 0; i < D.length; i += 16) { const t = D[i + 14]; if (t > 1 && t < 5 || Math.max(D[i + 8], D[i + 9]) < .05 || Math.abs(D[i] - x) > 4 || Math.abs(D[i + 1] - z) > 4) continue; let n = 0; for (const [a, b] of [[0, 2], [2, 6], [6, 4], [4, 0]]) n += Math.sign((D[i + b] - D[i + a]) * (z - D[i + a + 1]) - (D[i + b + 1] - D[i + a + 1]) * (x - D[i + a])); if (Math.abs(n) === 4) return true; } return false; };
Object.assign(ND, { Tracks, marks, lineAt, flattened });
})();
