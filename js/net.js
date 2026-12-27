'use strict';
// Сетевой заезд на двоих: WebRTC P2P без своего сервера (WebTorrent WSS сигналинг по коду + локальный BroadcastChannel + ручной обмен кодом) и сглаживание машины напарника.
(() => {
const ND = globalThis.ND, { clamp, lerp } = ND;
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', PREFIX = 'ND1:', TRACKER = 'wss://tracker.openwebtorrent.com';
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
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
function packState(buf, st) {
  const a = buf instanceof Float32Array ? buf : new Float32Array(12);
  const skid = Math.min(15, Math.max(0, Math.round((st.skid || 0) * 15)));
  const flags = (st.brake ? 1 : 0) | (st.high ? 2 : 0) | (st.rev ? 4 : 0) | (st.hazard ? 8 : 0) | (st.wrecked ? 16 : 0) | (st.air ? 32 : 0) | (skid << 6);
  a[0] = st.seq || 0; a[1] = st.t || 0; a[2] = st.x || 0; a[3] = st.y || 0; a[4] = st.z || 0;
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
    this.hist = []; this.seq = -1; this.lastAt = 0; this.car = 'bmw'; this.paint = 'blue'; this.col = ND.paintOf ? ND.paintOf('bmw', 'blue') : [.10, .28, .64];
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
    const target = now - 75;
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

/* ── Сигналинг по коду комнаты: WebTorrent WSS (интернет) + BroadcastChannel (две вкладки на одном ПК) ── */
class SignalBus {
  constructor(code, selfId, onMsg, onWarn) {
    this.code = code; this.hash = roomHash(code); this.selfId = selfId; this.onMsg = onMsg; this.onWarn = onWarn;
    this.seen = new Set(); this.closed = false; this.ws = null; this.wsReady = false; this.wsFailed = false; this.queue = [];
    if (typeof BroadcastChannel === 'function') {
      try {
        this.bc = new BroadcastChannel('nd3d-r2-' + code);
        this.bc.onmessage = e => this.handle(e.data);
      } catch { this.bc = null; }
    }
    if (typeof WebSocket === 'function') {
      try {
        const ws = this.ws = new WebSocket(TRACKER);
        const warnWs = () => {
          if (this.closed || this.wsFailed) return;
          this.wsReady = false; this.wsFailed = true;
          this.onWarn?.('Сервер комнат не отвечает: на одном ПК вход сработает сам, через интернет используй ручной обмен кодом');
        };
        ws.onopen = () => {
          if (this.closed) return ws.close();
          this.wsReady = true;
          for (const q of this.queue.splice(0)) try { ws.send(q); } catch { /* ignore */ }
        };
        ws.onmessage = e => {
          if (this.closed) return;
          try {
            const d = JSON.parse(e.data);
            if (!d || typeof d !== 'object' || d.info_hash !== this.hash) return;
            if (typeof d.peer_id !== 'string' || d.peer_id.length > 40 || d.peer_id === this.selfId) return;
            const oid = typeof d.offer_id === 'string' && d.offer_id.length <= 40 ? d.offer_id : '';
            if (validSdp(d.offer, 'offer')) this.onMsg?.({ t: 'offer', from: d.peer_id, sdp: { type: 'offer', sdp: d.offer.sdp }, offerId: oid, via: 'ws' });
            else if (validSdp(d.answer, 'answer')) this.onMsg?.({ t: 'answer', from: d.peer_id, sdp: { type: 'answer', sdp: d.answer.sdp }, offerId: oid, via: 'ws' });
          } catch { /* посторонний пакет */ }
        };
        ws.onerror = warnWs;
        ws.onclose = warnWs;
      } catch { this.ws = null; }
    }
  }
  handle(m) {
    if (this.closed || !m || typeof m !== 'object' || typeof m.t !== 'string') return;
    if (typeof m.from !== 'string' || m.from.length > 40 || m.from === this.selfId) return;
    if (typeof m.mid !== 'string' || m.mid.length > 40 || this.seen.has(m.mid)) return;
    if (m.to && m.to !== this.selfId) return;
    this.seen.add(m.mid);
    if (this.seen.size > 120) this.seen.clear();
    this.onMsg?.(m);
  }
  sendLocal(payload) {
    if (this.closed || !this.bc) return;
    try { this.bc.postMessage({ ...payload, from: this.selfId, mid: uid('M') }); } catch { /* ignore */ }
  }
  sendWS(obj) {
    if (this.closed || !this.ws) return;
    const raw = JSON.stringify({ action: 'announce', info_hash: this.hash, peer_id: this.selfId, ...obj });
    if (this.wsReady && this.ws.readyState === 1) try { this.ws.send(raw); } catch { /* ignore */ }
    else if (this.queue.length < 6) this.queue.push(raw);
  }
  publishOffer(offerId, sdp) { this.sendWS({ numwant: 2, offers: [{ offer_id: offerId, offer: sdp }] }); }
  requestOffer() { this.sendWS({ numwant: 2 }); }
  replyAnswer(toPeerId, offerId, sdp) { this.sendWS({ to_peer_id: toPeerId, offer_id: offerId, answer: sdp }); }
  close() {
    this.closed = true; this.wsReady = false; this.queue.length = 0;
    if (this.ws) { this.ws.onopen = this.ws.onmessage = this.ws.onerror = this.ws.onclose = null; try { this.ws.close(); } catch { /* ignore */ } }
    if (this.bc) { this.bc.onmessage = null; try { this.bc.close(); } catch { /* ignore */ } }
    this.ws = this.bc = null;
  }
}

/* ── Комната строго на 2 игроков (хост + 1 гость) ── */
class NetRoom {
  constructor(hooks = {}) {
    this.hooks = hooks; this.selfId = uid('H'); this.peer = new RemoteCar(); this.tx = new Float32Array(12); this.gen = 0;
    this.resetVars();
  }
  resetVars() {
    this.role = null; this.code = ''; this.status = 'idle'; this.peerId = null; this.locked = false; this.offerId = '';
    this.pc = null; this.ctrl = null; this.stateCh = null; this.bus = null; this.seq = 0; this.rtt = 0;
    this.pingT = null; this.retryT = null; this.joinT = null; this.sendAt = 0; this.lastOffer = null; this.iceQ = []; this.localIce = [];
    this.peer.reset();
  }
  get connected() { return this.status === 'connected' && this.ctrl?.readyState === 'open'; }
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
      this.localIce.push(cand);
      if (this.peerId) this.bus?.sendLocal({ t: 'ice', to: this.peerId, cand });
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      const s = pc.connectionState;
      if (s === 'connected') this.onOpen();
      else if (s === 'failed') { this.emit('error', 'Не удалось пробить NAT (P2P). Попробуйте другую сеть или ручной обмен кодом'); this.disconnect('Связь не установилась'); }
      else if (s === 'disconnected' || s === 'closed') { if (this.status === 'connected') this.disconnect('Напарник отключился'); }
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
  bindChannels(ctrl, stateCh) {
    this.ctrl = ctrl; this.stateCh = stateCh;
    stateCh.binaryType = 'arraybuffer';
    ctrl.onopen = () => { if (this.ctrl === ctrl) this.onOpen(); };
    stateCh.onopen = () => { if (this.stateCh === stateCh) this.onOpen(); };
    ctrl.onclose = () => { if (this.ctrl === ctrl && this.status === 'connected') this.disconnect('Напарник вышел из комнаты'); };
    ctrl.onmessage = e => {
      if (this.ctrl !== ctrl) return;
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
      if (m.t === 'ping') { if (typeof m.ts === 'number' && Number.isFinite(m.ts)) this.sendCtrl({ t: 'pong', ts: m.ts }); return; }
      if (m.t === 'pong') { if (typeof m.ts === 'number' && Number.isFinite(m.ts)) { this.rtt = clamp(Math.round(performance.now() - m.ts), 1, 9999); this.emit('rtt', this.rtt); } return; }
      if (m.t === 'hello') this.peer.setProfile(m.car, m.paint);
      this.emit('msg', m);
    };
    stateCh.onmessage = e => {
      if (this.stateCh !== stateCh) return;
      const pkt = unpackState(e.data);
      if (pkt) this.peer.push(pkt, performance.now());
    };
    if (ctrl.readyState === 'open') this.onOpen();
  }
  onOpen() {
    if (this.ctrl?.readyState !== 'open' || this.status === 'connected') return;
    clearInterval(this.retryT); this.retryT = null;
    clearTimeout(this.joinT); this.joinT = null;
    this.bus?.close(); this.bus = null;
    this.setStatus('connected', 'Напарник подключён');
    clearInterval(this.pingT);
    this.pingT = setInterval(() => { if (this.connected) this.sendCtrl({ t: 'ping', ts: performance.now() }); }, 2000);
    this.emit('open', { role: this.role, code: this.code });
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
      this.retryT = setInterval(() => { if (gen === this.gen && !this.locked && this.status === 'waiting' && this.lastOffer) this.bus?.publishOffer(this.offerId, this.lastOffer); }, 4000);
    } catch (e) { if (gen === this.gen) this.emit('error', e.message || String(e)); }
    return this.code;
  }
  async onHostSignal(m) {
    if (!m || this.role !== 'host') return;
    if (m.t === 'join') {
      if (this.locked && m.from !== this.peerId) { this.bus?.sendLocal({ t: 'full', to: m.from }); return; }
      this.locked = true; this.peerId = m.from;
      if (this.lastOffer) {
        this.bus?.sendLocal({ t: 'offer', to: this.peerId, sdp: this.lastOffer, offerId: this.offerId });
        for (const cand of this.localIce) this.bus?.sendLocal({ t: 'ice', to: this.peerId, cand });
      }
      this.setStatus('connecting', 'Подключаем напарника…');
    } else if (m.t === 'answer') {
      if (!validSdp(m.sdp, 'answer')) return;
      if (m.offerId && m.offerId !== this.offerId) return;
      if (this.locked && this.peerId && m.from !== this.peerId) { this.bus?.sendLocal({ t: 'full', to: m.from }); return; }
      const pc = this.pc, gen = this.gen;
      if (!pc || pc.signalingState !== 'have-local-offer') return;
      const prevLocked = this.locked, prevPeer = this.peerId;
      this.locked = true; this.peerId = m.from; clearInterval(this.retryT); this.retryT = null;
      this.setStatus('connecting', 'Соединяемся с напарником…');
      try {
        await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp.sdp });
        if (gen !== this.gen || this.pc !== pc) return;
        await this.flushIce(pc);
      } catch (e) {
        if (gen !== this.gen || this.pc !== pc) return;
        this.locked = prevLocked; this.peerId = prevPeer;
        if (!this.locked && this.lastOffer) {
          this.setStatus('waiting', 'Ждём второго игрока');
          this.retryT = setInterval(() => { if (gen === this.gen && !this.locked && this.status === 'waiting' && this.lastOffer) this.bus?.publishOffer(this.offerId, this.lastOffer); }, 4000);
        }
        this.emit('error', 'Не удалось принять ответ напарника');
      }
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
      if (++tries > 12) { this.disconnect('Комната не отвечает или уже занята (2/2)'); return; }
      this.bus?.sendLocal({ t: 'join' });
      if (tries === 1 || tries % 3 === 0) this.bus?.requestOffer();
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
        this.bus?.sendLocal({ t: 'answer', to: this.peerId, sdp, offerId: this.offerId });
        if (m.via === 'ws') this.bus?.replyAnswer(this.peerId, this.offerId, sdp);
      } catch (e) { if (gen === this.gen) { this.emit('error', 'Ошибка подключения к хосту'); this.disconnect('Ошибка подключения'); } }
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
    if (this.ctrl?.readyState !== 'open') return false;
    try { this.ctrl.send(JSON.stringify(obj)); return true; } catch { return false; }
  }
  sendState(now, st) {
    if (this.stateCh?.readyState !== 'open' || now - this.sendAt < 38) return false;
    this.sendAt = now;
    packState(this.tx, { ...st, seq: ++this.seq });
    try { this.stateCh.send(this.tx.buffer); return true; } catch { return false; }
  }
  disconnect(reason) {
    const was = this.status !== 'idle';
    this.close();
    if (was) this.emit('leave', reason || 'Отключено');
  }
  close() {
    this.gen++;
    clearInterval(this.pingT); clearInterval(this.retryT); clearTimeout(this.joinT);
    this.bus?.close();
    if (this.ctrl) { this.ctrl.onopen = this.ctrl.onclose = this.ctrl.onmessage = null; try { this.ctrl.close(); } catch { /* ignore */ } }
    if (this.stateCh) { this.stateCh.onopen = this.stateCh.onclose = this.stateCh.onmessage = null; try { this.stateCh.close(); } catch { /* ignore */ } }
    if (this.pc) { this.pc.onicecandidate = this.pc.onconnectionstatechange = this.pc.ondatachannel = null; try { this.pc.close(); } catch { /* ignore */ } }
    this.resetVars();
  }
}

ND.net = { NetRoom, RemoteCar, packState, unpackState, encodeSignal, decodeSignal, randCode, normCode, roomHash };
})();
