'use strict';
// Опорные времена ралли: автопилот едет каждый доп в трёх темпах. Печатает готовый REF для js/rally.js и проверяет, где с ним окажется игрок с клавиатурой.
// node tools/rally-times.cjs [путь к car.js] [--write] — с --write сразу записывает REF в js/rally.js
const path = require('node:path'), fs = require('node:fs'), JS = path.join(__dirname, '..', 'js'), PACE = [.72, .82, .92];
const file = process.argv.slice(2).find(a => a.endsWith('.js')) || path.join(JS, 'car.js');
for (const f of ['core', 'road', 'stage']) require(path.join(JS, f + '.js')); require(path.resolve(file)); require(path.join(JS, 'rally.js'));
const { Car, pilot, STEP, clamp, lerp, rally } = globalThis.ND, { STAGES, Run, lay, field, fmt, START } = rally;

/* Проехать доп. keys: как живой водитель, только нажать и отпустить, с опозданием 0,18 с. Корпус держим целым: одна авария не должна оставить доп без времени */
function drive(st, pace, { keys = false, each = null } = {}) {
  const road = lay(st), run = new Run(st, { road }), idle = { steer: 0, gas: 0, brake: 0, hand: false }, log = []; let car = new Car(road, START), line = [], hurt = 0, stuck = 0, far = 0, bias = 0, push = 0; run.begin();
  for (let t = 0; t < 900 && !run.result; t += STEP) {
    let a = run.input(car) || pilot(car, road, { pace });
    if (keys && !run.hold) { bias = clamp(bias + a.steer * STEP * 9, -1.2, 1.2); const steer = Math.abs(a.steer) > .75 ? Math.sign(a.steer) : bias > .5 ? (bias -= STEP * 5, 1) : bias < -.5 ? (bias += STEP * 5, -1) : 0; line.push({ steer, gas: a.gas > .3 ? 1 : 0, brake: a.brake > .3 ? 1 : 0, hand: false }); a = line.length > 22 ? line.shift() : idle; }
    if (push > 0) { push = car.speed > 3 ? 0 : push - STEP; a = { ...idle, gas: 1 }; }
    car.step(STEP, a); car.hits.length = 0; hurt += 100 - car.hull; car.hull = 100; car.wrecked = false; const ev = run.step(STEP, car); log.push(...ev); each?.(car, run, ev);
    if (car.loc.s > far + 2) { far = car.loc.s; stuck = 0; } else if (run.state === 'run' && (stuck += STEP) > 6) { const p = run.recover(); stuck = 0; if (p) { car = new Car(road, p.s, p.d); far = p.s; line = []; bias = 0; push = 4; } } // застряла: вернуть на дорогу и тронуться прямо, как сделал бы игрок
  }
  return { run, log, hurt, back: run.penalty / rally.BACK, time: run.result ? run.total : 0, splits: run.splits };
}
/* Во сколько раз игрок с клавиатурой медленнее автопилота в том же темпе (между замерами скорость меняется ровно). Берём середину по заездам без вылетов: одна авария не должна сдвинуть всех соперников */
const KEYS = [.7, .76, .82, .88, .94];
function slower(T, runs) {
  const q = runs.flatMap((d, j) => { const p = KEYS[j], i = p < PACE[1] ? 0 : 1; return d.time && !d.back ? [d.time * lerp(1 / T[i], 1 / T[i + 1], (p - PACE[i]) / (PACE[i + 1] - PACE[i]))] : []; }).sort((a, b) => a - b); return { k: q[q.length >> 1] || 1.1, n: q.length };
}
module.exports = { drive, slower, PACE, KEYS };

if (require.main === module) {
  const ref = {}, people = {}, bad = [], t0 = performance.now();
  for (const st of STAGES) {
    const o = PACE.map(p => { const d = drive(st, p); if (!d.time) throw new Error(`${st.name}: автопилот на темпе ${p} встал на ${d.run.s.toFixed(0)}-м метре`); if (d.hurt > 25 || d.back) bad.push(`${st.name}, автопилот ${p}: удары на ${d.hurt.toFixed(0)}% корпуса, возвратов ${d.back}`); return d; }), T = o.map(d => d.time); if (!(T[0] > T[1] && T[1] > T[2])) bad.push(`${st.name}: быстрый темп не быстрее медленного: ${T.map(fmt).join(', ')}`);
    const { k, n } = slower(T, people[st.id] = KEYS.map(p => drive(st, p, { keys: true }))), q = clamp(k, 1, 1.5); if (q !== k || n < 3) bad.push(`${st.name}: модель игрока проехала чисто ${n} раз из ${KEYS.length}, медленнее автопилота в ${k.toFixed(2)} раза, взято ${q.toFixed(2)}`);
    ref[st.id] = { time: T, splits: o.map(d => d.splits), mid: Math.round(T[1] * q * 100) / 100 };
  }
  const row = `const REF = {\n${STAGES.map(({ id }) => `  ${id}: { time: [${ref[id].time.join(', ')}], splits: [${ref[id].splits.map(s => `[${s.join(', ')}]`).join(', ')}], mid: ${ref[id].mid} }`).join(',\n')}\n};`; console.log(row);
  if (process.argv.includes('--write')) { const f = path.join(JS, 'rally.js'), s = fs.readFileSync(f, 'utf8'), n = s.replace(/const REF = \{[\s\S]*?\n\};/, () => row); if (!n.includes(row)) throw new Error('В js/rally.js не нашлось места для REF'); fs.writeFileSync(f, n); console.log('\nЗаписано в js/rally.js'); }
  Object.assign(rally.REF, ref); console.log('\nМодель игрока с клавиатурой: время и место среди соперников');
  for (const st of STAGES) { const f = field(st.id).map(q => q.total).sort((a, b) => a - b); console.log(`${st.name.padEnd(17)} ${(rally.lengthOf(st) / 1000).toFixed(2)} км | автопилот ${ref[st.id].time.map(fmt).join(' ')} | соперники ${fmt(f[0])}…${fmt(f[8])} | ${people[st.id].map((d, i) => `${KEYS[i]}: ${!d.time ? `встал на ${d.run.s.toFixed(0)}-м метре` : `${fmt(d.time)}, ${1 + f.filter(v => v < d.time).length} место`}${d.back ? ', возвратов ' + d.back : ''}${d.hurt > 25 ? ', удары ' + d.hurt.toFixed(0) + '%' : ''}`).join(' | ')}`); }
  console.log(bad.length ? '\nПосмотреть глазами:\n' + bad.join('\n') : '\nАвтопилот проехал всё чисто'); console.log(`Готово за ${((performance.now() - t0) / 1000).toFixed(1)} с`);
}
