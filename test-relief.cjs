'use strict';
// Карта рельефа вокруг машины: кольцевая дорисовка, лоскуты сетки, свежие следы. Видеокарту изображает заглушка.
const { test } = require('node:test'), assert = require('node:assert/strict');
globalThis.matchMedia = () => ({ matches: false }); for (const f of ['core', 'relief']) require('./js/' + f + '.js'); const ND = globalThis.ND;
const gl = new Proxy({}, { get: (_, k) => typeof k === 'string' && k === k.toUpperCase() ? 1 : () => ({}) });
const make = () => new ND.Relief({ gl, tex: () => ({}), rt: (w, h, texs) => ({ w, h, texs }), buf: () => ({}), attr() {}, to() {}, use() {}, p: { rbase: { u: { uOff: {}, uZ: {} } } } }), scene = (x, z, more) => ({ eye: [x, 1, z], ...more });
// Вместо рисования запоминаем, какая точка мира лежит в каждой точке карты
const spy = r => { r.maps = r.levels.map(l => { l.N = 256; l.size = l.cell * 256; return { x: new Int32Array(65536).fill(-1e9), z: new Int32Array(65536).fill(-1e9) }; }); r.count = 0; r.piece = (l, x0, z0, x1, z1, X, Z) => { const m = r.maps[r.levels.indexOf(l)]; assert.ok(x0 >= X && x1 <= X + l.N && z0 >= Z && z1 <= Z + l.N, 'кусок перешёл через стык'); for (let j = z0; j < z1; j++) for (let i = x0; i < x1; i++) { const q = (j - Z) * l.N + i - X; m.x[q] = i; m.z[q] = j; r.count++; } }; return r; };
const exact = r => r.levels.forEach((l, n) => { const m = r.maps[n], [X, Z] = l.at; for (let j = 0; j < l.N; j += 3) for (let i = 0; i < l.N; i += 3) { const x = X + i, z = Z + j, q = ((z % l.N + l.N) % l.N) * l.N + (x % l.N + l.N) % l.N; assert.equal(m.x[q], x); assert.equal(m.z[q], z); } });

test('после любых перемещений в каждой точке карты лежит нужное место мира', () => {
  const r = spy(make()), R = ND.rng(7); let x = -30, z = 12; for (let i = 0; i < 260; i++) { const a = R() * 7, d = R() < .04 ? 400 : R() * 1.6; x += Math.cos(a) * d; z += Math.sin(a) * d; r.update(scene(x, z), []); if (i % 5 === 0) exact(r); } exact(r);
  const c = r.count; r.update(scene(x, z), []); assert.equal(r.count, c, 'стоя на месте карта не перерисовывается'); for (const l of r.levels) { const off = Math.max(Math.abs(x / l.cell - l.at[0] - l.N / 2), Math.abs(z / l.cell - l.at[1] - l.N / 2)); assert.ok(off <= l.step / 2 + 1, 'окно не по центру'); }
});
test('новый участок перерисовывает только своё место', () => {
  const r = spy(make()); r.update(scene(0, 0), []); const c = r.count; r.dirty.push([300, 300, 400, 400]); r.update(scene(0, 0), []); assert.equal(r.count, c); r.dirty.push([1, 1, 2, 2]); r.update(scene(0, 0), []); const add = r.count - c; assert.ok(add > 0 && add < 6000, 'перерисовано точек: ' + add); exact(r);
});
test('лоскуты закрывают круг без дыр и наложений, ближе мельче', () => {
  const r = make(), R = ND.rng(3); for (let k = 0; k < 12; k++) { r.update(scene(R() * 900 - 450, R() * 900 - 450), []); const [cx, cz] = r.eye, A = r.list; assert.ok(r.n < 560, 'лоскутов ' + r.n);
    for (let i = 0; i < 700; i++) { const a = R() * 7, d = Math.sqrt(R()) * 47.9, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d; let n = 0, cell = 0; for (let q = 0; q < r.n; q++) { const c = A[q * 4 + 2], P = c * 32, X = A[q * 4] * c, Z = A[q * 4 + 1] * c; if (x >= X && x < X + P && z >= Z && z < Z + P) { n++; cell = A[q * 4 + 2]; } } assert.equal(n, 1, `в ${d.toFixed(1)} м от машины лоскутов ${n}`); if (d < 6.5) assert.ok(cell < .051); if (d > 30) assert.ok(cell > .19); } }
});
test('опорная карта всегда накрывает обе подробные', () => {
  const r = make(), R = ND.rng(5); let x = 0, z = 0; for (let i = 0; i < 400; i++) { x += R() * 3; z += R() * 3 - 1.5; r.update(scene(x, z), []); for (const l of r.levels) for (const k of [0, 1]) { const a = l.at[k] * l.cell - r.o[k]; assert.ok(a >= 0 && a + l.size <= 128, `карта ${l.cell} вышла за опорную: ${a.toFixed(1)}`); } }
});
test('на стыке уровней сетка сходится: мелкий край сложен, крупный ещё не сдвинут', () => {
  const vs = require('node:fs').readFileSync(__dirname + '/js/snow-shaders.js', 'utf8').match(/distance\(r,uC\.xy\)\/iT\.w-([\d.]+)\)\/([\d.]+),0\.,1\.\)/), m = (d, w) => ND.clamp((d / w - vs[1]) / vs[2], 0, 1), r = make(), R = ND.rng(9); let n = 0;
  for (let k = 0; k < 25; k++) { r.update(scene(R() * 900 - 450, R() * 900 - 450), []); const A = r.list, [cx, cz] = r.eye, own = new Map(); for (let q = 0; q < r.n; q++) { const c = A[q * 4 + 2], x = Math.round(A[q * 4] * c / 1.6), z = Math.round(A[q * 4 + 1] * c / 1.6), e = Math.round(c / .05); for (let i = 0; i < e; i++) for (let j = 0; j < e; j++) own.set((x + i) + ':' + (z + j), q); }
    for (const [key, a] of own) { const [i, j] = key.split(':').map(Number); for (const [di, dj] of [[1, 0], [0, 1]]) { const b = own.get((i + di) + ':' + (j + dj)); if (b === undefined || A[a * 4 + 2] === A[b * 4 + 2]) continue; const [f, g] = A[a * 4 + 2] < A[b * 4 + 2] ? [a, b] : [b, a]; for (let t = 0; t <= 1; t += .125) { const d = Math.hypot((i + di + dj * t) * 1.6 - cx, (j + dj + di * t) * 1.6 - cz); n++; assert.equal(m(d, A[f * 4 + 3]), 1, `мелкий край не сложен в ${d.toFixed(1)} м`); assert.equal(m(d, A[g * 4 + 3]), 0, `крупный край уже едет в ${d.toFixed(1)} м`); } } } } assert.ok(n > 3000);
});
test('поля рисовальщика не затирают его же методы', () => {
  const src = require('node:fs').readFileSync(__dirname + '/js/render.js', 'utf8'), set = new Set([...src.matchAll(/this\.(\w+) (?:\?\?)?=[^=>]/g)].map(m => m[1])), own = [...src.matchAll(/^  (\w+)\([^)]*\) \{/gm)].map(m => m[1]); assert.ok(set.size > 40 && own.includes('hide') && own.includes('world')); assert.deepEqual(own.filter(k => set.has(k)), []);
});
