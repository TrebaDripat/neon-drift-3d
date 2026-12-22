'use strict';
// Окно «Музыка»: список треков, проигрывание и звук салона. Здесь только интерфейс, все решения принимает ND.Radio.
// Названия приходят из чужих файлов, поэтому попадают на страницу только как текст, без разметки.
(() => {
const ND = globalThis.ND, SVG = 'http://www.w3.org/2000/svg';
const el = (tag, o = {}, ...kids) => { const e = document.createElement(tag); for (const k in o) { const v = o[k]; if (v === undefined || v === false) continue; if (k.startsWith('on')) e[k] = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : v); } e.append(...kids); return e; };
const ICON = { prev: 'M4 3h2v10H4zM14 3v10L7 8z', next: 'M12 3h-2v10h2zM2 3v10l7-5z', play: 'M4.5 2.5v11L13 8z', pause: 'M4 3h3v10H4zM9 3h3v10H9z' }, LINE = { grip: 'M3 5h10M3 8h10M3 11h10', x: 'M4 4l8 8M12 4l-8 8' };
const icon = n => { const s = document.createElementNS(SVG, 'svg'), p = document.createElementNS(SVG, 'path'); s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICON[n] || LINE[n]); if (LINE[n]) p.setAttribute('class', 'r-stroke'); s.append(p); return s; };
const clock = s => { if (!Number.isFinite(s) || s < 0) s = 0; s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, q = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${q}` : `${m}:${q}`; };
const many = (n, a, b, c) => n + ' ' + (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14) ? b : c), signed = v => v ? (v > 0 ? '+' : '−') + String(Math.abs(v)).replace('.', ',') : '0', short = s => s.length > 34 ? s.slice(0, 32) + '…' : s;
const HZ = [['80', '80 герц, низкий бас'], ['250', '250 герц, верхний бас'], ['1к', '1 килогерц, голос'], ['3,15к', '3 килогерца, чёткость'], ['10к', '10 килогерц, верха']], ACCEPT = 'audio/*,.mp3,.m4a,.m4b,.aac,.ogg,.oga,.opus,.flac,.wav,.webm,.mp4';

// Папки раскрываем сами. Всё нужное снимаем сразу: после первой паузы браузер очистит список. Если игра открыта двойным кликом,
// обычные файлы из папки Chrome таким путём не отдаёт, тогда пробуем второй способ, а если и он закрыт, говорим про кнопку
async function gather(dt) {
  const plain = [...dt.files || []], I = [...dt.items || []].filter(i => i.kind === 'file').map(i => ({ f: i.getAsFile?.(), e: i.webkitGetAsEntry?.(), h: i.getAsFileSystemHandle?.()?.catch(() => null) })), out = []; if (!I.some(q => q.e?.isDirectory)) return plain;
  const ask = (o, m) => new Promise((ok, no) => o[m](ok, no)), put = (f, path) => { try { f.path = path; } catch { /* порядок возьмём по имени */ } out.push(f); };
  const walk = async e => { if (e.isFile) return put(await ask(e, 'file'), e.fullPath); const r = e.createReader(); for (let a; (a = await ask(r, 'readEntries')).length;) for (const z of a) await walk(z); }, dig = async (h, path) => { if (h.kind === 'file') return put(await h.getFile(), path + h.name); for await (const z of h.values()) await dig(z, path + h.name + '/'); };
  for (const q of I) { if (!q.e?.isDirectory) { if (q.f) out.push(q.f); continue; } const n = out.length; try { await walk(q.e); } catch { out.length = n; try { await dig(await q.h, '/'); } catch { out.length = n; out.closed = q.e.name; } } } return out;
}

class RadioPanel {
  constructor(radio, root, { toast = () => {}, onopen = () => {}, onclose = () => {} } = {}) { Object.assign(this, { radio, root, toast, onopen, onclose }); this.isOpen = false; this.rows = new Map(); this.build(); this.drops(); this.keys(); radio.on(type => { this.sync(type); this.card(type); }); addEventListener('pagehide', () => radio.keep()); }

  /* ── Разметка ── */
  slider(name, { min = 0, max = 100, step = 1, mid, text = v => v + ' %', put }) { // заливка от края, а у двусторонних от середины
    const i = el('input', { type: 'range', class: 'r-range', min, max, step, 'aria-label': name }), o = el('output', { class: 'r-val' }), at = v => (v - i.min) / (i.max - i.min || 1) * 100; let was;
    const show = v => { if (v === was) return; was = v; i.value = v; const q = at(v), m = mid === undefined ? 0 : at(mid), t = text(v); i.style.setProperty('--a', Math.min(q, m).toFixed(1) + '%'); i.style.setProperty('--b', Math.max(q, m).toFixed(1) + '%'); o.textContent = t; i.setAttribute('aria-valuetext', t); };
    i.oninput = () => { const v = +i.value; show(v); put(v); }; if (mid !== undefined) i.ondblclick = () => { show(mid); put(mid); }; return { i, o, show, again: () => { was = undefined; } };
  }
  line(name, o) { const s = this.slider(name, o); s.row = el('label', { class: 'r-line', title: o.about }, el('span', { text: name }), s.i, s.o); return s; }
  btn(text, onclick, o = {}) { return el('button', { type: 'button', class: 'r-btn', text, onclick, ...o }); }
  build() {
    const R = this.radio, root = this.root, set = k => v => R.set({ [k]: v }), key = (n, label, f, c = '') => el('button', { type: 'button', class: 'r-key' + c, 'aria-label': label, title: label, onclick: f }, icon(n)); root.classList.add('r-panel'); root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Музыка'); root.setAttribute('aria-modal', 'true'); root.setAttribute('tabindex', '-1'); root.hidden = true;
    this.note = el('p', { class: 'r-note', role: 'status' }); const head = el('header', { class: 'r-head' }, el('h2', { text: 'Музыка' }), this.note, this.btn('Закрыть', () => this.close()));
    // Список
    const pick = o => el('input', { type: 'file', multiple: true, tabindex: '-1', 'aria-hidden': 'true', class: 'r-file', onchange: e => { const f = [...e.target.files]; e.target.value = ''; this.take(f); }, ...o }); this.file = pick({ accept: ACCEPT }); this.dir = pick({ webkitdirectory: true });
    this.wipe = this.btn('Очистить всё', () => this.clear(), { onblur: () => this.calm() }); this.ol = el('ol', { class: 'r-tracks', 'aria-label': 'Треки' }); this.hint = el('p', { class: 'r-hint' });
    const left = el('div', { class: 'r-left' }, el('div', { class: 'r-tools' }, this.btn('Добавить музыку', () => this.file.click(), { class: 'r-btn r-main' }), this.btn('Папку целиком', () => this.dir.click()), this.wipe, this.file, this.dir), this.hint, this.ol);
    // Звук
    this.sets = R.presets.map(p => { const b = this.btn(p.name, () => R.use(p.id)); b.value = p.id; return b; }); this.eq = HZ.map(([n, about], i) => { const s = this.slider(about, { min: -12, max: 12, step: .5, mid: 0, text: signed, put: v => { const q = []; q[i] = v; R.set({ eq: q }); } }); s.row = el('div', { class: 'r-band' }, s.o, el('div', { class: 'r-tall' }, s.i), el('small', { text: n })); return s; });
    const side = (a, b, zero) => v => v ? `${v < 0 ? a : b} ${Math.abs(v)}` : zero; this.knobs = { sub: this.line('Сабвуфер', { put: set('sub') }), rattle: this.line('Дребезг', { about: 'Как сильно звенит крышка багажника на басах', put: set('rattle') }), thresh: this.line('Порог', { about: 'С какого баса начинается дребезг', put: set('thresh') }), room: this.line('Гул салона', { about: 'Резонанс кузова около 110 герц', put: set('room') }), reflect: this.line('Отражения', { about: 'Эхо от стёкол и крыши', put: set('reflect') }), fade: this.line('Зад и перед', { mid: 50, text: v => v === 50 ? 'поровну' : v > 50 ? 'перед ' + v : 'зад ' + (100 - v), put: set('fade') }), bal: this.line('Баланс', { min: -100, max: 100, step: 5, mid: 0, text: side('влево', 'вправо', 'центр'), put: set('bal') }) };
    const K = this.knobs, group = (name, ...k) => el('fieldset', { class: 'r-group' }, el('legend', { text: name }), ...k); this.raw = el('input', { type: 'checkbox', onchange: () => R.set({ original: this.raw.checked }) });
    const right = el('div', { class: 'r-right' }, group('Звук', el('div', { class: 'r-sets' }, ...this.sets), el('label', { class: 'r-check' }, this.raw, el('span', { text: 'Как в файле, без обработки' }))), group('Эквалайзер, дБ', el('div', { class: 'r-eq' }, ...this.eq.map(s => s.row))), group('Багажник', K.sub.row, K.rattle.row, K.thresh.row), group('Салон', K.room.row, K.reflect.row, K.fade.row, K.bal.row));
    // Проигрывание
    this.src = [['fm', 'Эфир'], ['usb', 'Своя музыка']].map(([id, name]) => { const b = this.btn(name, () => R.setSource(id)); b.value = id; return b; }); this.go = key('play', 'Играть', () => R.toggle(), ' r-main'); this.title = el('b'); this.by = el('span'); this.now = el('time'); this.all = el('time');
    this.seek = this.slider('Перемотка', { max: 1, text: clock, put: v => { this.seeking = true; this.now.textContent = clock(v); } }); this.seek.i.onchange = () => { this.seeking = false; R.seek(+this.seek.i.value); }; this.seek.i.onpointerup = this.seek.i.onpointercancel = () => { this.seeking = false; }; /* вернул ползунок на место: Firefox не пришлёт change, и время в окне замерло бы */ this.seek.i.onkeydown = e => { const d = { ArrowLeft: -5, ArrowRight: 5 }[e.code]; if (d) { e.preventDefault(); R.seek(R.time + d); } };
    this.bar = el('div', { class: 'r-seek' }, this.now, this.seek.i, this.all); this.fms = R.stations.map((s, i) => this.btn(`${s.name} ${s.freq}`.trim(), () => R.tune(i))); this.fm = el('div', { class: 'r-stations' }, ...this.fms);
    this.rep = this.btn('', () => R.repeat()); this.mix = this.btn('Вперемешку', () => R.shuffle()); this.vol = this.line('Громкость', { max: 30, text: v => String(v), put: v => R.setVolume(v) });
    this.vol.row.setAttribute('class', 'r-line r-vol'); const play = el('footer', { class: 'r-play' }, el('div', { class: 'r-now' }, el('p', {}, this.title, this.by), this.bar, this.fm), el('div', { class: 'r-src' }, ...this.src), el('div', { class: 'r-keys' }, key('prev', 'Назад', () => R.prev()), this.go, key('next', 'Вперёд', () => R.next())), el('div', { class: 'r-mode' }, this.rep, this.mix), this.vol.row);
    root.replaceChildren(head, left, right, play); this.drop = el('div', { class: 'r-drop', hidden: true, text: 'Отпусти, добавлю в магнитолу' }); document.body.append(this.drop);
    root.addEventListener('keydown', e => this.key(e)); addEventListener('keydown', e => { if (this.isOpen && e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); this.close(); } }, true); // Esc ловим раньше игры, иначе она поставит паузу
  }

  /* ── Открыть и закрыть ── */
  open() { if (this.isOpen) return; this.isOpen = true; this.seeking = false; this.back = document.activeElement; this.root.hidden = false; this.radio.shown = true; this.radio.wake?.(); this.list(); this.tone(); this.transport(); this.time(); if (this.radio.note) this.say(this.radio.note); this.root.focus({ preventScroll: true }); this.beat = setInterval(() => this.transport(), 1000); this.onopen(); } // в эфире песня сменяется сама, без событий
  close() { if (!this.isOpen) return; this.isOpen = false; clearInterval(this.beat); this.calm(); this.root.hidden = true; this.radio.shown = false; const b = this.back; this.back = null; if (b && b !== document.body && b.isConnected) b.focus?.({ preventScroll: true }); this.onclose(); }
  key(e) { // внутри окна игре отдаём только M и F, общие для всех экранов; отпускания пропускаем: там могла остаться зажатой педаль
    if (e.code === 'KeyM' || e.code === 'KeyF') return; e.stopPropagation(); if (e.ctrlKey || e.metaKey || e.altKey) return; const f = { KeyK: 'toggle', BracketLeft: 'prev', BracketRight: 'next' }[e.code]; if (f) { if (!e.repeat) this.radio[f](); }
    else if (e.code === 'Tab') { const L = [...this.root.querySelectorAll('button, input')].filter(q => !q.disabled && q.getAttribute('tabindex') !== '-1' && (q.offsetParent !== null || q === document.activeElement)), a = L[0], z = L[L.length - 1], t = document.activeElement; if (e.shiftKey && (t === a || t === this.root)) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && t === z) { e.preventDefault(); a.focus(); } }
  }
  say(t) { this.note.textContent = t; }

  /* ── Обновление ── */
  sync(type) { if (type === 'panel') return this.open(); if (!this.isOpen) return; if (type === 'time') return this.time(); if (type === 'busy') return this.work(); if (type === 'sound') return this.tone(); if (type === 'list') this.list(); else this.mark(); this.transport(); this.time(); }
  row(t) {
    const R = this.radio, li = el('li', { class: 'r-row' }), g = el('button', { type: 'button', class: 'r-grip', title: 'Тащи, чтобы поменять порядок' }, icon('grip')), n = el('button', { type: 'button', class: 'r-name', onclick: () => R.select(t.id) }, el('b'), el('span')), L = el('span', { class: 'r-len' }), d = el('button', { type: 'button', class: 'r-del', title: 'Удалить', onclick: () => { const q = li.nextSibling || li.previousSibling; R.remove(t.id); (q?.lastChild || this.root).focus({ preventScroll: true }); } }, icon('x'));
    g.onpointerdown = e => this.lift(e, li, g); g.onkeydown = e => { const k = { ArrowUp: -1, ArrowDown: 1 }[e.code], i = R.tracks.findIndex(q => q.id === t.id); if (!k) return; e.preventDefault(); if (i + k >= 0 && i + k < R.tracks.length) { R.move(t.id, i + k); g.focus(); } }; li.append(g, n, L, d); li.track = t.id; return li;
  }
  list() {
    const T = this.radio.tracks, seen = new Set(); T.forEach((t, i) => { let li = this.rows.get(t.id); if (!li) this.rows.set(t.id, li = this.row(t)); seen.add(t.id); const [g, n, L, d] = li.children, by = t.bad || [t.artist, t.temp ? 'до закрытия страницы' : ''].filter(Boolean).join(', ') || 'Без исполнителя'; n.children[0].textContent = t.title; n.children[1].textContent = by; L.textContent = t.dur ? clock(t.dur) : ''; g.setAttribute('aria-label', `Переместить «${t.title}», место ${i + 1}`); d.setAttribute('aria-label', `Удалить «${t.title}»`); li.className = 'r-row' + (t.bad ? ' r-bad' : ''); if (this.ol.children[i] !== li) this.ol.insertBefore(li, this.ol.children[i] || null); });
    for (const [id, li] of this.rows) if (!seen.has(id)) { li.remove(); this.rows.delete(id); } this.ol.hidden = this.wipe.hidden = !T.length; this.ask(); const sum = T.reduce((a, t) => a + (t.dur || 0), 0);
    this.hint.textContent = T.length ? `${many(T.length, 'трек', 'трека', 'треков')}${sum ? ', ' + clock(sum) : ''}. Новые файлы и папки можно перетащить прямо в окно игры.` : 'Пока пусто. Нажми «Добавить музыку» или перетащи файлы и папки в окно игры: MP3, M4A, OGG, FLAC, WAV. Они останутся в этом браузере и никуда не отправятся.'; this.mark();
  }
  mark() { const t = this.radio.source === 'usb' ? this.radio.track : null; for (const [id, li] of this.rows) { const on = t?.id === id; if (on !== li.on) { li.on = on; if (on) li.children[1].setAttribute('aria-current', 'true'); else li.children[1].removeAttribute('aria-current'); li.toggleAttribute('data-on', on); } } }
  work() { const b = this.radio.busy; if (b) this.say(`Читаю файлы: ${b.n + 1} из ${b.total}`); }
  tone() { const R = this.radio, d = R.dsp; this.eq.forEach((s, i) => { s.show(d.eq[i]); s.i.disabled = R.original; }); for (const k in this.knobs) { this.knobs[k].show(d[k]); this.knobs[k].i.disabled = R.original; } for (const b of this.sets) b.setAttribute('aria-pressed', String(!R.original && b.value === R.preset)); this.raw.checked = R.original; }
  transport() {
    const R = this.radio, usb = R.source === 'usb', t = R.track, on = R.playing && (!usb || !!t), s = R.stations[R.station]; if (on !== this.wasOn) { this.wasOn = on; const l = on ? 'Пауза' : 'Играть'; this.go.replaceChildren(icon(on ? 'pause' : 'play')); this.go.setAttribute('aria-label', l); this.go.setAttribute('title', l); }
    for (const b of this.src) b.setAttribute('aria-pressed', String(b.value === R.source)); this.fms.forEach((b, i) => b.setAttribute('aria-pressed', String(i === R.station))); this.bar.hidden = this.rep.parentNode.hidden = !usb; this.fm.hidden = usb; this.title.textContent = usb ? t ? t.title : 'Музыки пока нет' : `${s.name} ${s.freq}`.trim(); this.by.textContent = usb ? t?.artist || '' : R.onair;
    this.rep.textContent = { '': 'Без повтора', one: 'Повтор трека', all: 'Повтор всех' }[R.rep]; this.rep.setAttribute('aria-pressed', String(!!R.rep)); this.mix.setAttribute('aria-pressed', String(R.shuf)); this.vol.show(R.muted ? 0 : R.vol);
  }
  time() { const R = this.radio, d = R.dur, s = this.seek; if (this.seeking) return; if (+s.i.max !== Math.max(1, Math.round(d))) { s.i.max = Math.max(1, Math.round(d)); s.again(); } s.i.disabled = !R.track; s.show(Math.min(Math.round(R.time), +s.i.max)); this.now.textContent = clock(R.time); this.all.textContent = d ? clock(d) : ''; }

  /* ── Действия ── */
  async take(files) {
    const shut = files.closed ? `Папку «${files.closed}» браузер не открыл, выбери её кнопкой «Папку целиком»` : ''; if (!files.length && !shut) return; let r = { added: 0, skipped: [] }; if (files.length) { if (!this.isOpen) this.toast(`Читаю ${many(files.length, 'файл', 'файла', 'файлов')}`); r = await this.radio.add(files); }
    const s = r.skipped, n = s.length, t = []; if (!r.added && !n && !shut) return r; /* посреди чтения нажали «Очистить всё» */ if (r.added || !shut) t.push(r.added ? 'Добавлено: ' + many(r.added, 'трек', 'трека', 'треков') : 'Ничего не добавлено'); if (n) t.push(`Пропущено ${n}: ` + s.slice(0, 3).map(q => `${q.name} (${q.why})`).join(', ') + (n > 3 ? ` и ещё ${n - 3}` : '')); if (r.memory) t.push(this.radio.note); if (shut) { t.push(shut); this.open(); } // кнопка, о которой говорим, в окне
    this.say(t.map(q => q.replace(/\.$/, '')).join('. ') + '.'); if (!this.isOpen) this.toast(r.added ? t[0] + (r.memory ? ', до закрытия страницы' : '') : `${short(s[0].name)}: ${s[0].why}`, !r.added); return r;
  }
  clear() { if (!this.sure) { this.sure = setTimeout(() => this.calm(), 4000); return this.ask(); } this.calm(); this.radio.clear(); this.say('Список пуст. Сами файлы на диске не тронуты.'); this.root.focus({ preventScroll: true }); }
  calm() { clearTimeout(this.sure); this.sure = 0; this.ask(); }
  ask() { this.wipe.textContent = this.sure ? `Точно удалить ${many(this.radio.tracks.length, 'трек', 'трека', 'треков')}?` : 'Очистить всё'; this.wipe.className = 'r-btn' + (this.sure ? ' r-hot' : ''); } // список может расти и во время вопроса: идёт чтение папки
  lift(e, li, g) { // пока тащим, показываем место вставки, сам список меняется в конце: иначе палец теряет строку
    if (e.button) return; e.preventDefault(); g.focus(); g.setPointerCapture(e.pointerId); li.classList.add('r-lift'); const ol = this.ol, L = [...ol.children], from = L.indexOf(li); let to = from; const line = i => { ol.querySelector('[data-gap]')?.removeAttribute('data-gap'); if (i !== undefined && i !== from && i !== from + 1) (L[i] || L[L.length - 1]).setAttribute('data-gap', L[i] ? 'top' : 'end'); };
    const end = ok => { g.onpointermove = g.onpointerup = g.onpointercancel = null; li.classList.remove('r-lift'); line(); if (ok && to !== from && to !== from + 1) this.radio.move(li.track, to > from ? to - 1 : to); g.focus(); };
    g.onpointermove = q => { const b = ol.getBoundingClientRect(), y = q.clientY; if (y < b.top + 30) ol.scrollTop -= 12; else if (y > b.bottom - 30) ol.scrollTop += 12; to = L.findIndex(k => { const r = k.getBoundingClientRect(); return y < r.top + r.height / 2; }); if (to < 0) to = L.length; line(to); }; g.onpointerup = () => end(true); g.onpointercancel = () => end(false);
  }
  keys() { const M = navigator.mediaSession, R = this.radio; if (M) for (const [a, f] of [['play', 'play'], ['pause', 'pause'], ['previoustrack', 'prev'], ['nexttrack', 'next']]) try { M.setActionHandler(a, () => { if (!document.hidden) R[f](); }); } catch { /* браузер не знает такой кнопки */ } } // мультимедийные клавиши клавиатуры. Свёрнутую игру не трогают: вместе с музыкой ожил бы и мотор
  card(type) { const M = navigator.mediaSession, t = this.radio.track; if (M && type === 'track' && t && globalThis.MediaMetadata) M.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album }); } // и подпись в системном плеере
  drops() { // файлы принимает всё окно игры, даже когда «Музыка» закрыта
    let off; const has = e => [...e.dataTransfer?.types || []].includes('Files'), hide = () => { clearTimeout(off); this.drop.hidden = true; }, over = e => { if (!has(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; this.drop.hidden = false; clearTimeout(off); off = setTimeout(hide, 500); }; // dragover идёт непрерывно: перестал идти, значит файл унесли
    addEventListener('dragenter', over); addEventListener('dragover', over); addEventListener('drop', async e => { if (!has(e)) return; e.preventDefault(); hide(); this.take(await gather(e.dataTransfer)); });
  }
}
Object.assign(ND, { RadioPanel });
})();
