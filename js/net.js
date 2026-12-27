'use strict';
// Сетевой заезд на двоих: WebRTC P2P без своего сервера (MQTT-over-WSS + WebTorrent WSS сигналинг по коду + BroadcastChannel + ручной обмен кодом) и сглаживание машины напарника.
(() => {
const ND = globalThis.ND, { clamp, lerp } = ND;
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', PREFIX = 'ND1:';
const MQTT_RELAYS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081',
  'wss://broker.emqx.io:8084/mqtt'
];
const WT_TRACKERS = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.webtorrent.dev',
  'wss://tracker.novage.com.ua'
];
const ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }
];
const TE = new TextEncoder(), TD = new TextDecoder(), MQTT_PING = new Uint8Array([0xC0, 0x00]);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

const randCode = (n = 6) => { let s = ''; for (let i = 0; i < n; i++) s += ABC[Math.floor(Math.random() * ABC.length)]; return s; };
const normCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
const uid = (p = 'P') => (p + Math.random().toString(36).slice(2, 12) + Date.now().toString(36)).slice(0, 20).padEnd(20, '0');
const roomHash = code => ('nd3d-r2-' + code).slice(0, 20).padEnd(20, '_');

const validSdp = (s, type) => !!s && typeof s === 'object' && (type ? s.type === type : (s.type === 'offer' || s.type === 'answer')) && typeof s.sdp === 'string' && s.sdp.startsWith('v=0') && s.sdp.length <= 16000;
const validCand = c => !!c && typeof c === 'object' && typeof c.candidate === 'string' && c.candidate.length <= 512 && (c.sdpMid == null || typeof c.sdpMid === 'string') && (c.sdpMLineIndex == null || typeof c.sdpMLineIndex === 'number');

function encodeSignal(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = ''; for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return PREFIX + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeSignal(str) {
  const raw = String(str || '').trim();
  if (!raw.startsWith(PREFIX)) throw new Error('Неверный формат кода');
  if (raw.length > 24000) throw new Error('Код слишком длинный');
  const b64 = raw.slice(PREFIX.length).replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 ? '='.repeat(4 - b64.length % 4) : '';
  const bin = atob(b64 + pad), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const obj = JSON.parse(new TextDecoder().decode(bytes));
  if (!validSdp(obj)) throw new Error('Код повреждён');
  return { type: obj.type, sdp: obj.sdp };
}

// Упаковка телеметрии в 48 байт (12 Float32): порядок, время, место, курс, скорости, дистанция, корпус, флаги огней и скольжения
function packState(buf, st, seq) {
  const a = buf instanceof Float32Array ? buf : new Float32Array(12);
  const skid = Math.min(15, Math.max(0, Math.round((st.skid || 0) * 15)));
  const flags = (st.brake ? 1 : 0) | (st.high ? 2 : 0) | (st.rev ? 4 : 0) | (st.hazard ? 8 : 0) | (st.wrecked ? 16 : 0) | (st.air ? 32 : 0) | (skid << 6);
  a[0] = seq ?? st.seq ?? 0; a[1] = st.t || 0; a[2] = st.x || 0; a[3] = st.y || 0; a[4] = st.z || 0;
  a[5] = st.h || 0; a[6] = st.u || 0; a[7] = st.v || 0; a[8] = st.r || 0; a[9] = st.s || 0; a[10] = st.hull ?? 100; a[11] = flags;
  return a;
}
function unpackState(raw) {
  let a;
  if (raw instanceof Float32Array) a = raw;
  else if (raw instanceof ArrayBuffer) { if (raw.byteLength < 48 || raw.byteLength % 4) return null; a = new Float32Array(raw, 0, 12); }
  else if (ArrayBuffer.isView(raw)) { if (raw.byteLength < 48 || raw.byteOffset % 4 || raw.byteLength % 4) return null; a = new Float32Array(raw.buffer, raw.byteOffset, 12); }
  else return null;
  if (a.length < 12) return null;
  for (let i = 0; i < 12; i++) if (!Number.isFinite(a[i])) return null;
  // Даже конечные числа за пределами игрового мира могут переполнить расчёт следов и пыли.
  if (Math.max(Math.abs(a[2]), Math.abs(a[3]), Math.abs(a[4]), Math.abs(a[9])) > 1e7 ||
      Math.abs(a[6]) > 250 || Math.abs(a[7]) > 250 || Math.abs(a[8]) > 100) return null;
  const f = a[11] | 0;
  return { seq: a[0] | 0, t: a[1], x: a[2], y: a[3], z: a[4], h: a[5], u: a[6], v: a[7], r: a[8], s: a[9], hull: clamp(a[10], 0, 100),
    brake: !!(f & 1), high: !!(f & 2), rev: !!(f & 4), hazard: !!(f & 8), wrecked: !!(f & 16), air: !!(f & 32), skid: ((f >> 6) & 15) / 15 };
}

/* ── Буфер интерполяции машины напарника ── 75 мс сглаживания + краткая экстраполяция при потере пакета */
class RemoteCar {
  constructor() { this.reset(); }
  reset() {
    this.hist = []; this.seq = -1; this.lastAt = 0; this.delay = 75; this.car = 'bmw'; this.paint = 'blue'; this.col = ND.paintOf ? ND.paintOf('bmw', 'blue') : [.10, .28, .64];
    this.state = { live: false, x: 0, y: 0, z: 0, h: 0, u: 0, v: 0, r: 0, s: 0, hull: 100, brake: false, high: false, rev: false, hazard: false, wrecked: false, air: false, skid: 0, car: 'bmw', col: this.col };
  }
  setProfile(car, paint) {
    const okCar = typeof car === 'string' && ND.CARS && Object.hasOwn(ND.CARS, car);
    this.car = okCar ? car : 'bmw';
    const okPaint = typeof paint === 'string' && ND.PAINTS?.some(q => q.id === paint);
    this.paint = okPaint ? paint : (ND.CARS?.[this.car]?.paint || 'blue');
    this.col = ND.paintOf ? ND.paintOf(this.car, this.paint) : [.10, .28, .64];
    this.state.car = this.car; this.state.col = this.col;
  }
  push(pkt, now) {
    if (!pkt || pkt.seq <= this.seq) return;
    this.seq = pkt.seq; this.lastAt = now;
    this.hist.push({ ...pkt, at: now });
    if (this.hist.length > 16) this.hist.shift();
  }
  sample(now) {
    const H = this.hist, o = this.state;
    if (!H.length || now - this.lastAt > 4500) { o.live = false; return o; }
    const target = now - this.delay;
    let i = H.length - 1;
    while (i > 0 && H[i - 1].at > target) i--;
    if (i === 0 && H[0].at > target) {
      const b = H[0];
      o.x = b.x; o.y = b.y; o.z = b.z; o.h = b.h;
      o.u = b.u; o.v = b.v; o.r = b.r; o.s = b.s; o.hull = b.hull;
      o.brake = b.brake; o.high = b.high; o.rev = b.rev; o.hazard = b.hazard; o.wrecked = b.wrecked; o.air = b.air; o.skid = b.skid;
    } else if (i > 0 && H[i].at >= target) {
      const a = H[i - 1], b = H[i], span = Math.max(1, b.at - a.at), k = clamp((target - a.at) / span, 0, 1);
      o.x = lerp(a.x, b.x, k); o.y = lerp(a.y, b.y, k); o.z = lerp(a.z, b.z, k); o.h = a.h + wrap(b.h - a.h) * k;
      o.u = lerp(a.u, b.u, k); o.v = lerp(a.v, b.v, k); o.r = lerp(a.r, b.r, k); o.s = lerp(a.s, b.s, k); o.hull = lerp(a.hull, b.hull, k);
      o.brake = b.brake; o.high = b.high; o.rev = b.rev; o.hazard = b.hazard; o.wrecked = b.wrecked; o.air = b.air; o.skid = lerp(a.skid, b.skid, k);
    } else {
      const b = H[H.length - 1], dt = clamp((target - b.at) / 1000, 0, .24), sh = Math.sin(b.h), ch = Math.cos(b.h);
      o.x = b.x + (b.u * sh + b.v * ch) * dt; o.y = b.y; o.z = b.z + (-b.u * ch + b.v * sh) * dt; o.h = b.h + b.r * dt;
      o.u = b.u; o.v = b.v; o.r = b.r; o.s = b.s + b.u * dt; o.hull = b.hull;
      o.brake = b.brake; o.high = b.high; o.rev = b.rev; o.hazard = b.hazard; o.wrecked = b.wrecked; o.air = b.air; o.skid = b.skid;
    }
    o.live = true; o.car = this.car; o.col = this.col;
    return o;
  }
}

/* ── Минимальный MQTT 3.1.1 кодек поверх WSS (CONNECT/SUBSCRIBE/PUBLISH/PINGREQ, 0 зависимостей) ── */
function mqttStr(s) {
  const b = TE.encode(s), out = new Uint8Array(2 + b.length);
  out[0] = (b.length >> 8) & 255; out[1] = b.length & 255; out.set(b, 2);
  return out;
}
function mqttPkt(hdr, parts) {
  let len = 0; for (const p of parts) len += p.length;
  const rl = []; let n = len;
  do { let d = n & 127; n >>= 7; if (n > 0) d |= 128; rl.push(d); } while (n > 0);
  const out = new Uint8Array(1 + rl.length + len);
  out[0] = hdr; out.set(rl, 1);
  let o = 1 + rl.length;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const mqttConnect = cid => mqttPkt(0x10, [mqttStr('MQTT'), new Uint8Array([4, 2, 0, 60]), mqttStr(cid)]);
const mqttSub = topic => mqttPkt(0x82, [new Uint8Array([0, 1]), mqttStr(topic), new Uint8Array([0])]);
const mqttPubBin = (topic, bytes) => mqttPkt(0x30, [mqttStr(topic), bytes]);
const mqttPub = (topic, text) => mqttPubBin(topic, TE.encode(text));
function mqttConsume(u, rawMode = false) {
  const pkts = [];
  let i = 0;
  while (i < u.length) {
    const start = i;
    const h = u[i++], type = h >> 4, qos = (h >> 1) & 3, retain = h & 1;
    let mul = 1, len = 0, cnt = 0, b;
    while (true) {
      if (i >= u.length) return { pkts, used: start, err: false };
      if (cnt >= 4) return { pkts, used: u.length, err: true };
      b = u[i++]; cnt++;
      len += (b & 127) * mul; mul *= 128;
      if (!(b & 128)) break;
      if (cnt === 4) return { pkts, used: u.length, err: true };
    }
    if (len > 32768) return { pkts, used: u.length, err: true };
    if (i + len > u.length) return { pkts, used: start, err: false };
    const end = i + len;
    if (type === 2 && len >= 2) pkts.push({ type: 2, rc: u[i + 1] });
    else if (type === 9 && len >= 3) pkts.push({ type: 9, rc: u[i + 2] });
    else if (type === 13) pkts.push({ type: 13 });
    else if (type === 3 && len >= 2) {
      if (qos === 3) return { pkts, used: u.length, err: true };
      const tlen = (u[i] << 8) | u[i + 1], tEnd = i + 2 + tlen, p = tEnd + (qos > 0 ? 2 : 0);
      if (tEnd <= end && p <= end && !retain && end - p <= 24576) {
        const topic = TD.decode(u.subarray(i + 2, tEnd));
        pkts.push(rawMode ? { type: 3, topic, bin: u.subarray(p, end) } : { type: 3, topic, text: TD.decode(u.subarray(p, end)) });
      }
    }
    i = end;
  }
  return { pkts, used: i, err: false };
}
function mqttDecode(buf) {
  let u;
  if (buf instanceof Uint8Array) u = buf;
  else if (buf instanceof ArrayBuffer) u = new Uint8Array(buf);
  else if (ArrayBuffer.isView(buf)) u = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  else return [];
  return mqttConsume(u).pkts;
}

/* ── Сигналинг по коду комнаты: пул MQTT-WSS + WebTorrent WSS (интернет с автопереподключением) + BroadcastChannel (один ПК) ── */
class SignalBus {
  constructor(code, selfId, onMsg, onWarn, opts = {}) {
    this.code = code; this.hash = roomHash(code); this.topic = 'nd3d/r2/' + code; this.selfId = selfId;
    this.onMsg = onMsg; this.onWarn = onWarn;
    this.WS = opts.WS !== undefined ? opts.WS : globalThis.WebSocket;
    this.warnMs = opts.warnMs ?? 5000;
    this.retryBaseMs = opts.retryBaseMs ?? 3000;
    this.seen = new Set(); this.closed = false; this.warned = false; this.warnT = null;
    this.relays = []; this.lastWtPub = null; this.wantWtOffer = false;
    if (typeof BroadcastChannel === 'function') {
      try {
        this.bc = new BroadcastChannel('nd3d-r2-' + code);
        this.bc.onmessage = e => this.handle(e.data);
      } catch { this.bc = null; }
    }
    if (typeof this.WS === 'function') {
      const mqtts = opts.mqtt ?? MQTT_RELAYS, wts = opts.wt ?? WT_TRACKERS;
      for (const url of mqtts) this.relays.push({ kind: 'mqtt', url, ws: null, state: 'init', retries: 0, retryT: null, pingT: null, missedPing: 0, rx: null, queue: [] });
      for (const url of wts) this.relays.push({ kind: 'wt', url, ws: null, state: 'init', retries: 0, retryT: null, pingT: null, missedPing: 0, rx: null, queue: [] });
      for (const r of this.relays) { if (r.kind === 'mqtt') this.openMqtt(r); else this.openWt(r); }
      this.checkWarn();
    }
  }
  get openCount() { let n = 0; for (const r of this.relays) if (r.state === 'open') n++; return n; }
  get wsReady() { return this.openCount > 0; }
  get wsFailed() { return this.warned; }
  openMqttUrls() { const out = []; for (const r of this.relays) if (r.kind === 'mqtt' && r.state === 'open') out.push(r.url); return out; }
  emitWarn(on) {
    if (this.closed) return;
    if (on && !this.warned) {
      this.warned = true;
      this.onWarn?.('Серверы комнат не отвечают: на одном ПК вход сработает сам, через интернет используй ручной обмен кодами');
    } else if (!on && this.warned) {
      this.warned = false;
      this.onWarn?.('');
    }
  }
  checkWarn() {
    if (this.closed || !this.relays.length) return;
    if (this.openCount > 0) { clearTimeout(this.warnT); this.warnT = null; this.emitWarn(false); return; }
    if (this.relays.every(r => r.state === 'failed')) {
      clearTimeout(this.warnT); this.warnT = null; this.emitWarn(true);
    } else if (!this.warned && !this.warnT) {
      this.warnT = setTimeout(() => { this.warnT = null; if (!this.closed && this.openCount === 0) this.emitWarn(true); }, this.warnMs);
    }
  }
  detachWs(r) {
    clearTimeout(r.retryT); clearInterval(r.pingT); r.retryT = r.pingT = null;
    r.rx = null; r.missedPing = 0;
    if (r.ws) { const old = r.ws; r.ws = null; old.onopen = old.onmessage = old.onerror = old.onclose = null; try { old.close(); } catch { /* ignore */ } }
  }
  dropRelay(r, ws) {
    if (this.closed || r.ws !== ws) return;
    this.detachWs(r);
    r.queue.length = 0;
    r.state = 'failed';
    this.checkWarn();
    if (r.retries < 6) {
      const delay = Math.min(15000, this.retryBaseMs * (1 << Math.min(r.retries, 3)));
      r.retries++;
      r.retryT = setTimeout(() => {
        r.retryT = null;
        if (!this.closed) { if (r.kind === 'mqtt') this.openMqtt(r); else this.openWt(r); }
      }, delay);
    }
  }
  openMqtt(r) {
    if (this.closed) return;
    this.detachWs(r);
    r.state = 'connecting';
    let ws;
    try { ws = r.ws = new this.WS(r.url, 'mqtt'); } catch { r.state = 'failed'; this.checkWarn(); return; }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      if (this.closed || r.ws !== ws) { try { ws.close(); } catch {} return; }
      try { ws.send(mqttConnect('nd' + this.selfId.slice(0, 12) + randCode(6))); } catch { this.dropRelay(r, ws); }
    };
    ws.onmessage = e => {
      if (this.closed || r.ws !== ws) return;
      const chunk = e.data instanceof ArrayBuffer ? new Uint8Array(e.data)
        : ArrayBuffer.isView(e.data) ? new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength) : null;
      if (!chunk || !chunk.length) return;
      let u = chunk;
      if (r.rx && r.rx.length) {
        if (r.rx.length + chunk.length > 36864) { this.dropRelay(r, ws); return; }
        u = new Uint8Array(r.rx.length + chunk.length);
        u.set(r.rx, 0); u.set(chunk, r.rx.length);
      }
      const res = mqttConsume(u);
      if (res.err) { this.dropRelay(r, ws); return; }
      r.rx = res.used < u.length ? u.slice(res.used) : null;
      for (const pkt of res.pkts) {
        if (this.closed || r.ws !== ws) break;
        if (pkt.type === 2) {
          if (pkt.rc === 0) { try { ws.send(mqttSub(this.topic)); } catch { this.dropRelay(r, ws); break; } }
          else { this.dropRelay(r, ws); break; }
        } else if (pkt.type === 9) {
          if (pkt.rc === 0x80) { this.dropRelay(r, ws); break; }
          r.state = 'open'; r.retries = 0; r.missedPing = 0; this.checkWarn();
          if (this.closed || r.ws !== ws) break;
          clearInterval(r.pingT);
          r.pingT = setInterval(() => {
            if (this.closed || r.ws !== ws || ws.readyState !== 1) return;
            if (++r.missedPing > 2) { this.dropRelay(r, ws); return; }
            try { ws.send(MQTT_PING); } catch { this.dropRelay(r, ws); }
          }, 25000);
          for (const item of r.queue.splice(0)) {
            if (this.closed || r.ws !== ws) break;
            try { ws.send(mqttPub(this.topic, item.raw)); } catch { this.dropRelay(r, ws); break; }
          }
        } else if (pkt.type === 13) {
          r.missedPing = 0;
        } else if (pkt.type === 3 && pkt.topic === this.topic) {
          try { this.handle(JSON.parse(pkt.text)); } catch { /* посторонний пакет */ }
        }
      }
    };
    ws.onerror = () => this.dropRelay(r, ws);
    ws.onclose = () => this.dropRelay(r, ws);
  }
  openWt(r) {
    if (this.closed) return;
    this.detachWs(r);
    r.state = 'connecting';
    let ws;
    try { ws = r.ws = new this.WS(r.url); } catch { r.state = 'failed'; this.checkWarn(); return; }
    ws.onopen = () => {
      if (this.closed || r.ws !== ws) { try { ws.close(); } catch {} return; }
      r.state = 'open'; r.retries = 0; this.checkWarn();
      if (this.closed || r.ws !== ws) return;
      const queued = r.queue.splice(0);
      if (queued.length) {
        for (const q of queued) try { ws.send(q); } catch { /* ignore */ }
      } else if (this.lastWtPub) {
        try { ws.send(this.lastWtPub); } catch { /* ignore */ }
      } else if (this.wantWtOffer) {
        try { ws.send(JSON.stringify({ action: 'announce', info_hash: this.hash, peer_id: this.selfId, numwant: 2 })); } catch { /* ignore */ }
      }
    };
    ws.onmessage = e => {
      if (this.closed || r.ws !== ws) return;
      try {
        const d = JSON.parse(e.data);
        if (!d || typeof d !== 'object' || d.info_hash !== this.hash) return;
        if (typeof d.peer_id !== 'string' || d.peer_id.length > 40 || d.peer_id === this.selfId) return;
        const oid = typeof d.offer_id === 'string' && d.offer_id.length <= 40 ? d.offer_id : '';
        if (validSdp(d.offer, 'offer')) this.onMsg?.({ t: 'offer', from: d.peer_id, sdp: { type: 'offer', sdp: d.offer.sdp }, offerId: oid, via: 'ws' });
        else if (validSdp(d.answer, 'answer')) this.onMsg?.({ t: 'answer', from: d.peer_id, sdp: { type: 'answer', sdp: d.answer.sdp }, offerId: oid, via: 'ws' });
      } catch { /* посторонний пакет */ }
    };
    ws.onerror = () => this.dropRelay(r, ws);
    ws.onclose = () => this.dropRelay(r, ws);
  }
  handle(m) {
    if (this.closed || !m || typeof m !== 'object' || typeof m.t !== 'string') return;
    if (typeof m.from !== 'string' || m.from.length > 40 || m.from === this.selfId) return;
    if (typeof m.mid !== 'string' || m.mid.length > 40 || this.seen.has(m.mid)) return;
    if (m.to && m.to !== this.selfId) return;
    this.seen.add(m.mid);
    if (this.seen.size > 160) this.seen.delete(this.seen.values().next().value);
    this.onMsg?.(m);
  }
  sendLocal(payload) {
    if (this.closed) return;
    const msg = { ...payload, from: this.selfId, mid: uid('M') };
    if (this.bc) try { this.bc.postMessage(msg); } catch { /* ignore */ }
    const raw = JSON.stringify(msg);
    if (TE.encode(raw).length > 24000) return;
    const pkt = mqttPub(this.topic, raw), isIce = payload.t === 'ice';
    for (const r of this.relays) {
      if (r.kind !== 'mqtt') continue;
      if (r.state === 'open' && r.ws?.readyState === 1) try { r.ws.send(pkt); } catch { /* ignore */ }
      else if (r.state === 'connecting') {
        if (r.queue.length >= 24) {
          if (isIce) continue;
          const idx = r.queue.findIndex(q => q.ice);
          r.queue.splice(idx >= 0 ? idx : 0, 1);
        }
        r.queue.push({ raw, ice: isIce });
      }
    }
  }
  sendWS(obj) {
    if (this.closed) return;
    const raw = JSON.stringify({ action: 'announce', info_hash: this.hash, peer_id: this.selfId, ...obj });
    for (const r of this.relays) {
      if (r.kind !== 'wt') continue;
      if (r.state === 'open' && r.ws?.readyState === 1) try { r.ws.send(raw); } catch { /* ignore */ }
      else if (r.state === 'connecting') { if (r.queue.length >= 4) r.queue.shift(); r.queue.push(raw); }
    }
  }
  publishOffer(offerId, sdp) {
    this.lastWtPub = JSON.stringify({ action: 'announce', info_hash: this.hash, peer_id: this.selfId, numwant: 2, offers: [{ offer_id: offerId, offer: sdp }] });
    this.sendWS({ numwant: 2, offers: [{ offer_id: offerId, offer: sdp }] });
  }
  clearOffer() { this.lastWtPub = null; }
  requestOffer() { this.wantWtOffer = true; this.sendWS({ numwant: 2 }); }
  replyAnswer(toPeerId, offerId, sdp) { this.sendWS({ to_peer_id: toPeerId, offer_id: offerId, answer: sdp }); }
  close() {
    this.closed = true; clearTimeout(this.warnT); this.warnT = null; this.lastWtPub = null; this.wantWtOffer = false;
    for (const r of this.relays) { this.detachWs(r); r.queue.length = 0; r.state = 'closed'; }
    this.relays.length = 0;
    if (this.bc) { this.bc.onmessage = null; try { this.bc.close(); } catch { /* ignore */ } this.bc = null; }
  }
}

/* ── Запасной канал данных через WSS-MQTT (включается сам, если прямой WebRTC P2P зарезан строгим NAT/CGNAT) ── */
const RELAY_READY = new Uint8Array([3]), RELAY_ACK = new Uint8Array([4]);
class MqttDataLink {
  constructor(url, pubTopic, subTopic, hooks = {}, WS = globalThis.WebSocket) {
    this.url = url; this.pubTopic = pubTopic; this.subTopic = subTopic; this.hooks = hooks;
    this.closed = false; this.subbed = false; this.ready = false; this.rx = null; this.missedPing = 0; this.ackCount = 0;
    this.pingT = null; this.readyT = null; this.ws = null;
    this.rxState = new Uint8Array(48);
    // Предварительно собираем неизменный PUBLISH-кадр для 49-байтной телеметрии (Zero-GC в цикле гонки)
    this.txPkt = mqttPubBin(pubTopic, new Uint8Array(49));
    this.txOff = this.txPkt.length - 49;
    this.txPkt[this.txOff] = 1;
    this.stateInterval = /emqx/i.test(url) ? 100 : 55;
    if (typeof WS !== 'function') { this.fail(); return; }
    let ws;
    try { ws = this.ws = new WS(url, 'mqtt'); } catch { this.fail(); return; }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      if (this.closed || this.ws !== ws) { try { ws.close(); } catch {} return; }
      try { ws.send(mqttConnect('ndD' + randCode(14))); } catch { this.fail(); }
    };
    ws.onmessage = e => {
      if (this.closed || this.ws !== ws) return;
      const chunk = e.data instanceof ArrayBuffer ? new Uint8Array(e.data)
        : ArrayBuffer.isView(e.data) ? new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength) : null;
      if (!chunk || !chunk.length) return;
      let u = chunk;
      if (this.rx && this.rx.length) {
        if (this.rx.length + chunk.length > 36864) { this.fail(); return; }
        u = new Uint8Array(this.rx.length + chunk.length);
        u.set(this.rx, 0); u.set(chunk, this.rx.length);
      }
      const res = mqttConsume(u, true);
      if (res.err) { this.fail(); return; }
      this.rx = res.used < u.length ? u.slice(res.used) : null;
      for (const pkt of res.pkts) {
        if (this.closed || this.ws !== ws) break;
        if (pkt.type === 2) {
          if (pkt.rc === 0) { try { ws.send(mqttSub(this.subTopic)); } catch { this.fail(); break; } }
          else { this.fail(); break; }
        } else if (pkt.type === 9) {
          if (pkt.rc === 0x80) { this.fail(); break; }
          this.subbed = true; this.missedPing = 0;
          clearInterval(this.pingT);
          this.pingT = setInterval(() => {
            if (this.closed || this.ws !== ws || ws.readyState !== 1) return;
            if (++this.missedPing > 2) { this.fail(); return; }
            try { ws.send(MQTT_PING); } catch { this.fail(); }
          }, 25000);
          if (!this.ready) {
            const probe = () => { if (!this.closed && this.ws === ws && ws.readyState === 1 && !this.ready) try { ws.send(mqttPubBin(this.pubTopic, RELAY_READY)); } catch { this.fail(); } };
            probe();
            if (!this.closed && !this.ready && this.ws === ws) {
              clearInterval(this.readyT);
              this.readyT = setInterval(probe, 350);
            }
          }
        } else if (pkt.type === 13) {
          this.missedPing = 0;
        } else if (pkt.type === 3 && pkt.topic === this.subTopic) {
          const b = pkt.bin;
          if (!b || !b.length) continue;
          // По MQTT 3.1.1 PUBLISH на подписку может прийти до SUBACK: фиксируем subbed=true, чтобы onReady() смог отправить hello/cfg
          if (!this.subbed) this.subbed = true;
          const tag = b[0];
          if ((tag === 3 || tag === 4) && b.length === 1) {
            if (tag === 3 && this.ackCount < 4 && ws.readyState === 1) {
              this.ackCount++;
              try { ws.send(mqttPubBin(this.pubTopic, RELAY_ACK)); } catch { /* ignore */ }
            }
            this.markReady();
          } else if (tag === 1 && b.length === 49) {
            this.markReady();
            if (this.closed) break;
            this.rxState.set(b.subarray(1, 49));
            this.hooks.onState?.(this.rxState.buffer);
          } else if (tag === 2 && b.length > 1 && b.length <= 8193) {
            const text = TD.decode(b.subarray(1));
            // Пакет bye до готовности не должен переводить канал в ready и убивать P2P
            if (!this.ready) {
              try { const parsed = JSON.parse(text); if (!parsed || parsed.t === 'bye') continue; } catch { continue; }
              this.markReady();
              if (this.closed) break;
            }
            this.hooks.onCtrl?.(text);
          }
        }
      }
    };
    ws.onerror = () => this.fail();
    ws.onclose = () => this.fail();
  }
  markReady() {
    if (this.ready || this.closed) return;
    this.ready = true; clearInterval(this.readyT); this.readyT = null;
    this.hooks.onReady?.();
  }
  sendCtrl(jsonStr) {
    if (this.closed || !this.subbed || this.ws?.readyState !== 1) return false;
    const tb = TE.encode(jsonStr);
    if (tb.length > 8192) return false;
    const frame = new Uint8Array(1 + tb.length); frame[0] = 2; frame.set(tb, 1);
    try { this.ws.send(mqttPubBin(this.pubTopic, frame)); return true; } catch { return false; }
  }
  sendStateBytes(bytes48) {
    if (this.closed || !this.subbed || this.ws?.readyState !== 1) return false;
    this.txPkt.set(bytes48, this.txOff + 1);
    try { this.ws.send(this.txPkt); return true; } catch { return false; }
  }
  sendBye() { this.sendCtrl('{"t":"bye"}'); }
  fail() {
    if (this.closed) return;
    this.close();
    this.hooks.onClose?.();
  }
  close() {
    clearInterval(this.pingT); clearInterval(this.readyT); this.pingT = this.readyT = null;
    if (this.closed) return;
    this.closed = true; this.subbed = false; this.ready = false; this.rx = null;
    if (this.ws) { const old = this.ws; this.ws = null; old.onopen = old.onmessage = old.onerror = old.onclose = null; try { old.close(); } catch { /* ignore */ } }
  }
}

/* ── Комната строго на 2 игроков (хост + 1 гость) ── */
class NetRoom {
  constructor(hooks = {}) {
    this.hooks = hooks; this.selfId = uid('H'); this.peer = new RemoteCar(); this.tx = new Float32Array(12); this.txBytes = new Uint8Array(this.tx.buffer); this.gen = 0;
    this.resetVars();
  }
  resetVars() {
    this.role = null; this.code = ''; this.status = 'idle'; this.peerId = null; this.locked = false; this.answering = false; this.ansSent = false; this.offerId = '';
    this.pc = null; this.ctrl = null; this.stateCh = null; this.bus = null; this.relay = null; this.viaRelay = false; this.relaySid = ''; this.relayUrl = ''; this.badRelays = new Set();
    this.seq = 0; this.rtt = 0; this.lastRxAt = 0;
    this.pingT = null; this.retryT = null; this.joinT = null; this.lockT = null; this.p2pT = null; this.relayRetryT = null; this.relayWatchT = null;
    this.sendAt = 0; this.lastOffer = null; this.iceQ = []; this.localIce = [];
    this.peer.reset();
  }
  get connected() { return this.status === 'connected' && (this.viaRelay ? !!this.relay?.ready : this.ctrl?.readyState === 'open'); }
  emit(ev, data) { this.hooks[ev]?.(data); }
  setStatus(st, note) { this.status = st; this.emit('status', { status: st, note, code: this.code, role: this.role, rtt: this.rtt }); }

  async gather(pc, ms = 2600) {
    if (pc.iceGatheringState === 'complete') return pc.localDescription;
    return new Promise(res => {
      let done = false, softT = null;
      const fin = () => { if (done) return; done = true; clearTimeout(t); clearTimeout(softT); pc.removeEventListener('icegatheringstatechange', chk); pc.removeEventListener('icecandidate', onCand); res(pc.localDescription); };
      const chk = () => { if (pc.iceGatheringState === 'complete') fin(); };
      const onCand = e => {
        const c = e.candidate?.candidate || '';
        if (!softT && /typ (srflx|relay)\b/.test(c)) softT = setTimeout(fin, 450);
      };
      const t = setTimeout(fin, ms);
      pc.addEventListener('icegatheringstatechange', chk);
      pc.addEventListener('icecandidate', onCand);
    });
  }
  makePC() {
    if (typeof RTCPeerConnection !== 'function') throw new Error('Браузер не поддерживает WebRTC');
    const pc = new RTCPeerConnection({ iceServers: ICE });
    pc.onicecandidate = e => {
      if (this.pc !== pc || !e.candidate) return;
      const cand = e.candidate.toJSON ? e.candidate.toJSON() : { candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex };
      // Кандидаты до завершения gather() уже встроены в SDP; отдельно шлём только поздние trickle ICE
      if (this.role === 'host') {
        if (!this.lastOffer) return;
        if (this.localIce.length < 32) this.localIce.push(cand);
        if (this.peerId) this.bus?.sendLocal({ t: 'ice', to: this.peerId, cand });
      } else if (this.role === 'guest' && this.peerId && this.ansSent) {
        this.bus?.sendLocal({ t: 'ice', to: this.peerId, cand });
      }
    };
    const onFail = () => {
      if (this.pc !== pc || this.viaRelay) return;
      if (this.status === 'connected') { this.disconnect('Напарник отключился'); return; }
      if (this.bus && this.peerId) { this.startRelayFallback(); return; }
      if (!this.relay) {
        this.emit('error', 'Не удалось установить прямое P2P-соединение (строгий NAT или мобильная сеть). Попробуйте Wi-Fi или сменить сеть');
        this.disconnect('Связь не установилась');
      }
    };
    pc.oniceconnectionstatechange = () => { if (this.pc === pc && pc.iceConnectionState === 'failed') onFail(); };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      const s = pc.connectionState;
      if (s === 'connected') this.onOpen(false);
      else if (s === 'failed') onFail();
      else if (s === 'disconnected' || s === 'closed') { if (this.status === 'connected' && !this.viaRelay) this.disconnect('Напарник отключился'); }
    };
    return pc;
  }
  async flushIce(pc = this.pc) {
    if (!pc || this.pc !== pc || !pc.remoteDescription) return;
    for (const c of this.iceQ.splice(0)) {
      if (this.pc !== pc) return;
      try { await pc.addIceCandidate(c); } catch { /* устаревший кандидат */ }
    }
  }
  handleCtrlText(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    if (m.t === 'bye') { if (this.status === 'connected') this.disconnect('Напарник вышел из комнаты'); return; }
    this.lastRxAt = performance.now();
    if (m.t === 'ping') { if (typeof m.ts === 'number' && Number.isFinite(m.ts)) this.sendCtrl({ t: 'pong', ts: m.ts }); return; }
    if (m.t === 'pong') { if (typeof m.ts === 'number' && Number.isFinite(m.ts)) { this.rtt = clamp(Math.round(performance.now() - m.ts), 1, 9999); this.emit('rtt', this.rtt); } return; }
    if (m.t === 'hello') this.peer.setProfile(m.car, m.paint);
    this.emit('msg', m);
  }
  bindChannels(ctrl, stateCh) {
    this.ctrl = ctrl; this.stateCh = stateCh;
    stateCh.binaryType = 'arraybuffer';
    ctrl.onopen = () => { if (this.ctrl === ctrl) this.onOpen(false); };
    stateCh.onopen = () => { if (this.stateCh === stateCh) this.onOpen(false); };
    ctrl.onclose = () => { if (this.ctrl === ctrl && this.status === 'connected' && !this.viaRelay) this.disconnect('Напарник вышел из комнаты'); };
    ctrl.onmessage = e => { if (this.ctrl === ctrl) this.handleCtrlText(e.data); };
    stateCh.onmessage = e => {
      if (this.stateCh !== stateCh) return;
      const pkt = unpackState(e.data);
      if (pkt) this.peer.push(pkt, performance.now());
    };
    if (ctrl.readyState === 'open') this.onOpen(false);
  }
  closePC() {
    if (this.ctrl) { this.ctrl.onopen = this.ctrl.onclose = this.ctrl.onmessage = null; try { this.ctrl.close(); } catch { /* ignore */ } this.ctrl = null; }
    if (this.stateCh) { this.stateCh.onopen = this.stateCh.onclose = this.stateCh.onmessage = null; try { this.stateCh.close(); } catch { /* ignore */ } this.stateCh = null; }
    if (this.pc) { this.pc.onicecandidate = this.pc.oniceconnectionstatechange = this.pc.onconnectionstatechange = this.pc.ondatachannel = null; try { this.pc.close(); } catch { /* ignore */ } this.pc = null; }
  }
  armP2pFallback(ms) {
    clearTimeout(this.p2pT);
    const gen = this.gen;
    if (!this.bus || !this.peerId) return;
    // Гость просит реле первым (5.0 с) со списком своих живых брокеров, хост ждёт 6.2 с
    const delay = ms ?? (this.role === 'guest' ? 5000 : 6200);
    this.p2pT = setTimeout(() => {
      this.p2pT = null;
      if (gen === this.gen && this.status !== 'connected' && !this.relay) this.startRelayFallback();
    }, delay);
    this.p2pT?.unref?.();
  }
  startRelayFallback(guestRelays = null) {
    if (this.status === 'connected' || !this.bus || !this.peerId) return;
    clearTimeout(this.p2pT); this.p2pT = null;
    const gen = this.gen;
    if (this.role === 'guest') {
      if (this.relay || this.relayRetryT) return;
      this.setStatus('connecting', 'Прямой P2P недоступен, включаем ретранслятор…');
      let tries = 0;
      const ask = () => {
        if (gen !== this.gen || this.status === 'connected' || this.relay) { clearInterval(this.relayRetryT); this.relayRetryT = null; return; }
        if (++tries > 6) {
          clearInterval(this.relayRetryT); this.relayRetryT = null;
          this.emit('error', 'Не удалось установить соединение (строгий NAT и недоступны ретрансляторы). Попробуйте Wi-Fi');
          this.disconnect('Связь не установилась');
          return;
        }
        const avail = (this.bus.openMqttUrls?.() || []).filter(u => !this.badRelays.has(u));
        this.bus?.sendLocal({ t: 'relay_req', to: this.peerId, offerId: this.offerId, relays: avail });
      };
      ask();
      if (gen === this.gen && this.status !== 'connected' && !this.relay && !this.relayRetryT) {
        this.relayRetryT = setInterval(ask, 1200);
      }
      return;
    }
    if (this.role === 'host') {
      clearTimeout(this.lockT); this.lockT = null;
      clearInterval(this.retryT); this.retryT = null;
      this.bus.clearOffer?.();
      this.locked = true;
      const hostOpen = (this.bus.openMqttUrls?.() || []).filter(u => !this.badRelays.has(u));
      const gList = Array.isArray(guestRelays) ? guestRelays.filter(u => MQTT_RELAYS.includes(u) && !this.badRelays.has(u)) : [];
      const gSet = new Set(gList);
      // Если реле уже запущено и брокер подходит гостю (или список гостя пуст) — просто повторяем relay_go
      if (this.relay && !this.relay.closed && this.relayUrl && this.relaySid && (!gSet.size || gSet.has(this.relayUrl))) {
        this.bus.sendLocal({ t: 'relay_go', to: this.peerId, offerId: this.offerId, url: this.relayUrl, sid: this.relaySid });
        return;
      }
      const url = MQTT_RELAYS.find(u => hostOpen.includes(u) && (!gSet.size || gSet.has(u)))
        || hostOpen[0] || MQTT_RELAYS.find(u => gSet.has(u)) || null;
      if (!url) {
        this.emit('error', 'Не удалось установить соединение (строгий NAT и недоступны ретрансляторы). Попробуйте Wi-Fi');
        this.disconnect('Связь не установилась');
        return;
      }
      this.relayUrl = url; this.relaySid = randCode(12);
      this.setStatus('connecting', 'Прямой P2P недоступен, включаем ретранслятор…');
      // Закрываем WebRTC до старта реле — исключает split-transport гонку между P2P и реле
      this.closePC();
      this.openRelay(this.relayUrl, this.relaySid);
      const sendGo = () => {
        if (gen !== this.gen || this.status === 'connected' || !this.relay) { clearInterval(this.relayRetryT); this.relayRetryT = null; return; }
        this.bus?.sendLocal({ t: 'relay_go', to: this.peerId, offerId: this.offerId, url: this.relayUrl, sid: this.relaySid });
      };
      sendGo();
      clearInterval(this.relayRetryT); this.relayRetryT = null;
      if (gen === this.gen && this.status !== 'connected' && this.relay) {
        this.relayRetryT = setInterval(sendGo, 1200);
      }
    }
  }
  openRelay(url, sid) {
    const gen = this.gen, isHost = this.role === 'host';
    const base = 'nd3d/d/' + this.code + '/' + sid;
    const pub = base + (isHost ? '/h' : '/g'), sub = base + (isHost ? '/g' : '/h');
    this.closePC();
    if (this.relay) { this.relay.close(); this.relay = null; }
    clearTimeout(this.relayWatchT);
    this.relayWatchT = setTimeout(() => {
      this.relayWatchT = null;
      if (gen === this.gen && this.status !== 'connected') {
        this.emit('error', 'Не удалось соединиться через ретранслятор. Попробуйте другую сеть');
        this.disconnect('Связь не установилась');
      }
    }, 9000);
    this.relayWatchT?.unref?.();
    const WS = this.bus?.WS ?? globalThis.WebSocket;
    const link = this.relay = new MqttDataLink(url, pub, sub, {
      onReady: () => { if (gen === this.gen && this.relay === link && this.status !== 'connected') this.onOpen(true); },
      onCtrl: text => { if (gen === this.gen && this.relay === link) this.handleCtrlText(text); },
      onState: buf => {
        if (gen !== this.gen || this.relay !== link) return;
        const pkt = unpackState(buf);
        if (pkt) { const now = performance.now(); this.lastRxAt = now; this.peer.push(pkt, now); }
      },
      onClose: () => {
        if (gen !== this.gen || this.relay !== link) return;
        if (this.status === 'connected' && this.viaRelay) { this.disconnect('Связь через ретранслятор прервалась'); return; }
        // Брокер упал до готовности: помечаем как недоступный и пробуем следующий из пула
        this.badRelays.add(url);
        this.relay = null; this.relayUrl = ''; this.relaySid = '';
        clearInterval(this.relayRetryT); this.relayRetryT = null;
        if (this.bus && this.peerId) this.startRelayFallback();
      }
    }, WS);
  }
  onOpen(viaRelay = false) {
    if (this.status === 'connected') return;
    if (viaRelay ? !this.relay?.ready : this.ctrl?.readyState !== 'open') return;
    this.viaRelay = !!viaRelay;
    this.peer.delay = viaRelay ? (this.relay?.stateInterval >= 90 ? 190 : 105) : 75;
    this.lastRxAt = performance.now();
    clearInterval(this.retryT); this.retryT = null;
    clearTimeout(this.joinT); this.joinT = null;
    clearTimeout(this.lockT); this.lockT = null;
    clearTimeout(this.p2pT); this.p2pT = null;
    clearInterval(this.relayRetryT); this.relayRetryT = null;
    clearTimeout(this.relayWatchT); this.relayWatchT = null;
    this.bus?.close(); this.bus = null;
    if (viaRelay) this.closePC();
    else if (this.relay) { this.relay.close(); this.relay = null; }
    this.emit('warn', '');
    this.setStatus('connected', viaRelay ? 'Напарник подключён (ретранслятор)' : 'Напарник подключён');
    clearInterval(this.pingT);
    this.pingT = setInterval(() => {
      if (!this.connected) return;
      if (this.viaRelay && performance.now() - this.lastRxAt > 9000) { this.disconnect('Напарник отключился'); return; }
      this.sendCtrl({ t: 'ping', ts: performance.now() });
    }, 2000);
    this.emit('open', { role: this.role, code: this.code, relay: this.viaRelay });
  }

  /* ── Автоматическое подключение по коду комнаты ── */
  async host(code = randCode()) {
    this.close(); const gen = this.gen;
    this.selfId = uid('H'); this.role = 'host'; this.code = normCode(code) || randCode(); this.offerId = uid('O');
    this.setStatus('waiting', 'Готовим комнату ' + this.code + '…');
    this.bus = new SignalBus(this.code, this.selfId, m => this.onHostSignal(m), err => this.emit('warn', err));
    try {
      const pc = this.pc = this.makePC();
      const ctrl = pc.createDataChannel('ctrl', { ordered: true });
      const st = pc.createDataChannel('state', { ordered: false, maxRetransmits: 0 });
      this.bindChannels(ctrl, st);
      const offer = await pc.createOffer();
      if (gen !== this.gen || this.pc !== pc) return this.code;
      await pc.setLocalDescription(offer);
      if (gen !== this.gen || this.pc !== pc) return this.code;
      const full = await this.gather(pc);
      if (gen !== this.gen || this.pc !== pc || !full) return this.code;
      this.lastOffer = { type: full.type, sdp: full.sdp };
      if (this.peerId) {
        this.bus?.sendLocal({ t: 'offer', to: this.peerId, sdp: this.lastOffer, offerId: this.offerId });
        for (const cand of this.localIce) this.bus?.sendLocal({ t: 'ice', to: this.peerId, cand });
      } else this.setStatus('waiting', 'Ждём второго игрока');
      this.bus?.publishOffer(this.offerId, this.lastOffer);
      this.retryT = setInterval(() => { if (gen === this.gen && !this.locked && this.status === 'waiting' && this.lastOffer) this.bus?.publishOffer(this.offerId, this.lastOffer); }, 5000);
    } catch (e) { if (gen === this.gen) this.emit('error', e.message || String(e)); }
    return this.code;
  }
  armLockTimeout(ms = 15000) {
    clearTimeout(this.lockT);
    const gen = this.gen;
    this.lockT = setTimeout(() => {
      this.lockT = null;
      if (gen !== this.gen || this.connected || this.relay || this.viaRelay || !this.locked) return;
      if (this.pc && this.pc.signalingState !== 'have-local-offer') return;
      this.locked = false; this.peerId = null; this.iceQ.length = 0;
      this.setStatus('waiting', 'Ждём второго игрока');
    }, ms);
    this.lockT?.unref?.();
  }
  async onHostSignal(m) {
    if (!m || this.role !== 'host') return;
    if (m.t === 'join') {
      if (this.connected || this.relay || this.viaRelay || this.answering || this.pc?.signalingState === 'stable') {
        if (m.from !== this.peerId) this.bus?.sendLocal({ t: 'full', to: m.from });
        return;
      }
      if (this.locked && m.from !== this.peerId) { this.bus?.sendLocal({ t: 'full', to: m.from }); return; }
      this.locked = true; this.peerId = m.from;
      this.armLockTimeout();
      if (this.lastOffer) {
        this.bus?.sendLocal({ t: 'offer', to: this.peerId, sdp: this.lastOffer, offerId: this.offerId });
        for (const cand of this.localIce) this.bus?.sendLocal({ t: 'ice', to: this.peerId, cand });
      }
      this.setStatus('connecting', 'Подключаем напарника…');
    } else if (m.t === 'answer') {
      if (this.relay || this.viaRelay || !validSdp(m.sdp, 'answer')) return;
      if (this.offerId && m.offerId !== this.offerId) return;
      if (this.locked && this.peerId && m.from !== this.peerId) { this.bus?.sendLocal({ t: 'full', to: m.from }); return; }
      const pc = this.pc, gen = this.gen;
      if (this.answering || !pc || pc.signalingState !== 'have-local-offer') return;
      this.answering = true; this.locked = true; this.peerId = m.from;
      clearInterval(this.retryT); this.retryT = null; clearTimeout(this.lockT); this.lockT = null;
      this.bus?.clearOffer?.();
      this.setStatus('connecting', 'Соединяемся с напарником…');
      try {
        await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp.sdp });
        if (gen !== this.gen || this.pc !== pc || this.relay) return;
        this.answering = false;
        await this.flushIce(pc);
        if (gen === this.gen && this.status !== 'connected' && !this.relay) this.armP2pFallback();
      } catch (e) {
        if (gen !== this.gen || this.pc !== pc || this.relay) return;
        this.answering = false; this.locked = false; this.peerId = null; this.iceQ.length = 0;
        if (this.lastOffer) {
          this.setStatus('waiting', 'Ждём второго игрока');
          this.bus?.publishOffer(this.offerId, this.lastOffer);
          this.retryT = setInterval(() => { if (gen === this.gen && !this.locked && this.status === 'waiting' && this.lastOffer) this.bus?.publishOffer(this.offerId, this.lastOffer); }, 5000);
        }
        this.emit('error', 'Не удалось принять ответ напарника');
      }
    } else if (m.t === 'relay_req') {
      if (this.connected) return;
      if (this.offerId && m.offerId !== this.offerId) return;
      // Если гость получил offer через WebTorrent, а его answer потерялся — принимаем его peerId
      if (!this.peerId && !this.locked) { this.locked = true; this.peerId = m.from; }
      if (m.from !== this.peerId) return;
      this.startRelayFallback(m.relays);
    } else if (m.t === 'ice' && m.from === this.peerId && validCand(m.cand)) {
      if (this.pc?.remoteDescription) try { await this.pc.addIceCandidate(m.cand); } catch { /* ignore */ }
      else if (this.iceQ.length < 64) this.iceQ.push(m.cand);
    }
  }
  join(rawCode) {
    const code = normCode(rawCode);
    if (code.length < 4) { this.emit('error', 'Введи код комнаты'); return false; }
    this.close(); const gen = this.gen;
    this.selfId = uid('G'); this.role = 'guest'; this.code = code; this.setStatus('connecting', 'Ищем комнату ' + code + '…');
    this.bus = new SignalBus(code, this.selfId, m => this.onGuestSignal(m), err => this.emit('warn', err));
    let tries = 0;
    const ping = () => {
      if (gen !== this.gen || this.status !== 'connecting' || this.peerId) return;
      if (++tries > 18) { this.disconnect('Комната не отвечает или уже занята (2/2)'); return; }
      this.bus?.sendLocal({ t: 'join' });
      if (tries === 1 || tries % 2 === 1) this.bus?.requestOffer();
    };
    this.joinT = setTimeout(ping, 120);
    this.retryT = setInterval(ping, 1600);
    return true;
  }
  async onGuestSignal(m) {
    if (!m || this.role !== 'guest') return;
    if (m.t === 'full') { this.emit('error', 'В комнате уже катаются два игрока'); this.disconnect('Комната занята (2/2)'); return; }
    if (m.t === 'offer' && !this.peerId) {
      if (!validSdp(m.sdp, 'offer')) return;
      const gen = this.gen;
      this.peerId = m.from; this.offerId = typeof m.offerId === 'string' ? m.offerId : ''; clearInterval(this.retryT); this.retryT = null; clearTimeout(this.joinT); this.joinT = null;
      this.setStatus('connecting', 'Соединяемся с хостом…');
      try {
        const pc = this.pc = this.makePC();
        const got = {};
        pc.ondatachannel = e => {
          if (this.pc !== pc || this.ctrl) return;
          const l = e.channel.label;
          if ((l !== 'ctrl' && l !== 'state') || got[l]) return;
          got[l] = e.channel;
          if (got.ctrl && got.state) this.bindChannels(got.ctrl, got.state);
        };
        await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp.sdp });
        if (gen !== this.gen || this.pc !== pc) return;
        await this.flushIce(pc);
        if (gen !== this.gen || this.pc !== pc) return;
        const ans = await pc.createAnswer();
        if (gen !== this.gen || this.pc !== pc) return;
        await pc.setLocalDescription(ans);
        if (gen !== this.gen || this.pc !== pc) return;
        const full = await this.gather(pc);
        if (gen !== this.gen || this.pc !== pc || !full) return;
        const sdp = { type: full.type, sdp: full.sdp };
        this.ansSent = true;
        this.bus?.sendLocal({ t: 'answer', to: this.peerId, sdp, offerId: this.offerId });
        if (this.offerId) this.bus?.replyAnswer?.(this.peerId, this.offerId, sdp);
        this.armP2pFallback();
      } catch (e) { if (gen === this.gen) { this.emit('error', 'Ошибка подключения к хосту'); this.disconnect('Ошибка подключения'); } }
    } else if (m.t === 'relay_go') {
      if (this.connected || m.from !== this.peerId) return;
      if (this.offerId && m.offerId !== this.offerId) return;
      if (!MQTT_RELAYS.includes(m.url) || typeof m.sid !== 'string' || !/^[A-Z0-9]{6,16}$/.test(m.sid)) return;
      if (this.relay && this.relayUrl === m.url && this.relaySid === m.sid) return;
      clearTimeout(this.p2pT); this.p2pT = null;
      clearInterval(this.relayRetryT); this.relayRetryT = null;
      this.relayUrl = m.url; this.relaySid = m.sid;
      this.setStatus('connecting', 'Подключаемся через ретранслятор…');
      this.openRelay(m.url, m.sid);
    } else if (m.t === 'ice' && m.from === this.peerId && validCand(m.cand)) {
      if (this.pc?.remoteDescription) try { await this.pc.addIceCandidate(m.cand); } catch { /* ignore */ }
      else if (this.iceQ.length < 64) this.iceQ.push(m.cand);
    }
  }

  /* ── Запасной ручной обмен кодом (0 серверов) ── */
  async createManualOffer() {
    this.close(); const gen = this.gen;
    this.role = 'host'; this.locked = true; this.setStatus('waiting', 'Создаём код приглашения…');
    const pc = this.pc = this.makePC();
    const ctrl = pc.createDataChannel('ctrl', { ordered: true });
    const st = pc.createDataChannel('state', { ordered: false, maxRetransmits: 0 });
    this.bindChannels(ctrl, st);
    const offer = await pc.createOffer();
    if (gen !== this.gen || this.pc !== pc) return '';
    await pc.setLocalDescription(offer);
    if (gen !== this.gen || this.pc !== pc) return '';
    const full = await this.gather(pc);
    if (gen !== this.gen || this.pc !== pc || !full) return '';
    this.setStatus('waiting', 'Передай код другу и вставь его ответ');
    return encodeSignal({ type: full.type, sdp: full.sdp });
  }
  async acceptManualOffer(codeStr) {
    const sdp = decodeSignal(codeStr);
    if (sdp.type !== 'offer') throw new Error('Нужен код приглашения от хоста');
    this.close(); const gen = this.gen;
    this.role = 'guest'; this.setStatus('connecting', 'Готовим ответный код…');
    const pc = this.pc = this.makePC();
    const got = {};
    pc.ondatachannel = e => {
      if (this.pc !== pc || this.ctrl) return;
      const l = e.channel.label;
      if ((l !== 'ctrl' && l !== 'state') || got[l]) return;
      got[l] = e.channel;
      if (got.ctrl && got.state) this.bindChannels(got.ctrl, got.state);
    };
    await pc.setRemoteDescription(sdp);
    if (gen !== this.gen || this.pc !== pc) return '';
    const ans = await pc.createAnswer();
    if (gen !== this.gen || this.pc !== pc) return '';
    await pc.setLocalDescription(ans);
    if (gen !== this.gen || this.pc !== pc) return '';
    const full = await this.gather(pc);
    if (gen !== this.gen || this.pc !== pc || !full) return '';
    this.setStatus('connecting', 'Отправь ответный код хосту');
    return encodeSignal({ type: full.type, sdp: full.sdp });
  }
  async finishManualAnswer(codeStr) {
    const sdp = decodeSignal(codeStr);
    const pc = this.pc, gen = this.gen;
    if (sdp.type !== 'answer' || !pc) throw new Error('Нужен ответный код от гостя');
    await pc.setRemoteDescription(sdp);
    if (gen !== this.gen || this.pc !== pc) return;
    this.setStatus('connecting', 'Соединяемся…');
  }

  /* ── Передача данных в гонке ── */
  sendCtrl(obj) {
    if (this.viaRelay) return !!this.relay?.sendCtrl(JSON.stringify(obj));
    if (this.ctrl?.readyState !== 'open') return false;
    try { this.ctrl.send(JSON.stringify(obj)); return true; } catch { return false; }
  }
  sendState(now, st) {
    const minDt = this.viaRelay ? (this.relay?.stateInterval || 55) : 38;
    if (now - this.sendAt < minDt) return false;
    if (this.viaRelay) {
      if (!this.relay?.ready) return false;
      this.sendAt = now;
      packState(this.tx, st, ++this.seq);
      return this.relay.sendStateBytes(this.txBytes);
    }
    if (this.stateCh?.readyState !== 'open') return false;
    this.sendAt = now;
    packState(this.tx, st, ++this.seq);
    try { this.stateCh.send(this.tx.buffer); return true; } catch { return false; }
  }
  disconnect(reason) {
    const was = this.status !== 'idle';
    this.close();
    if (was) this.emit('leave', reason || 'Отключено');
  }
  close() {
    this.gen++;
    clearInterval(this.pingT); clearInterval(this.retryT); clearTimeout(this.joinT); clearTimeout(this.lockT);
    clearTimeout(this.p2pT); clearInterval(this.relayRetryT); clearTimeout(this.relayWatchT);
    this.bus?.close();
    if (this.relay) { if (this.viaRelay && this.relay.ready) this.relay.sendBye(); this.relay.close(); this.relay = null; }
    this.closePC();
    this.resetVars();
  }
}

ND.net = { NetRoom, RemoteCar, SignalBus, MqttDataLink, MQTT_RELAYS, WT_TRACKERS, mqttCodec: { connect: mqttConnect, sub: mqttSub, pub: mqttPub, pubBin: mqttPubBin, decode: mqttDecode }, packState, unpackState, encodeSignal, decodeSignal, randCode, normCode, roomHash };
})();
