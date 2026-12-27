'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
for (const f of ['core', 'road', 'stage', 'car']) require('./js/' + f + '.js');
const { Road, Stage, Car, Traffic, Drift, pilot, STEP, DS } = globalThis.ND, bench = require('./tools/handling.cjs'), D = 180 / Math.PI;
const S = require('./tools/sdf.cjs');
const idle = { steer: 0, gas: 0, brake: 0, hand: false };
const run = (car, sec, inp, each) => { for (let i = 0; i < sec / STEP; i++) { car.step(STEP, typeof inp === 'function' ? inp(car, i * STEP) : { ...idle, ...inp }); each?.(car, i * STEP); } return car; };

test('одинаковый seed даёт одинаковую дорогу, разный даёт разную', () => {
  const a = new Road(7), b = new Road(7), c = new Road(8); for (const r of [a, b, c]) r.ensure(3000);
  assert.deepEqual(a.x, b.x); assert.notDeepEqual(a.x, c.x);
});
test('дорога гладкая и не пересекает сама себя', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const r = new Road(seed); r.ensure(6000);
    for (let i = 1; i < 6000; i++) { assert.ok(Math.abs(r.k[i]) < 1 / 24, 'слишком резкий поворот'); assert.ok(Math.abs(r.k[i] - r.k[i - 1]) < .012, 'рывок кривизны'); assert.ok(Math.abs(r.g[i]) < .06); assert.ok(Math.abs(r.h[i]) < 1.35, 'курс ушёл назад: ' + r.h[i]); }
    for (let i = 0; i < 5900; i += 7) for (let j = i + 25; j < Math.min(5999, i + 260); j += 5) assert.ok(Math.hypot(r.x[i] - r.x[j], r.z[i] - r.z[j]) > 17, `seed ${seed}: витки слишком близко`);
  }
});
test('locate находит смещение от оси', () => {
  const r = new Road(3), s = 700, c = r.at(s), p = r.locate(c.x + Math.cos(c.h) * 3, c.z + Math.sin(c.h) * 3, 348);
  assert.ok(Math.abs(p.d - 3) < .1); assert.ok(Math.abs(p.s - s) < 1);
});
test('подсказка называет сторону поворота', () => {
  const r = new Road(3); let seen = 0; for (let s = 0; s < 5000; s += 60) { const n = r.note(s); if (!n) continue; seen++; const k = r.k[Math.ceil((s + n.dist) / DS) + 3]; assert.equal(Math.sign(k), n.sign); assert.ok(n.speed > 10 && n.speed < 60); } assert.ok(seen > 30);
});
test('разгон, максимальная скорость и торможение правдоподобны', () => {
  const c = new Car(bench.WET); let t100 = 0; run(c, 40, { gas: 1 }, (q, t) => { if (!t100 && q.u > 27.8) t100 = t; });
  assert.ok(t100 > 5 && t100 < 7.5, '0–100 за ' + t100.toFixed(1)); assert.ok(c.u > 50 && c.u < 75, 'максималка ' + (c.u * 3.6).toFixed(0)); assert.ok(Math.abs(c.x) < .5, 'уводит с прямой');
  c.u = 27.8; c.v = c.r = 0; c.sync(); const z = c.z; run(c, 6, { brake: 1 }, q => { if (q.u < .5) q.stop ??= q.z; }); const d = z - c.stop; assert.ok(d > 30 && d < 65, 'тормозной путь ' + d.toFixed(0));
});
test('ручник срывает в занос, машина ловится без разворота', () => {
  const c = new Car(bench.WET); c.u = 25; c.gear = 2; c.sync(); let peak = 0; run(c, .55, { steer: 1, hand: true, gas: .3 }, q => peak = Math.max(peak, Math.abs(q.beta))); run(c, 1.2, { steer: .5, gas: 1 }, q => peak = Math.max(peak, Math.abs(q.beta)));
  assert.ok(peak > .28, 'занос слишком слабый: ' + peak.toFixed(2)); assert.ok(peak < 1.4, 'развернуло: ' + peak.toFixed(2)); assert.ok(c.h > .3, 'поворот не в ту сторону');
  run(c, 3, { gas: .2 }); assert.ok(Math.abs(c.beta) < .12, 'не выровнялась: ' + c.beta.toFixed(2)); assert.ok(c.u > 8);
});
test('стена не выпускает с дороги и повреждает по силе удара', () => {
  const r = new Road(2), soft = new Car(r, 20); soft.u = 15; soft.h += .12; run(soft, 3, { gas: .3 }); assert.ok(Math.abs(soft.loc.d) < 6.2); assert.ok(soft.hull > 80, 'касание: ' + soft.hull);
  const hard = new Car(r, 20); hard.u = 45; hard.h += .9; run(hard, 1.5, {}); assert.ok(hard.hull < 45, 'удар: ' + hard.hull); assert.ok(Math.abs(hard.loc.d) < 6.6);
});
test('автопилот проезжает спринт и длинные дороги', () => {
  const sp = new Road(77, { sprint: 3200 }), c = new Car(sp); let t = 0; while (c.loc.s < 3200 && t < 200 && !c.wrecked) { c.step(STEP, pilot(c, sp)); t += STEP; } assert.ok(c.loc.s >= 3200, `встал на ${c.loc.s.toFixed(0)} м, корпус ${c.hull.toFixed(0)}`); assert.ok(t > 60 && t < 170, 'время ' + t.toFixed(1)); assert.ok(c.hull > 60);
  for (let seed = 1; seed <= 12; seed++) { const r = new Road(seed), q = new Car(r); for (let i = 0; i < 150 / STEP && !q.wrecked; i++) q.step(STEP, pilot(q, r)); assert.ok(!q.wrecked, `seed ${seed}: разбился на ${q.loc.s.toFixed(0)} м`); assert.ok(q.loc.s > 2500, `seed ${seed}: ${q.loc.s.toFixed(0)} м`); }
});
test('трафик можно обогнать, опасный обгон засчитывается, таран ломает машину', () => {
  let passes = 0, dist = 0; for (let seed = 1; seed <= 6; seed++) { const r = new Road(seed), c = new Car(r), tr = new Traffic(r, seed); for (let i = 0; i < 90 / STEP && !c.wrecked; i++) { c.step(STEP, pilot(c, r, { traffic: tr, pace: .72 })); tr.step(STEP, c, () => passes++); } dist += c.loc.s; } assert.ok(dist / 6 > 900, 'средняя дистанция ' + (dist / 6).toFixed(0));
  { const r = new Road(1), c = new Car(r, 12, 2.4), tr = new Traffic(r, 1); tr.next = 1e9; tr.cars = [{ s: 50, d: 0, to: 0, v: 12, t: 99, passed: false }]; c.u = 28; c.gear = 2; c.sync(); passes = 0; run(c, 3, { gas: .5 }, () => tr.step(STEP, c, (gap, side) => { passes++; assert.ok(gap > 2 && gap < 2.75); assert.equal(side, -1, 'обогнали слева от себя'); })); assert.equal(passes, 1, 'обгон впритирку не засчитан'); assert.equal(c.hull, 100); }
  const r = new Road(1), c = new Car(r), tr = new Traffic(r, 1); tr.next = 1e9; tr.cars = [{ s: 60, d: 0, to: 0, v: 12, t: 99, passed: false }]; c.u = 45; run(c, 2, { gas: 1 }, () => tr.step(STEP, c)); assert.ok(c.hull < 30, 'корпус ' + c.hull);
});
test('занос копит очки с множителем, удар их сжигает', () => {
  const d = new Drift(), c = { beta: .5, u: 22, speed: 25, wrecked: false }; for (let i = 0; i < 3 / STEP; i++) d.step(STEP, c); assert.ok(d.mult >= 3); assert.ok(d.run > 100); c.beta = 0; for (let i = 0; i < 1 / STEP; i++) d.step(STEP, c); assert.ok(d.total > 300); assert.ok(d.bank > 300);
  c.beta = .5; for (let i = 0; i < 1 / STEP; i++) d.step(STEP, c); const t = d.total; assert.ok(d.lose()); assert.equal(d.run, 0); assert.equal(d.total, t);
});
test('модель из функций расстояния замкнута, упрощение не портит форму', () => {
  const n = S.SUB(.002, S.box([0, 0, 0], [.05, .03, .02], .006), S.slab(S.frame([0, 0, .02]), (x, y) => Math.abs(S.rr(x, y, .03, .015, .004)) - .001, [.032, .017], -.003, .01, .0005)), raw = S.mesh(n, .0014), m = S.simplify({ v: raw.v.slice(), t: raw.t.slice() }, n.f, { tol: .0002, eps: .0003 }); // simplify меняет переданную сетку
  for (const q of [raw, m]) { const e = new Map(); for (let i = 0; i < q.t.length; i += 3) for (let k = 0; k < 3; k++) { const a = q.t[i + k], b = q.t[i + (k + 1) % 3], id = a < b ? a * 1e6 + b : b * 1e6 + a; e.set(id, (e.get(id) || 0) + 1); } assert.ok([...e.values()].every(c => c === 2), 'дырка в сетке'); }
  assert.ok(m.t.length < raw.t.length / 10, 'почти не упростилась'); for (let i = 0; i < m.v.length; i += 3) assert.ok(Math.abs(n.f(m.v[i], m.v[i + 1], m.v[i + 2])) < .0004);
});
test('на клавиатуре машина управляема: руль −1/0/1 и запаздывание 0,15 с', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const r = new Road(seed), c = new Car(r), tr = new Traffic(r, seed), line = []; let q = { ...idle, gas: 1 };
    for (let t = 0; t < 90 && !c.wrecked; t += STEP) { const a = pilot(c, r, { pace: .7, traffic: tr }); line.push({ steer: Math.abs(a.steer) > .33 ? Math.sign(a.steer) : 0, gas: a.gas > .3 ? 1 : 0, brake: a.brake > .25 ? 1 : 0, hand: false }); if (line.length > 18) q = line.shift(); c.step(STEP, q); tr.step(STEP, c); }
    assert.ok(!c.wrecked, `seed ${seed}: разбился на ${c.loc.s.toFixed(0)} м`);
  }
});
test('занос ручником на настоящих поворотах получается без аварии', () => {
  let ok = 0, n = 0;
  for (let seed = 1; seed <= 8; seed++) { const r = new Road(seed); for (let s = 100; s < 3500; s += 20) {
    const nt = r.note(s, 60); if (!nt || nt.dist > 30 || nt.dist < 18 || nt.radius > 60 || nt.angle < .7) continue; const c = new Car(r, s); c.u = Math.min(27, nt.speed * 1.12); c.gear = 2; let peak = 0; n++;
    for (let t = 0; t < 4.2; t += STEP) { const a = pilot(c, r, { pace: .95 }), hand = t > .75 && t < 1.15; c.step(STEP, { steer: hand ? nt.sign : Math.abs(a.steer) > .25 ? Math.sign(a.steer) : 0, gas: t < .4 ? .3 : hand || a.gas > .3 ? 1 : 0, brake: 0, hand }); peak = Math.max(peak, Math.abs(c.beta)); }
    if (c.hull > 70 && peak > .2) ok++; s += 150; } }
  assert.ok(n > 15); assert.ok(ok / n > .9, `${ok} из ${n}`);
});

/* Новая физика: вес, срыв, покрытие, вал, полёт, стоянка */
test('манёвры на снегу и мокром асфальте укладываются в замеры стенда', () => {
  const o = bench.checks(), bad = o.filter(q => !q.ok); assert.deepEqual(bad.filter(q => q.w === 3).map(q => q.n + ' ' + q.v.toFixed(1)), []); assert.ok(bad.length < 3, bad.map(q => q.n + ' ' + q.v.toFixed(1)).join('; '));
});
test('под газом срывает плавно, без ступенек, а на брошенном газе машина выпрямляется', () => {
  const R = bench.run('газПраво'); for (let i = 42; i < 180; i++) { const a = R[i - 12].beta - R[i].beta, b = R[i - 6].beta - R[i].beta; assert.ok(a > -.3, 'снос пошёл назад на ' + R[i].t.toFixed(2)); assert.ok(Math.abs(b * 2 - a) < 1.2, 'ступенька на ' + R[i].t.toFixed(2)); }
  const S = bench.run('сброс'), t = S.findIndex(r => r.beta === Math.min(...S.map(q => q.beta))); assert.ok(S[t].beta < -9); assert.ok(Math.abs(S[S.length - 1].beta) < 2, 'не выпрямилась'); assert.ok(Math.max(...S.slice(t).map(r => r.beta)) < 6, 'хлестнула в другую сторону');
});
test('лёд держит вдвое слабее снега, в глубоком скольжении снег не отпускает', () => {
  const ice = bench.flat(.3, .08, 'ice'), arc = road => { const R = bench.play(road, [[0, 'right', 1]], 1.5, 12, 0); return Math.abs(R[R.length - 1].ay); }, slide = road => { const c = new Car(road, 50); c.v = 9; c.u = -.5; c.sync(); run(c, .5, {}); return 2 * (9 - c.speed) / road.grip(0, 0).mu / 9.81; };
  const a = arc(bench.SNOW), b = arc(ice); assert.ok(a / b > 1.7 && a / b < 2.4, `${a.toFixed(1)} против ${b.toFixed(1)}`); assert.ok(slide(bench.SNOW) > .85, 'снег отпустил'); assert.ok(slide(ice) < slide(bench.SNOW), 'лёд держит боком как снег');
});
test('крен наружу, клевок и присед; стоя на уклоне машина не ползёт и не дрожит', () => {
  const c = new Car(bench.WET, 50); c.u = 16; c.gear = 1; c.sync(); run(c, 1, { steer: 1 }); assert.ok(c.roll * D < -1 && c.roll * D > -5, 'крен ' + (c.roll * D).toFixed(1)); assert.ok(c.wheels[0].load > c.wheels[1].load * 1.3, 'вес не ушёл наружу'); c.reset(50); c.u = 20; c.gear = 1; c.sync(); run(c, .6, { brake: 1 }); assert.ok(c.pitch * D < -.8, 'клевок ' + (c.pitch * D).toFixed(1)); c.reset(50); run(c, 1, { gas: 1 }); assert.ok(c.pitch * D > .5, 'присед ' + (c.pitch * D).toFixed(1));
  const r = new Stage(2); let S = 0; for (let s = 3500; s < 4300; s += 4) if (Math.abs(r.at(s).g) > Math.abs(r.at(S).g)) S = s; for (const [yaw, inp] of [[0, {}], [1.57, {}], [.5, { hand: true }]]) { const q = new Car(r, S, 1); q.h += yaw; q.sync(); const x = q.x, z = q.z; run(q, 2, inp); const y = q.y; let shake = 0; run(q, 4, inp, k => shake = Math.max(shake, Math.abs(k.y - y))); assert.ok(Math.hypot(q.x - x, q.z - z) < .001, 'сползла'); assert.ok(shake < 1e-4, 'дрожит'); }
  const q = new Car(r, S); run(q, 1.5, { brake: 1 }); assert.ok(q.u < -2, 'тормоз на месте не включил задний ход');
});
test('снежный вал не стена: под углом отпускает, дерево твёрдое', () => {
  const r = new Stage(1), go = (deg, kmh, inp, sec) => { const c = new Car(r, 700, r.width(700) - 1.6); c.h += deg / D; c.u = kmh / 3.6; c.gear = 1; c.sync(); let e = -9; run(c, sec, inp, q => e = Math.max(e, Math.abs(q.loc.d) - r.width(q.loc.s))); return { c, e }; }, away = q => pilot(q, r, { pace: .7 });
  for (const [deg, kmh] of [[10, 40], [20, 40], [35, 20]]) { const { c, e } = go(deg, kmh, away, 4); assert.ok(e > -1, 'не доехала до вала'); assert.ok(c.hull > 95 && Math.abs(c.loc.d) < r.width(c.loc.s) && c.u > 4, `${deg}°, ${kmh} км/ч: d ${c.loc.d.toFixed(1)}, корпус ${c.hull.toFixed(0)}`); }
  let out = 0; for (let k = 1; k <= 12; k++) if (bench.dig(k) < 99) out++; assert.ok(out >= 10, 'выехала из снега ' + out + ' раз из 12');
  const wood = { ...bench.SNOW, width: () => -3, rail: () => 60, solids: k => k === 0 ? [{ x: .3, z: -40, r: .22, kind: 'tree' }] : [] }, hit = kmh => { const c = new Car(wood, 20); c.u = kmh / 3.6; c.gear = 1; c.sync(); run(c, 4, { gas: .3 }); return c; }; assert.ok(hit(72).wrecked, 'дерево на 72 км/ч должно разбить машину'); const soft = hit(25); assert.ok(!soft.wrecked && soft.hull < 95 && soft.hits.some(h => h.kind === 'tree'));
});
test('с трамплина отрывается, садится на подвеску и едет дальше', () => {
  let n = 0; for (let k = 1; k <= 8; k++) { const r = new Stage(k, { hard: .6 }); r.ensure(3000); const j = r.crests.find(c => c.jump && c.s > 200); if (!j) continue; const c = new Car(r, j.s - 40); c.u = 25; c.gear = 2; c.sync(); let air = 0, tilt = 0; run(c, 2.8, q => ({ ...idle, steer: pilot(q, r).steer, gas: q.u < 25 ? .5 : 0 }), q => { if (q.air) air += STEP; tilt = Math.max(tilt, Math.abs(q.pitch - Math.atan(q.loc.g)) * D, Math.abs(q.roll) * D); }); n++; assert.ok(air > .3 && air < .8, `seed ${k}: в воздухе ${air.toFixed(2)} с`); assert.ok(tilt < 16 && Math.abs(c.beta) < .15 && c.hull > 90 && Math.abs(c.loc.d) < 4, `seed ${k}: наклон ${tilt.toFixed(0)}°, корпус ${c.hull.toFixed(0)}`); } assert.ok(n > 5);
});
test('пилот проходит зимние допы, занос на снегу считается с малой скорости', () => {
  const times = [.7, 1].map(pace => { let sum = 0; for (let k = 1; k <= 3; k++) { const r = new Stage(k, { hard: .8, zones: [['forest', 700], ['lake', 400], ['pass', 600]] }), c = new Car(r); let t = 0; for (; c.loc.s < r.length && t < 300 && !c.wrecked; t += STEP) c.step(STEP, pilot(c, r, { pace })); assert.ok(c.loc.s >= r.length && c.hull > 80, `seed ${k}, темп ${pace}: ${c.loc.s.toFixed(0)} м, корпус ${c.hull.toFixed(0)}`); sum += t; } return sum; }); assert.ok(times[1] < times[0] * .9, 'темп не влияет на время');
  const slow = { beta: .5, u: 6, speed: 7, wrecked: false }, snow = new Drift(), city = new Drift(); for (let i = 0; i < 60; i++) { snow.step(STEP, { ...slow, road: { kind: 'snow' } }); city.step(STEP, slow); } assert.ok(snow.run > 0); assert.equal(city.run, 0);
});

/* Потери управления и удары: каждая из этих бед была в прежней модели */
const go = (road, kmh, gear, sec, inp, each, s = 50) => { const c = new Car(road, s); c.u = kmh / 3.6; c.gear = gear; c.sync(); return run(c, sec, (q, t) => ({ ...idle, ...(typeof inp === 'function' ? inp(t, q) : inp) }), each); }, ICE = bench.flat(.3, .08, 'ice');
const slide = (road, kmh, gear, deg, sec, then, each) => { let t0 = 0; const seen = []; return go(road, kmh, gear, sec, (t, c) => { seen.push(c.beta * D); const b = seen.length > .18 / STEP ? seen.shift() : 0; if (!t0 && c.beta * D < -deg) t0 = t; return !t0 ? { steer: 1, gas: 1, hand: t > .08 && t < .5 } : t < t0 + .18 ? { steer: 1, gas: 1 } : then(b); }, c => t0 && each(c)); }; // занос ручником до deg, дальше ведёт then по сносу, увиденному с опозданием
test('тормоз прощает: в заносе не раскручивает, с рулём ведёт нос куда повёрнут руль, летящую боком останавливает', () => {
  for (const [name, road, kmh, gear, lim] of [['снег', bench.SNOW, 75, 2, 45], ['асфальт', bench.WET, 90, 2, 60], ['лёд', ICE, 55, 0, 45]]) { let deep = 0; slide(road, kmh, gear, 15, 8, () => ({ brake: 1 }), c => { if (c.speed > 2) deep = Math.max(deep, -c.beta * D); }); assert.ok(deep > 15 && deep < lim, `${name}: докрутило до ${deep.toFixed(0)}°`); }
  for (const [name, road] of [['снег', bench.SNOW], ['асфальт', bench.WET]]) { let min = 9; const c = go(road, 50, 1, 4, (t, q) => q.speed > .6 ? { brake: 1, steer: t > .2 ? 1 : 0 } : { hand: true }, q => min = Math.min(min, q.r * D)); assert.ok(min > -3 && c.h * D > 8, `${name}: нос ушёл на ${(c.h * D).toFixed(0)}°, обратно до ${min.toFixed(0)} °/с`); }
  const c = new Car(bench.SNOW, 50); c.v = -12.5; c.sync(); run(c, 3, { brake: 1 }, q => { if (q.speed < 1) q.stop = true; }); assert.ok(c.stop, 'боком с тормозом едет дальше, ' + (c.speed * 3.6).toFixed(0) + ' км/ч');
});
test('лёд слушается: касание руля под газом не раскручивает, брошенная машина выравнивается', () => {
  let top = 0; const c = go(ICE, 50, 1, 5, t => ({ gas: 1, steer: t < .3 ? 1 : 0 }), q => top = Math.max(top, Math.abs(q.beta) * D)); assert.ok(top > 3 && top < 12 && Math.abs(c.beta) * D < 2, `снос до ${top.toFixed(0)}°, в конце ${(c.beta * D).toFixed(0)}°`);
  const q = new Car(ICE, 50); q.u = 13.6; q.v = -2.9; q.r = .26; q.gear = 1; q.sync(); run(q, 2, {}); assert.ok(Math.abs(q.beta) * D < 2, 'едет боком: ' + (q.beta * D).toFixed(0) + '°');
});
test('занос на асфальте ловится контррулём без раскачки, на лужах руль не дёргается', () => {
  for (const kmh of [70, 90]) { let side = -1, swings = 0, back = 0; slide(bench.WET, kmh, 2, 20, 6, b => ({ gas: 1, steer: b < -8 ? -1 : b > 8 ? 1 : 0 }), c => { const b = c.beta * D; back = Math.max(back, b); if (Math.abs(b) > 6 && Math.sign(b) !== side) { side = Math.sign(b); swings++; } }); assert.ok(swings < 3 && back < 14, `${kmh} км/ч: перекладок ${swings}, обратный снос ${back.toFixed(0)}°`); }
  const spots = { ...bench.WET, grip: (s, d, o = {}) => Object.assign(o, Math.floor(s / 1.6) % 2 ? { mu: .58, loose: .16, drag: 0, kind: 'puddle' } : { mu: .92, loose: .06, drag: 0, kind: 'wet' }) }, st = []; go(spots, 80, 1, 1.6, { steer: 1, gas: .3 }, q => st.push(q.st * D)); const w = st.slice(100); assert.ok(Math.max(...w) - Math.min(...w) < 1.6, 'колёса ходят на ' + (Math.max(...w) - Math.min(...w)).toFixed(1) + '°');
});
test('вал отталкивает на ходу, но стоящую машину не двигает', () => {
  const r = new Stage(1); let out = 0, n = 0; for (let s = 120; s < 2400; s += 60) { const g = s % 120 ? 1 : -1, put = (deg, kmh) => { const c = new Car(r, s, g * (r.width(s) - 1.3)); c.h += g * deg / D; c.u = kmh / 3.6; c.sync(); return c; }, a = put(10, 40), b = put(45, 25); let e = 0;
    run(a, 2.5, { gas: .3 }, q => e = Math.max(e, Math.abs(q.loc.d) - r.width(q.loc.s))); if (e < 1) out++; run(b, 4, { hand: true }); if (b.speed > .05 || Math.abs(b.loc.d) < r.width(b.loc.s) - 1.2) continue;
    const { x, z } = b; n++; run(b, 4, { hand: true }); assert.ok(Math.hypot(b.x - x, b.z - z) < .05, `s ${s}: уползла на ${Math.hypot(b.x - x, b.z - z).toFixed(2)} м`); } assert.ok(out > 26, 'под 10° вал не удержал: ' + out + ' из 38'); assert.ok(n > 12, 'мало остановок: ' + n);
});
test('столб твёрд и на стыке участков, удар о него гасит прыжок', () => {
  const road = { ...bench.SNOW, width: () => -3, rail: () => 60, solids: k => k === 0 ? [{ x: .3, z: -88, r: .3, kind: 'post' }] : [] }, c = go(road, 50, 1, .6, {}, undefined, 82); assert.ok(c.loc.s < 87, 'проехала насквозь'); const q = new Car(road, 85.7); q.u = 15; q.sync(); q.y += .8; q.vy = 3; run(q, .05, {}); assert.ok(q.vy < .5, 'подпрыгнула: ' + q.vy.toFixed(1) + ' м/с');
});
test('попутные держат дистанцию, видят игрока, не копятся впереди, а борт не отбрасывает', () => {
  const r = new Road(3), c = new Car(r), tr = new Traffic(r, 12), to = new Map(), half = q => q.big ? 3.4 : 2.15; let gap = 99, cut = 9, most = 0; run(c, 180, q => pilot(q, r, { traffic: tr, pace: .75 }), () => { tr.step(STEP, c); most = Math.max(most, tr.cars.length); for (const a of tr.cars) { if (to.has(a) && to.get(a) !== a.to && a.s > c.loc.s && Math.abs(a.to - c.loc.d) < 1.9 && Math.abs(a.d - c.loc.d) > 1.9) cut = Math.min(cut, (a.s - c.loc.s - 4) / Math.max(1, c.u - a.cur)); to.set(a, a.to); for (const b of tr.cars) if (b.s > a.s && Math.abs(a.d - b.d) < 1.7) gap = Math.min(gap, b.s - a.s - half(a) - half(b)); } });
  assert.ok(gap > .5, 'машины друг в друге: ' + gap.toFixed(1)); assert.ok(cut > 3, `прыгнула в полосу перед носом за ${cut.toFixed(1)} с`); assert.ok(most < 30, 'в списке ' + most);
  for (const yaw of [0, 1.57]) { const q = new Car(r, 700), t = new Traffic(r, 1, 0); q.h += yaw; q.sync(); t.cars = [[640, 0, 18], [622, -3.7, 19], [610, 3.7, 15]].map(([s, d, v]) => ({ s, d, to: d, v, t: 5, passed: false })); run(q, 9, { hand: true }, k => t.step(STEP, k)); assert.equal(q.hits.length, 0, 'протаранили стоящую'); }
  const q = new Car(bench.WET, 100), t = new Traffic(bench.WET, 1, 0); q.u = 22; q.gear = 2; q.h = .09; q.sync(); t.cars = [{ s: 103.2, d: 3, to: 3, v: 22, t: 99, passed: false }]; let jump = 0; run(q, 1.2, { gas: .35 }, k => { const { x, z } = k; t.step(STEP, k); jump = Math.max(jump, Math.hypot(k.x - x, k.z - z)); }); assert.ok(t.cars[0].touched && jump < .1, 'касание боком отбросило на ' + jump.toFixed(2) + ' м');
});
test('от стены легко отвернуть, авария портит машину один раз, за старт не уехать', () => {
  const lane = { ...bench.WET, rail: () => 6.1, width: () => 5.6 }, c = new Car(lane, 100, 2.2); c.u = 30 / 3.6; c.h = 45 / D; c.sync(); run(c, 3, q => q.hits.length ? { ...idle, gas: 1, steer: -1 } : idle, (q, t) => { if (Math.abs(q.h) < .26) q.free ??= t; }); assert.ok(c.free < 2.2, 'прилипла к стене: ' + c.free);
  const [side, nose] = [0, 20 / D].map(h => { const q = new Car(lane, 100, 3.6), S = Math.sin(h), C = Math.cos(h); q.h = h; q.u = 10 * S + 23 * C; q.v = 10 * C - 23 * S; q.gear = 2; q.sync(); return run(q, 1.2, { gas: .5 }); }); assert.ok(side.hull > 55 && Math.abs(side.hull - nose.hull) < 20, `бортом ${side.hull.toFixed(0)}, носом ${nose.hull.toFixed(0)}`); assert.ok(side.hits.length < 5 && nose.hits.length < 5, 'удар рассыпался на серию');
  const back = go(new Road(3), 0, 0, 8, { brake: 1 }, undefined, 12); assert.ok(back.z < 0 && back.hull === 100, 'уехала за старт на ' + back.z.toFixed(0) + ' м');
});
test('коробка, мотор и шины честно говорят, что происходит', () => {
  const c = new Car(bench.WET, 200); c.u = -12; c.gear = 2; c.sync(); run(c, 3, { gas: 1 }); assert.ok(c.gear < 2 && c.u > 0, `хвостом вперёд, передача ${c.gear + 1}, ${(c.u * 3.6).toFixed(0)} км/ч`); let top = 0, dip = 0; go(bench.SNOW, 0, 0, 3, { gas: 1 }, q => { top = Math.max(top, q.rpm); dip = Math.max(dip, top - q.rpm); }); assert.ok(dip < 120, 'обороты провалились на ' + dip.toFixed(0)); const b = go(bench.WET, 0, 0, 1.5, { brake: 1 }); assert.ok(b.u < -1 && b.rpm > 2000, 'назад на холостых: ' + b.rpm.toFixed(0));
  let quiet = 0, loud = 0; go(bench.WET, 70, 1, 1.5, { gas: 1 }, q => quiet = Math.max(quiet, q.skid, ...q.wheels.map(w => w.slip))); go(bench.WET, 70, 1, 1.5, t => ({ gas: 1, steer: t < .7 ? 1 : 0, hand: t > .1 && t < .5 }), q => loud = Math.max(loud, q.skid)); assert.ok(quiet < .1 && loud > .7, `на прямой ${quiet.toFixed(2)}, в заносе ${loud.toFixed(2)}`);
});

test('автомат держит передачу в дуге и заносе, готовит её на торможении и не суетится', () => {
  for (const [kmh, g] of [[60, 2], [70, 2], [88, 3], [95, 3]]) { const c = new Car(bench.WET, 50); c.u = kmh / 3.6; c.gear = g; c.sync(); let peak = 0; run(c, 2.6, (q, t) => ({ ...idle, steer: 1, gas: t > .5 ? 1 : 0 }), q => peak = Math.max(peak, Math.abs(q.beta) * D)); assert.equal(c.gear, g, `${kmh} км/ч: газ посреди поворота сменил передачу`); assert.ok(peak < 18, `${kmh} км/ч: газ сорвал корму на ${peak.toFixed(0)}°`); }
  const b = new Car(bench.WET, 50); b.u = 100 / 3.6; b.gear = 3; b.sync(); run(b, 1.9, { brake: 1 }); assert.ok(b.u * 3.6 > 25 && b.gear <= 1, `после торможения до ${(b.u * 3.6).toFixed(0)} км/ч передача ${b.gear + 1}`);
  const s = new Car(bench.SNOW, 50); let top = 0; run(s, 9, { gas: 1 }, q => top = Math.max(top, q.rpm)); assert.ok(top < 5200 && s.gear >= 2, `на снегу крутит до ${top.toFixed(0)}, передача ${s.gear + 1}`);
  for (const road of [new Stage(3), new Road(3)]) { const c = new Car(road, 12); let g = 0, last = -9, dir = 0, back = 0, n = 0; run(c, 60, q => pilot(q, road, { pace: .8 }), (q, t) => { q.hits.length = 0; if (q.gear === g) return; n++; const d = Math.sign(q.gear - g); if (d !== dir && t - last < .8) back++; dir = d; last = t; g = q.gear; }); assert.ok(n < 34 && back < 4, `за минуту переключений ${n}, туда-обратно ${back}`); }
});
test('автомат не дёргается после ручника, от нового нажатия и на неполном газе', () => {
  const shifts = (c, sec, inp) => { const L = []; let g = c.gear; run(c, sec, inp, (q, t) => { if (q.gear !== g) L.push([t, q.gear - g, q.speed * 3.6]); g = q.gear; }); return L; }, at = (road, kmh, g) => { const c = new Car(road, 50); c.u = kmh / 3.6; c.gear = g; c.sync(); return c; };
  for (const [road, kmh, g, hand] of [[bench.SNOW, 90, 1, .5], [bench.WET, 120, 2, .3], [bench.SNOW, 80, 1, .5]]) { const L = shifts(at(road, kmh, g), 1.6, (q, t) => ({ ...idle, steer: 1, gas: 1, hand: t > .1 && t < .1 + hand })); assert.ok(!L.some(([, d, v]) => d < 0 && v > kmh * .75), `ручник на ${kmh}: ` + JSON.stringify(L)); }
  for (const [road, kmh, g] of [[bench.WET, 95, 2], [bench.WET, 105, 2], [bench.SNOW, 121, 3], [bench.WET, 80, 2]]) for (const wait of [.6, 1.2, 2]) { const L = shifts(at(road, kmh, g), wait + 3.2, (q, t) => ({ ...idle, gas: t < .5 || t > wait + .5 ? 1 : 0 })); assert.ok(!L.some(([t, d], i) => i && d !== L[i - 1][1] && t - L[i - 1][0] < 1.3), `накат ${wait} с на ${kmh}: ` + JSON.stringify(L)); }
  for (const road of [bench.SNOW, bench.WET]) for (const gas of [.2, .3, .5, .6, .77]) { const c = at(road, 5, 0); let loud = 0; const L = shifts(c, 30, () => ({ ...idle, gas })); run(c, 4, { gas }, q => loud = Math.max(loud, q.rpm)); assert.ok(L.length < 6 && loud < 6500, `газ ${gas}: переключений ${L.length}, ${loud.toFixed(0)} об/мин`); }
});
test('тормоз до остановки не превращается в задний ход сам, а новое нажатие включает его сразу', () => {
  for (const road of [bench.SNOW, bench.WET]) { const c = new Car(road, 50); c.u = 14; c.gear = 1; c.sync(); let stop = 0, back = 0; run(c, 6, { brake: 1 }, (q, t) => { if (!stop && q.speed < .1) stop = t; if (!back && q.rev) { back = t; assert.ok(q.speed < .3, 'задний на ходу'); } }); assert.ok(back - stop > .25 && back - stop < .8, `пауза ${(back - stop).toFixed(2)} с`); const n = new Car(road, 50); run(n, .5, { brake: 1 }); assert.ok(n.rev && n.u < -.3, 'с места назад не едет'); const p = new Car(road, 60), z = p.loc.s; run(p, 8, (q, t) => ({ ...idle, brake: t % 1.9 < 1.5 ? 1 : 0 })); assert.ok(z - p.loc.s > 25, `короткими нажатиями назад всего ${(z - p.loc.s).toFixed(0)} м`); run(p, 3, { gas: 1 }); assert.ok(p.u > 0 && !p.rev, 'газ не вытаскивает из заднего хода'); }
});
test('ручная коробка: передачи, нейтраль, задний, отказы и отсечка', () => {
  const at = (road, u, g) => { const c = new Car(road, 50); c.setManual(true); c.u = u; c.gear = g; c.sync(); return c; }; let c = at(bench.WET, 0, 0), top = 0; run(c, 7, { gas: 1 }, q => top = Math.max(top, q.rpm)); assert.equal(c.gear, 0, 'сама ушла вверх'); assert.ok(c.u * 3.6 > 55 && c.u * 3.6 < 76 && top > 6800 && top < 7300, `на первой ${(c.u * 3.6).toFixed(0)} км/ч, ${top.toFixed(0)} об/мин`);
  for (let g = 1; g < 5; g++) { assert.ok(c.change(1)); run(c, 5, { gas: 1 }); assert.equal(c.gear, g); } assert.ok(!c.change(1), 'шестой нет'); assert.ok(c.u * 3.6 > 170);
  for (let g = 3; g >= 0; g--) { const ok = c.change(-1); assert.equal(c.gear, ok ? g : g + 1); if (!ok) break; } assert.ok(c.gear > 0, 'первая воткнулась на 170 км/ч'); run(c, .05, {}); assert.ok(c.rpm < 7400);
  c = at(bench.WET, 0, 0); assert.ok(c.change(-1)); assert.equal(c.gear, -1); run(c, 1.2, { gas: 1 }); assert.ok(c.speed < .1 && c.rpm > 5500, 'нейтраль: ' + c.rpm.toFixed(0)); assert.ok(c.change(-1)); assert.equal(c.gear, -2); assert.ok(!c.change(-1)); run(c, 2, { gas: 1 }); assert.ok(c.rev && c.u < -3, 'на R газ не везёт назад'); run(c, 2, { brake: 1 }); assert.ok(c.speed < .1, 'тормоз на R не держит'); assert.ok(c.change(1) && c.change(1)); run(c, 1.5, { gas: 1 }); assert.ok(c.u > 2 && !c.rev);
  c = at(bench.WET, 8, -1); assert.ok(!c.change(-1), 'задний на ходу'); c = at(bench.WET, -60 / 3.6, 2); assert.ok(c.change(-1) && c.change(-1), 'хвостом вперёд коробка не пускает вниз'); c = at(bench.WET, -9, -2); assert.ok(c.change(1) && !c.change(1), 'с заднего на первую на ходу'); c = at(bench.WET, 14, 1); run(c, 8, { brake: 1 }); assert.ok(!c.rev && c.speed < .1 && c.gear === 1, 'с ручной тормоз поехал назад'); const low = go(bench.WET, 30, 0, 2, { gas: 1 }).u, lug = at(bench.WET, 30 / 3.6, 4); run(lug, 2, { gas: 1 }); assert.ok(lug.u < low - 2, 'на пятой с 30 км/ч тянет как на первой');
  const kick = (n, assist) => { const q = at(bench.WET, 70 / 3.6, 2); q.assist = assist; const w = q.w; if (n) q.change(-1); return 1 - q.w / w; }; assert.equal(kick(0, 1), 0); assert.ok(kick(1, 0) > .05 && kick(1, 1) < kick(1, 0) / 3, 'рывок от сброса вниз'); c.setManual(false); assert.ok(c.gear >= 0); c = at(bench.WET, 0, -2); c.setManual(false); assert.ok(c.gear === 0 && !c.rev); c.setManual(true); c.reset(80); assert.ok(c.manual && c.gear === 0, 'возврат на дорогу сбросил режим');
});

/* Салон: читаем то же, что и игра, и смотрим из глаз водителя во все стороны */
require('./js/models.js');
const M = globalThis.ND.models, bin = s => { const b = Buffer.from(s, 'base64'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const load = name => { const g = M.groups[name], v = new DataView(bin(g.v)), I = g.big ? new Uint32Array(bin(g.i)) : new Uint16Array(bin(g.i)), P = Array.from({ length: g.n }, (_, i) => [0, 1, 2].map(k => g.lo[k] + g.size[k] * v.getUint16(i * 12 + k * 2, true) / 65535)); return { g, I, P }; };
test('запечённые модели целы: размеры, индексы, свет через окна', () => {
  for (const name of ['static', 'outer', 'wheel', 'wheelMerc', 'wheelVw', 'wheelClassic', 'classicRings', 'classic', 'bmw', 'merc', 'vw', 'hand', 'sleeve', 'blade', 'charm', 'sedan', 'van', 'walker', 'stander']) { const { g, I } = load(name); assert.equal(I.length, g.t * 3, name); assert.ok(I.every(i => i < g.n), name + ': индекс за пределами'); assert.ok(g.a.length >= 1 && g.a.every(a => bin(a).byteLength === g.n * 4), name + ': нет данных о свете'); assert.ok(g.t < 95000, name + ': слишком тяжёлая'); }
  assert.equal(M.groups.hand.a.length, 2, 'левой и правой руке свет считается отдельно');
});
/* Карта взгляда с шагом 0,5°: scan(глаза) — куда луч упёрся в салон, glass(глаза, луч) — насколько он внутри стекла (минус — внутри, метры) */
const LK = { W: 300, H: 200, y0: -75, p0: -60, st: .5, R: 57.29578 }, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const look = (x, y) => { const a = (LK.y0 + (x + .5) * LK.st) / LK.R, b = (LK.p0 + (y + .5) * LK.st) / LK.R; return [Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)]; };
const tris = Object.fromEntries(['static', 'outer'].map(name => { const { I, P } = load(name), out = []; for (let i = 0; i < I.length; i += 3) out.push([P[I[i]], P[I[i + 1]], P[I[i + 2]]]); return [name, out.filter(t => t.some(p => p[2] < .05))]; }));
function scan(eye, names) {
  const { W, H, y0, p0, st, R } = LK, Z = new Uint8Array(W * H), c = (v, o, n, f) => Math.min(n, Math.max(0, f((v - o) / st)));
  for (const T of names.flatMap(n => tris[n])) { const t = T.map(p => sub(p, eye)), A = t.map(p => Math.atan2(p[0], -p[2]) * R), B = t.map(p => Math.atan2(p[1], Math.hypot(p[0], p[2])) * R); if (Math.max(...A) - Math.min(...A) > 120) continue; const e1 = sub(t[1], t[0]), e2 = sub(t[2], t[0]), s = t[0].map(v => -v), q = cr(s, e1);
    for (let y = c(Math.min(...B), p0, H - 1, Math.floor); y <= c(Math.max(...B), p0, H - 1, Math.ceil); y++) for (let x = c(Math.min(...A), y0, W - 1, Math.floor); x <= c(Math.max(...A), y0, W - 1, Math.ceil); x++) { if (Z[y * W + x]) continue; const d = look(x, y), h = cr(d, e2), k = dot(e1, h); if (k < 1e-12) continue; const u = dot(s, h) / k, v = dot(d, q) / k; if (u > -.002 && v > -.002 && u + v < 1.002 && dot(e2, q) / k > 0) Z[y * W + x] = 1; } }
  return Z;
}
const smx = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * .25; }, apF = (u, v) => smx(smx((Math.abs(u) - (.735 - .1523 * v)) * .989, v - (.56 + .034 * (1 - (u / .64) ** 2)), .13), .012 - v, .06), apS = (u, v) => smx(smx(smx(smx((u + .885) * -.7387 + v * .6741, -.778 - u, .05), v - .398, .10), .004 - v, .02), u - .36, .10);
function glass(eye, d) {
  const w = M.geo.WS, t = dot(w.N, sub(w.P, eye)) / dot(w.N, d), h = d.map((q, i) => eye[i] + q * t), r = { front: t > 0 ? apF(h[0] - .36, dot(sub(h, w.P), w.S)) : 9, side: 9, v: 0 };
  for (const s of [-1, 1]) { const o = [s < 0 ? -.43 : 1.15, -.19, 0], n = [-s * .9867, -.1624, 0], q = dot(n, sub(o, eye)) / dot(n, d); if (q <= 0) continue; const g = sub(d.map((k, i) => eye[i] + k * q), o), v = dot(g, [-s * .1624, .9867, 0]), a = apS(g[2], v); if (a < r.side) { r.side = a; r.v = v; } }
  return r;
}
test('в салоне нет щелей, как ни качнётся голова', () => {
  for (const eye of M.geo.eyes) { const Z = scan(eye, ['static', 'outer']), holes = [];
    for (let y = 0; y < LK.H; y++) for (let x = 0; x < LK.W; x++) { const a = LK.y0 + (x + .5) * LK.st, b = LK.p0 + (y + .5) * LK.st; if (Z[y * LK.W + x] || a < -62 || a > 70 || b < -52 || b > 38) continue; const g = glass(eye, look(x, y)); if (Math.min(g.front, g.side) > .012) holes.push([a, b]); }
    assert.equal(holes.length, 0, `просветы, если глаза в ${eye}: ${holes.slice(0, 6).join(' ')}`); }
});
test('салон не закрывает дорогу и не вылезает в окна', () => {
  const eye = [0, 0, 0], Z = scan(eye, ['static']), bad = []; let road = 0;
  for (let y = 0; y < LK.H; y++) for (let x = 0; x < LK.W; x++) { if (!Z[y * LK.W + x]) continue; const a = LK.y0 + (x + .5) * LK.st, b = LK.p0 + (y + .5) * LK.st; if (a > -14 && a < 24 && b > -7.5 && b < 9) road++; if (a < -62 || a > 0) continue; const g = glass(eye, look(x, y)); if (g.side < -.022 && g.v > .18) bad.push([a, b]); }
  assert.equal(road, 0, 'закрыта дорога'); assert.equal(bad.length, 0, 'что-то торчит в боковом окне: ' + bad.slice(0, 6).join(' '));
});
test('участки дороги строятся быстро и без ошибок', () => {
  require('./js/shaders.js'); require('./js/world.js'); const r = new Road(4), seen = new Set(); let worst = 0;
  for (let c = 0; c < 45; c++) { const t = performance.now(), k = globalThis.ND.buildChunk(r, c); if (c > 3) worst = Math.max(worst, performance.now() - t); seen.add(k.type); for (const q of ['V', 'B', 'Y', 'F']) assert.ok(!k[q].some(Number.isNaN), `участок ${c}: ${q}`); for (const p of k.P) { const l = r.locate(p.x, p.z, c * 40 + 20); assert.ok(Math.abs(l.d) > 6.9, `${p.g} стоит на дороге: ${l.d.toFixed(1)}`); } }
  assert.equal(seen.size, 4); assert.ok(worst < 40, 'слишком долго: ' + worst.toFixed(0) + ' мс');
});
