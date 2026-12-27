'use strict';
// Игра: режимы, главный цикл, кнопки салона, интерфейс. Ввод в input.js, голова водителя в head.js, ралли в rally.js, музыка в radio.js.
(() => {
const ND = globalThis.ND, { clamp, lerp, smooth, damp, v3, Road, Stage, Car, Traffic, Drift, pilot, STEP, CHUNK_M, ENV, axes, EYE, rally: RL } = ND;
const $ = id => document.getElementById(id), SPRINT = 3200, SPRINT_SEED = 77, KEY = 'neon-drift-3d', calm = matchMedia('(prefers-reduced-motion: reduce)').matches, onSnow = k => k === 'winter' || k === 'rally';
const store = { load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }, save(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* игра работает и без сохранений */ } } };
// Рекорды до третьей версии поставлены на другой физике: откладываем их в before, сравнивать нечестно
const old = store.load(), save = Object.assign({ v: 3, far: 0, winter: 0, drift: 0, sprint: 0, ghost: null, sound: true, fov: 60, scale: 0, level: 'winter', time: 'evening', car: 'bmw', paint: 'blue', assist: 1, manual: 0, voice: true, mix: {}, radio: {}, champ: null, best: {} }, old.v === 3 ? old : { sound: old.sound ?? true, fov: old.fov || 60, scale: old.scale || 0, ...(old.far || old.sprint ? { before: { far: old.far, sprint: old.sprint, drift: old.drift } } : {}) });
{ // чужое или испорченное значение не должно ломать запуск
  const num = (k, a, b, d) => { if (!(typeof save[k] === 'number' && save[k] >= a && save[k] <= b)) save[k] = d; }, one = (k, L) => { if (!L.includes(save[k])) save[k] = L[0]; }; for (const k of ['far', 'winter', 'drift', 'sprint']) num(k, 0, 1e7, 0); num('fov', 50, 78, 60); if (save.scale) num('scale', .45, 1, 0); one('level', ['winter', 'endless']); one('time', ['evening', 'night', 'storm']); one('car', ND.CAR_LIST); if (!ND.PAINTS.some(p => p.id === save.paint)) save.paint = ND.CARS[save.car].paint; one('assist', [1, 0]); one('manual', [0, 1]); if (!Array.isArray(save.ghost)) save.ghost = null; save.mix = Object.fromEntries(Object.entries(Object(save.mix)).filter(([, v]) => v >= 0 && v <= 1)); }
save.best = RL.bests(save.best); const keep = () => store.save(save);

let R, mode = 'menu', kind = 'endless', road, car, traffic, drift, prev, time = 0, clock = 0, acc = 0, last = 0, count = 0, env, crash = 0, ghost = null, rec = [], passes = 0, hurt = 0, damp0 = .8, wipeT = 0, fade = 0, zoneType = '', newBest = false, endS = 0, hudT = 0, shotT = 0;
let inp = null, run = null, champ = RL.Championship.load(save.champ), solo = null, mate = null, job = null, frost = 0, splash = { t: -99, k: 0 }, wheel = 0, hand = 0, trip = 0, used = 0, result = null, resume = false, late = null, px = 9, py = 9, held = null, hover = null, flash = null, stickT = 0, heldT = 0, moved = 0, jolt = 0;
let mpActive = false, mpContact = true, peerHitT = -9, peerHornT = -9, peerDone = null, peerAway = false, peerSpin = 0, mpBeatT = null;
const sound = new ND.Sound(), charm = new ND.cabin.Charm(), head = new ND.Head(), dust = new ND.Dust(), tracks = new ND.Tracks(), voice = new ND.Voice(), wind = [0, 0, 0], gust = [0, 0, 0];
const radio = new ND.Radio({ load: () => save.radio, save: o => { save.radio = o; keep(); } }), music = new ND.RadioPanel(radio, $('radio'), { toast, onopen: halt, onclose: unpause }), pace = ND.RallyHud($('pace')), rallyMenu = ND.RallyMenu($('rallyMenu'), { onStart: startRally, onClose: () => $('rally').focus(), state: () => ({ champ, best: save.best }) });
const room = new ND.net.NetRoom({
  status({ note }) { mp.setStatus(note); },
  warn(msg) { mp.setWarn(msg); },
  error(msg) { mp.setWarn(msg); if (mpActive) toast(msg, true); },
  rtt() { mp.setRtt(); },
  open() {
    mp.resetReady();
    room.sendCtrl({ t: 'hello', car: save.car, paint: save.paint, ready: false });
    if (room.role === 'host') room.sendCtrl({ t: 'cfg', cfg: mp.config });
    mp.sync();
  },
  leave(reason) {
    if (mpActive) { stopMpBeat(); mpActive = false; start.o = {}; $('peerHud').hidden = true; toast(reason, true); }
    mp.resetReady(); mp.setStatus(reason); mp.sync();
  },
  msg(m) {
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    if (m.t === 'hello') mp.setPeer({ car: m.car, paint: m.paint, ready: !!m.ready });
    else if (m.t === 'cfg' && room.role === 'guest') mp.setConfig(m.cfg);
    else if (m.t === 'go' && room.role === 'guest' && (mpActive || mode === 'menu' && mp.ready)) launchMp(m);
    else if (m.t === 'horn' && mpActive && clock - peerHornT > .35) {
      const p = room.peer.sample(performance.now());
      if (p.live && car) {
        const dx = p.x - car.x, dz = p.z - car.z, dist = Math.hypot(dx, dz), pan = (dx * Math.cos(car.h) + dz * Math.sin(car.h)) / (dist + 6);
        if (Number.isFinite(dist) && dist >= 0) { peerHornT = clock; sound.peerHorn(dist, pan); }
      }
    } else if (m.t === 'finish' && mpActive && typeof m.time === 'number' && Number.isFinite(m.time) && m.time > 0 && m.time < 36000) {
      peerDone = { time: m.time }; toast('Напарник финишировал: ' + fmt(m.time));
    } else if (m.t === 'wreck' && mpActive) toast('Напарник разбил машину');
    else if (m.t === 'lobby' && mpActive) {
      if (room.role === 'guest') returnToLobby(false);
      else { peerAway = true; mp.resetReady(); tracks.liftPeer(); toast('Напарник вернулся в лобби'); }
    }
  }
});
const mp = ND.MpPanel($('mp'), room, {
  getSelf: () => ({ car: save.car, paint: save.paint }),
  onConfig: c => room.sendCtrl({ t: 'cfg', cfg: c }),
  onStart: c => startMpRun(c),
  onClose: () => { if (mode === 'menu') $('duo').focus({ preventScroll: true }); }
});
sound.on = save.sound; sound.radio = radio; Object.assign(sound.mix, save.mix); speech(); voice.onstart = () => radio.duck(true); voice.onend = () => radio.duck(false); radio.wake = () => sound.start();

function speech() { voice.on = save.voice && save.sound && sound.mix.master > 0; voice.volume = sound.mix.master; if (!voice.on) voice.stop(); }
const fmt = RL.fmt, num = n => Math.round(n).toLocaleString('ru-RU'), dead = () => mode === 'crash' || mode === 'over';
const blend = (a, b, t) => { const o = {}; for (const k in a) o[k] = Array.isArray(a[k]) ? a[k].map((v, i) => lerp(v, b[k][i], t)) : lerp(a[k], b[k], t); return o; };

/* ── Заезд ── */
function lay(k, demo, o) {
  for (const c of [...R.chunks.keys()]) R.dropChunk(c); onSnow(k) ? R.winter() : R.city(); R.relief?.reset(); const seed = demo ? (onSnow(k) ? 5 : 4) : k === 'sprint' ? SPRINT_SEED : o.seed ?? (Math.random() * 1e9) | 0;
  road = k === 'rally' ? run.road : k === 'winter' ? new Stage(seed, { time: o.time || save.time, ice: .3, hard: .55 }) : new Road(seed, k === 'sprint' ? { sprint: SPRINT } : {}); return seed;
}
function reset(k, demo = false, o = {}) {
  kind = k; run = k === 'rally' ? new RL.Run(o.stage, { best: save.best[o.stage.id] || null, voice, ...(o.champ ? { rivals: champ.field() } : {}) }) : null; const seed = lay(k, demo, o), snow = onSnow(k); car = new Car(road, demo ? 150 : 12, o.lane || 0, save.car); car.assist = save.assist; car.setManual(save.manual && !demo); document.documentElement.classList.toggle('manual', !!save.manual); if (o.champ) car.hull = champ.hull;
  R.setCar(car.spec, ND.paintOf(save.car, save.paint));
  traffic = new Traffic(road, seed + 9, !o.mp && k === 'endless' ? demo ? .8 : 1 : 0); if (demo) { traffic.next = 330; car.u = snow ? 13 : 20; car.gear = snow ? 1 : 2; car.sync?.(); } mate = k === 'winter' && !demo ? new RL.Codriver(road, { voice }) : null;
  drift = new Drift(); prev = snap(); time = acc = crash = hurt = passes = trip = used = 0; rec = []; newBest = false; zoneType = ''; splash.t = -99; head.reset(); dust.clear(); tracks.clear(); wheel = hand = 0; voice.stop(); pace.show(!demo && snow); ghost = !o.mp && k === 'sprint' && !demo ? save.ghost : null; env = null; frost = snow ? .5 : 0;
  dash.high = snow ? 1 : 0; dash.wiper = road.time === 'storm' || !snow ? 2 : 1; wipeT = 0; R.prev = null; stream(true);
}
function sendTelemetry(now = performance.now()) {
  if (!mpActive || !room.connected || !car) return;
  room.sendState(now, { t: run ? run.time : time, x: car.x, y: car.y, z: car.z, h: car.h, u: car.u, v: car.v, r: car.r, s: car.loc.s, hull: car.hull, brake: car.brk > .1 && (!car.rev || car.manual), high: !!dash.high, rev: !!car.rev, hazard: !!(dash.hazard || dead()), wrecked: !!car.wrecked, air: !!car.air, skid: car.skid });
}
function stopMpBeat() { clearInterval(mpBeatT); mpBeatT = null; }
function start(k, o = {}) {
  if (!o.mp && room.connected && mp.ready) {
    mp.resetReady(); room.sendCtrl({ t: 'hello', car: save.car, paint: save.paint, ready: false });
  }
  bank(); sound.start(); sound.toggle(save.sound); closeCards(); stopMpBeat(); mpActive = !!o.mp; $('peerHud').hidden = !mpActive; start.o = o; solo = k === 'rally' ? { stage: o.stage, champ: !!o.champ } : null; reset(k, false, o); mode = 'count'; count = 3.2; fade = 0; document.body.className = 'play' + (onSnow(k) ? ' snow' : ''); $('toast').className = ''; document.activeElement?.blur(); run?.begin();
  if (mpActive) { sendTelemetry(); mpBeatT = setInterval(() => sendTelemetry(), 55); }
  save.level = onSnow(k) ? 'winter' : 'endless'; if (!save.hint3) { save.hint3 = 1; setTimeout(() => mode === 'run' && !matchMedia('(pointer: coarse)').matches && toast('Мышью можно осмотреться и нажимать кнопки в салоне'), 6000); } keep();
}
function startMpRun(cfg) {
  if (!room.connected || room.role !== 'host') return;
  const seed = cfg.track === 'sprint' ? SPRINT_SEED : ((Math.random() * 1e8) | 0) + 1;
  const pkt = { t: 'go', track: cfg.track, time: cfg.time, contact: !!cfg.contact, seed };
  if (room.sendCtrl(pkt)) launchMp(pkt);
}
function launchMp(pkt) {
  if (!pkt || typeof pkt !== 'object' || typeof pkt.track !== 'string' || !ND.MP_TRACKS.some(t => t.id === pkt.track)) return;
  const tm = ['evening', 'night', 'storm'].includes(pkt.time) ? pkt.time : 'evening';
  const seed = Number.isInteger(pkt.seed) && pkt.seed >= 0 && pkt.seed <= 1e9 ? pkt.seed : SPRINT_SEED;
  peerAway = false; peerSpin = 0; mpContact = !!pkt.contact; peerDone = null; peerHitT = -9; peerHornT = -9; room.peer.hist.length = 0; room.peer.seq = -1;
  const lane = room.role === 'host' ? -1.75 : 1.75;
  if (pkt.track.startsWith('rally:')) {
    const st = RL.stageOf(pkt.track.slice(6));
    if (st) return start('rally', { stage: st, champ: false, mp: true, lane });
    return;
  }
  start(pkt.track, { seed, time: tm, mp: true, lane });
}
function startRally({ rally, fresh, stage }) { if (!rally) return start('rally', { stage }); if (fresh || !champ || champ.done) champ = new RL.Championship(); save.champ = champ.save(); start('rally', { stage: champ.stage, champ: true }); }
function again() {
  if (mpActive && room.connected) {
    if (room.role === 'host' && !peerAway) return startMpRun(mp.config);
    return returnToLobby(true);
  }
  if (kind !== 'rally') return start(kind, start.o);
  if (solo.champ && result) champ.redo();
  start('rally', { stage: solo.stage, champ: solo.champ });
}
function menu() { if (bank()) keep(); closeCards(); stopMpBeat(); mpActive = false; $('peerHud').hidden = true; mode = 'menu'; reset(save.level, true); document.body.className = 'menu'; champ = RL.Championship.load(save.champ); records(); showGarage(); if (sound.ctx) sound.update(heard()); }
function returnToLobby(notify) {
  if (notify) room.sendCtrl({ t: 'lobby' });
  menu();
  if (!peerAway) mp.resetReady(); // гость мог уже подтвердить следующий старт, пока хост доезжал
  mp.open();
}
function leave() { if (mpActive && room.connected) return returnToLobby(true); const k = kind; menu(); $(k).focus({ preventScroll: true }); } // фокус на том заезде, из которого вышли
function closeCards() { late = null; $('card').hidden = true; $('menu').inert = false; document.body.classList.remove('carded'); if (result?.isOpen) result.close(); result = null; if (rallyMenu.isOpen) rallyMenu.close(); if (music.isOpen) { resume = false; music.close(); } if (mp.isOpen) mp.close(); }
function showGarage() {
  const sp = ND.CARS[save.car] || ND.CARS.bmw;
  document.querySelectorAll('#cars button').forEach(b => b.setAttribute('aria-pressed', b.dataset.car === sp.id));
  const box = $('paints');
  if (!box.childElementCount) {
    box.innerHTML = ND.PAINTS.map(p => `<button type="button" data-paint="${p.id}" title="${p.name}" aria-label="Цвет: ${p.name}"></button>`).join('');
    box.addEventListener('click', e => { const b = e.target.closest?.('[data-paint]'); if (b) applyCar(save.car, b.dataset.paint); });
  }
  box.querySelectorAll('button').forEach(b => {
    const p = ND.PAINTS.find(q => q.id === b.dataset.paint), rgb = p?.rgb || sp.color;
    b.style.background = `rgb(${rgb.map(v => Math.round(v * 255)).join(',')})`;
    b.setAttribute('aria-pressed', b.dataset.paint === save.paint);
  });
  $('carSpec').textContent = `${sp.hp} л.с. · ${sp.kg} кг · ${sp.drive} привод`;
  $('carText').textContent = sp.text;
}
function applyCar(id, paint) {
  const okId = typeof id === 'string' && Object.hasOwn(ND.CARS, id), switched = okId && id !== save.car;
  if (okId) save.car = id;
  if (paint && ND.PAINTS.some(p => p.id === paint)) save.paint = paint;
  else if (switched) save.paint = ND.CARS[save.car].paint;
  keep();
  const sp = ND.CARS[save.car], col = ND.paintOf(save.car, save.paint);
  R?.setCar(sp, col);
  if (car && mode === 'menu') car.setKind(save.car);
  showGarage();
  if (room.connected) {
    if (room.role === 'guest') mp.resetReady();
    room.sendCtrl({ t: 'hello', car: save.car, paint: save.paint, ready: false });
    mp.sync();
  }
}
function records() {
  $('bestEndless').textContent = save.far ? 'Рекорд: ' + num(save.far) + ' м' : save.before?.far ? 'Рекорда ещё нет, на старой физике ' + num(save.before.far) + ' м' : 'Рекорда ещё нет'; $('bestSprint').textContent = save.sprint ? 'Лучшее время: ' + fmt(save.sprint) : save.before?.sprint ? 'Времени ещё нет, на старой физике ' + fmt(save.before.sprint) : 'Времени ещё нет'; $('bestWinter').textContent = save.winter ? 'Рекорд: ' + num(save.winter) + ' м' : 'Рекорда ещё нет';
  $('bestRally').textContent = !champ || !champ.i ? 'Ещё не начато' : champ.done ? 'Пройдено, ' + RL.place(champ.place) : `Пройдено ${champ.i} из ${RL.STAGES.length}, сейчас ${RL.place(champ.place)}`; document.querySelectorAll('#times button').forEach(b => b.setAttribute('aria-pressed', b.dataset.time === save.time));
}
const snap = () => ({ x: car.x, y: car.y, z: car.z, h: car.h, s: car.loc.s, pitch: car.pitch || 0, roll: car.roll || 0 });
function put(s, d = 0) { const { hull } = car; car.reset(s, d); car.hull = hull; prev = snap(); head.reset(); dust.clear(); tracks.lift(); fade = 0; R.prev = null; stream(true); } // поставить машину на дорогу
function back() { // клавиша R: в городе заезд заново, на снегу и в сетевой гонке машина возвращается на дорогу
  if (mpActive && mode === 'run') {
    if (!run) { put(Math.max(12, car.loc.s - 3)); drift.lose(); return toast('Снова на дороге'); }
    const r = run.recover(); if (r) { put(r.s, r.d); toast('Снова на дороге, штраф ' + r.penalty + ' с', true); }
    return;
  }
  if (mode === 'over' && !run || mode === 'done' && !run || !onSnow(kind)) return again(); if (mode !== 'run') return; if (!run) { put(Math.max(12, car.loc.s - 3)); drift.lose(); return toast('Снова на дороге'); } const r = run.recover(); if (r) { put(r.s, r.d); toast('Снова на дороге, штраф ' + r.penalty + ' с', true); }
}

/* Мир подгружается заранее, по одному участку. Зимний тяжелее, поэтому строится порциями по паре миллисекунд */
const NEXT = { city: [0, 1, -1, 2, 3, 4, 5, 6, 7, -2], snow: [0, 1, -1, 2, 3, 4, -2, 5, 6, -3] };
function stream(all) {
  const snow = road.kind === 'snow', c = Math.floor(car.loc.s / CHUNK_M), lost = k => k < c - (snow ? 3 : 2) || k > c + 8; for (const k of [...R.chunks.keys()]) if (lost(k)) R.dropChunk(k); if (job && (all || lost(job.k))) job = null;
  for (const i of NEXT[road.kind]) { const k = c + i; if (k < 0 || R.chunks.has(k)) continue; if (all) { R.addChunk(ND.buildChunk(road, k)); continue; } if (!snow) return R.addChunk(ND.buildChunk(road, k)); job ??= { k, g: ND.snowSteps(road, k) }; const t = performance.now(); let r; do r = job.g.next(); while (!r.done && performance.now() - t < 2); if (r.done) { R.addChunk(r.value); job = null; } return; }
}

/* ── Кнопки салона ── у каждой своё дело: свет, печка, дворники, бортовой компьютер, магнитола */
const dash = { fog: 0, rear: 0, hazard: 0, ac: 0, face: 0, fan: 3, heat: 7, flow: 5, high: 1, wiper: 1, obc: 'hour' }, SWITCH = ['fog', 'rear', 'hazard', 'ac', 'face'], OBC = ['hour', 'trip', 'fuel', 'temp', 'lap'], ONOFF = v => v ? 'выключить' : 'включить', WIPE = ['выключены', 'редко', 'обычно', 'быстро'], PERIOD = [1e6, 3.4, 1.75, 1.15];
/* Коробка: G переключает автомат и ручную на ходу, E и Q передачи */
function gearbox() { save.manual = save.manual ? 0 : 1; keep(); document.documentElement.classList.toggle('manual', !!save.manual); if (mode !== 'menu') car.setManual(save.manual); labels(); if (mode !== 'menu') toast(save.manual ? matchMedia('(pointer: coarse)').matches ? 'Коробка ручная' : 'Коробка ручная: E выше, Q ниже' : 'Коробка автомат'); }
function gear(n) { if (mode !== 'run' && mode !== 'count') return; if (!car.manual) return toast('Сейчас автомат, ручную включает ' + (input.pad ? 'Back' : 'G')); if (car.gear + n > 4 || car.gear + n < -2) return; if (car.change(n)) { stickT = .42; hudT = 0; } else { sound.grind?.(); $('gear').classList.add('no'); clearTimeout(gear.t); gear.t = setTimeout(() => $('gear').classList.remove('no'), 260); } }
const beam = () => 'Включить ' + (dash.high ? 'ближний' : 'дальний') + ' свет', LABEL = { vol: () => `Громкость ${radio.vol}: крути колесо мыши`, up: () => radio.source === 'fm' ? 'Следующая станция' : 'Следующий трек', down: () => radio.source === 'fm' ? 'Предыдущая станция' : 'Предыдущий трек', menu: () => radio.source === 'fm' ? 'Включить свою музыку' : 'Включить эфир', eject: () => 'Добавить свою музыку', lcd: () => 'Список музыки и звук', fog: () => 'Противотуманные фары: ' + ONOFF(dash.fog), rear: () => 'Обогрев стёкол: ' + ONOFF(dash.rear), hazard: () => 'Аварийка: ' + ONOFF(dash.hazard), ac: () => 'Кондиционер: ' + ONOFF(dash.ac), face: () => 'Обдув лица: ' + ONOFF(dash.face), hour: () => 'Часы и температура', trip: () => 'Путь, км', fuel: () => 'Расход, л на 100 км', temp: () => 'Температура за бортом', lap: () => 'Время заезда', reset: () => 'Сбросить путь', fan: () => `Печка: ${dash.fan} из 10`, heat: () => `Тепло: ${dash.heat} из 10`, flow: () => 'Куда дует печка', lights: beam, high: beam, horn: () => 'Сигнал', wiper: () => 'Дворники: ' + WIPE[dash.wiper], charm: () => 'Качнуть' };
const PANEL = ['radio', 'keys', 'obc', 'climate'], USB = ['Назад на 10 с', 'Вперёд на 10 с', 'Повтор', 'Вперемешку', 'Эквалайзер', 'Играть или пауза'], label = t => !head.focus && mode !== 'pause' && PANEL.includes(t.zone) && !t.turn ? 'Нажми, чтобы приблизить' : LABEL[t.id]?.() || (radio.source === 'usb' ? USB[+t.id[1] - 1] : radio.stations?.[+t.id[1] - 1]?.name || 'Станция ' + t.id[1]);
function press(t) {
  const { id, zone } = t; flash = { t, a: 1 }; if (id !== 'horn' && id !== 'charm') sound.click?.();
  if (id === 'lcd' || id === 'eject') openMusic(); else if (zone === 'radio') { sound.start(); radio.press(id); } else if (SWITCH.includes(id)) { dash[id] ^= 1; if (id === 'ac' && dash.ac && road.kind === 'snow') toast('Кондиционер в мороз. Смело'); }
  else if (id === 'reset') { trip = used = 0; dash.obc = 'trip'; } else if (zone === 'obc') dash.obc = id; else if (id === 'lights' || id === 'high') light(); else if (id === 'wiper') wipers(); else if (id === 'horn') { sound.start(); sound.horn?.(true); if (mpActive) room.sendCtrl({ t: 'horn' }); } else if (id === 'charm') { charm.va += (Math.random() < .5 ? -1 : 1) * 6; charm.vt += 5; } else turn(t, 1);
}
function turn(t, n) { if (t.id === 'vol') radio.turn(n); else if (t.zone === 'climate') { const v = clamp(dash[t.id] + n, 0, 10); if (v !== dash[t.id]) sound.click?.(); dash[t.id] = v; } else return false; flash = { t, a: .5 }; return true; }
const light = () => { dash.high ^= 1; toast(dash.high ? 'Дальний свет' : 'Ближний свет'); }, wipers = () => { dash.wiper = (dash.wiper + 1) % 4; wipeT = 0; toast('Дворники: ' + WIPE[dash.wiper]); };
const COLD = { evening: [-21, 1062], dusk: [-27, 1145], night: [-34, 1398], storm: [-18, 86] }; // мороз и время суток, минуты
function board() { // бортовой компьютер под магнитолой
  const [t, m0] = road.kind === 'snow' ? (COLD[road.time] || COLD.evening) : [7, 134], T = run ? run.time : time, tenth = v => ({ big: String(Math.min(9999, Math.round(v * 10))).padStart(2, '0'), dots: 2, small: null }), pair = (v, dots, small, deg) => ({ big: String(Math.floor(v / 60) % 100).padStart(2, '0') + String(Math.floor(v) % 60).padStart(2, '0'), dots, small, deg });
  return dash.obc === 'trip' ? tenth(trip / 1000) : dash.obc === 'fuel' ? tenth(trip > 60 ? clamp(used / trip * 1e5, 0, 99.9) : 0) : dash.obc === 'temp' ? { big: String(t), dots: 0, small: null } : dash.obc === 'lap' ? pair(Math.round(T * 100) / 100, 1, Math.round(T * 100) % 100, false) : pair((m0 + clock / 60) % 1440, clock % 1 < .5 ? 1 : 0, t, true);
}
function openMusic() { if (music.isOpen) return; sound.start(); music.open(); }
function halt() { resume = mode === 'run' || mode === 'count'; if (resume) { pause.from = mode; mode = 'pause'; voice.stop(); run?.driver.again(); mate?.again(); } head.focus = false; tip(null); } // окно открывается и само, долгим нажатием ≡
function unpause() { if (resume && mode === 'pause') { mode = pause.from; last = performance.now(); } resume = false; const f = late; late = null; f?.(); }
const after = f => music.isOpen ? late = f : f(); // итог ждёт, пока закроют музыку: иначе он заберёт фокус из-под окна

/* ── Ход игры ── */
const stand = () => ({ steer: 0, gas: 0, brake: car.u > 1.2 ? 1 : 0, hand: car.u <= 1.2 }); // на месте держит ручник: тормоз включил бы задний ход
function tick(dt) {
  const act = mode === 'run', snow = road.kind === 'snow'; inp = mode === 'menu' ? pilot(car, road, { traffic, pace: snow ? .66 : .62 }) : act || dead() ? input.drive() : stand(); if (ND.auto && act) car.setManual(false), Object.assign(inp, pilot(car, road, { traffic, pace: ND.auto })); car.step(dt, inp); if (snow) signs(act); clock += dt; for (const w of car.wheels) { jolt = Math.max(jolt, Math.abs(w.travel - (w.was ?? w.travel)) / dt); w.was = w.travel; }
  traffic.step(dt, car, (gap, side) => { if (act) { passes++; const v = Math.round(150 + (2.8 - gap) * 180); drift.total += v; toast('Впритирку +' + v); sound.chime(true, 2); } if (mode !== 'menu') sound.whoosh(side || 1); }); if (run && !dead()) for (const e of run.step(dt, car)) ride(e);
  const ticking = act || (mpActive && mode === 'pause' && pause.from === 'run');
  if (ticking) {
    time += dt;
    if (act) {
      trip += car.speed * dt; used += (.00022 + .0042 * car.gas * car.rpm / 6000) * dt; drift.step(dt, car); if (drift.bank) { if (!run) { toast('Занос +' + num(drift.bank)); sound.chime(true, 3); } drift.bank = null; } if (kind === 'sprint' && rec.length <= time * 20) rec.push(+car.x.toFixed(2), +car.z.toFixed(2), +car.h.toFixed(3));
      const c = mate?.step(dt, car.loc.s, car.speed); if (c) voice.say(c.say);
    }
    if (car.wrecked && !run) { if (!act) closeCards(); wrecked(); } else if (kind === 'sprint' && car.loc.s >= SPRINT) { if (!act) closeCards(); finish(); }
  } for (const h of car.hits.splice(0)) blow(h, act);
  if (mode === 'menu' && (car.wrecked || car.loc.s > (snow ? 6000 : 40000) || (tick.lazy = car.speed < .8 ? (tick.lazy || 0) + dt : 0) > 4)) { tick.lazy = 0; reset(kind, true); } charm.step(dt, car.ax, car.ay); dust.step(dt, car, gust); if (snow) tracks.step(dt, car);
  if (mpActive && !peerAway) {
    const p = room.peer.sample(performance.now());
    if (p.live && mpContact && act) { const v = ND.peerContact(car, p, dt); if (v > 1.2 && clock - peerHitT > .35) { peerHitT = clock; sound.impact(clamp(v / 12, .12, .55), 'car'); head.kick(0, clamp(v / 18, .1, .45), calm); } }
    if (p.live && Math.abs(p.s - car.loc.s) < 150) {
      const wet = snow || road.zoneAt(Math.max(0, p.s)).type !== 'tunnel';
      dust.stepPeer(dt, p, snow, car, wet ? 1 : 0);
    }
    if (snow) tracks.stepPeer(dt, p, road, car);
  }
}
function signs(act) { // щит со стрелкой на тонких стойках: сбили, поехали дальше
  if (Math.abs(car.loc.d) < road.width(car.loc.s) - .8) return; const c = Math.floor(car.loc.s / CHUNK_M), sh = Math.sin(car.h), ch = Math.cos(car.h); for (const i of [c - 1, c, c + 1]) for (const q of R.chunks.get(i)?.signs || []) { const dx = q.x - car.x, dz = q.z - car.z; if (road.down.has(q.s) || Math.abs(dx * sh - dz * ch) > 2.2 || Math.abs(dx * ch + dz * sh) > 1.5) continue; road.down.add(q.s); R.hide(i, q); car.u *= .97; car.v *= .97; if (act) { sound.impact(clamp(car.speed / 40, .12, .5), 'car'); head.kick(0, .18, calm); dust.burst(car, .1); } }
}
function blow(h, act) {
  if (mode === 'menu') return; const p = clamp(h.vn / 14, 0, 1), soft = h.kind === 'bank' || h.kind === 'land'; sound.impact(p, h.kind); head.kick(h.side, soft ? p * .5 : p, calm); input.rumble(p, p * .6, true);
  if (h.kind === 'bank' && h.vn > 1.6) { dust.burst(car, clamp(h.vn / 11, 0, 1)); if (h.vn > 3.4 && clock - splash.t > .5) splash = { t: clock, k: clamp(h.vn / 12, .25, .95) }; } if (!soft && h.vn > 2.2) { hurt = Math.max(hurt, .35 + p * .65); if (act && drift.lose() && !run) toast('Занос сорван', true); }
}
const wrecked = () => { head.focus = false; mode = 'crash'; crash = 0; endS = car.loc.s; sound.impact(1, 'wall'); voice.stop(); if (mpActive) room.sendCtrl({ t: 'wreck' }); };
function beginDriving() {
  if (mode === 'pause') pause.from = 'run';
  else mode = 'run';
  sound.beep(true);
}
function ride(e) { // события ралли
  pace.event(e); if (e.type === 'light') sound.beep(false); else if (e.type === 'go') { beginDriving(); } else if (e.type === 'call') voice.say(e.say); else if (e.type === 'split') sound.chime(e.delta < 0, 2); else if (e.type === 'out') { if (mode === 'pause') closeCards(); wrecked(); }
  else if (e.type === 'finish') { if (mode === 'pause') closeCards(); head.focus = false; mode = 'done'; endS = car.loc.s; if (mpActive) room.sendCtrl({ t: 'finish', time: run.total }); const m = run.mark, b = save.best[run.stage.id]; if (m && (!b || m.time < b.time)) save.best = { ...save.best, [run.stage.id]: m }; keep(); sound.chime(true, 4); voice.say('Финиш', true); const r = run; setTimeout(() => mode === 'done' && run === r && after(standings), 1700); }
}
function standings() { if (solo.champ) { champ.add(run.result); save.champ = champ.save(); } keep(); pace.show(false); document.body.classList.add('carded'); result = ND.RallyResult($('result'), { run, champ: solo.champ ? champ : null, onNext: () => { result = null; startRally({ rally: true }); }, onAgain: () => { result = null; again(); }, onMenu: () => { result = null; leave(); }, onFresh: () => { result = null; startRally({ rally: true, fresh: true }); } }); }
function finish() { head.focus = false; mode = 'done'; drift.settle(); drift.bank = null; if (mpActive) room.sendCtrl({ t: 'finish', time }); if (!save.sprint || time < save.sprint) { newBest = true; save.prevSprint = save.sprint; save.sprint = time; save.ghost = rec; } if (drift.total > save.drift) save.drift = drift.total; keep(); sound.chime(true, 4); setTimeout(() => mode === 'done' && after(() => card('done')), 1300); }
function wreck() { mode = 'over'; drift.settle(); drift.bank = null; if (run) return after(standings); if (bank()) newBest = true; if (drift.total > save.drift) save.drift = drift.total; keep(); after(() => card('over')); }
// Рекорд дальности засчитываем и тому, кто ушёл в меню или начал заново целым
function bank() { const k = { winter: 'winter', endless: 'far' }[kind], s = dead() ? endS : car?.loc.s; if (mode === 'menu' || !k || !(s > save[k]) || !dead() && s < 100) return false; save[k] = Math.floor(s); return true; }

/* ── Карточки ── */
function card(type) {
  const prefs = type === 'prefs', c = $('card'), rows = [], row = (a, b, n) => rows.push(`<dt>${a}</dt><dd${n ? ' class="new"' : ''}>${b}</dd>`), best = { winter: save.winter, endless: save.far }[kind]; $('exit').textContent = mpActive ? 'В лобби' : 'В меню'; if (prefs) card.from = card.type; card.type = type; if (type === 'pause') endS = car.loc.s; if (!prefs) document.body.classList.add('carded');
  if (type === 'done') { row('Время', fmt(time), newBest); if (mpActive && peerDone) row('Напарник', fmt(peerDone.time)); if (!newBest) row('Лучшее', fmt(save.sprint)); else if (save.prevSprint) row('Быстрее на', (save.prevSprint - time).toFixed(2).replace('.', ',') + ' с'); } else if (!prefs) { if (run || kind === 'sprint') row('До финиша', num(run ? run.left : Math.max(0, SPRINT - endS)) + ' м'); row('Проехал', num(endS) + ' м', newBest); row('Время', fmt(run ? run.time : time)); if (run?.penalty) row('Штраф', '+' + run.penalty + ' с'); if (best && !newBest) row('Рекорд', num(best) + ' м'); }
  if (!prefs && !run) row('Очки заноса', num(drift.total)); if (!prefs && kind === 'endless') row('Опасных обгонов', passes); c.className = type === 'over' ? 'bad' : ''; $('go').textContent = { pause: 'Продолжить', prefs: 'Готово' }[type] || (mpActive && room.connected && room.role === 'guest' ? 'В лобби' : 'Ещё раз'); $('cardTitle').textContent = { pause: 'Пауза', done: newBest ? 'Новый рекорд' : 'Финиш', over: 'Машина разбита', prefs: 'Настройки' }[type];
  $('cardStats').innerHTML = rows.join(''); $('opts').hidden = !prefs; $('cardStats').hidden = prefs; for (const id of ['again', 'exit', 'prefs2', 'music2']) $(id).hidden = prefs || id === 'again' && type !== 'pause'; labels(); c.hidden = false; $('menu').inert = true; $('go').focus({ preventScroll: true }); // Tab не уходит под карточку
}
function pause() { if (mode === 'run' || mode === 'count') { pause.from = mode; mode = 'pause'; voice.stop(); run?.driver.again(); mate?.again(); head.focus = false; tip(null); card('pause'); } else if (mode === 'pause' && !music.isOpen) { mode = pause.from; last = performance.now(); $('card').hidden = true; document.body.classList.remove('carded'); document.activeElement?.blur(); } }
function go() { if (card.type !== 'prefs') return mode === 'pause' ? pause() : again(); $('card').hidden = true; $('menu').inert = false; if (mode === 'menu') $('prefs').focus(); else card(card.from); }
const pct = v => Math.round(v * 100), OPT = [['scale', () => R.auto ? 105 : pct(R.scale), () => R.auto ? 'авто' : pct(R.scale) + '%', v => { R.auto = v > 100; save.scale = R.auto ? 0 : v / 100; if (!R.auto) { R.scale = save.scale; R.resize(true); } }], ['fov', () => save.fov, () => save.fov + '°', v => save.fov = v], ...['master', 'engine', 'tyres', 'world'].map(k => ['v_' + k, () => pct(sound.mix[k]), () => pct(sound.mix[k]) + '%', v => { sound.mix[k] = v / 100; save.mix = { ...sound.mix }; speech(); }])];
function labels() { for (const [id, get, say] of OPT) { $(id).value = get(); $(id + 'Out').textContent = say(); } const flag = (id, on, t) => { $(id).setAttribute('aria-pressed', !!on); $(id).textContent = t; }; flag('assist', save.assist, save.assist ? 'включена' : 'выключена'); flag('box', save.manual, save.manual ? 'ручная' : 'автомат'); flag('talk', save.voice && voice.ok, !voice.ok ? 'только значки' : save.voice ? 'вслух' : 'только значки'); $('talk').disabled = !voice.ok; $('talk').title = voice.ok ? '' : 'В системе нет русского голоса'; $('sound').textContent = save.sound ? 'Выключить звук' : 'Включить звук'; $('full').textContent = document.fullscreenElement ? 'Свернуть' : 'Во весь экран'; }
let toastT; function toast(t, bad) { const e = $('toast'); e.textContent = t; e.className = 'on' + (bad ? ' bad' : ''); clearTimeout(toastT); toastT = setTimeout(() => e.className = '', 1700); }
function tip(t, x = 0, y = 0) { if (t?.id === 'deck' && (head.focus || mode === 'pause')) t = null; const e = $('tip'); hover = t; e.className = t ? 'on' : ''; if (t) { e.textContent = label(t); e.style.left = clamp((x + 1) / 2 * innerWidth, 130, innerWidth - 130) + 'px'; const v = (1 - y) / 2 * innerHeight; e.style.top = (v > innerHeight - 66 ? v - 80 : v) + 'px'; } }

/* ── Кадр ── */
const axisOf = (B, q) => [0, 1, 2].map(i => B.X[i] * q[0] + B.Y[i] * q[1] + B.Z[i] * q[2]);
function weather(s, dt) { // воздух и свет этого места
  if (road.kind === 'snow') { const E = ND.air(road.time), w = E.wind, t = clock; gust[0] = (1.2 + 7 * w) * (.6 + .4 * Math.sin(t * .37)) + Math.sin(t * 1.9) * w * 1.6; gust[1] = Math.sin(t * 1.3) * w * .9; gust[2] = (.6 + 3 * w) * Math.sin(t * .23 + 1); for (let i = 0; i < 3; i++) wind[i] += gust[i] * dt; return E; }
  const zn = road.zoneAt(s), nx = road.zoneAt(zn.end + 1), pz = zn.start ? road.zoneAt(zn.start - 1) : zn; let E = blend(ENV[zn.type], ENV[nx.type], smooth(zn.end - 34, zn.end + 34, s)); if (s < zn.start + 34) E = blend(ENV[pz.type], ENV[zn.type], smooth(zn.start - 34, zn.start + 34, s)); E.wet = 1 - .55 * smooth(0, 1, zn.type === 'tunnel' ? Math.min(smooth(0, 60, s - zn.start), smooth(0, 40, zn.end - s)) : 0); gust.fill(0); return E;
}
function scene(now, dt, a) {
  const L = k => lerp(prev[k], car[k] || 0, a), x = L('x'), y = L('y'), z = L('z'), s = lerp(prev.s, car.loc.s, a), v = car.speed, live = mode !== 'pause', t = clock, B = axes(L('h'), L('pitch'), L('roll')), w = q => axisOf(B, q), off = dead(), menuOn = mode === 'menu', per = PERIOD[dash.wiper];
  if (live) { hurt *= Math.exp(-dt * 1.9); wheel = damp(wheel, clamp(car.st * 3.1, -1.75, 1.75), 16, dt); hand = damp(hand, inp?.hand && mode === 'run' ? 1 : 0, 13, dt); stickT = Math.max(0, stickT - dt); if ((wipeT += dt) >= per) wipeT %= per; } head.step(dt, car, road.at(s + 9 + v * .6).h, calm, mode === 'run' || mode === 'count', live);
  const E = env = weather(s, live ? dt : 0), H = head.pose(innerWidth / innerHeight, save.fov, off ? smooth(0, .55, crash) : 0), eye = v3.add([x, y, z], w(EYE)), pos = v3.add(eye, w(H.o)), zn = road.zoneAt(s); if (!calm) pos[1] += Math.sin(t * 53 + 2) * Math.min(v / 40, 1) * .0006;
  if (live) { damp0 = damp(damp0, E.cold ? .34 * E.snow : E.rain > .5 ? 1 : .12, E.rain > .5 ? .8 : .35, dt); frost = damp(frost, E.cold ? clamp(.90 - dash.fan / 10 * (.33 + .62 * dash.heat / 10) - dash.rear * .2, .10, .90) : 0, .12, dt); }
  if (zn.type !== zoneType && !menuOn) { if (zoneType || mode === 'run') { $('zone').textContent = zn.name; $('zone').className = 'on'; clearTimeout(scene.z); scene.z = setTimeout(() => $('zone').className = '', 3200); } zoneType = zn.type; }
  // Свои огни: фары, противотуманки, аварийка, стоп-сигнал
  const lights = [], cars = [], f = v3.mul(B.Z, -1), at = q => v3.add([x, y, z], w(q)), blink = (hz, d = .5) => (t * hz) % 1 < d ? 1 : 0, hz = dash.hazard || off, lamp = (q, r, c, o) => { const p = at(q); lights.push({ x: p[0], y: p[1], z: p[2], R: r, c, cos: -2, dir: [0, -1, 0], type: 0, own: true, ...o }); }, rv = car.rev, br = car.brk > .1 && (!rv || car.manual); /* с автоматом назад едут педалью тормоза, стоп-сигнал тут ни при чём */
  for (const q of [-1, 1]) lamp([q * .62, .64, -2.1], E.cold ? 120 : 84, E.cold ? [410, 370, 300] : [390, 400, 380], { cos: dash.high ? .92 : .14, dir: v3.norm([f[0] + B.X[0] * q * .03, f[1] - .026, f[2] + B.X[2] * q * .03]), type: 2 });
  if (dash.fog) lamp([0, .34, -2.25], 40, [190, 158, 84], { cos: .30, dir: v3.norm([f[0], f[1] - .06, f[2]]), type: 1 }); if (hz && blink(1.4)) for (const q of [-2.6, 2.6]) lamp([0, .75, q], 13, [26, 11, 1]); if (E.cold) for (const q of [-.66, .66]) lamp([q, .74, 2.3], 16, br ? [7, .27, .10] : rv ? [10, 9.4, 8.4] : [1.8, .08, .03], { rear: true, cos: -3 }); /* снег позади краснеет от фонарей, в зеркале видно свои следы */ else lamp([0, .8, 2.5], 9, rv && !br ? [2.6, 2.5, 2.3] : [br ? 3.4 : .5, br ? .13 : .02, .015], { rear: true, cos: -3 });
  for (const q of traffic.cars) { if (q.s > s + 470) continue; const c = road.at(q.s - (q.cur ?? q.v) * STEP * (1 - a)), qx = c.x + Math.cos(c.h) * q.d, qz = c.z + Math.sin(c.h) * q.d, fx = Math.sin(c.h), fz = -Math.cos(c.h), bk = q.big ? 2.95 : 2.25; cars.push({ x: qx, y: c.y, z: qz, h: c.h, col: ND.PAINT[Math.floor(q.hue * ND.PAINT.length)], brake: q.brake, big: q.big }); lights.push({ x: qx - fx * bk, y: c.y + .9, z: qz - fz * bk, R: 11, c: [q.brake ? 22 : 7, q.brake ? .8 : .25, .12], cos: -2, dir: [0, -1, 0], type: 0, flare: q.brake ? .34 : .13 }, { x: qx + fx * bk, y: c.y + .75, z: qz + fz * bk, R: 34, c: [130, 138, 150], cos: .72, dir: v3.norm([fx, -.06, fz]), type: 1 }); }
  if (mpActive && !peerAway) {
    const p = room.peer.sample(now);
    if (p.live && Math.hypot(x-p.x, z-p.z) < 460) {
      const fx = Math.sin(p.h), fz = -Math.cos(p.h), golf = p.car === 'vw', merc = p.car === 'merc';
      const classic = p.car === 'classic';
      const rear = classic ? 2.18 : golf ? 2.04 : merc ? 2.32 : 2.15, front = classic ? 2.16 : golf ? 1.79 : merc ? 1.96 : 1.93;
      const hazard = (p.hazard || p.wrecked) && blink(1.4);
      const slope = road.at(clamp(p.s, s - 460, s + 460)), pitch = Math.atan(slope.g * Math.cos(slope.h - p.h));
      // Наклон и вращение восстанавливаются по профилю дороги и скорости, без изменения сетевого пакета.
      const axles = ND.CARS[p.car].p;
      peerSpin = (peerSpin - (p.u || 0) * dt / ND.CAR.rw) % (Math.PI * 2);
      const motion = [-(axles.lf || ND.CAR.lf), axles.lr || ND.CAR.lr, peerSpin, pitch];
      cars.push({ model: p.car, motion, x: p.x, y: p.y, z: p.z, h: p.h, col: p.col, brake: p.brake, rev: p.rev, hazard, high: p.high });
      // Источники чуть снаружи линз. Красный свет идёт назад и вниз, без засветки багажника.
      for (const side of [-.60, .60]) {
        const x = p.x - fz * side, z = p.z + fx * side;
        lights.push({ x: x + fx * front, y: p.y + front * Math.sin(pitch) + (classic ? .69 : merc ? .566 : golf ? .647 : .578), z: z + fz * front, R: p.high ? 72 : 42, c: p.high ? [260, 245, 215] : [145, 145, 140], cos: p.high ? .88 : .45, dir: v3.norm([fx, pitch - .04, fz]), type: 1, flare: p.high ? .30 : .12 });
        const c = p.rev ? [4, 3.8, 3.5] : p.brake ? [7, .23, .08] : [1.5, .05, .024];
        lights.push({ x: x - fx * rear, y: p.y - rear * Math.sin(pitch) + (classic ? .748 : golf ? .802 : .715), z: z - fz * rear, R: 10, c: hazard ? [c[0]+4, c[1]+1.8, c[2]+.06] : c, cos: -.12, dir: v3.norm([-fx, -.68, -fz]), type: 1 });
      }
    }
  }
  let gh = null; if (ghost && time > 0) { const gt = Math.max(0, time - STEP * (1 - a)), i = Math.min(Math.floor(gt * 20 / 3) * 3, ghost.length - 6), u = clamp(gt * 20 / 3 - i / 3, 0, 1); /* трафик и призрак сглажены между шагами физики так же, как камера: иначе на 144 Гц они дрожат */ if (i >= 0 && mode !== 'done') { const gx = lerp(ghost[i], ghost[i + 3], u), gz = lerp(ghost[i + 1], ghost[i + 4], u); scene.gi = road.locate(gx, gz, scene.gi && Math.abs(scene.gi - time * 12) < 400 ? scene.gi : car.loc.i).i; gh = { model: save.car, x: gx, y: road.y[scene.gi], z: gz, h: lerp(ghost[i + 2], ghost[i + 5], u) }; } }
  const dl = u => -2.3 + 4.6 * clamp(u, 0, 1), ds = u => -1.25 + 2.5 * clamp(u, 0, 1), power = off ? clamp(.55 + .45 * Math.sin(crash * 47) * Math.sin(crash * 23) * Math.exp(-crash * 1.3), .12, 1) * (crash > .12 ? 1 : .2) : 1, sh = Math.sin(car.h), ch = Math.cos(car.h), wipe = [wipeT / per, per], since = t - splash.t;
  const lamps = new Float32Array([hz ? blink(1.4) : 0, dash.high, off ? 1 : 0, off ? 1 : 0, menuOn ? 0 : car.hull < 20 ? blink(2.2) : car.hull < 45 ? 1 : 0, hand > .4 ? 1 : 0, !menuOn && car.skid > .3 ? blink(5) : 0, hz ? blink(1.4) : 0]);
  return { now, dt, t, lag: STEP * (1 - a), s, env: E, drift: wind, gust, dust, tracks, frost, splash: [since, since < 14 ? splash.k : 0], cam: { pos, X: w(H.X), Y: w(H.Y), Z: w(H.Z), tan: H.tan }, head: H, carM: B, eye, rear: { pos: at([0, 1.18, 1.4]), X: v3.mul(B.X, -1), Y: B.Y, Z: v3.mul(B.Z, -1), tan: [.62, .183] }, cars, lights, ghost: gh, vel: [car.u * sh + car.v * ch, 0, -car.u * ch + car.v * sh], speed: v, damp: damp0, crack: menuOn ? 0 : clamp((62 - car.hull) / 62, 0, 1), wipe, hurt: calm ? hurt * .4 : hurt, fade, gray: mode === 'over' ? .55 : 0, dials: [dl(v * 3.6 / 260), dl(off ? 0 : car.rpm / 8000), ds(menuOn ? 1 : car.hull / 100), ds(.44 + .05 * Math.sin(t * .13))], lamps, power,
    cab: { wheel, hand, pull: hand, stick: Math.sin(stickT / .42 * Math.PI), wipe, charm, vol: radio.vol / 30 * 4.8 - 2.4, knobs: [dash.fan, dash.heat, dash.flow].map(q => -2.25 + .45 * q), marks: marks(dt) } };
}
function marks(dt) { // огоньки включённых кнопок, рамка под указателем, вспышка нажатия
  const m = [], cs = ND.cabin.geo.cs, dot = (at, h, c, a) => m.push({ m: cs, at, h, r: h[1] * .8, c, a, line: 0 }), o = OBC.indexOf(dash.obc); SWITCH.forEach((k, i) => dash[k] && dot([(i - 2) * .0396, .0594, .0048], [.0042, .0006], [1, .52, .10], 1.2)); dot([.0130 + (o % 3) * .0275, -.0245 + (o < 3 ? .0017 : -.0085), .0028], [.0070, .0003], [.35, 1, .6], .7);
  const edge = (t, a, line) => t.ball || m.push({ m: t.m, at: [t.at[0], t.at[1], t.at[2] + .0012], h: t.r ? [t.r + .0016, t.r + .0016] : [t.h[0] + .0008, t.h[1] + .0008], r: t.r ? t.r + .0016 : .0018, c: [.40, 1, .62], a, line }); if (hover && hover.id !== 'deck') edge(hover, .55 + .15 * Math.sin(clock * 6), 1); if (flash && (flash.a -= dt * 4) > 0) edge(flash.t, flash.a * .5, 0); else flash = null; return m;
}
function heard() { // что слышно
  const W = car.wheels, snow = road.kind === 'snow', on = ['run', 'count', 'done'].includes(mode), n = {}, bump = clamp(jolt * .8, 0, 1); let slip = 0; jolt = 0; for (const w of W || []) { n[w.kind] = (n[w.kind] || 0) + 1; slip = Math.max(slip, w.slip || 0); }
  return { motor: car.spec.motor, rpm: car.rpm, gas: car.gas, speed: car.speed, skid: car.skid, shift: car.shift || 0, rain: env ? env.rain : 1, tunnel: !!env && !snow && env.rain < .5, live: on, energy: on && mode !== 'count' ? clamp(smooth(4, snow ? 34 : 52, car.speed) * .82 + (drift.active ? .16 + drift.mult * .03 : 0), .12, 1) : mode === 'count' ? .14 : mode === 'menu' ? .3 : .08, muffle: !music.isOpen && ['pause', 'over', 'crash'].includes(mode), zone: road.zoneAt(car.loc.s).type,
    kind: Object.keys(n).sort((p, q) => n[q] - n[p])[0] || (snow ? 'snow' : 'wet'), loose: W ? W[2].loose : 0, slip: clamp(slip, 0, 1), spin: Math.abs(car.spinf) > Math.abs(car.spin) ? car.spinf : car.spin, bump, air: !!car.air, wind: env?.wind || 0, fan: on ? dash.fan / 10 : 0 };
}
function hud() {
  const s = dead() ? endS : car.loc.s, lim = kind === 'sprint' ? SPRINT : run ? run.length : 0, best = lim || (kind === 'winter' ? save.winter : save.far); $('dist').textContent = num(lim ? Math.max(0, lim - s) : s) + ' м'; $('time').textContent = fmt(run ? run.total : time); $('prog').style.width = clamp(best ? s / best : s % 1000 / 1000, 0, 1) * 100 + '%';
  let goal = run?.penalty ? 'штраф +' + run.penalty + ' с' : lim ? 'до финиша' : !best ? 'первый заезд' : s > best ? 'новый рекорд' : 'рекорд ' + num(best) + ' м'; if (ghost && mode === 'run' && scene.gi) { const d = s - scene.gi * 2; goal = Math.abs(d) < 2 ? 'вровень с призраком' : d > 0 ? 'впереди призрака на ' + Math.round(d) + ' м' : 'призрак впереди на ' + Math.round(-d) + ' м'; } $('goal').textContent = goal;
  const co = run?.driver || mate, going = mode === 'run' || mode === 'count', n = !co && going ? road.note(s, 90 + car.speed * 4) : null, e = $('note'); if (co) pace.update(s, going ? co.ahead(s) : []);
  if (n) { const v = Math.round(n.speed * 3.6 / 5) * 5, a = clamp(n.angle, .35, 1.6); e.className = 'note on' + (car.speed > n.speed * 1.18 && n.dist < car.speed * 3.2 ? ' hot' : ''); $('noteDist').textContent = n.dist < 4 ? (n.sign > 0 ? 'Правый' : 'Левый') : Math.round(n.dist / 5) * 5 + ' м'; $('noteSpeed').textContent = v > 185 ? 'на полном ходу' : 'около ' + v + ' км/ч'; const X = q => (24 + q * n.sign).toFixed(1), r = 15, ex = r * (1 - Math.cos(a)), ey = r * Math.sin(a), dx = Math.sin(a), dy = Math.cos(a), px = ex + dx * 13 - 8, py = 26 - ey - dy * 13; $('arrow').setAttribute('d', `M${X(-8)} 43V26A${r} ${r} 0 0 ${n.sign > 0 ? 1 : 0} ${X(ex - 8)} ${(26 - ey).toFixed(1)}L${X(px)} ${py.toFixed(1)}M${X(px - 8 * Math.sin(a + .6))} ${(py + 8 * Math.cos(a + .6)).toFixed(1)}L${X(px)} ${py.toFixed(1)}L${X(px - 8 * Math.sin(a - .6))} ${(py + 8 * Math.cos(a - .6)).toFixed(1)}`); } else e.className = 'note';
  $('kmh').textContent = Math.round(car.speed * 3.6); $('gear').textContent = (car.manual ? car.gear < -1 : car.rev) ? 'R' : car.gear < 0 ? 'N' : car.gear + 1; $('gear').classList.toggle('up', car.manual && car.gear < 4 && car.rpm > 6300); $('rev').style.strokeDasharray = 131 * clamp(car.rpm / 7600, 0, 1) + ' 170'; $('rev').setAttribute('class', car.rpm > 6700 ? 'red' : ''); $('hull').style.width = car.hull + '%'; $('hull').parentNode.parentNode.className = 'hull' + (car.hull < 35 ? ' low' : '');
  const on = drift.run > 25 && !run; $('drift').className = 'drift' + (on ? ' on' : ''); if (on) { $('angle').textContent = 'занос ' + Math.round(Math.abs(car.beta) * 57.3) + '°'; $('points').textContent = num(drift.run) + (drift.mult > 1 ? ' ×' + drift.mult : ''); } $('legend').className = head.focus && mode !== 'menu' ? 'on' : ''; radio.shown = head.focus || music.isOpen; if (px <= 1) tip(reach() && (head.focus || mode !== 'run' || performance.now() - moved < 1600) ? aim(px, py) : null, px, py); $('view').style.cursor = hover ? 'pointer' : mode === 'run' && performance.now() - moved > 1600 ? 'none' : ''; // за рулём курсор не мешает
  if (mpActive && mode !== 'menu') {
    const p = room.peer.sample(performance.now()), pc = ND.CARS[p.car] || ND.CARS.bmw;
    if (peerAway && !peerDone) $('peerGap').textContent = 'Напарник в лобби';
    else if (peerDone) $('peerGap').textContent = 'Финиш напарника ' + fmt(peerDone.time);
    else if (p.live) {
      const gap = Math.round(p.s - s);
      $('peerGap').textContent = p.wrecked ? 'Напарник разбит' : Math.abs(gap) < 3 ? 'Бок о бок' : gap > 0 ? `Напарник впереди на ${gap} м` : `Ты впереди на ${-gap} м`;
    } else $('peerGap').textContent = 'Ждём данные напарника';
    $('peerMeta').textContent = `${pc.name}${room.rtt ? ` · ${room.rtt} мс` : ''}`;
  }
}
function advance(dt) { // игровое время, отдельно от отрисовки: удобно для проверки без живого экрана
  if (mode !== 'run' && !dead()) input.drive();
  if (mode === 'pause' && !mpActive) return;
  const counting = mode === 'count' || mpActive && mode === 'pause' && pause.from === 'count';
  if (counting && !run) { const c = Math.ceil(count); count -= dt; if (Math.ceil(count) !== c || c === 4) { if (count <= 0) { beginDriving(); toast('Поехали'); } else if (count < 3) { toast(String(Math.ceil(count))); sound.beep(false); } } }
  if (mode === 'crash' && (crash += dt) > 1.5) wreck(); else if (mode === 'over') crash += dt; const slow = mode === 'crash' ? lerp(.35, 1, smooth(.2, 1.4, crash)) : 1; acc += dt * slow; while (acc >= STEP) { prev = snap(); tick(STEP); acc -= STEP; } fade = Math.min(1, fade + dt * 1.6);
}
function frame(now) { requestAnimationFrame(frame); if (ND.hold) return; const dt = clamp((now - last) / 1000, .001, .05); last = now; advance(dt); draw(now, dt); }
function draw(now, dt) {
  stream();
  sendTelemetry(now);
  const sc = scene(now, dt, acc / STEP), a = heard(); R.render(sc); sound.update(a); if (mode === 'run') input.rumble(a.bump * .5 + (car.skid > .2 ? .12 : 0), car.skid * .35 + (a.kind === 'ice' ? .08 : 0)); if ((hudT -= dt) <= 0) { hudT = .05; hud(); }
  if ((shotT -= dt) <= 0) { shotT = .08; const l = radio.lcd(now); R.updateScreen({ ...board(), ...l, level: sound.ctx ? l.level : i => .12 + .1 * Math.sin(i + clock * 2) }); }
}

/* ── Управление ── */
const NEAR = ['KeyI', 'pad:near'], own = f => () => { sound.start(); f(); }, HOT = { Escape: () => music.isOpen ? music.close() : card.type === 'prefs' && !$('card').hidden ? go() : head.focus && mode !== 'pause' ? head.focus = false : ['over', 'done'].includes(mode) && (!$('card').hidden || !result?.isOpen) ? leave() : pause(), KeyP: pause, 'pad:pause': pause, KeyR: () => mode !== 'menu' && mode !== 'pause' && back(), 'pad:reset': () => mode !== 'menu' && mode !== 'pause' && back(), KeyM: mute, KeyF: full, KeyL: light, KeyE: () => gear(1), KeyQ: () => gear(-1), 'pad:next': () => gear(1), 'pad:prev': () => gear(-1), KeyG: gearbox, 'pad:menu': gearbox, KeyV: wipers, 'pad:wiper': wipers, KeyO: openMusic, KeyK: () => { const quiet = !sound.ctx; sound.start(); if (!quiet || !radio.playing) radio.toggle(); }, BracketRight: own(() => radio.next()), BracketLeft: own(() => radio.prev()), 'pad:right': own(() => radio.next()), 'pad:left': own(() => radio.prev()), Equal: () => radio.turn(1), Minus: () => radio.turn(-1), 'pad:up': () => radio.turn(1), 'pad:down': () => radio.turn(-1), KeyH: own(() => { sound.horn?.(true); if (mpActive) room.sendCtrl({ t: 'horn' }); }) }, MENU = ['KeyM', 'KeyF', 'KeyO', 'KeyK', 'BracketLeft', 'BracketRight', 'Equal', 'Minus', 'Escape'];
const reach = () => ['run', 'count', 'pause', 'done'].includes(mode) && !music.isOpen, aim = (x, y) => { const H = head.pose(innerWidth / innerHeight, save.fov, 0), d = v3.norm([0, 1, 2].map(i => H.X[i] * x * H.tan[0] + H.Y[i] * y * H.tan[1] - H.Z[i])); return ND.cabin.hit(H.o, d, ND.cabin.pose({ wheel, hand: 0, pull: 0, wipe: [1, 2], charm }).wheel); };
const input = new ND.Input($('view'), {
  key(c, field) { if (mp.isOpen || music.isOpen && !['Escape', 'KeyM', 'KeyF'].includes(c) || mode === 'menu' && !MENU.includes(c)) return; if (NEAR.includes(c)) { if (mode === 'run' || mode === 'count') head.focus = true; } else if (c === 'Enter') { if (!field && !run && (mode === 'over' || mode === 'done')) again(); } else HOT[c]?.(); },
  keyUp(c) { if (NEAR.includes(c)) head.focus = false; if (c === 'KeyH') sound.horn?.(false); }, blur() { head.focus = false; held = null; clearTimeout(heldT); sound.horn?.(false); away(); },
  hover(x, y) { moved = performance.now(); px = x; py = y; tip(reach() && Math.abs(x) <= 1 ? aim(x, y) : null, x, y); }, press(x, y) { px = x; py = y; const t = reach() ? aim(x, y) : null; clearTimeout(heldT); if (head.focus && (head.f < .96 || t?.id === 'deck')) return true; /* вид ещё едет или промах между кнопками: не отдаляем */ if (head.focus && !input.has('KeyI') && !(t && PANEL.includes(t.zone))) { head.focus = false; return true; } if (!t || t.id === 'deck' && mode === 'pause') return false; if (!head.focus && PANEL.includes(t.zone)) { head.focus = mode !== 'pause'; if (head.focus) return true; } if (['menu', 'up', 'down'].includes(t.id)) { held = t; flash = { t, a: 1 }; heldT = setTimeout(() => { held = null; radio.hold(t.id); }, 560); } else press(t); return true; }, release() { clearTimeout(heldT); if (held) press(held); held = null; sound.horn?.(false); },
  look(dx, dy) { if (mode !== 'menu') { px = 9; tip(null); head.drag(dx, dy); } }, lookEnd() { head.look.on = false; }, wheel(n, x, y) { if (!reach()) return false; moved = performance.now(); px = x; py = y; const t = aim(px, py); tip(t, px, py); return !!t && turn(t, n); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { away(); sound.ctx?.suspend(); } else sound.ctx?.resume(); });
const away = () => (mode === 'run' || mode === 'count') && !music.isOpen && !mpActive && pause(); // игрок отвернулся: в одиночной игре ставим паузу
addEventListener('pagehide', () => { room.close(); if (bank()) keep(); }); // закрыли вкладку на рекорде или в сетевом заезде
document.addEventListener('fullscreenchange', () => { labels(); if (!document.fullscreenElement && !full.own) away(); full.own = false; }); // Esc в полном экране браузер забирает себе
function mute() { save.sound = !save.sound; sound.start(); sound.toggle(save.sound); speech(); keep(); labels(); if (mode !== 'menu') toast(save.sound ? 'Звук включён' : 'Звук выключен'); } function full() { if (document.fullscreenElement) { full.own = true; document.exitFullscreen(); } else document.documentElement.requestFullscreen?.(); }
for (const [id, f] of Object.entries({ endless: () => start('endless'), sprint: () => start('sprint'), winter: () => start('winter'), rally: () => rallyMenu.open(), duo: () => mp.open(), go, again, exit: leave, sound: mute, full, music: openMusic, music2: openMusic, prefs: () => card('prefs'), prefs2: () => card('prefs'), assist: () => { car.assist = save.assist = save.assist ? 0 : 1; keep(); labels(); }, box: gearbox, talk: () => { save.voice = !save.voice; speech(); keep(); labels(); } })) $(id).onclick = f;
$('cars').addEventListener('click', e => { const b = e.target.closest?.('[data-car]'); if (b) applyCar(b.dataset.car); });
for (const [id, , , set] of OPT) $(id).oninput = e => { set(+e.target.value); keep(); labels(); }; $('scaleOut').ondblclick = () => { R.auto = true; save.scale = 0; keep(); labels(); }; document.querySelectorAll('#times button').forEach(b => { b.onclick = () => { save.time = b.dataset.time; save.level = 'winter'; keep(); if (road.kind !== 'snow') return menu(); road.time = save.time; dash.wiper = save.time === 'storm' ? 2 : 1; records(); }; });

/* ── Запуск ── */
const fail = e => { $('load').className = ''; $('load').textContent = e.message || String(e); console.error(e); };
try {
  R = new ND.Renderer($('view')); if (save.scale) { R.auto = false; R.scale = save.scale; } $('view').addEventListener('webglcontextlost', e => { e.preventDefault(); ND.hold = true; sound.ctx?.suspend(); voice.stop(); fail(new Error('Видеодрайвер сбросил графику. Обнови страницу.')); });
  (function wait() { try { if (!R.ready()) return void setTimeout(wait, 40); setTimeout(() => { try { R.finish(); menu(); $('load').className = 'off'; performance.mark('ready'); last = performance.now(); requestAnimationFrame(frame); const rc = new URLSearchParams(location.search).get('room'); if (rc) mp.open(rc); } catch (e) { fail(e); } }, 20); } catch (e) { fail(e); } })();
} catch (e) { fail(e); }
Object.defineProperty(ND, 'game', { value: { get state() { return { mode, kind, car: save.car, paint: save.paint, mp: mpActive, s: car.loc.s, d: car.loc.d, kmh: car.speed * 3.6, hull: car.hull, time, beta: car.beta, zone: road.zoneAt(car.loc.s).type, traffic: traffic.cars.length, score: drift.total, passes, chunks: R.chunks.size, lights: R.nLights, gpu: +R.gpu.toFixed(2), scale: +R.scale.toFixed(2) }; }, get car() { return car; }, get road() { return road; }, get traffic() { return traffic; }, get run() { return run; }, tracks, renderer: R, sound, radio, music, head, dash, dust, voice, input, save, room, mp, setCar: applyCar, press: id => press(ND.cabin.TARGETS.find(t => t.id === id)), start, startRally, menu, advance, draw(n = 1, dt = 1 / 60) { for (let i = 0; i < n; i++) draw(performance.now(), dt); }, skip(sec, fps = 60) { for (let i = 0; i < sec * fps; i++) advance(1 / fps); stream(true); R.prev = null; }, warp(s, u = 25) { tracks.lift(); car.reset(s, 0); car.u = u; car.gear = u > 22 ? 2 : u > 12 ? 1 : 0; car.sync?.(); prev = snap(); head.reset(); traffic.cars = traffic.cars.filter(q => q.s > s + 20); stream(true); R.prev = null; return s; } } });
})();
