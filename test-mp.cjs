'use strict';
// Тесты четырёх машин (BMW E36 RWD, Mercedes 190E AWD, VW Golf GTI FWD, Купе ND RWD), их 3D-моделей, мягкого контакта и протокола мультиплеера на двоих.
const { test } = require('node:test');
const assert = require('node:assert/strict');
for (const f of ['core', 'road', 'stage', 'car', 'models', 'tracks', 'dust', 'net']) require('./js/' + f + '.js');
const ND = globalThis.ND, { Road, Stage, Car, peerContact, STEP, CARS, CAR_LIST, PAINTS, paintOf, net } = ND;
const bench = require('./tools/handling.cjs');
const idle = { steer: 0, gas: 0, brake: 0, hand: false };
const run = (car, sec, inp, each) => { for (let i = 0; i < sec / STEP; i++) { car.step(STEP, typeof inp === 'function' ? inp(car, i * STEP) : { ...idle, ...inp }); each?.(car, i * STEP); } return car; };

test('четыре машины запечены в models.js с ненулевой геометрией', () => {
  for (const id of CAR_LIST) {
    const g = ND.models.groups[CARS[id].model];
    assert.ok(g, 'нет модели ' + id);
    assert.ok(g.n > 5000 && g.t > 10000, `${id}: слишком мало треугольников (${g.t})`);
  }
});

test('BMW (RWD), Mercedes (AWD) и VW Golf (FWD) реально различаются по разгону и приводу на снегу', () => {
  const res = {};
  for (const id of CAR_LIST) {
    const r = new Stage(7, { ice: .3, hard: .55 }), c = new Car(r, 12, 0, id);
    run(c, 5, { gas: 1 });
    assert.ok(Number.isFinite(c.x) && Number.isFinite(c.u) && c.u > 12, `${id} не разогнался: ${c.u}`);
    res[id] = { s: c.loc.s, u: c.u, spinf: c.spinf, spin: c.spin };
  }
  // Полный привод Mercedes на снегу со старта уходит заметно дальше монопривода
  assert.ok(res.merc.s > res.bmw.s + 5, `AWD (${res.merc.s.toFixed(1)} м) должен стартовать по снегу быстрее RWD (${res.bmw.s.toFixed(1)} м)`);
  // У VW (FWD) крутятся передние колёса, задние не буксуют под газом
  const vw = new Car(bench.SNOW, 12, 0, 'vw');
  run(vw, 1.2, { gas: 1 });
  assert.ok(vw.spinf > .05, 'у FWD передние колёса должны тянуть: spinf=' + vw.spinf);
  assert.ok(Math.abs(vw.spin) < .05, 'у FWD задние колёса не должны буксовать от газа: spin=' + vw.spin);
  // У BMW (RWD) наоборот: передние не буксуют, задние тянут
  const bmw = new Car(bench.SNOW, 12, 0, 'bmw');
  run(bmw, 1.2, { gas: 1 });
  assert.equal(bmw.spinf, 0);
  assert.ok(bmw.spin > .05, 'у RWD задние колёса должны тянуть: spin=' + bmw.spin);
});

test('все четыре машины тормозят, управляются и проходят зимнюю дорогу автопилотом', () => {
  for (const id of CAR_LIST) {
    const r = new Stage(4, { ice: .3, hard: .55 }), c = new Car(r, 12, 0, id);
    for (let i = 0; i < 45 / STEP && !c.wrecked; i++) c.step(STEP, ND.pilot(c, r, { pace: .75 }));
    assert.ok(!c.wrecked, `${id} разбился на ${c.loc.s.toFixed(0)} м`);
    assert.ok(c.loc.s > 400, `${id} проехал слишком мало: ${c.loc.s.toFixed(0)} м`);
  }
});

test('VW Golf (FWD) позволяет дёрнуть ручник под газом и пойти в занос', () => {
  const c = new Car(bench.SNOW, 12, 0, 'vw'); c.u = 18; c.gear = 1; c.sync();
  let peak = 0;
  run(c, 1.0, { steer: 1, hand: true, gas: .6 }, q => peak = Math.max(peak, Math.abs(q.beta)));
  assert.ok(peak > .22 && peak < 1.3, 'занос FWD ручником: ' + peak.toFixed(2));
  assert.ok(c.clutch > .8, 'у FWD ручник не разрывает сцепление передних колёс');
  // Отпустили ручник и держим газ: передний привод вытягивает машину обратно
  run(c, 2.0, { steer: 0, hand: false, gas: .7 });
  assert.ok(Math.abs(c.beta) < .15, 'FWD должен вытягиваться из заноса газом: beta=' + c.beta.toFixed(2));
});

test('палитра красок возвращает 6 уникальных цветов и родной цвет машины', () => {
  assert.equal(PAINTS.length, 6);
  assert.deepEqual(paintOf('bmw'), CARS.bmw.color);
  assert.deepEqual(paintOf('merc', 'silver'), CARS.merc.color);
  assert.deepEqual(paintOf('vw', 'red'), PAINTS.find(p => p.id === 'red').rgb);
});

test('мягкий контакт в P2P отталкивает при перекрытии без телепортов и мгновенного разрушения', () => {
  const r = new Road(3), a = new Car(r, 40, -0.5, 'bmw'); a.u = 25; a.sync();
  const x0 = a.x, peer = { live: true, car: 'merc', x: a.x + 1.1, y: a.y, z: a.z, h: a.h, u: 25, v: 0 };
  const v = peerContact(a, peer, STEP);
  assert.ok(v > 0, 'контакт должен сработать при перекрытии бортов');
  assert.ok(a.x < x0, 'машину должно мягко оттолкнуть влево от соседа справа');
  assert.ok(Math.abs(a.x - x0) < .5, 'без телепорта');
  assert.equal(a.hull, 100, 'мягкое касание не должно мгновенно разрушать корпус');
  // Далеко стоящая машина контакта не вызывает
  const far = { ...peer, x: a.x + 8 };
  assert.equal(peerContact(a, far, STEP), 0);
});

test('бинарная упаковка телеметрии сохраняет все поля и битовые флаги', () => {
  const raw = net.packState(null, { seq: 42, t: 12.5, x: -3.25, y: 1.5, z: -240.75, h: .42, u: 28.5, v: -4.2, r: .31, s: 245.5, hull: 87.5, brake: true, high: true, rev: false, hazard: true, wrecked: false, air: true, skid: .8 });
  assert.equal(raw.byteLength, 48);
  const o = net.unpackState(raw.buffer);
  assert.equal(o.seq, 42);
  assert.ok(Math.abs(o.x - (-3.25)) < 1e-4 && Math.abs(o.z - (-240.75)) < 1e-3);
  assert.ok(Math.abs(o.u - 28.5) < 1e-3 && Math.abs(o.s - 245.5) < 1e-2);
  assert.equal(o.brake, true); assert.equal(o.high, true); assert.equal(o.rev, false);
  assert.equal(o.hazard, true); assert.equal(o.wrecked, false); assert.equal(o.air, true);
  assert.ok(Math.abs(o.skid - .8) < .07);
});

test('RemoteCar интерполирует позицию, кратчайший угол и отбрасывает устаревшие пакеты', () => {
  const rc = new net.RemoteCar(); rc.setProfile('merc', 'black');
  rc.push({ seq: 1, x: 0, y: 0, z: 0, h: 3.05, u: 10, v: 0, r: 0, s: 10, hull: 100, brake: false, skid: 0 }, 1000);
  rc.push({ seq: 2, x: 0, y: 0, z: -10, h: -3.05, u: 10, v: 0, r: 0, s: 20, hull: 100, brake: true, skid: .5 }, 1100);
  // Пакет с меньшим seq игнорируется
  rc.push({ seq: 1, x: 999, y: 0, z: 999, h: 0, u: 0, v: 0, r: 0, s: 0, hull: 0 }, 1120);
  const mid = rc.sample(1125); // target = 1050 (ровно середина между 1000 и 1100)
  assert.equal(mid.live, true);
  assert.equal(mid.car, 'merc');
  assert.ok(Math.abs(mid.z - (-5)) < .05, 'z=' + mid.z);
  assert.ok(Math.abs(Math.abs(mid.h) - Math.PI) < .05, 'угол должен идти через PI, а не через 0: h=' + mid.h);
  // После таймаута > 4.5 с машина помечается неживой
  assert.equal(rc.sample(6000).live, false);
});

test('кодирование и декодирование ручного SDP-кода валидирует формат', () => {
  const s = net.encodeSignal({ type: 'offer', sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n' });
  assert.ok(s.startsWith('ND1:'));
  const d = net.decodeSignal(s);
  assert.equal(d.type, 'offer'); assert.ok(d.sdp.includes('127.0.0.1'));
  assert.throws(() => net.decodeSignal('мусор'));
});

test('комната строго на 2 игроков: третий получает отказ full', async () => {
  const sent = [];
  const room = new net.NetRoom();
  room.role = 'host'; room.code = 'TEST22'; room.status = 'waiting'; room.offerId = 'O1';
  room.lastOffer = { type: 'offer', sdp: 'v=0' };
  room.bus = { sendLocal: m => sent.push(m), publishOffer() {}, close() {} };
  await room.onHostSignal({ t: 'join', from: 'guest-1' });
  assert.equal(room.locked, true);
  assert.equal(room.peerId, 'guest-1');
  assert.ok(sent.some(m => m.t === 'offer' && m.to === 'guest-1'), 'первому гостю отправлен offer');

  // Пытается зайти третий игрок
  await room.onHostSignal({ t: 'join', from: 'guest-2' });
  assert.equal(room.peerId, 'guest-1', 'peerId не перезаписан третьим игроком');
  assert.ok(sent.some(m => m.t === 'full' && m.to === 'guest-2'), 'третьему игроку отправлен отказ full');
  room.close();
});

test('bindChannels сразу переводит в connected, если ctrl уже open (гонка ondatachannel в Chrome)', () => {
  let opened = 0;
  const room = new net.NetRoom({ open() { opened++; } });
  room.role = 'guest'; room.status = 'connecting';
  const ctrl = { readyState: 'open', send() {}, close() {} };
  const st = { readyState: 'open', send() {}, close() {} };
  room.bindChannels(ctrl, st);
  assert.equal(room.connected, true);
  assert.equal(opened, 1);
  room.close();
});

test('следы и пыль напарника работают без ошибок', () => {
  const r = new Stage(5), tr = new ND.Tracks(512), du = new ND.Dust();
  const p = { live: true, car: 'vw', x: 0, y: 0, z: -20, h: 0, u: 16, v: -2, air: false, skid: .5 };
  const ref = { x: 0, z: -10 };
  for (let i = 0; i < 40; i++) {
    p.z -= 16 * STEP;
    tr.stepPeer(STEP, p, r, ref);
    du.stepPeer(STEP, p, true, ref, 1);
  }
  assert.ok(tr.total > 4, 'следы напарника на снегу должны записываться: ' + tr.total);
  let liveDust = 0; for (let i = 8; i < du.p.length; i += 11) if (du.p[i] > 0) liveDust++;
  assert.ok(liveDust > 5, 'снежная пыль из-под колёс напарника должна появляться');

  // Далёкий напарник (>120 м для следов, >95 м для пыли) и сухой тоннель не засоряют буферы
  const before = tr.total;
  const far = { ...p, z: -500 };
  tr.stepPeer(STEP, far, r, ref);
  assert.equal(tr.total, before, 'следы далёкого напарника не должны писаться');
  assert.equal(tr.peerLi, 0, 'при отсечении далёкого напарника peerLi сбрасывается');
  const duDry = new ND.Dust();
  for (let i = 0; i < 30; i++) duDry.stepPeer(STEP, p, false, ref, 0);
  let dryCount = 0; for (let i = 8; i < duDry.p.length; i += 11) if (duDry.p[i] > 0) dryCount++;
  assert.equal(dryCount, 0, 'в сухом тоннеле брызг быть не должно');
});

test('торможение с рулём на мокром асфальте и снегу не блокирует перед у AWD и FWD, а разгон по прямой не визжит', () => {
  const D = 180 / Math.PI;
  for (const [name, road] of [['WET', bench.WET], ['SNOW', bench.SNOW]]) {
    for (const id of CAR_LIST) {
      const c = new Car(road, 50, 0, id); c.u = 50 / 3.6; c.gear = 1; c.sync();
      let minR = 9;
      run(c, 4, (q, t) => q.speed > .6 ? { ...idle, brake: 1, steer: t > .2 ? 1 : 0 } : { ...idle, hand: true }, q => { minR = Math.min(minR, q.r * D); });
      assert.ok(minR > -3 && c.h * D > 10, `${name} ${id}: нос повернул на ${(c.h * D).toFixed(1)}°, minR=${minR.toFixed(1)}`);
    }
  }
  // Прямой разгон: нет ложного громкого визга и Mercedes (AWD) не переключается 1->2 слишком рано
  const vwWet = new Car(bench.WET, 50, 0, 'vw'); let maxVwSkid = 0;
  run(vwWet, 4, { gas: 1 }, q => maxVwSkid = Math.max(maxVwSkid, q.skid));
  assert.ok(maxVwSkid < .20, 'VW на мокрой прямой не должен визжать: ' + maxVwSkid.toFixed(2));

  const mercWet = new Car(bench.WET, 50, 0, 'merc'); let shift12 = 0, prevG = 0;
  run(mercWet, 5, { gas: 1 }, q => { if (q.gear === 1 && prevG === 0) shift12 = q.rpm; prevG = q.gear; });
  assert.ok(shift12 > 5500, 'AWD Mercedes не должен рано уходить на 2-ю: ' + Math.round(shift12));
});

test('защита от битых, NaN и вредоносных сетевых пакетов (prototype lookup, SDP, unpackState, RemoteCar clamp)', () => {
  // Prototype lookup не роняет выбор машины и цвета
  assert.deepEqual(paintOf('constructor', 'toString'), CARS.bmw.color);
  const c = new Car(new Road(3), 40, 0, 'constructor');
  assert.equal(c.kind, 'bmw');
  assert.equal(peerContact(c, { live: true, car: '__proto__', x: c.x + 20, y: c.y, z: c.z, h: c.h, u: 0, v: 0 }, STEP), 0);

  // unpackState отклоняет неверную длину, некратные 4 байта и NaN/Infinity
  assert.equal(net.unpackState(new ArrayBuffer(10)), null);
  assert.equal(net.unpackState(new ArrayBuffer(49)), null);
  const bad = new Float32Array(12); bad[2] = NaN;
  assert.equal(net.unpackState(bad.buffer), null);
  const inf = new Float32Array(12); inf[6] = Infinity;
  assert.equal(net.unpackState(inf.buffer), null);

  // decodeSignal отклоняет неверные типы, отсутствие v=0 и лишние поля
  assert.throws(() => net.decodeSignal(net.encodeSignal({ type: 'pranswer', sdp: 'v=0\r\n' })));
  assert.throws(() => net.decodeSignal(net.encodeSignal({ type: 'offer', sdp: 'invalid' })));
  const clean = net.decodeSignal(net.encodeSignal({ type: 'offer', sdp: 'v=0\r\n', extra: '<img src=x>' }));
  assert.deepEqual(Object.keys(clean), ['type', 'sdp']);

  // RemoteCar: prototype-safe setProfile и clamp на первом пакете (нет прыжка вперёд при target < H[0].at)
  const rc = new net.RemoteCar();
  rc.setProfile('constructor', 'toString');
  assert.equal(rc.car, 'bmw');
  rc.push({ seq: 1, x: 0, y: 0, z: -10, h: 0, u: 20, v: 0, r: 0, s: 10, hull: 100 }, 1000);
  rc.push({ seq: 2, x: 0, y: 0, z: -20, h: 0, u: 20, v: 0, r: 0, s: 20, hull: 100 }, 1040);
  const early = rc.sample(1050); // target = 975 < H[0].at (1000)
  assert.equal(early.z, -10, 'при target < H[0].at должен зажимать на H[0], а не прыгать к H[last]');
});

test('NetRoom.close() отвязывает обработчики, гасит таймеры и инкрементирует gen для защиты от гонок await', () => {
  let closedEvents = 0;
  const room = new net.NetRoom({ leave() { closedEvents++; } });
  const ctrl = { readyState: 'open', send() {}, close() {} };
  const st = { readyState: 'open', send() {}, close() {} };
  room.role = 'guest'; room.status = 'connecting';
  room.bindChannels(ctrl, st);
  const g0 = room.gen;
  room.close();
  assert.equal(room.gen, g0 + 1);
  assert.equal(ctrl.onopen, null);
  assert.equal(ctrl.onmessage, null);
  assert.equal(ctrl.onclose, null);
  assert.equal(st.onmessage, null);
  assert.equal(closedEvents, 0);
});

test('MpPanel экранирует XSS в статусе/предупреждении и фильтрует вредоносный cfg/peer', () => {
  require('./js/mp-ui.js');
  const listeners = {};
  const fakeNodes = {};
  const dlg = {
    open: true, innerHTML: '',
    addEventListener(ev, fn) { listeners[ev] = fn; },
    querySelector(sel) { return fakeNodes[sel] || null; },
    showModal() { this.open = true; }, close() { this.open = false; }
  };
  const room = { status: 'connected', connected: true, role: 'guest', code: 'ABC123', rtt: 15, sendCtrl() {}, disconnect() {} };
  const panel = ND.MpPanel(dlg, room, { getSelf: () => ({ car: 'bmw', paint: 'blue' }) });
  panel.setConfig({ track: '<img src=x onerror=alert(1)>', time: '"><svg>', contact: '"><img src=x onerror=1>' });
  assert.equal(panel.config.track, 'winter');
  assert.equal(panel.config.time, 'evening');
  assert.equal(panel.config.contact, true);
  panel.setPeer({ car: 'constructor', paint: '"><script>', ready: true });
  assert.equal(panel.peerInfo.car, 'bmw');
  panel.setStatus('<img src=x onerror=alert(1)>');
  panel.setWarn('<script>alert(1)</script>');
  panel.sync();
  assert.ok(!dlg.innerHTML.includes('<script>'), 'XSS тег <script> не должен попасть в innerHTML');
  assert.ok(!dlg.innerHTML.includes('<img '), 'XSS тег <img> не должен попасть в innerHTML');
  assert.ok(dlg.innerHTML.includes('&lt;script&gt;'), 'текст предупреждения должен быть экранирован');
});

test('комната ждёт готовности гостя и сбрасывает её после возвращения', () => {
  require('./js/mp-ui.js');
  let click, starts = 0;
  const dlg = { open: true, addEventListener(ev, fn) { if (ev === 'click') click = fn; },
    querySelector() { return null; } };
  const panel = ND.MpPanel(dlg, { connected: true, role: 'host' }, {
    getSelf: () => ({ car: 'bmw', paint: 'blue' }), onStart: () => starts++
  });
  const start = () => click({ target: { closest: () => ({ dataset: { mp: 'start' } }) } });
  panel.sync();
  assert.match(dlg.innerHTML, /data-mp="start" disabled/);
  start(); assert.equal(starts, 0);
  panel.setPeer({ car: 'merc', ready: true });
  assert.doesNotMatch(dlg.innerHTML, /data-mp="start" disabled/);
  start(); assert.equal(starts, 1);
  panel.resetReady(); start(); assert.equal(starts, 1);
});

test('недопустимые координаты и скорости не попадают в эффекты напарника', () => {
  for (const field of ['s','x','y','z','u','v','r']) {
    const packet = net.packState(null, { [field]: 1e30 });
    assert.equal(net.unpackState(packet), null, field);
  }
});

test('у каждой машины есть отдельные секции оптики и номера спереди и сзади', () => {
  for (const id of CAR_LIST) {
    const g = ND.models.groups[id], v = Buffer.from(g.v, 'base64'), sides = new Set();
    for (let i = 0; i < v.length; i += 12) {
      const z = g.lo[2] + v.readUInt16LE(i+4) * g.size[2] / 65535;
      if (Math.abs(z) > 1.6) sides.add(v.readUInt16LE(i+6) * Math.sign(z));
    }
    for (const mat of [-5,-8,-9,4,8,9,15]) assert.ok(sides.has(mat), id+' материал '+mat);
  }
});

test('полигональные машины содержат тормоза, решётки, полки дисков и не имеют вырожденных треугольников', () => {
  for (const id of CAR_LIST) {
    const g = ND.models.groups[id], v = Buffer.from(g.v, 'base64'), ib = Buffer.from(g.i, 'base64');
    const idx = g.big ? new Uint32Array(ib.buffer, ib.byteOffset, ib.byteLength / 4) : new Uint16Array(ib.buffer, ib.byteOffset, ib.byteLength / 2);
    const mats = new Set();
    for (let i = 0; i < v.length; i += 12) {
      mats.add(v.readUInt16LE(i + 6));
      const nx = v.readInt8(i + 8), ny = v.readInt8(i + 9), nz = v.readInt8(i + 10);
      assert.ok(nx * nx + ny * ny + nz * nz > 0, id + ': нулевая нормаль');
    }
    for (const m of [0, 1, 2, 3, 7, 16, 17, 18, 19, 20]) assert.ok(mats.has(m), id + ' нет материала ' + m);
    let degen = 0;
    for (let i = 0; i < idx.length; i += 3) if (idx[i] === idx[i + 1] || idx[i + 1] === idx[i + 2] || idx[i + 2] === idx[i]) degen++;
    assert.equal(degen, 0, `${id}: вырожденных треугольников ${degen}`);
    assert.ok(g.t < 45000, `${id}: слишком много треугольников (${g.t})`);
  }
});

test('в игре именно подготовленные GLB, без смещения колёс и потери материалов', () => {
  const fs = require('node:fs'), path = require('node:path');
  const { MAT } = require('./tools/street.cjs');
  for (const id of CAR_LIST) {
    const file = fs.readFileSync(path.join(__dirname, 'tools', 'cars', id + '.glb'));
    const doc = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)));
    const g = ND.models.groups[id], v = Buffer.from(g.v, 'base64'), indices = Buffer.from(g.i, 'base64');
    const start = 28 + file.readUInt32LE(12);
    let n = 0, count = 0;
    for (const p of doc.meshes[0].primitives) {
      const name = doc.materials[p.material].name, pos = doc.accessors[p.attributes.POSITION], idx = doc.accessors[p.indices];
      const xyz = start + doc.bufferViews[pos.bufferView].byteOffset, ix = start + doc.bufferViews[idx.bufferView].byteOffset;
      for (let i = 0; i < pos.count; i++) {
        const o = (n + i) * 12;
        assert.equal(v.readUInt16LE(o + 6), MAT[name], id + ' ' + name);
        for (let a = 0; a < 3; a++) {
          const x = g.lo[a] + g.size[a] * v.readUInt16LE(o + a * 2) / 65535;
          assert.ok(Math.abs(x - file.readFloatLE(xyz + i * 12 + a * 4)) < .00005, id + ' координаты ' + name);
        }
      }
      for (let i = 0; i < idx.count; i++) assert.equal(indices.readUInt16LE(2 * (count + i)), n + file.readUInt16LE(ix + i * 2), id);
      count += idx.count; n += pos.count;
    }
    assert.equal(n, g.n); assert.equal(count, g.t * 3);
  }
});

test('оригинальное купе остаётся четвёртым, с исходным приводом, рулём и сетевым профилем', () => {
  assert.equal(CAR_LIST[3], 'classic');
  const car = new Car(new Road(5), 12, 0, 'classic');
  assert.equal(car.kind, 'classic');
  assert.equal(car.P, ND.CAR);
  assert.equal(car.split, 0);
  const { wheelClassic, wheel, classicRings } = ND.models.groups;
  assert.notEqual(wheelClassic.v, wheel.v);
  assert.ok(classicRings.t > 0);
  const peer = new net.RemoteCar();
  peer.setProfile('classic', 'green');
  peer.push(net.unpackState(net.packState(null, { seq: 1, u: 12, brake: true })), 1000);
  const state = peer.sample(1075);
  assert.equal(state.car, 'classic');
  assert.deepEqual(state.col, paintOf('classic', 'green'));
  assert.ok(state.live && state.brake);
});

test('чужой или битый answer на трекере не блокирует комнату хоста', async () => {
  const errs = [];
  const room = new net.NetRoom({ error: m => errs.push(m) });
  room.role = 'host'; room.code = 'HOST42'; room.status = 'waiting'; room.offerId = 'O-GOOD';
  room.lastOffer = { type: 'offer', sdp: 'v=0' };
  room.bus = { sendLocal() {}, publishOffer() {}, close() {} };
  room.pc = { signalingState: 'have-local-offer', async setRemoteDescription() { throw new Error('bad sdp'); } };
  // Чужой offerId игнорируется сразу
  await room.onHostSignal({ t: 'answer', from: 'stranger-1', offerId: 'O-OTHER', sdp: { type: 'answer', sdp: 'v=0' } });
  assert.equal(room.locked, false);
  assert.equal(room.peerId, null);
  // Ошибка setRemoteDescription откатывает блокировку и возвращает комнату в waiting
  await room.onHostSignal({ t: 'answer', from: 'stranger-2', offerId: 'O-GOOD', sdp: { type: 'answer', sdp: 'v=0' } });
  assert.equal(room.locked, false);
  assert.equal(room.peerId, null);
  assert.equal(room.status, 'waiting');
  assert.equal(errs.length, 1);
  room.close();
});

test('MQTT 3.1.1 кодек кодирует и декодирует большие SDP-пакеты, мультифреймы и отбрасывает битые кадры', () => {
  const { connect, sub, pub, decode } = net.mqttCodec;
  const c = connect('ndClient123');
  assert.equal(c[0], 0x10);
  const s = sub('nd3d/r2/K7M4P9');
  assert.equal(s[0], 0x82);

  // Большой пакет > 2 КБ (многобайтовая длина в MQTT) + склейка с CONNACK и SUBACK в одном фрейме
  const bigText = JSON.stringify({ t: 'offer', sdp: 'v=0\r\n' + 'a=candidate:1 1 udp 1 1.2.3.4 9 typ host\r\n'.repeat(80) });
  const p = pub('nd3d/r2/K7M4P9', bigText);
  const connack = new Uint8Array([0x20, 0x02, 0x00, 0x00]);
  const suback = new Uint8Array([0x90, 0x03, 0x00, 0x01, 0x00]);
  const combined = new Uint8Array(connack.length + suback.length + p.length);
  combined.set(connack, 0); combined.set(suback, connack.length); combined.set(p, connack.length + suback.length);
  const pkts = decode(combined.buffer);
  assert.equal(pkts.length, 3);
  assert.deepEqual(pkts[0], { type: 2, rc: 0 });
  assert.deepEqual(pkts[1], { type: 9, rc: 0 });
  assert.equal(pkts[2].type, 3);
  assert.equal(pkts[2].topic, 'nd3d/r2/K7M4P9');
  assert.equal(pkts[2].text, bigText);

  // RETAIN=1 отбрасывается, QoS=1 корректно пропускает 2-байтный Packet ID, QoS=3 считается ошибкой
  const retainPkt = p.slice(); retainPkt[0] = 0x31;
  assert.equal(decode(retainPkt).length, 0);
  const qos3Pkt = p.slice(); qos3Pkt[0] = 0x36;
  assert.equal(decode(qos3Pkt).length, 0);
  const tBytes = Buffer.from('nd3d/r2/Q1'), msgBytes = Buffer.from('{"t":"join"}');
  const q1Body = Buffer.concat([Buffer.from([0, tBytes.length]), tBytes, Buffer.from([0, 7]), msgBytes]);
  const q1 = Buffer.concat([Buffer.from([0x32, q1Body.length]), q1Body]);
  const q1Dec = decode(new Uint8Array(q1.buffer, q1.byteOffset, q1.byteLength));
  assert.equal(q1Dec.length, 1); assert.equal(q1Dec[0].text, '{"t":"join"}');

  // Обрезанный / испорченный буфер не бросает исключение
  assert.deepEqual(decode(p.subarray(0, 10)), []);
  assert.deepEqual(decode(new Uint8Array([0x30, 0xFF, 0xFF, 0xFF, 0xFF, 0x01])), []);
});

test('SignalBus: failover, фрагментация MQTT, SUBACK 0x80, синхронный throw, защита очереди и перевзвод warnT', async () => {
  const sockets = [];
  let throwFirst = true;
  class FakeWS {
    constructor(url, proto) {
      if (throwFirst) { throwFirst = false; throw new Error('blocked sync'); }
      this.url = url; this.proto = proto; this.readyState = 0; this.sent = []; sockets.push(this);
    }
    send(d) { this.sent.push(d); }
    close() { this.readyState = 3; }
  }
  const got = [], warns = [];
  const bus = new net.SignalBus('K7M4P9', 'Hself123456789012345', m => got.push(m), w => warns.push(w), {
    WS: FakeWS, mqtt: ['wss://m0.test/mqtt', 'wss://m1.test/mqtt', 'wss://m2.test/mqtt'], wt: ['wss://wt1.test'], warnMs: 40, retryBaseMs: 60000
  });
  // Синхронный throw на первом реле не должен вызывать ранний warn, пока остальные подключаются
  assert.equal(warns.length, 0);
  assert.equal(sockets.length, 3); // m1, m2, wt1

  // Пока m1 в connecting, шлём offer и 30 штук ice -> offer НЕ должен вытесниться из очереди
  bus.sendLocal({ t: 'offer', to: 'G1', offerId: 'O1', sdp: { type: 'offer', sdp: 'v=0' } });
  for (let i = 0; i < 30; i++) bus.sendLocal({ t: 'ice', to: 'G1', cand: { candidate: 'c' + i } });

  // m2 получает SUBACK 0x80 (отказ подписки) -> реле падает, НЕ считается открытым
  sockets[1].readyState = 1; sockets[1].onopen();
  sockets[1].onmessage({ data: new Uint8Array([0x20, 0x02, 0x00, 0x00]).buffer });
  sockets[1].onmessage({ data: new Uint8Array([0x90, 0x03, 0x00, 0x01, 0x80]).buffer });
  assert.equal(bus.openCount, 0);

  // m1 открывается -> сбрасывает очередь (включая offer!) и снимает warn
  sockets[0].readyState = 1; sockets[0].onopen();
  sockets[0].onmessage({ data: new Uint8Array([0x20, 0x02, 0x00, 0x00]).buffer });
  sockets[0].onmessage({ data: new Uint8Array([0x90, 0x03, 0x00, 0x01, 0x00]).buffer });
  assert.equal(bus.openCount, 1);
  assert.equal(warns.length, 0);
  const flushedOffer = sockets[0].sent.slice(2).some(buf => net.mqttCodec.decode(buf).some(p => p.text?.includes('"offer"')));
  assert.ok(flushedOffer, 'offer не должен вытесняться потоком ice из r.queue');

  // Фрагментированный PUBLISH (разбитый пополам на 2 WS-сообщения) собирается целиком + дедупликация и эхо
  const fullPkt = net.mqttCodec.pub('nd3d/r2/K7M4P9', JSON.stringify({ t: 'join', from: 'Gpeer1', mid: 'M-FRAG-1' }));
  const half = Math.floor(fullPkt.length / 2);
  sockets[0].onmessage({ data: fullPkt.slice(0, half).buffer });
  assert.equal(got.length, 0);
  sockets[0].onmessage({ data: fullPkt.slice(half).buffer });
  sockets[0].onmessage({ data: fullPkt.buffer }); // дубль того же mid
  assert.equal(got.length, 1);
  assert.equal(got[0].from, 'Gpeer1');

  // Последнее живое реле (m1) падает, пока wt1 всё ещё в 'connecting' -> warnT перевзводится и срабатывает
  sockets[0].onclose();
  assert.equal(bus.openCount, 0);
  await new Promise(r => setTimeout(r, 70));
  assert.ok(warns.some(w => /Серверы комнат не отвечают/.test(w)), 'warnT должен перевзводиться при падении последнего живого реле');

  // wt1 открывается -> предупреждение очищается
  sockets[2].readyState = 1; sockets[2].onopen();
  assert.equal(bus.openCount, 1);
  assert.equal(warns[warns.length - 1], '');
  bus.close();
  assert.equal(sockets[2].onmessage, null);
});

test('хост: гонка answer, откат при locked=true, отклонение пустого offerId, очистка iceQ и снятие warn в onOpen', async () => {
  let setCalls = 0, resolveSrd;
  const room = new net.NetRoom();
  room.role = 'host'; room.code = 'RACE99'; room.status = 'waiting'; room.offerId = 'O-RACE';
  room.lastOffer = { type: 'offer', sdp: 'v=0' };
  room.bus = { sendLocal() {}, publishOffer() {}, clearOffer() {}, close() {} };
  room.pc = {
    signalingState: 'have-local-offer',
    setRemoteDescription() { setCalls++; return new Promise(r => { resolveSrd = () => { this.signalingState = 'stable'; r(); }; }); }
  };
  // Пустой offerId отклоняется, если у комнаты задан this.offerId
  await room.onHostSignal({ t: 'answer', from: 'G1', offerId: '', sdp: { type: 'answer', sdp: 'v=0' } });
  assert.equal(setCalls, 0);

  const p1 = room.onHostSignal({ t: 'answer', from: 'G1', offerId: 'O-RACE', sdp: { type: 'answer', sdp: 'v=0' } });
  const p2 = room.onHostSignal({ t: 'answer', from: 'G1', offerId: 'O-RACE', sdp: { type: 'answer', sdp: 'v=0' } });
  resolveSrd();
  await Promise.all([p1, p2]);
  assert.equal(setCalls, 1, 'повторный answer во время await setRemoteDescription должен игнорироваться');
  room.close();

  // Откат setRemoteDescription при prevLocked=true полностью разблокирует комнату и чистит iceQ
  let repub = 0;
  const room2 = new net.NetRoom();
  room2.role = 'host'; room2.code = 'ROLL11'; room2.status = 'waiting'; room2.offerId = 'O-R';
  room2.lastOffer = { type: 'offer', sdp: 'v=0' };
  room2.bus = { sendLocal() {}, publishOffer() { repub++; }, clearOffer() {}, close() {} };
  room2.pc = { signalingState: 'have-local-offer', async setRemoteDescription() { throw new Error('bad'); } };
  await room2.onHostSignal({ t: 'join', from: 'G-BAD' });
  await room2.onHostSignal({ t: 'ice', from: 'G-BAD', cand: { candidate: 'candidate:1' } });
  assert.equal(room2.locked, true);
  assert.equal(room2.iceQ.length, 1);
  await room2.onHostSignal({ t: 'answer', from: 'G-BAD', offerId: 'O-R', sdp: { type: 'answer', sdp: 'v=0' } });
  assert.equal(room2.locked, false, 'битый answer после join должен снимать блокировку комнаты');
  assert.equal(room2.peerId, null);
  assert.equal(room2.iceQ.length, 0, 'iceQ должен очищаться при откате');
  assert.equal(room2.status, 'waiting');
  assert.ok(repub >= 1);
  room2.close();

  // onOpen() сбрасывает баннер предупреждения (например, при локальном подключении по BroadcastChannel)
  const warns = [];
  const room3 = new net.NetRoom({ warn: w => warns.push(w) });
  room3.role = 'guest'; room3.status = 'connecting';
  room3.bindChannels({ readyState: 'open', send() {}, close() {} }, { readyState: 'open', send() {}, close() {} });
  assert.equal(warns[warns.length - 1], '');
  room3.close();
});

test('MpPanel сохраняет код комнаты и сбрасывает старый warn при входе по ссылке', () => {
  require('./js/mp-ui.js');
  const fakeInput = { value: '' };
  const dlg = {
    open: false, innerHTML: '',
    addEventListener() {},
    querySelector(sel) { return sel === '#mpJoinInput' ? fakeInput : null; },
    showModal() { this.open = true; }, close() { this.open = false; }
  };
  const room = { status: 'idle', connected: false, role: null, code: '', join(c) { this.role = 'guest'; this.code = c; return true; }, disconnect() {} };
  const panel = ND.MpPanel(dlg, room, { getSelf: () => ({ car: 'bmw', paint: 'blue' }) });
  panel.setWarn('Старая ошибка');
  panel.open('k7m4p9');
  assert.ok(!dlg.innerHTML.includes('Старая ошибка'), 'open(code) должен сбрасывать старое предупреждение');
  room.role = null; room.code = '';
  panel.sync();
  assert.match(dlg.innerHTML, /value="K7M4P9"/, 'код из ссылки должен оставаться в поле ввода для повторной попытки');
});

test('MqttDataLink и автопереключение на WSS-ретранслятор при отказе прямого P2P (NAT/CGNAT)', () => {
  // Виртуальный MQTT-брокер в памяти: маршрутизирует PUBLISH по топикам между двумя MqttDataLink
  const subs = new Map();
  class BrokerWS {
    constructor(url) { this.url = url; this.readyState = 1; this.topic = ''; }
    send(data) {
      const u = data instanceof Uint8Array ? data : new Uint8Array(data);
      const t = u[0] >> 4;
      if (t === 1) this.onmessage?.({ data: new Uint8Array([0x20, 0x02, 0x00, 0x00]).buffer }); // CONNACK
      else if (t === 8) {
        const len = (u[4] << 8) | u[5];
        this.topic = Buffer.from(u.subarray(6, 6 + len)).toString('utf8');
        if (!subs.has(this.topic)) subs.set(this.topic, new Set());
        subs.get(this.topic).add(this);
        this.onmessage?.({ data: new Uint8Array([0x90, 0x03, 0x00, 0x01, 0x00]).buffer }); // SUBACK
      } else if (t === 3) {
        let i = 1, mul = 1, b; do { b = u[i++]; mul *= 128; } while (b & 128);
        const tlen = (u[i] << 8) | u[i + 1];
        const topic = Buffer.from(u.subarray(i + 2, i + 2 + tlen)).toString('utf8');
        for (const peer of subs.get(topic) || []) peer.onmessage?.({ data: u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) });
      }
    }
    close() { this.readyState = 3; if (this.topic) subs.get(this.topic)?.delete(this); }
  }

  let hostOpen = 0, guestOpen = 0, guestLeave = '';
  const hostMsgs = [], guestMsgs = [];
  const host = new net.NetRoom({ open: o => { if (o.relay) hostOpen++; }, msg: m => hostMsgs.push(m) });
  const guest = new net.NetRoom({ open: o => { if (o.relay) guestOpen++; }, msg: m => guestMsgs.push(m), leave: r => { guestLeave = r; } });

  // Имитируем состояние после обмена SDP, когда P2P не пробил NAT
  const relayUrl = net.MQTT_RELAYS[0];
  host.role = 'host'; host.code = 'NAT999'; host.status = 'connecting'; host.peerId = 'G1'; host.offerId = 'O1';
  guest.role = 'guest'; guest.code = 'NAT999'; guest.status = 'connecting'; guest.peerId = 'H1'; guest.offerId = 'O1';
  host.bus = { WS: BrokerWS, openMqttUrls: () => [relayUrl], sendLocal: m => guest.onGuestSignal({ ...m, from: 'H1' }), close() {} };
  guest.bus = { WS: BrokerWS, openMqttUrls: () => [relayUrl], sendLocal: m => host.onHostSignal({ ...m, from: 'G1' }), close() {} };

  try {
    // Проверка безопасности: чужой URL или инъекция топика в relay_go строго отклоняются
    guest.onGuestSignal({ t: 'relay_go', from: 'H1', offerId: 'O1', url: 'wss://evil.example/mqtt', sid: 'ABCDEF123456' });
    assert.equal(guest.relay, null);
    guest.onGuestSignal({ t: 'relay_go', from: 'H1', offerId: 'O1', url: relayUrl, sid: '../bad/#' });
    assert.equal(guest.relay, null);

    // Гость инициирует fallback -> хост выбирает общий брокер и шлёт relay_go -> оба открывают MqttDataLink
    guest.startRelayFallback();
    assert.ok(host.relay && guest.relay, 'оба игрока должны открыть MqttDataLink');
    assert.equal(guest.relayRetryT, null, 'синхронный relay_go не должен оставлять лишний таймер relayRetryT');
    assert.equal(host.pc, null);
    assert.equal(guest.pc, null);
    host.relay.ws.onopen();
    guest.relay.ws.onopen();

    assert.equal(host.connected, true);
    assert.equal(guest.connected, true);
    assert.equal(host.viaRelay, true);
    assert.equal(guest.viaRelay, true);
    assert.equal(host.relay.readyT, null, 'после готовности readyT должен быть очищен');
    assert.equal(guest.relay.readyT, null, 'после готовности readyT должен быть очищен');
    assert.equal(hostOpen, 1);
    assert.equal(guestOpen, 1);
    assert.equal(host.peer.delay, 105);

    // Контрольные JSON-сообщения и 48-байтная бинарная телеметрия ходят в обе стороны без потерь
    assert.equal(host.sendCtrl({ t: 'cfg', cfg: { track: 'winter', time: 'night', contact: true } }), true);
    assert.equal(guest.sendCtrl({ t: 'hello', car: 'merc', paint: 'red', ready: true }), true);
    assert.equal(guestMsgs.length, 1);
    assert.equal(guestMsgs[0].cfg.time, 'night');
    assert.equal(host.peer.car, 'merc');

    const now = performance.now();
    assert.equal(host.sendState(now + 100, { t: 1.5, x: -2.5, y: 0.4, z: -120, h: 0.25, u: 24, v: -1.5, r: 0.1, s: 120, hull: 95, brake: true, skid: 0.6 }), true);
    const sample = guest.peer.sample(performance.now());
    assert.equal(sample.live, true);
    assert.ok(Math.abs(sample.z - (-120)) < 1e-3 && Math.abs(sample.u - 24) < 1e-3 && sample.brake === true);

    // При закрытии хоста гость мгновенно получает bye и выходит
    host.close();
    assert.equal(guest.connected, false);
    assert.match(guestLeave, /вышел из комнаты/);
  } finally {
    host.close();
    guest.close();
  }

  // Регрессия утечки readyT при throw в probe() + PUBLISH до SUBACK + переключение брокера хостом под гостя
  let failSent = 0;
  class ThrowProbeWS {
    constructor() { this.readyState = 1; }
    send(d) { if ((d[0] >> 4) === 3) { failSent++; throw new Error('broken pipe'); } }
    close() { this.readyState = 3; }
  }
  const brokenLink = new net.MqttDataLink(net.MQTT_RELAYS[2], 't/pub', 't/sub', {}, ThrowProbeWS);
  brokenLink.ws.onmessage({ data: new Uint8Array([0x90, 0x03, 0x00, 0x01, 0x00]).buffer }); // SUBACK -> probe throws
  assert.equal(failSent, 1);
  assert.equal(brokenLink.closed, true);
  assert.equal(brokenLink.readyT, null, 'throw в probe() не должен оставлять утекающий readyT');
  brokenLink.close();

  // PUBLISH до SUBACK (разрешено MQTT 3.1.1) выставляет subbed=true, а bye до ready игнорируется
  let earlyCtrlOk = false, readyCalls = 0;
  class EarlyPubWS {
    constructor() { this.readyState = 1; this.sent = []; }
    send(d) { this.sent.push(d); }
    close() { this.readyState = 3; }
  }
  const early = new net.MqttDataLink(net.MQTT_RELAYS[2], 't/p', 't/s', {
    onReady() { readyCalls++; earlyCtrlOk = early.sendCtrl('{"t":"hello"}'); }
  }, EarlyPubWS);
  const byeBin = new Uint8Array([2, ...Buffer.from('{"t":"bye"}')]);
  early.ws.onmessage({ data: net.mqttCodec.pubBin('t/s', byeBin).buffer });
  assert.equal(readyCalls, 0, 'bye до готовности не должен переводить канал в ready');
  early.ws.onmessage({ data: net.mqttCodec.pubBin('t/s', new Uint8Array([3])).buffer });
  assert.equal(readyCalls, 1);
  assert.equal(earlyCtrlOk, true, 'sendCtrl внутри onReady при раннем PUBLISH должен сработать');
  assert.equal(early.stateInterval, 100, 'для EMQX интервал отправки ограничен 100 мс');
  early.close();

  // Хост перевыбирает брокер, если начал с MQTT_RELAYS[0], а гость прислал relay_req с доступным только MQTT_RELAYS[1]
  const h2 = new net.NetRoom(), sentGo = [];
  h2.role = 'host'; h2.code = 'SW1234'; h2.status = 'connecting'; h2.peerId = 'G2'; h2.offerId = 'O2';
  h2.bus = { WS: EarlyPubWS, openMqttUrls: () => [net.MQTT_RELAYS[0], net.MQTT_RELAYS[1]], sendLocal: m => sentGo.push(m), clearOffer() {}, close() {} };
  try {
    h2.startRelayFallback(); // вслепую выбрал [0]
    assert.equal(h2.relayUrl, net.MQTT_RELAYS[0]);
    h2.onHostSignal({ t: 'relay_req', from: 'G2', offerId: 'O2', relays: [net.MQTT_RELAYS[1]] });
    assert.equal(h2.relayUrl, net.MQTT_RELAYS[1], 'хост должен переключиться на общий с гостем брокер');
    assert.equal(sentGo[sentGo.length - 1].url, net.MQTT_RELAYS[1]);
  } finally {
    h2.close();
  }
});
