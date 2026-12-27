'use strict';
// Окно сетевого заезда вдвоём: создание комнаты, вход по коду/ссылке, ручной обмен кодом и лобби 2/2.
(() => {
const ND = globalThis.ND, doc = () => globalThis.document;
const TRACKS = [
  { id: 'winter', label: 'Зимняя дорога', sub: 'лес, посёлок, озеро' },
  { id: 'sprint', label: 'Спринт 3,2 км', sub: 'город, финиш по времени' },
  { id: 'endless', label: 'Бесконечная ночь', sub: 'город без финиша' },
  { id: 'rally:dusk', label: 'СУ1 Сумерки', sub: 'ралли, 2,5 км' },
  { id: 'rally:cedar', label: 'СУ2 Кедровый перевал', sub: 'ралли, 3,2 км' },
  { id: 'rally:ice', label: 'СУ3 Чёрный лёд', sub: 'ралли, 3,0 км' },
  { id: 'rally:storm', label: 'СУ4 Метель', sub: 'ралли, 3,4 км' }
];
const TIMES = [['evening', 'Вечер'], ['night', 'Ночь'], ['storm', 'Метель']];
const TRACK_IDS = new Set(TRACKS.map(t => t.id)), TIME_IDS = new Set(TIMES.map(([id]) => id));
const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const hasCar = id => typeof id === 'string' && !!ND.CARS && Object.hasOwn(ND.CARS, id);
const hasPaint = id => typeof id === 'string' && !!ND.PAINTS?.some(q => q.id === id);
const KNOWN_ERR = new Set(['Неверный формат кода', 'Код слишком длинный', 'Код повреждён', 'Нужен код приглашения от хоста', 'Нужен ответный код от гостя', 'Браузер не поддерживает WebRTC']);
const safeErr = err => (err && KNOWN_ERR.has(err.message)) ? err.message : 'Не удалось применить код. Проверь, что он скопирован целиком';

let lastMsg = '';
function legacyCopy(text) {
  const prev = doc().activeElement, f = Object.assign(doc().createElement('textarea'), { value: text });
  f.setAttribute('readonly', ''); f.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  doc().body.append(f); f.select();
  try { return doc().execCommand('copy'); } finally { f.remove(); prev?.focus?.({ preventScroll: true }); }
}
async function copyText(btn, text) {
  if (!text) return;
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch { ok = legacyCopy(text); }
  const tip = btn.nextElementSibling;
  clearTimeout(btn._t); btn.removeAttribute('data-copied'); btn.removeAttribute('data-failed');
  let msg = ok ? 'Скопировано' : 'Не удалось скопировать';
  if (msg === lastMsg) msg += '\u00A0';
  lastMsg = msg;
  if (tip) { tip.textContent = ''; void btn.offsetWidth; requestAnimationFrame(() => tip.textContent = msg); }
  btn.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  btn._t = setTimeout(() => { btn.removeAttribute('data-copied'); btn.removeAttribute('data-failed'); if (tip) tip.textContent = ''; }, 2000);
}

function MpPanel(dlg, room, { getSelf, onConfig, onStart, onClose }) {
  let cfg = { track: 'winter', time: 'evening', contact: true };
  let peerInfo = { car: 'bmw', paint: 'blue', ready: false };
  let myReady = false, statusNote = 'Комната на два игрока', warnNote = '', manualOffer = '', manualAnswer = '', lastView = '', lastJoinCode = '';

  const carLabel = (id, paint) => {
    const c = hasCar(id) ? ND.CARS[id] : ND.CARS.bmw, p = ND.PAINTS?.find(q => q.id === paint);
    return `${c.name} · ${c.drive}${p ? ', ' + p.name.toLowerCase() : ''}`;
  };
  const roomUrl = code => {
    try { const u = new URL(location.href); u.searchParams.set('room', code); u.hash = ''; return u.toString(); } catch { return '?room=' + code; }
  };
  const viewKey = () => `${room.connected ? 1 : 0}|${room.role || ''}|${room.code || ''}`;

  function patchMeta() {
    if (!dlg.open) return;
    const conn = room.connected, st = room.status;
    const dot = dlg.querySelector('[data-mp-el=dot]');
    if (dot) dot.className = conn ? 'mp-dot on' : st === 'waiting' || st === 'connecting' ? 'mp-dot wait' : 'mp-dot';
    const sEl = dlg.querySelector('[data-mp-el=status]');
    if (sEl) sEl.textContent = statusNote;
    const pEl = dlg.querySelector('[data-mp-el=ping]');
    if (pEl) { const pt = conn && room.rtt ? `${room.rtt} мс` : ''; pEl.textContent = pt; pEl.hidden = !pt; }
    const wEl = dlg.querySelector('[data-mp-el=warn]');
    if (wEl) { wEl.textContent = warnNote; wEl.hidden = !warnNote; }
  }

  function render() {
    lastView = viewKey();
    const self = getSelf(), st = room.status, conn = room.connected, host = room.role === 'host';
    const trackObj = TRACKS.find(t => t.id === cfg.track) || TRACKS[0];
    const pingText = conn && room.rtt ? `${room.rtt} мс` : '';
    const dotCls = conn ? 'mp-dot on' : st === 'waiting' || st === 'connecting' ? 'mp-dot wait' : 'mp-dot';

    const header = `<header class="mp-head"><div><h1 id="mpTitle">Заезд вдвоём</h1><p class="mp-sub"><i class="${dotCls}" data-mp-el="dot" aria-hidden="true"></i><span data-mp-el="status">${esc(statusNote)}</span><span class="mp-ping" data-mp-el="ping"${pingText ? '' : ' hidden'}>${esc(pingText)}</span></p></div><button type="button" class="mp-btn" data-mp="close">Закрыть</button></header>`;
    const warn = `<p class="mp-warn" data-mp-el="warn" role="status"${warnNote ? '' : ' hidden'}>${esc(warnNote)}</p>`;

    let body = '';
    if (!conn) {
      const safeCode = esc(room.code);
      const canShare = /^https?:$/.test(globalThis.location?.protocol) && !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
      const codeBlock = room.role === 'host' && room.code
        ? `<div class="mp-codebox"><span class="mp-code" id="mpCode">${safeCode}</span>${canShare ? `<span class="mp-copy"><button type="button" class="mp-btn mp-main" data-mp="copy-link">Скопировать ссылку</button><span class="mp-tip" role="status"></span></span>` : ''}<span class="mp-copy"><button type="button" class="mp-btn" data-mp="copy-code">Скопировать код</button><span class="mp-tip" role="status"></span></span></div>`
        : `<button type="button" class="mp-btn mp-main" data-mp="host">Создать комнату</button>`;
      body = `
        <div class="mp-grid">
          <section class="mp-card">
            <h2>Создать заезд</h2>
            <p>Отправь другу ${canShare ? 'ссылку или ' : ''}код комнаты. Места хватит на двоих.</p>
            ${codeBlock}
          </section>
          <section class="mp-card">
            <h2>Войти по коду</h2>
            <p>Введи код из шести букв и цифр.</p>
            <div class="mp-row">
              <input id="mpJoinInput" class="mp-in" type="text" maxlength="8" autocomplete="off" spellcheck="false" placeholder="Например K7M4P9" aria-label="Код комнаты" value="${esc(room.role === 'guest' && room.code ? room.code : lastJoinCode)}">
              <button type="button" class="mp-btn mp-main" data-mp="join">Войти</button>
            </div>
          </section>
        </div>
        ${warn}
        <details class="mp-manual"${manualOffer || manualAnswer ? ' open' : ''}>
          <summary>Ручной обмен кодами без сервера комнат</summary>
          <div class="mp-grid">
            <div class="mp-card">
              <h3>Я создаю</h3>
              <button type="button" class="mp-btn" data-mp="m-offer">Сделать код приглашения</button>
              ${manualOffer ? `<textarea id="mpOfferOut" class="mp-ta" readonly aria-label="Код приглашения">${esc(manualOffer)}</textarea><span class="mp-copy"><button type="button" class="mp-btn" data-mp="copy-offer">Скопировать приглашение</button><span class="mp-tip" role="status"></span></span>` : ''}
              <textarea id="mpAnsIn" class="mp-ta" placeholder="Вставь ответный код друга" aria-label="Ответный код друга"></textarea>
              <button type="button" class="mp-btn mp-main" data-mp="m-finish">Подключить ответ</button>
            </div>
            <div class="mp-card">
              <h3>Я подключаюсь</h3>
              <textarea id="mpOfferIn" class="mp-ta" placeholder="Вставь код приглашения от друга" aria-label="Код приглашения"></textarea>
              <button type="button" class="mp-btn mp-main" data-mp="m-accept">Создать ответный код</button>
              ${manualAnswer ? `<textarea id="mpAnsOut" class="mp-ta" readonly aria-label="Ответный код">${esc(manualAnswer)}</textarea><span class="mp-copy"><button type="button" class="mp-btn" data-mp="copy-ans">Скопировать ответ</button><span class="mp-tip" role="status"></span></span>` : ''}
            </div>
          </div>
        </details>`;
    } else {
      const tracks = TRACKS.map(t => `<button type="button" class="mp-chip" data-mp="track" data-v="${t.id}" aria-pressed="${cfg.track === t.id}"${host ? '' : ' disabled'}><b>${t.label}</b><small>${t.sub}</small></button>`).join('');
      const times = cfg.track === 'winter' ? `<div class="mp-row">${TIMES.map(([id, lab]) => `<button type="button" class="mp-btn" data-mp="time" data-v="${id}" aria-pressed="${cfg.time === id}"${host ? '' : ' disabled'}>${lab}</button>`).join('')}</div>` : '';
      const mySw = ND.paintOf(self.car, self.paint), peerSw = ND.paintOf(peerInfo.car, peerInfo.paint);
      const rgb = c => `rgb(${c.map(v => Math.round(v * 255)).join(',')})`;
      const contactOn = !!cfg.contact;
      body = `
        <div class="mp-slots">
          <div class="mp-slot">
            <span class="mp-role">Ты · ${host ? 'хост, старт слева' : 'гость, старт справа'}</span>
            <strong><i class="mp-sw" style="background:${rgb(mySw)}"></i>${esc(carLabel(self.car, self.paint))}</strong>
            <span class="mp-state">${host ? 'Управляет стартом' : myReady ? 'Готов к старту' : 'Не готов'}</span>
          </div>
          <div class="mp-slot">
            <span class="mp-role">Напарник · ${host ? 'гость, старт справа' : 'хост, старт слева'}</span>
            <strong><i class="mp-sw" style="background:${rgb(peerSw)}"></i>${esc(carLabel(peerInfo.car, peerInfo.paint))}</strong>
            <span class="mp-state">${host ? (peerInfo.ready ? 'Готов к старту' : 'Настраивает машину') : 'Выбирает трассу'}</span>
          </div>
        </div>
        ${warn}
        <section class="mp-card">
          <div class="mp-row mp-between">
            <h2>Трасса: ${esc(trackObj.label)}</h2>
            <button type="button" class="mp-btn" data-mp="contact" aria-pressed="${contactOn}"${host ? '' : ' disabled'}>Контакт: ${contactOn ? 'мягкий' : 'выкл'}</button>
          </div>
          <div class="mp-tracks">${tracks}</div>
          ${times}
        </section>
        <div class="mp-acts">
          ${host
            ? `<button type="button" class="mp-btn mp-main" data-mp="start"${peerInfo.ready ? '' : ' disabled'}>Старт заезда</button>`
            : `<button type="button" class="mp-btn mp-main" data-mp="ready" aria-pressed="${myReady}">${myReady ? 'Готов' : 'Подтвердить готовность'}</button>`}
          <button type="button" class="mp-btn" data-mp="leave">Выйти из комнаты</button>
        </div>`;
    }
    dlg.innerHTML = `<div class="mp-wrap">${header}${body}</div>`;
  }

  dlg.addEventListener('click', async e => {
    const b = e.target.closest?.('[data-mp]'); if (!b) return;
    const act = b.dataset.mp;
    if (act === 'close') return close();
    if (act === 'host') { warnNote = ''; room.host().then(() => { if (dlg.open) render(); }); render(); return; }
    if (act === 'join') { warnNote = ''; const v = dlg.querySelector('#mpJoinInput')?.value || ''; lastJoinCode = ND.net.normCode(v); if (room.join(v)) render(); return; }
    if (act === 'copy-link') return copyText(b, roomUrl(room.code));
    if (act === 'copy-code') return copyText(b, room.code);
    if (act === 'copy-offer') return copyText(b, manualOffer);
    if (act === 'copy-ans') return copyText(b, manualAnswer);
    if (act === 'm-offer') { try { warnNote = ''; const out = await room.createManualOffer(); if (out) { manualOffer = out; render(); } } catch (err) { warnNote = safeErr(err); patchMeta(); } return; }
    if (act === 'm-accept') { try { warnNote = ''; const v = dlg.querySelector('#mpOfferIn')?.value || ''; const out = await room.acceptManualOffer(v); if (out) { manualAnswer = out; render(); } } catch (err) { warnNote = safeErr(err); patchMeta(); } return; }
    if (act === 'm-finish') { try { warnNote = ''; const v = dlg.querySelector('#mpAnsIn')?.value || ''; await room.finishManualAnswer(v); patchMeta(); } catch (err) { warnNote = safeErr(err); patchMeta(); } return; }
    if (act === 'track' && room.role === 'host' && TRACK_IDS.has(b.dataset.v)) { cfg = { ...cfg, track: b.dataset.v }; onConfig?.(cfg); render(); return; }
    if (act === 'time' && room.role === 'host' && TIME_IDS.has(b.dataset.v)) { cfg = { ...cfg, time: b.dataset.v }; onConfig?.(cfg); render(); return; }
    if (act === 'contact' && room.role === 'host') { cfg = { ...cfg, contact: !cfg.contact }; onConfig?.(cfg); render(); return; }
    if (act === 'ready' && room.role === 'guest') { myReady = !myReady; const s = getSelf(); room.sendCtrl({ t: 'hello', car: s.car, paint: s.paint, ready: myReady }); render(); return; }
    if (act === 'start' && room.role === 'host' && room.connected && peerInfo.ready) { onStart?.(cfg); return; }
    if (act === 'leave') { room.disconnect('Вышел из комнаты'); myReady = false; manualOffer = manualAnswer = ''; warnNote = ''; render(); }
  });

  dlg.addEventListener('keydown', e => {
    const field = !!e.target?.matches?.('input, textarea');
    if (e.code === 'Enter' && e.target?.id === 'mpJoinInput') { e.preventDefault(); dlg.querySelector('[data-mp=join]')?.click(); }
    if (!field && ['KeyM', 'KeyF'].includes(e.code)) return;
    e.stopPropagation();
  });
  dlg.addEventListener('close', () => { dlg.returnValue = ''; onClose?.(); });

  function open(prefillCode) {
    if (prefillCode) {
      warnNote = '';
      lastJoinCode = ND.net.normCode(prefillCode);
      room.join(lastJoinCode);
      render();
      if (!dlg.open) dlg.showModal();
    } else {
      render();
      if (!dlg.open) dlg.showModal();
      (dlg.querySelector('.mp-main') || dlg.querySelector('[data-mp=close]'))?.focus({ preventScroll: true });
    }
  }
  function close() { if (dlg.open) dlg.close(); }

  return {
    get isOpen() { return !!dlg.open; },
    get config() { return cfg; },
    get peerInfo() { return peerInfo; },
    open, close,
    get ready() { return myReady; },
    resetReady() { myReady = false; peerInfo.ready = false; if (dlg.open && room.connected) render(); },
    setStatus(note) { statusNote = note || statusNote; if (!dlg.open) return; if (viewKey() !== lastView) render(); else patchMeta(); },
    setWarn(msg) { warnNote = msg || ''; patchMeta(); },
    setRtt() { patchMeta(); },
    setConfig(c) {
      if (!c || typeof c !== 'object') return;
      cfg = { track: TRACK_IDS.has(c.track) ? c.track : cfg.track, time: TIME_IDS.has(c.time) ? c.time : cfg.time, contact: typeof c.contact === 'boolean' ? c.contact : cfg.contact };
      if (dlg.open) render();
    },
    setPeer(p) {
      if (!p || typeof p !== 'object') return;
      const car = hasCar(p.car) ? p.car : peerInfo.car, paint = hasPaint(p.paint) ? p.paint : (ND.CARS?.[car]?.paint || peerInfo.paint);
      peerInfo = { car, paint, ready: !!p.ready };
      if (dlg.open) render();
    },
    sync() { if (dlg.open) render(); }
  };
}

ND.MpPanel = MpPanel;
ND.MP_TRACKS = TRACKS;
})();
