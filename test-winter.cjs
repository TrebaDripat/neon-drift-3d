'use strict';
// Зимний мир, кнопки салона и состав страницы.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
for (const f of ['core', 'road', 'stage', 'car', 'rally', 'shaders', 'snow-shaders', 'world', 'snow', 'dust', 'models']) require('./js/' + f + '.js');
const ND = globalThis.ND, { Stage, DS, CHUNK_M, rally: RL } = ND; ND.trees = { VARIANT: [[0, 1, 2], [3, 4, 3], [5, 6, 5]] };

test('снежная дорога гладкая, не задевает саму себя и одинакова при одинаковом seed', () => {
  assert.deepEqual(new Stage(7).x, new Stage(7).x); for (let seed = 1; seed <= 16; seed++) { const r = new Stage(seed, { hard: .6 }); r.ensure(2600); for (let i = 1; i < 2600; i++) { assert.ok(Math.abs(r.k[i]) < 1 / 12, 'слишком крутой поворот'); assert.ok(Math.abs(r.k[i] - r.k[i - 1]) < .03, 'рывок кривизны'); assert.ok(Math.abs(r.h[i]) < 2.1); assert.ok(Math.abs(r.w[i] - r.w[i - 1]) < .2, 'рывок ширины'); }
    for (let i = 0; i < 2590; i += 5) for (let j = i + 26; j < Math.min(2600, i + 760); j += 4) assert.ok((r.x[i] - r.x[j]) ** 2 + (r.z[i] - r.z[j]) ** 2 > 24 * 24, `seed ${seed}: витки слишком близко`); }
});
test('поверхность без ступенек: вдоль дороги, поперёк вала и на границе зон', () => {
  const r = new Stage(4); for (let s = 20; s < 3600; s += .5) for (const d of [-6, -3, 0, .84, 4.5, 7]) { const a = r.at(s).y + r.ground(s, d), b = r.at(s + .1).y + r.ground(s + .1, d); assert.ok(Math.abs(a - b) < .06, `ступенька ${(b - a).toFixed(3)} м на s=${s}, d=${d}`); }
  for (let s = 50; s < 3000; s += 37) for (let d = -14; d < 14; d += .1) assert.ok(Math.abs(r.ground(s, d) - r.ground(s, d + .1)) < .16, `обрыв поперёк на s=${s}, d=${d.toFixed(1)}`);
});
test('лёд скользкий, вал вязкий, лёд живёт на озере', () => {
  const r = new Stage(4), n = {}; for (let s = 20; s < 5000; s += 3) for (const d of [-1.6, .8]) { const g = r.grip(s, d), z = r.zoneAt(s).type; assert.ok(g.mu > .25 && g.mu < .65); (n[z] ??= [0, 0])[g.kind === 'ice' ? 1 : 0]++; } assert.ok(n.lake[1] / (n.lake[0] + n.lake[1]) > .3); assert.ok(n.forest[1] / (n.forest[0] + n.forest[1]) < .2);
  const w = r.width(400); assert.ok(r.grip(400, w + 1.2).drag > r.grip(400, 0).drag * 10); assert.equal(r.grip(400, w + 1.2).kind, 'powder'); assert.ok(r.ground(400, w + 1.4) > r.ground(400, w - 1) + .3, 'вал не поднимается');
});
test('деревья стоят вне дороги, физика знает те же стволы', () => {
  for (const seed of [3, 9, 14]) { const r = new Stage(seed, { hard: .6 }); let n = 0; for (let c = 0; c < 26; c++) { for (const t of r.grove(c)) { n++; const d = r.minDist(t.x, t.z, Math.floor(t.s / DS), 260); assert.ok(d > r.width(t.s) + 1.4, `seed ${seed}: дерево в ${d.toFixed(1)} м от оси`); } for (const s of r.solids(c)) if (s.kind === 'tree') assert.ok(r.grove(c).some(t => t.x === s.x && t.z === s.z)); } assert.ok(n > 2500, 'лес слишком редкий: ' + n); }
});
test('участки зимы строятся порциями и без ошибок', () => {
  const r = new Stage(4, { hard: .6 }), seen = new Set(); r.finish = 2600; r.splits = [700, 1400, 2000];
  for (let c = 0; c < 55; c++) { const k = ND.buildSnow(r, c); seen.add(k.type); for (const q of ['G', 'B', 'Y']) assert.ok(!k[q].some(v => !Number.isFinite(v)), `участок ${c}: ${q}`); assert.ok(k.GI.every(i => i < k.G.length / 10), 'индекс за пределами'); for (const p of k.P) assert.ok(r.minDist(p.x, p.z, c * 40 + 20) > r.width(c * CHUNK_M + 40) + .9, `${p.g} на дороге, участок ${c}`); }
  assert.equal(seen.size, 4); const best = []; for (let c = 1; c < 55; c += 6) { let one = []; for (let k = 0; k < 4; k++) { const g = ND.snowSteps(r, c); for (let i = 0, q; !q?.done; i++) { const t = performance.now(); q = g.next(); one[i] = Math.min(one[i] ?? 1e9, performance.now() - t); } } best.push(...one); } // лучший из четырёх прогонов: чужая нагрузка на процессор не мешает
  best.sort((p, q) => p - q); assert.ok(best[Math.floor(best.length * .98)] < 5, 'порция слишком долгая: ' + best[Math.floor(best.length * .98)].toFixed(1) + ' мс');
});
test('снежная пыль летит из-под колёс и гаснет', () => {
  const d = new ND.Dust(), car = { x: 0, y: 0, z: 0, h: 0, u: 18, v: -4, speed: 18.4, wheels: [0, 1, 2, 3].map(i => ({ x: i % 2 - .5, z: i > 1 ? 1 : -1, kind: 'snow', slip: .6, spin: .2, loose: .6 })) }, live = () => { let n = 0; for (let i = 8; i < d.p.length; i += 11) if (d.p[i] > 0) n++; return n; };
  for (let i = 0; i < 120; i++) d.step(1 / 120, car, [0, 0, 0]); assert.ok(live() > 40); car.speed = car.u = car.v = 0; for (const w of car.wheels) w.slip = w.spin = 0; for (let i = 0; i < 360; i++) d.step(1 / 120, car, [0, 0, 0]); assert.ok(live() < 4); d.burst({ ...car, u: 9 }, .6); assert.ok(live() > 40);
});
test('каждая кнопка у магнитолы находится лучом и ручки не закрывают друг друга', () => {
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }; globalThis.atob = s => Buffer.from(s, 'base64').toString('binary'); ND.FONT = 'x'; require('./js/cabin.js'); const { hit, TARGETS, geo } = ND.cabin, eye = geo.near[0]; assert.ok(TARGETS.length > 25); assert.equal(new Set(TARGETS.map(t => t.id)).size, TARGETS.length, 'повтор id');
  for (const t of TARGETS.filter(q => q.m && q.zone !== 'car')) { const m = t.m, d = [0, 1, 2].map(i => m[12 + i] + m[i] * t.at[0] + m[4 + i] * t.at[1] + m[8 + i] * t.at[2] - eye[i]), l = Math.hypot(...d); assert.equal(hit(eye, d.map(v => v / l))?.id, t.id); } assert.equal(hit(eye, [0, 1, 0]), null);
});
const eaten = l => { const m = l.match(/(?<![:'"])\/\/ (.*)$/); return !!m && /[^=!<>]=[^=>]/.test(m[1]) && m[1].includes(';') && m[1].includes('('); }; // после // остались присваивание, вызов и точка с запятой: это код
test('комментарий // не съедает код до конца плотной строки', () => {
  assert.ok(eaten('float a=1.; // свежий снег road=mix(road,b,.5);') && eaten('const k = 1; // свет glow(0, a); x = 2;') && !eaten("fetch('http://a'); f(x = 1);") && !eaten('f(x); // st: title, level(i); big: знаки'));
  for (const f of fs.readdirSync(__dirname + '/js').filter(q => q !== 'models.js')) fs.readFileSync(__dirname + '/js/' + f, 'utf8').split('\n').forEach((l, i) => assert.ok(!eaten(l), `${f}:${i + 1}: после комментария остался код`));
});
test('страница, файлы и список сервера согласованы', () => {
  const html = fs.readFileSync(__dirname + '/index.html', 'utf8'), srv = fs.readFileSync(__dirname + '/server.cjs', 'utf8'), js = [...html.matchAll(/src="js\/([\w-]+)\.js"/g)].map(m => m[1]), css = [...html.matchAll(/href="([\w-]+\.css)"/g)].map(m => m[1]), all = fs.readdirSync(__dirname + '/js').map(f => f.replace('.js', ''));
  assert.deepEqual([...js].sort(), all.sort(), 'на странице не те скрипты, что в папке'); for (const f of [...js.map(n => `'${n}'`), ...css.map(n => `'${n}'`)]) assert.ok(srv.includes(f), 'сервер не отдаёт ' + f); for (const f of css) assert.ok(fs.existsSync(__dirname + '/' + f), f); const ids = [...html.matchAll(/ id="(\w+)"/g)].map(m => m[1]); assert.equal(new Set(ids).size, ids.length, 'повтор id на странице');
  const game = fs.readFileSync(__dirname + '/js/game.js', 'utf8'); for (const m of game.matchAll(/\$\('(\w+)'\)/g)) assert.ok(ids.includes(m[1]), 'в игре есть #' + m[1] + ', на странице нет'); assert.ok(!/https?:\/\//.test(html), 'внешний адрес на странице');
});
// Клетки дальней земли участка: «x:z» → высоты четырёх углов
const cells = k => { const G = k.G, m = new Map(); for (let i = 0; i < k.GI.length; i += 6) { const [a, q, b, , , d] = k.GI.subarray(i, i + 6), x = G[a * 10] + k.o.x, z = G[a * 10 + 2] + k.o.z; if (Math.abs(G[b * 10] - G[a * 10] - 5) < .01 && Math.abs(G[q * 10 + 2] - G[a * 10 + 2] - 5) < .01) m.set(Math.round(x / 5) + ':' + Math.round(z / 5), [a, b, q, d].map(v => G[v * 10 + 1] + k.o.y)); } return m; };
test('каждый ствол у бровки твёрдый, на полотне деревьев нет', () => {
  for (const r of [...RL.STAGES.map(RL.lay), new Stage(10, { hard: .55, ice: .3 })]) { const L = r.length || 5000, S = []; for (let c = 0; c < L / CHUNK_M + 7; c++) S.push(new Set(r.solids(c).map(t => t.x + ':' + t.z)));
    for (let i = 4; i < L / DS; i++) { const c = Math.floor(i * DS / CHUNK_M); for (let k = Math.max(0, c - 3); k <= c + 6; k++) for (const t of r.grove(k)) { const e = Math.hypot(t.x - r.x[i], t.z - r.z[i]) - r.w[i]; assert.ok(e > .3, `дерево на дороге, s=${i * DS}`); if (e < 6 && t.kind !== 2) assert.ok([c - 1, c, c + 1].some(j => S[j]?.has(t.x + ':' + t.z)), `сквозной ствол в ${e.toFixed(1)} м от бровки, s=${i * DS}`); } } }
});
test('земля дальних участков не ложится на дорогу', () => {
  for (const [seed, s0] of [[10, 4320], [731875685, 3706], [728186521, 720]]) { const r = new Stage(seed, { hard: .55, ice: .3 }), c = Math.floor(s0 / CHUNK_M); for (let k = Math.max(0, c - 3); k <= c + 6; k++) { const m = cells(ND.buildSnow(r, k)); for (let s = c * CHUNK_M; s < c * CHUNK_M + CHUNK_M; s += 2) { const p = r.at(s), h = m.get(Math.floor(p.x / 5) + ':' + Math.floor(p.z / 5)); assert.ok(!h || Math.min(...h) < p.y + .3, `seed ${seed}: участок ${k} лежит над дорогой, s=${s}`); } } }
});
test('за стартом есть земля, нормали первого ряда смотрят вверх', () => {
  const r = new Stage(5), k = ND.buildSnow(r, 0), m = cells(k); let far = 0; for (let i = 0; i < k.G.length; i += 10) { if (Math.abs(k.G[i + 6]) < 1) far = Math.max(far, k.G[i + 2]); if (Math.abs(k.G[i + 7]) < .01 && Math.abs(k.G[i + 6]) < 3) assert.ok(k.G[i + 4] > .7, 'нормаль лежит на боку'); } assert.ok(far > 60, 'дорога обрывается в ' + far.toFixed(0) + ' м за стартом');
});
test('столбы, фонари, машины и ворота твёрдые', () => {
  const r = new Stage(8, { zones: [['forest', 300], ['village', 420], ['forest', 300]] }), near = (S, x, z, d) => S.some(t => Math.hypot(t.x - x, t.z - z) < d); r.finish = r.length; let n = 0; for (let c = 0; c < 13; c++) { const k = ND.buildSnow(r, c), S = r.solids(c); for (let i = 0; i < k.nY; i++) { const a = i * 13, w = k.Y[a + 4], h = k.Y[a + 5]; if (h > 4 && w > .19 && Math.abs(k.Y[a + 7]) < .05) { n++; assert.ok(near(S, k.Y[a] + k.o.x, k.Y[a + 2] + k.o.z, .1), 'сквозной столб, участок ' + c); } } for (const p of k.P) if (p.g !== 'stander') { n++; assert.ok(near(S, p.x, p.z, .8), 'сквозная машина, участок ' + c); } } assert.ok(n > 12);
});
test('лёд озера за бровкой: что на картинке, то и под колёсами', () => {
  const r = new Stage(8, { zones: [['forest', 200], ['lake', 640]] }); let a = 0, b = 0; for (let c = 4; c < 9; c++) { const k = ND.buildSnow(r, c); for (let i = 0; i < 81 * 31; i++) { const d = k.G[i * 10 + 6], e = k.G[i * 10 + 8]; if (e < .5 || k.G[i * 10 + 9] < .6) continue; a++; if (r.grip(k.G[i * 10 + 7], d).drag > .2) b++; } } assert.ok(a > 500); assert.ok(b < a * .05, `${b} из ${a} точек чистого льда держат как глубокий снег`);
});
test('за бровкой колёса едут по той же земле, что на экране', () => {
  const r = RL.lay(RL.stageOf('cedar')); let n = 0, bad = 0, top = 0; for (let c = 8; c < 22; c++) for (const [key, h] of cells(ND.buildSnow(r, c))) {
    const [a, b] = key.split(':').map(Number), x = a * 5 + 2.5, z = b * 5 + 2.5; let l = r.locate(x, z, c * 40 + 20), d = l.d; for (let i = 0; i < 4; i++) { const e = (x - l.x) * Math.sin(l.h) - (z - l.z) * Math.cos(l.h); l = r.at(l.s + e / Math.max(.3, 1 - l.k * d)); d = (x - l.x) * Math.cos(l.h) + (z - l.z) * Math.sin(l.h); } // основание перпендикуляра, как его считает машина
    const e = Math.abs(d) - l.w; if (e < 7.2 || e > 45) continue; const v = Math.abs(l.y + r.ground(l.s, d) - (h[1] + h[2]) / 2); n++; if (v > .3) bad++; top = Math.max(top, v); }
  assert.ok(n > 2000, 'точек ' + n); assert.ok(bad < n * .01, `${bad} из ${n} точек: колёса не на той высоте, что картинка, до ${top.toFixed(1)} м`);
});

test('там, где по обочине проехали до игрока, вешка лежит, а не стоит в колее', () => {
  require('./js/tracks.js'); let lying = 0, n = 0; for (const seed of [15840, 15843, 15847, 15851]) { const r = new Stage(seed, { hard: .55, ice: .3 }); for (let c = 0; c < 30; c++) { const k = ND.buildSnow(r, c); for (let i = 0; i < k.nY; i++) { const q = i * 13; if (Math.abs(k.Y[q + 4] - .034) > 1e-4 || Math.abs(k.Y[q + 8] - .26) > 1e-4) continue; n++; if (Math.abs(k.Y[q + 7]) > 1.2) lying++; else assert.ok(!ND.flattened(k.D, k.Y[q] + k.o.x, k.Y[q + 2] + k.o.z), `seed ${seed}, участок ${c}: вешка в колее`); } } } assert.ok(n > 700 && lying > 0 && lying < n * .05, `лежит ${lying} из ${n}`);
});
