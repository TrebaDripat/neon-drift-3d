'use strict';
// Ралли «Полярная ночь»: допы, подсказки штурмана, секундомер, соперники и общий зачёт. Без WebGL и DOM.
(() => {
const ND = globalThis.ND, { rng, clamp, lerp, Stage, DS, CHUNK_M } = ND;
const START = 12, LIGHTS = 5, BACK = 10, OUT = 180, REPAIR = 35, MARKS = [.25, .5, .75];

// time и snow (сколько снега в воздухе) берёт картинка, остальное Stage. seed подобраны перебором, критерии в test-rally.cjs
const STAGES = [
  { id: 'dusk', name: 'Сумерки', sub: 'Посёлок, лес и переправа по замёрзшему озеру. Самый простой доп.', seed: 1472, zones: [['village', 420], ['forest', 860], ['lake', 520], ['forest', 1060]], time: 'evening', ice: .2, hard: .1, snow: .25 },
  { id: 'cedar', name: 'Кедровый перевал', sub: 'Подъём через перевал. Шпильки, с одной стороны скала, с другой склон.', seed: 14412, zones: [['forest', 640], ['pass', 1180], ['forest', 840]], time: 'dusk', ice: .3, hard: .6, snow: .4 },
  { id: 'ice', name: 'Чёрный лёд', sub: 'Озеро и голый лёд в поворотах. Тормозить приходится заранее.', seed: 12939, zones: [['forest', 820], ['lake', 760], ['village', 420], ['forest', 1200]], time: 'night', ice: .6, hard: .5, snow: .1 },
  { id: 'storm', name: 'Метель', sub: 'Дороги почти не видно. Слушай штурмана.', seed: 971, zones: [['forest', 900], ['pass', 860], ['forest', 860], ['village', 340]], time: 'storm', ice: .4, hard: .7, snow: 1 }
];
const stageOf = id => STAGES.find(q => q.id === id), lengthOf = st => st.zones.reduce((a, z) => a + z[1], 0);
// Дорога допа. finish и splits нужны миру: ворота финиша и щиты отсечек
function lay(st) { const r = new Stage(st.seed, st); r.finish = r.length; r.splits = MARKS.map(m => r.length * m); return r; }

/* ── Слова ── */
const r2 = x => Math.round(x * 100) / 100, dec = x => x.toFixed(2).replace('.', ',');
const fmt = t => { const c = Math.round(t * 100); return Math.floor(c / 6000) + ':' + dec(c % 6000 / 100).padStart(5, '0'); }; // 2:31,48
const delta = t => (r2(t) < 0 ? '−' : '+') + (Math.abs(t) < 59.995 ? dec(Math.abs(t)) : fmt(Math.abs(t))), place = n => n + '-е место';
const plural = (n, a, b, c) => { const q = n % 100, e = n % 10; return q > 10 && q < 20 ? c : e === 1 ? a : e > 1 && e < 5 ? b : c; };
const NUM = ['', '', 'два', 'три', 'четыре', 'пять', 'шесть'], FAR = [[30, 'тридцать'], [50, 'пятьдесят'], [70, 'семьдесят'], [100, 'сто'], [150, 'сто пятьдесят'], [200, 'двести'], [250, 'двести пятьдесят'], [300, 'триста'], [400, 'четыреста'], [500, 'пятьсот']];
const far = d => FAR.reduce((a, b) => Math.abs(b[0] - d) < Math.abs(a[0] - d) ? b : a);
// Слова в порядке важности: на экран идёт первое, вслух не больше двух и сначала форма поворота. Шпилька женского рода
const WORD = { ice: 'лёд', jump: 'трамплин', crest: 'гребень', tight: 'закрывается', cut: 'не срезать', long: ['длинный', 'длинная'], narrow: 'узко', short: ['короткий', 'короткая'], open: 'раскрывается' }, FIRST = ['long', 'short', 'tight', 'open', 'jump', 'crest', 'cut', 'narrow', 'ice'];
const words = (n, max = 9) => { const m = Object.keys(WORD).filter(k => n.mods.includes(k)).slice(0, max); return (max < 9 ? FIRST.filter(k => m.includes(k)) : m).map(k => Array.isArray(WORD[k]) ? WORD[k][n.level === 1 ? 1 : 0] : WORD[k]); };
const call = n => n.kind === 'crest' ? 'гребень' : n.kind === 'jump' ? 'трамплин' : n.kind === 'finish' ? 'финиш' : n.level === 1 ? 'шпилька ' + (n.sign > 0 ? 'правая' : 'левая') : (n.sign > 0 ? 'правый ' : 'левый ') + NUM[n.level];
// lean: 0 полностью, 1 без расстояния и с одним словом, 2 только сам поворот
const speak = (n, d, linked, lean = 0) => { const care = n.mods.includes('care') && lean < 2 ? ['внимание'] : [], q = [...care, call(n), ...words(n, 2 - lean)].join(', '); return linked ? (d < 12 ? 'и сразу ' : 'и ') + q : lean || d < 20 ? q : far(d)[1] + ', ' + q; };
const sec = t => .35 + t.length / 19.8 + .31 * (t.split(',').length - 1); // сколько секунд звучит фраза в 1,25 раза быстрее обычного: замерено на голосе Microsoft Irina, ошибка до 0,2 с

/* ── Подсказки ── Повороты находит Stage.note, здесь добавляется то, что штурман видит в геометрии */
const LIM = 1 / 260, LINK = 25, TOP = 33;
const over = (c, n) => c.s > n.s - 10 && c.s < n.end; // гребень прямо в повороте: это уже его свойство
function turn(road, n) {
  const m = [], len = n.end - n.s, dur = len / Math.sqrt(5.6 * n.radius), sum = a => a.reduce((x, y) => x + y, 0);
  const arc = road.k.slice(n.s / DS, n.end / DS).map(Math.abs).filter(k => k > .7 / n.radius).slice(1, -1), t = Math.ceil(arc.length / 3), bend = t ? sum(arc.slice(-t)) / sum(arc.slice(0, t)) : 1; // сама дуга: крайние точки лежат уже на входе и выходе
  if (n.level < 3 ? n.angle > 2.4 : dur > 3.9) m.push('long'); else if (n.level > 1 && dur < 1.85) m.push('short');
  if (bend > 1.08) m.push('tight'); else if (bend < .93) m.push('open');
  const ice = []; for (let s = Math.max(0, n.s - 30); s < n.end; s += DS) ice.push([-1.6, -.8, .8, 1.6].reduce((x, d) => x + road.iceAt(s, d), 0) / 4);
  if (ice.some((_, i) => i > 3 && sum(ice.slice(i - 4, i + 1)) > 2.5)) m.push('ice'); // пятно не короче десяти метров
  if (n.level > 1 && n.level < 6 && n.angle > .55) { // у внутренней бровки дерево или высокий вал
    const a = n.s + len * .2, b = n.end - len * .2; let h = 0, c = 0, tree = false; for (let s = a; s < b; s += DS, c++) h += road.bankAt(s, n.sign);
    for (let k = Math.floor(a / CHUNK_M); k <= Math.floor(b / CHUNK_M); k++) tree ||= road.grove(k).some(q => q.kind !== 2 && q.s > a && q.s < b && q.d * n.sign > 0 && Math.abs(q.d) - road.width(q.s) < 2.35); if (tree || h / c > .95) m.push('cut');
  }
  if (road.width(n.s - 60) - road.width(n.end) > 1.5) m.push('narrow'); // съезд с широкого озера
  for (const c of road.crests) if (over(c, n)) m.push(c.jump ? 'jump' : 'crest');
  return { kind: 'turn', s: n.s, end: n.end, sign: n.sign, level: n.level, angle: n.angle, radius: n.radius, mods: m };
}
/* Все подсказки дороги от from до to. prev: последняя подсказка предыдущей порции, если дорога разбирается частями */
function notes(road, from = 0, to = road.length || from + 600, prev = null) {
  const all = [], out = [], edge = to + 150; let e = from, at = from, v = prev ? prev.speed : from ? 20 : 0; if (from > to) return out; road.ensure(Math.ceil(edge / DS));
  const i0 = Math.ceil(from / DS); if (i0 > 0 && Math.abs(road.k[i0 - 1]) >= LIM) { let i = i0; while (road.k[i] * road.k[i - 1] > 0 && Math.abs(road.k[i]) >= LIM * .8) i++; e = Math.max(from, i * DS); } // поворот, начатый раньше from, уже не наш
  for (let n; e < edge && (n = road.note(Math.max(0, e - 2 * DS), edge - e)); e = n.end) all.push(n);
  const turns = all.slice(), bare = { sign: 0, level: 0, angle: 0, radius: Infinity }; for (const c of road.crests) { const s = c.s - c.len / 2; if ((prev ? s > prev.s && !over(c, prev) : s >= from) && s < edge && !turns.some(n => over(c, n))) all.push({ kind: c.jump ? 'jump' : 'crest', s, end: s + c.len, ...bare }); }
  all.sort((a, b) => a.s - b.s); const L = road.length; if (L && L >= from && L < edge) { while (all.length && all[all.length - 1].s >= L) all.pop(); all.push({ kind: 'finish', s: L, end: L, ...bare }); }
  for (const [i, q] of all.entries()) {
    if (q.kind === 'finish' ? L > to : q.s >= to) break; const n = q.kind ? { ...q, mods: [] } : turn(road, q), m = n.mods, nx = all[i + 1]; n.dist = Math.max(0, n.s - at); n.linked = n.dist < LINK && (i > 0 || !!prev); if (nx && nx.s - n.end < LINK) m.push('and'); // следующий сразу за этим
    const near = Math.min(TOP, Math.sqrt(v * v + 5.2 * n.dist)), own = n.level ? Math.min(TOP, Math.sqrt((m.includes('ice') ? 3.4 : 5.6) * n.radius)) : near; // с какой скоростью подъедем и с какой надо войти
    if (near > own * 1.75 && near * near - own * own > 280) m.push('care'); v = n.speed = Math.min(near, own); at = Math.max(at, n.end);
    const name = call(n); n.word = n.level ? words(n)[0] || (m.includes('care') ? 'осторожно' : n.level === 1 ? 'шпилька' : '') : name; n.text = n.level ? (n.sign > 0 ? 'П' : 'Л') + n.level + (n.word && ' ' + n.word) : name[0].toUpperCase() + name.slice(1); n.say = speak(n, n.dist, n.linked); out.push(n);
  }
  return out;
}

/* ── Штурман ── Когда и какой фразой читать. Дорогу разбирает порциями, поэтому годится и для бесконечной */
const NEAR = 4.3, LEAD = 5; // за сколько секунд до поворота начинать фразу: простую позже, трудную раньше
class Codriver {
  constructor(road, { to = road.length || Infinity, voice = null } = {}) { this.road = road; this.to = to; this.voice = voice; this.list = []; this.upto = 0; this.busy = 0; this.wait = 0; this.last = []; this.grow(0); }
  grow(s) {
    while (this.upto < this.to && this.upto < s + 620) { const p = this.list[this.list.length - 1]; this.upto = Math.min(this.to, this.upto + 160); this.list.push(...notes(this.road, p ? Math.min(p.end, this.to) : 0, this.upto, p)); }
    if (this.list.length > 90) this.list = this.list.filter(n => n.end > s - 200);
  }
  ahead(s, n = 3) { const k = this.list.findIndex(q => s < (q.kind === 'turn' ? lerp(q.s, q.end, .7) : q.end)); return k < 0 ? [] : this.list.slice(k, k + n); } // что показать на экране
  group(i) { const g = [this.list[i]]; for (let n; g.length < 3 && g[g.length - 1].mods.includes('and') && (n = this.list[i + g.length]) && !n.said;) g.push(n); return g; } // связка одной фразой, но не длиннее трёх
  phrase(g, s, u, lean) { // фраза, её длина и за сколько секунд до первого поворота её пора начать, чтобы дослушать и успеть затормозить
    const k = this.voice?.ok ? this.voice.k : 1; let say = '', need = 0, v = u;
    for (const [j, n] of g.entries()) { const pre = j ? say + (words(g[j - 1], 2 - lean).length ? ', ' : ' ') : '', name = call(n), q = speak(n, Math.min(n.dist, n.s - s), j > 0 || n.linked && s < n.s - n.dist + 4, lean); say = pre + q; need = Math.max(need, Math.max(sec(say) * k + .4, sec(pre + q.slice(0, q.indexOf(name) + name.length)) * k + .5 + Math.max(0, v * v - n.speed * n.speed) / (10 * u)) - (n.s - g[0].s) / u); v = Math.min(v, n.speed); }
    return { say, need, dur: sec(say) * k };
  }
  step(dt, s, v, now = false) {
    this.busy = Math.max(0, this.busy - dt); if ((this.wait -= dt) > 0 && !now) return null; this.wait = .04; this.grow(s);
    const L = this.list, u = Math.max(v, 9), first = L.findIndex(n => !n.said && (n.s - s) / u >= .45); if (first < 0 || this.busy && !now) return null; // всё, что проехали или уже поздно читать, пропускаем: после вылета он догоняет
    const plan = []; for (let i = first; i < L.length && plan.length < 5 && (!plan.length || L[i].s - s < u * 14);) { if (L[i].said) { i++; continue; } const g = this.group(i); plan.push({ g, t: (g[0].s - s) / u, ...this.phrase(g, s, u, 0) }); i += g.length; }
    let late = Infinity; for (let j = plan.length - 1; j >= 0; j--) late = Math.min(plan[j].t - plan[j].need, late - plan[j].dur - .15); // последний срок считаем с конца, чтобы времени хватило и на следующие
    const { g, t, need } = plan[0]; if (!now && t > clamp(need, NEAR, LEAD) && (late > .05 || t > 9)) return null;
    let p = plan[0]; for (let lean = 1; lean < 3 && !now && (late < -.3 && plan.length > 1 || p.need > t + .3); lean++) { const q = this.phrase(g, s, u, lean); late += p.dur - q.dur; p = q; } // не успеваем: короче
    for (const n of g) n.said = true; this.last = g; this.busy = p.dur + .1; return { say: p.say, text: g.map(n => n.text).join(', '), notes: g };
  }
  again() { if (this.busy) for (const n of this.last) n.said = false; this.busy = 0; } // фразу оборвала пауза: прочитать её снова
}

/* ── Соперники ── pace: темп по шкале автопилота, ice: сколько прибавляет или теряет на льду, vary: разброс, risk: как часто ошибается */
const RIVALS = [
  { name: 'Лука Фальконара', land: 'Италия', note: 'рискует', pace: .916, ice: -.06, vary: .020, risk: .36 },
  { name: 'Аксель Нурдвик', land: 'Норвегия', note: 'едет ровно', pace: .900, ice: -.03, vary: .006, risk: .02 },
  { name: 'Тойво Раутасалми', land: 'Финляндия', note: 'быстр на льду', pace: .886, ice: .10, vary: .010, risk: .08 },
  { name: 'Рё Аманума', land: 'Япония', note: 'рискует', pace: .878, ice: -.06, vary: .024, risk: .32 },
  { name: 'Радим Соукал', land: 'Чехия', note: 'едет ровно', pace: .836, ice: -.04, vary: .006, risk: .03 },
  { name: 'Снорри Хваннадаль', land: 'Исландия', note: 'быстр на льду', pace: .804, ice: .11, vary: .012, risk: .10 },
  { name: 'Матеуш Гжелецкий', land: 'Польша', note: 'рискует', pace: .810, ice: -.04, vary: .026, risk: .34 },
  { name: 'Тармо Кивисильд', land: 'Эстония', note: 'быстр на льду', pace: .776, ice: .09, vary: .012, risk: .08 },
  { name: 'Грант Оукридж', land: 'Канада', note: 'едет ровно', pace: .762, ice: -.04, vary: .008, risk: .04 }
];
// time и splits: время и отсечки автопилота на pace .72 / .82 / .92, mid: время модели игрока с клавиатурой, по нему стоит середина таблицы.
// Считает tools/rally-times.cjs, после смены физики пересчитать
const REF = {
  dusk: { time: [184.26, 168.99, 156.56], splits: [[52.53, 101.92, 144.18], [48.77, 93.81, 132.74], [45.68, 87.2, 123.36]], mid: 174.19 },
  cedar: { time: [214.87, 196.6, 182.14], splits: [[45.75, 113.02, 164.27], [42.51, 103.68, 150.48], [40, 96.43, 139.59]], mid: 206.92 },
  ice: { time: [224.86, 206.86, 192.29], splits: [[71.24, 118.35, 177.87], [66.46, 109.59, 164.17], [62.71, 102.46, 153.07]], mid: 213.55 },
  storm: { time: [216.25, 198.77, 184.82], splits: [[48.43, 115.13, 163.3], [44.77, 105.84, 149.96], [41.81, 98.42, 139.29]], mid: 208.85 }
};
function field(id, seed = 0) { // времена соперников на допе: одинаковы при одинаковом seed
  const k = STAGES.findIndex(q => q.id === id), st = STAGES[k], ref = REF[st.id], cold = clamp(st.ice + st.zones.reduce((a, z) => a + (z[0] === 'lake' ? z[1] : 0), 0) / lengthOf(st), 0, 1);
  return RIVALS.map((r, j) => {
    const R = rng(seed * 7919 + k * 1009 + j * 101 + 17), bell = () => (R() + R() + R() - 1.5) * 2, p = r.pace + r.ice * (cold - .45) + bell() * r.vary, i = p < .82 ? 0 : 1, u = (p - .72 - i * .10) / .10, T = ref.mid / ref.time[1] / lerp(1 / ref.time[i], 1 / ref.time[i + 1], u);
    const f = [0, ...MARKS.map((_, m) => lerp(ref.splits[i][m] / ref.time[i], ref.splits[i + 1][m] / ref.time[i + 1], clamp(u, 0, 1))), 1], part = f.slice(1).map((v, m) => (v - f[m]) * (1 + .012 * bell())), all = part.reduce((x, y) => x + y, 0), slip = R() < r.risk ? lerp(5, 19, R()) : 0, at = Math.floor(R() * 4);
    let t = 0; const run = part.map((v, m) => r2(t += v / all * T + (m === at ? slip : 0))); return { name: r.name, land: r.land, me: false, time: run[3], penalty: 0, total: run[3], splits: run.slice(0, 3), slip: slip > 0, out: false };
  });
}
const rank = (t, list) => 1 + list.filter(v => v < t - 1e-6).length;
function order(rows) { rows.sort((a, b) => a.total - b.total || b.me - a.me); rows.forEach((q, i) => { q.place = i + 1; q.gap = r2(q.total - rows[0].total); }); return rows; }
const mine = r => ({ name: 'Ты', me: true, time: r.time, penalty: r.penalty, total: r.total, splits: r.splits, out: r.out });

/* ── Заезд ── wait → lights → run → done | out. Машину ведёт игра, сюда приходит только её положение */
class Run {
  constructor(stage, { road = lay(stage), best = null, rivals = field(stage.id), voice = null } = {}) { Object.assign(this, { stage, road, best, rivals, length: road.length, driver: new Codriver(road, { voice }), state: 'wait', time: 0, penalty: 0, splits: [], clock: LIGHTS, lamp: LIGHTS + 1, s: START, safe: START, back: -9, result: null }); }
  get total() { return r2(this.time + this.penalty); }
  get hold() { return this.state === 'wait' || this.state === 'lights'; } // машину держим на тормозе
  get left() { return Math.max(0, this.length - this.s); }
  begin() { if (this.state === 'wait') this.state = 'lights'; }
  input(car) { // что нажато, пока рулит не игрок (null: рулит он). На старте ручник: тормоз на месте включает задний ход. После финиша плавно остановиться, не съезжая с дороги
    if (this.state === 'run') return null; const still = this.hold || car.speed < 1.5; return { steer: still ? 0 : ND.pilot(car, this.road, { pace: .5 }).steer, gas: 0, brake: !still ? .6 : car.u > .3 ? .4 : 0, hand: still };
  }
  step(dt, car) {
    const ev = [], s = car.loc.s, L = this.length, say = now => { const c = this.driver.step(dt, s, Math.max(0, car.u), now); if (c) ev.push({ type: 'call', ...c }); };
    if (this.state === 'lights') {
      const was = this.clock; this.clock -= dt; while (this.lamp > Math.max(1, Math.ceil(this.clock - 1e-9))) ev.push({ type: 'light', n: --this.lamp }); if (this.clock <= 3) say(was > 3); // первую подсказку читаем до старта
      this.s = s; if (this.clock <= 1e-9) { this.state = 'run'; this.time = Math.max(0, -this.clock); ev.push({ type: 'go' }); } return ev;
    }
    if (this.state !== 'run') return ev;
    const s0 = this.s, t0 = this.time, cross = m => r2(t0 + dt * (s > s0 ? clamp((m - s0) / (s - s0), 0, 1) : 1)); this.time += dt; this.s = s;
    for (let i; (i = this.splits.length) < 3 && s >= L * MARKS[i];) { const time = cross(L * MARKS[i]), total = r2(time + this.penalty), lead = r2(total - Math.min(...this.rivals.map(q => q.splits[i]))), best = this.best ? r2(total - this.best.splits[i]) : null, d = best ?? lead, at = rank(total, this.rivals.map(q => q.splits[i])); this.splits.push(total); ev.push({ type: 'split', i, time, penalty: this.penalty, total, best, lead, delta: d, place: at, text: `${delta(d)} к ${best === null ? 'лидеру' : 'лучшему'}, ${place(at)}` }); }
    if (s >= L) { this.time = cross(L); this.end('done', car); const { total } = this, lead = r2(total - Math.min(...this.rivals.map(q => q.total))), best = this.best ? r2(total - this.best.time) : null; ev.push({ type: 'finish', ...this.result, best, lead, delta: best ?? lead, record: best === null || best < 0 }); }
    else if (car.wrecked) { this.time = r2(this.time); this.end('out', car); ev.push({ type: 'out', ...this.result }); }
    else { if (Math.abs(car.loc.d) < this.road.width(s) - .6 && car.u > 3 && Math.cos(car.h - car.loc.h) > .5) this.safe = s; say(false); }
    return ev;
  }
  end(state, car) { this.state = state; const out = state === 'out', total = out ? null : this.total; this.result = { id: this.stage.id, time: this.time, penalty: this.penalty, total, splits: this.splits.slice(), hull: out ? 0 : Math.round(car.hull), out, s: Math.round(this.s), place: out ? 10 : rank(total, this.rivals.map(q => q.total)) }; }
  // Вернуть машину на дорогу туда, где она с неё съехала. Штраф один, даже если клавишу нажали дважды
  recover() { if (this.state !== 'run' || this.time - this.back < 1.5) return null; this.back = this.time; this.penalty += BACK; this.s = Math.max(START, this.safe - 3); return { s: this.s, d: 0, penalty: BACK }; }
  get mark() { return this.state === 'done' ? { time: this.total, splits: this.splits.slice() } : null; } // что запомнить как лучшее
  table() { const r = this.result; return order([...this.rivals.map(q => ({ ...q })), mine(r.out ? { ...r, total: Infinity } : r)]); }
}

/* ── Общий зачёт ── Хранятся только результаты игрока и seed: времена соперников из них выводятся */
class Championship {
  constructor(seed = 1 + Math.floor(Math.random() * 1e6)) { this.seed = seed; this.res = []; }
  get i() { return this.res.length; }
  get done() { return this.i >= STAGES.length; }
  get stage() { return STAGES[this.i] || null; }
  get hull() { return this.i ? Math.min(100, this.res[this.i - 1].hull + REPAIR) : 100; } // между допами чинят не всё
  get place() { return this.i ? this.total().find(q => q.me).place : 0; }
  field(k = this.i) { return STAGES[k] ? field(STAGES[k].id, this.seed) : []; }
  add(r) { // результат Run. Сход: время победителя допа и три минуты сверху
    if (this.done || !r || r.id !== this.stage.id) return false; const top = Math.min(...this.field().map(q => q.total)), time = r.out ? top : r.time, penalty = r.out ? OUT : r.penalty;
    this.res.push({ time, penalty, total: r2(time + penalty), splits: r.out ? [] : r.splits, hull: r.hull, out: r.out }); return true;
  }
  redo() { return !!this.res.pop(); } // проехать последний доп заново: с тем же корпусом, что был перед ним
  table(k = this.i - 1) { return this.res[k] ? order([...this.field(k), mine(this.res[k])]) : []; }
  total() { // сумма по пройденным допам
    const all = []; for (let k = 0; k < this.i; k++) for (const q of [...this.field(k), mine(this.res[k])]) { let a = all.find(w => w.name === q.name); if (!a) all.push(a = { name: q.name, land: q.land, me: q.me, time: 0, penalty: 0, total: 0, out: 0 }); a.time = r2(a.time + q.time); a.penalty += q.penalty; a.total = r2(a.total + q.total); a.out += q.out ? 1 : 0; } return all.length ? order(all) : [];
  }
  save() { return { seed: this.seed, res: this.res.map(r => ({ ...r })) }; }
  static load(o) { // null, если сохранения нет или оно испорчено
    try {
      const num = (v, a, b) => typeof v === 'number' && v >= a && v <= b; if (!o || !num(o.seed, 0, 1e9) || !Array.isArray(o.res) || o.res.length > STAGES.length) return null; const c = new Championship(Math.floor(o.seed));
      for (const r of o.res) { if (!r || !num(r.time, 1, 7200) || !num(r.penalty, 0, 7200) || !num(r.hull, 0, 100) || !Array.isArray(r.splits) || r.splits.length !== (r.out ? 0 : 3) || !r.splits.every(v => num(v, 0, 7200))) return null; c.res.push({ time: r2(r.time), penalty: r2(r.penalty), total: r2(r.time + r.penalty), splits: r.splits.slice(0, 3), hull: r.hull, out: !!r.out }); } return c;
    } catch { return null; }
  }
}
// Лучшие времена допов из сохранения: всё непонятное выбрасываем
function bests(o) { const b = {}; for (const { id } of STAGES) { const q = o && typeof o === 'object' ? o[id] : null; if (q && q.time > 1 && q.time < 7200 && Array.isArray(q.splits) && q.splits.length === 3 && q.splits.every((v, i, a) => typeof v === 'number' && v > (i ? a[i - 1] : 0) && v < q.time)) b[id] = { time: r2(q.time), splits: q.splits.map(r2) }; } return b; }

Object.assign(ND, { rally: { STAGES, REF, RIVALS, START, OUT, BACK, MARKS, stageOf, lengthOf, lay, notes, call, far, sec, Codriver, Run, field, Championship, bests, fmt, delta, place, plural } });
})();
