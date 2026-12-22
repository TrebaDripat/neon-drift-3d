'use strict';
// Стенд управляемости. Одни и те же нажатия клавиш: на снегу сравниваем с замерами игры-образца, на мокром асфальте с целями.
// node tools/handling.cjs [путь к car.js] [--full] [--trace манёвр]
const path = require('node:path'), JS = path.join(__dirname, '..', 'js');
const file = process.argv.slice(2).find(a => a.endsWith('.js')) || path.join(JS, 'car.js'), full = process.argv.includes('--full'), trace = process.argv[process.argv.indexOf('--trace') + 1];
for (const f of ['core', 'road', 'stage']) require(path.join(JS, f + '.js')); require(path.resolve(file));
const { Car, Road, Stage, Traffic, pilot, STEP, clamp } = globalThis.ND, D = 180 / Math.PI;
const flat = (mu, loose, kind) => ({ kind: 'flat', wall: 1e6, hw: 1e6, at: s => ({ s, x: 0, y: 0, z: -s, h: 0, k: 0, g: 0, w: 1e6 }), locate: (x, z) => ({ s: -z, x: 0, y: 0, z, h: 0, k: 0, g: 0, d: x, i: 0, w: 1e6 }), width: () => 1e6, rail: () => 1e6, ground: () => 0, grip: (s, d, o = {}) => Object.assign(o, { mu, loose, drag: .012, kind }), solids: () => [], zoneAt: () => ({ type: 'flat', name: '', start: 0, end: 1e9 }) });
const SNOW = flat(.60, .60, 'snow'), WET = flat(.92, .06, 'wet');

/* Проезд по сценарию. keys: [[секунда, 'gas'|'left'|'right'|'brake'|'hand', 1|0], …]; скорость u0 в м/с набирается до начала */
function play(road, keys, dur, u0 = 0, gear = 0) {
  const c = new Car(road, 50, 0); if (u0) settle(c, u0, gear); const on = {}, q = keys.slice().sort((a, b) => a[0] - b[0]), rows = []; let H = c.h, h0 = c.h;
  for (let t = 0; t < dur - 1e-6; t += STEP) { while (q.length && q[0][0] <= t + 1e-6) { const e = q.shift(); on[e[1]] = e[2]; } c.step(STEP, { steer: (on.right ? 1 : 0) - (on.left ? 1 : 0), gas: on.gas ? 1 : 0, brake: on.brake ? 1 : 0, hand: !!on.hand }); c.hits.length = 0; let d = c.h - h0; h0 = c.h; H += Math.atan2(Math.sin(d), Math.cos(d)); rows.push({ t: t + STEP, kmh: c.u * 3.6, v: c.speed * 3.6, beta: (c.speed > 1.5 ? Math.atan2(c.v, Math.abs(c.u)) : 0) * D, yr: c.r * D, H: H * D, st: c.st * D, ax: c.ax, ay: c.ay, roll: (c.roll || 0) * D, pitch: (c.pitch || 0) * D, gear: c.gear, rpm: c.rpm }); }
  return rows;
}
function settle(c, u, gear) { c.u = u; c.v = c.r = 0; c.gear = gear; c.sync?.(); for (let i = 0; i < 60; i++) { c.step(STEP, { steer: 0, gas: .25, brake: 0, hand: false }); c.u = u; c.sync?.(); } }
const at = (R, t) => R[Math.min(R.length - 1, Math.max(0, Math.round(t / STEP) - 1))], peak = (R, k, a, b) => R.filter(r => r.t >= a && r.t <= b).reduce((m, r) => Math.abs(r[k]) > Math.abs(m) ? r[k] : m, 0), when = (R, f) => R.find(f)?.t ?? 99;
const K41 = 41 / 3.6, K46 = 46 / 3.6;
const M = { // имя: [покрытие, нажатия, длительность, скорость, передача]
  разгон: [SNOW, [[0, 'gas', 1]], 8], тормоз: [SNOW, [[0, 'brake', 1]], 4, 50 / 3.6, 0],
  накатПраво: [SNOW, [[0, 'right', 1]], 1.6, K41, 0], газПраво: [SNOW, [[0, 'gas', 1], [0, 'right', 1]], 2.6, K41, 0], нажатие: [SNOW, [[0, 'gas', 1], [0, 'right', 1], [.3, 'right', 0]], 3, K46, 0],
  ручник: [SNOW, [[0, 'gas', 1], [0, 'right', 1], [.1, 'hand', 1], [.5, 'hand', 0], [.7, 'right', 0]], 3, K46, 0], контр: [SNOW, [[0, 'gas', 1], [0, 'right', 1], [.6, 'right', 0], [.6, 'left', 1], [1.4, 'left', 0]], 3, 43 / 3.6, 0],
  сброс: [SNOW, [[0, 'gas', 1], [0, 'right', 1], [.6, 'gas', 0], [1.2, 'right', 0]], 3, 43 / 3.6, 0], маятник: [SNOW, [[0, 'gas', 1], [0, 'left', 1], [.35, 'left', 0], [.35, 'right', 1], [1.1, 'right', 0]], 3, 45 / 3.6, 0],
  тормозРуль: [SNOW, [[0, 'brake', 1], [.2, 'right', 1], [1, 'brake', 0], [1, 'gas', 1], [1.6, 'right', 0]], 3, 47 / 3.6, 0],
  гРазгон: [WET, [[0, 'gas', 1]], 45], гТормоз: [WET, [[0, 'brake', 1]], 6, 100 / 3.6, 2], гДуга: [WET, [[0, 'right', 1]], 2, 60 / 3.6, 1], гГаз50: [WET, [[0, 'gas', 1], [0, 'right', 1]], 2, 50 / 3.6, 1], гГаз130: [WET, [[0, 'gas', 1], [0, 'right', 1]], 2, 130 / 3.6, 3],
  гРучник: [WET, [[0, 'gas', 1], [0, 'right', 1], [.1, 'hand', 1], [.5, 'hand', 0], [.8, 'right', 0]], 3.4, 80 / 3.6, 2], гЗмейка: [WET, [[0, 'gas', 1], [0, 'right', 1], [.25, 'right', 0], [.25, 'left', 1], [.5, 'left', 0]], 3, 120 / 3.6, 3], гТычок: [WET, [[0, 'gas', 1], [0, 'right', 1], [.2, 'right', 0]], 3, 200 / 3.6, 4]
};
const run = n => play(...M[n]);
/* [что меряем, значение, нижняя и верхняя граница, замер образца, вес] */
function checks() {
  const o = [], add = (n, v, a, b, ref, w = 1) => o.push({ n, v, a, b, ref, w, ok: v >= a && v <= b }); let R = run('разгон');
  add('снег: 0–40 км/ч, с', when(R, r => r.kmh >= 40), 3.0, 4.5, 3.9); add('снег: 0–60 км/ч, с', when(R, r => r.kmh >= 60), 4.9, 6.9, 6.05); R = run('тормоз'); add('снег: 50→0, с', when(R, r => r.kmh < 1), 2.1, 2.8, 2.45);
  add('снег: клевок при торможении, ° (нос вниз)', -at(R, 1).pitch, .5, 2.8, 1.3); R = run('разгон'); add('снег: присед при разгоне, ° (нос вверх)', at(R, 2).pitch, .2, 2.2, .9);
  R = run('накатПраво'); add('накат+руль: крен наружу, °', -at(R, 1).roll, 1.0, 4.0, 2.1); add('накат+руль: отклик через 0,1 с, °/с', at(R, .1).yr, 2.5, 11, 4.4, 2); add('накат+руль: 0,3 с, °/с', at(R, .3).yr, 14, 29, 20, 2); add('накат+руль: пик, °/с', peak(R, 'yr', 0, 1.2), 27, 38, 31.5, 2); add('накат+руль: снос, °', -peak(R, 'beta', .3, 1.6), -1, 7, 3, 2);
  R = run('газПраво'); add('газ+руль: снос 0,5 с, °', -at(R, .5).beta, 1.5, 8, 3.4, 3); add('газ+руль: снос 1,0 с, °', -at(R, 1).beta, 12, 27, 20, 3); add('газ+руль: снос 1,5 с, °', -at(R, 1.5).beta, 24, 55, 44, 3); add('газ+руль: рывка нет, макс. °/с', peak(R, 'yr', 0, 1.5), 45, 85, 69, 1);
  R = run('нажатие'); add('нажатие 0,3 с: пик сноса, °', -peak(R, 'beta', .3, 1.7), 6, 15, 10.5, 3); add('нажатие: снос через 2 с, °', Math.abs(at(R, 2).beta), 0, 13, 6, 3); add('нажатие: не разворачивает к 3 с, °', Math.abs(at(R, 3).beta), 0, 22, 9, 2);
  R = run('ручник'); add('ручник: снос 0,7 с, °', -at(R, .7).beta, 6, 18, 10.5, 2); add('ручник: снос 1,1 с, °', -at(R, 1.1).beta, 17, 34, 24.6, 3); add('ручник: держит в 2,0 с, °', -at(R, 2).beta, 18, 42, 30.8, 3); add('ручник: скорость в 2 с, км/ч', at(R, 2).v, 38, 54, 46, 1);
  R = run('контр'); add('контрруль: пик, °', -peak(R, 'beta', .3, 1.3), 10, 23, 17.4, 2); add('контрруль: прошла ноль, с', when(R, r => r.t > .8 && r.beta > 0), 1.2, 2.1, 1.58, 3); add('контрруль: ответный снос к 2,6 с, °', Math.abs(at(R, 2.6).beta), 0, 18, 8.5, 2);
  R = run('сброс'); add('сброс газа: пик, °', -peak(R, 'beta', .3, 2), 9, 22, 16, 2); add('сброс газа: выровнялась к 2,3 с, °', Math.abs(at(R, 2.3).beta), 0, 7, 3, 3);
  R = run('маятник'); add('маятник: снос в 1,5 с, °', -at(R, 1.5).beta, 7, 24, 13.6, 2); add('маятник: в 2,8 с, °', Math.abs(at(R, 2.8).beta), 0, 32, 17, 1);
  R = run('тормозРуль'); add('тормоз+руль: °/с под тормозом', peak(R, 'yr', .3, 1), 3, 17, 7, 1); add('затем газ+руль: °/с', peak(R, 'yr', 1.1, 1.8), 28, 70, 50, 1);
  R = run('гРазгон'); add('асфальт: 0–100, с', when(R, r => r.kmh >= 100), 5.0, 7.5, '', 1); add('асфальт: максималка, км/ч', at(R, 45).kmh, 205, 255, '', 1); R = run('гТормоз'); add('асфальт: 100→0, с', when(R, r => r.kmh < 1), 2.9, 3.9, '', 1);
  R = run('гДуга'); add('асфальт: боковое в дуге, м/с²', Math.abs(peak(R, 'ay', .4, 1.6)), 7.6, 10.2, '', 2); add('асфальт: снос в дуге без газа, °', Math.abs(peak(R, 'beta', .4, 2)), 0, 8, '', 2); add('асфальт: отклик 0,1 с, °/с', at(R, .1).yr, 4, 18, '', 1);
  R = run('гГаз50'); add('асфальт: газ срывает в занос на 50, ° в 1,5 с', -at(R, 1.5).beta, 14, 48, '', 3); R = run('гГаз130'); add('асфальт: на 130 газ не разворачивает, °', Math.abs(peak(R, 'beta', 0, 2)), 0, 10, '', 2);
  R = run('гРучник'); add('асфальт: ручник, снос 1,0 с, °', -at(R, 1).beta, 14, 40, '', 2); add('асфальт: занос держится в 2 с, °', -at(R, 2).beta, 10, 45, '', 2); R = run('гЗмейка'); add('асфальт: перестроение на 120, пик, °', Math.abs(peak(R, 'beta', 0, 1.4)), 0, 10, '', 2); add('асфальт: успокоилась, °', Math.abs(at(R, 2.4).beta), 0, 3, '', 2); R = run('гТычок'); add('асфальт: 200 км/ч, пик, °', Math.abs(peak(R, 'beta', 0, 2)), 0, 6, '', 2); add('асфальт: 200 км/ч, успокоилась, °', Math.abs(at(R, 2.6).beta), 0, 1.5, '', 2);
  return o;
}

/* Живой водитель за клавиатурой: видит с опозданием 0,18 с, умеет только нажать и отпустить */
function human(road, { sec = 90, pace = .8, traffic = null, until = 1e9 } = {}) {
  const c = new Car(road, 12), line = []; let q = { steer: 0, gas: 1, brake: 0, hand: false }, t = 0, slide = 0, hits = 0, sum = 0, n = 0, bias = 0; const tr = traffic === null ? null : new Traffic(road, traffic);
  for (; t < sec && !c.wrecked && c.loc.s < until; t += STEP) { const a = pilot(c, road, { pace, traffic: tr }); bias = clamp(bias + a.steer * STEP * 9, -1.2, 1.2); const st = Math.abs(a.steer) > .75 ? Math.sign(a.steer) : bias > .5 ? (bias -= STEP * 5, 1) : bias < -.5 ? (bias += STEP * 5, -1) : 0; line.push({ steer: st, gas: a.gas > .3 ? 1 : 0, brake: a.brake > .3 ? 1 : 0, hand: false }); if (line.length > 22) q = line.shift(); c.step(STEP, q); tr?.step(STEP, c); for (const h of c.hits.splice(0)) if (h.vn > 2) hits++; if (Math.abs(c.beta) > .14) slide++; sum += c.speed; n++; if (!Number.isFinite(c.x + c.z + c.h + c.u)) throw new Error('NaN на ' + c.loc.s); }
  return { s: c.loc.s, t, hull: c.hull, wrecked: c.wrecked, kmh: sum / n * 3.6, slide: slide / n, hits, d: c.loc.d };
}
/* Случайные нажатия: ничего не должно взрываться, улетать и застревать навсегда */
function fuzz(road, seed, sec = 60) { const R = globalThis.ND.rng(seed), c = new Car(road, 60); let q = {}, n = 0, worst = 0; for (let t = 0; t < sec; t += STEP) { if (--n < 0) { n = R() * 160; q = { steer: [-1, 0, 1][Math.floor(R() * 3)], gas: R() < .7 ? 1 : 0, brake: R() < .2 ? 1 : 0, hand: R() < .15 }; } c.step(STEP, q); c.hits.length = 0; c.hull = 100; c.wrecked = false; const e = [c.x, c.z, c.y, c.h, c.u, c.v, c.r, c.rpm, c.st, c.roll || 0, c.pitch || 0]; if (!e.every(Number.isFinite)) return 'NaN на ' + t.toFixed(2) + ' с'; worst = Math.max(worst, Math.abs(c.u), Math.abs(c.v)); if (Math.abs(c.r) > 12) return 'вращение ' + c.r.toFixed(1); } return worst > 95 ? 'скорость ' + worst.toFixed(0) : ''; }
/* Выезд из вала: воткнуться в снег и уехать задним ходом */
function dig(seed) { const r = new Stage(seed), c = new Car(r, 60); settle(c, 16, 1); for (let t = 0; t < 1.6; t += STEP) c.step(STEP, { steer: 0, gas: .3, brake: 0, hand: false }); c.hull = 100; c.wrecked = false; const g = seed % 2 ? 1 : -1; for (let t = 0; t < 2; t += STEP) c.step(STEP, { steer: g, gas: 1, brake: 0, hand: false }); for (let t = 0; t < 9; t += STEP) { c.hull = 100; c.wrecked = false; const back = t < 3.2; c.step(STEP, back ? { steer: 0, gas: 0, brake: 1, hand: false } : { steer: -g, gas: 1, brake: 0, hand: false }); if (t > 1 && Math.abs(c.loc.d) < r.width(c.loc.s) - .4 && c.speed > 2.5) return t; } return 99; }

/* Трамплин на 90 км/ч: сколько в воздухе, как приземлилась */
function jump(seed) { const r = new Stage(seed, { hard: .6 }); r.ensure(3000); const j = r.crests.find(c => c.jump && c.s > 200); if (!j) return null; const c = new Car(r, j.s - 45); settle(c, 25, 2); let air = 0, worst = 0, d0 = 0; for (let t = 0; t < 3.2; t += STEP) { c.step(STEP, { steer: 0, gas: .5, brake: 0, hand: false }); if (c.air) air += STEP; worst = Math.max(worst, Math.abs(c.roll || 0) * D, Math.abs((c.pitch || 0) - Math.atan(c.loc.g)) * D); if (c.loc.s < j.s + 25) d0 = Math.abs(c.beta) * D; } return { seed, air: +air.toFixed(2), tilt: +worst.toFixed(0), beta: +d0.toFixed(0) }; }

module.exports = { play, run, checks, human, fuzz, dig, jump, SNOW, WET, flat, M };
if (require.main === module) {
  if (trace && M[trace]) { console.log('t, км/ч, снос °, рыскание °/с, руль °, ax, ay, крен °, тангаж °, передача, об/мин'); for (const r of run(trace).filter((_, i) => i % 12 === 11)) console.log([r.t.toFixed(1), r.kmh.toFixed(1), r.beta.toFixed(1), r.yr.toFixed(1), r.st.toFixed(1), r.ax.toFixed(2), r.ay.toFixed(2), r.roll.toFixed(2), r.pitch.toFixed(2), r.gear + 1, r.rpm.toFixed(0)].join('\t')); process.exit(); }
  const o = checks(); let sc = 0, mx = 0; for (const q of o) { const w = q.b - q.a, miss = q.ok ? 0 : Math.min(1, (q.v < q.a ? q.a - q.v : q.v - q.b) / w); sc += q.w * (1 - miss); mx += q.w; console.log((q.ok ? '  ok  ' : '**НЕТ ') + q.n.padEnd(52) + q.v.toFixed(2).padStart(8) + `   [${q.a}…${q.b}]` + (q.ref !== '' ? `  образец ${q.ref}` : '')); }
  console.log(`\nМанёвры: ${o.filter(q => q.ok).length} из ${o.length}, балл ${(sc / mx * 100).toFixed(1)}`);
  if (full) {
    let t0 = performance.now(), n = 0; { const c = new Car(new Stage(4), 60); for (; n < 24000; n++) { c.step(STEP, { steer: Math.sin(n * .01), gas: 1, brake: 0, hand: false }); c.hits.length = 0; c.hull = 100; c.wrecked = false; } } console.log('Шаг физики:', ((performance.now() - t0) / n * 1000).toFixed(1), 'мкс');
    const say = (l, a) => console.log(l.padEnd(26), a.map(r => `${r.wrecked ? 'РАЗБИТА ' : ''}${r.s.toFixed(0)} м, ${r.kmh.toFixed(0)} км/ч, корпус ${r.hull.toFixed(0)}, занос ${(r.slide * 100).toFixed(0)}%, ударов ${r.hits}`).join(' | '));
    say('Город, трафик', [1, 2, 3, 4, 5, 6].map(k => human(new Road(k), { pace: .74, traffic: k }))); say('Город, быстро', [1, 2, 3].map(k => human(new Road(k), { pace: .9 }))); say('Снег, спокойно', [1, 2, 3, 4, 5, 6].map(k => human(new Stage(k), { pace: .74 }))); say('Снег, быстро', [1, 2, 3, 4].map(k => human(new Stage(k), { pace: .92 })));
    const bad = []; for (let k = 1; k <= 8; k++) for (const [l, r] of [['город', new Road(k)], ['снег', new Stage(k)], ['ровно', SNOW]]) { const e = fuzz(r, k * 7 + 1); if (e) bad.push(l + ' ' + k + ': ' + e); } console.log('Случайные нажатия:', bad.length ? bad.join('; ') : 'без сбоев'); console.log('Трамплин на 90 км/ч:', Array.from({ length: 14 }, (_, i) => jump(i + 1)).filter(Boolean).slice(0, 6).map(q => `в воздухе ${q.air} с, наклон ${q.tilt}°, снос ${q.beta}°`).join(' | ')); const g = Array.from({ length: 12 }, (_, i) => dig(i + 1)); console.log('Выезд из снега:', g.filter(t => t < 99).length, 'из', g.length, '| секунды:', g.map(t => t.toFixed(1)).join(' '));
  }
}
