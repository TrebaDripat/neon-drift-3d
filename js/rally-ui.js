'use strict';
// Экраны ралли: полоса подсказок, стартовые огни и отсечки в заезде, список допов, итоги. Логика в rally.js, стили в rally.css.
(() => {
const ND = globalThis.ND, { clamp, lerp, DS, rally: R } = ND, { STAGES, fmt, delta, place, plural } = R, doc = () => globalThis.document;
const HOURS = { evening: 'вечер', dusk: 'поздний вечер', night: 'ночь', storm: 'ночь, метель' }, dec = (t, n = 2) => t.toFixed(n).replace('.', ','), su = st => 'СУ' + (STAGES.indexOf(st) + 1), fine = t => t < 60 ? t + ' с' : fmt(t).slice(0, -3);

/* ── Рисунки ── */
const SIGN = { crest: 'M5 52H13C24 52 24 30 32 30S40 52 51 52H59M23 18L32 10L41 18', jump: 'M5 55H15C24 55 25 42 32 42S40 55 49 55H59M9 35C16 9 46 7 54 30M42 25L55 32L59 18', finish: 'M18 56V10H48L41 21L48 32H18' };
const FLAKE = '<svg class="y-ice" viewBox="0 0 24 24"><path d="M12 2V22M3.3 7L20.7 17M3.3 17L20.7 7M9 4L12 7L15 4M9 20L12 17L15 20"/></svg>';
// Стрелка по форме поворота: угол настоящий, дуга тем круче, чем меньше радиус, «закрывается» видно по дуге
function arrow(n) {
  if (!n.level) return SIGN[n.kind]; const g = n.sign, a = clamp(n.angle, .32, 2.85), r = clamp(5 + n.radius * .2, 8, 32), q = n.mods.includes('tight') ? .55 : n.mods.includes('open') ? -.55 : 0, N = 14, P = [[0, 0], [0, -20]]; let h = 0, x = 0, y = -20;
  for (let i = 0; i < N; i++) { const l = r * lerp(1 + q, 1 - q, (i + .5) / N) * a / N; h += a / N / 2; x += Math.sin(h) * l; y -= Math.cos(h) * l; h += a / N / 2; P.push([x, y]); }
  x += Math.sin(a) * 18; y -= Math.cos(a) * 18; P.push([x, y]); const wing = [-.64, .64].map(t => [x - Math.sin(a + t) * 13, y + Math.cos(a + t) * 13]), X = [...P, ...wing].map(p => p[0]), Y = [...P, ...wing].map(p => p[1]), x0 = Math.min(...X), y0 = Math.min(...Y), w = Math.max(...X) - x0, H = Math.max(...Y) - y0, k = Math.min(1.15, 54 / w, 54 / H);
  const f = p => (32 + g * (p[0] - x0 - w / 2) * k).toFixed(1) + ' ' + (32 + (p[1] - y0 - H / 2) * k).toFixed(1); return `M${P.map(f).join('L')}M${f(wing[0])}L${f([x, y])}L${f(wing[1])}`;
}
// Подсказка новичку: шесть степеней крутизны
const SCALE = [[2.6, 14], [1.9, 20], [1.4, 31], [1.05, 50], [.7, 90], [.4, 160]].map(([angle, radius], i) => `<span class="y-l${i + 1}"><svg viewBox="0 0 64 64"><path d="${arrow({ level: i + 1, sign: 1, angle, radius, mods: [] })}"/></svg>${i + 1}</span>`).join('');
// Вид сверху: настоящая дорога допа, повёрнутая так, чтобы лечь в рамку крупнее, старт слева. Заодно счёт поворотов
const DONE = {}, W = 168, H = 92;
function sketch(st) {
  if (DONE[st.id]) return DONE[st.id]; const r = R.lay(st), n = Math.round(r.length / DS), P = []; let best = null, turns = 0; r.ensure(n + 1); for (let i = 0; i <= n; i += 4) P.push([r.x[i], r.z[i]]); for (let s = 0, q; (q = r.note(s, r.length - s)) && q.s < r.length; s = q.end - 2 * DS) turns++;
  for (let a = 0; a < Math.PI; a += Math.PI / 36) { const c = Math.cos(a), s = Math.sin(a), Q = P.map(([x, z]) => [x * c - z * s, x * s + z * c]), X = Q.map(p => p[0]), Y = Q.map(p => p[1]), x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y), k = Math.min((W - 16) / (x1 - x0), (H - 16) / (y1 - y0)); if (!best || k > best.k) best = { k, Q, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }; }
  const { k, Q, cx, cy } = best, g = Q[0][0] > Q[Q.length - 1][0] ? -k : k, p = Q.map(q => [(W / 2 + g * (q[0] - cx)).toFixed(1), (H / 2 + g * (q[1] - cy)).toFixed(1)]), dot = (c, [x, y]) => `<circle class="${c}" cx="${x}" cy="${y}" r="4"/>`;
  return DONE[st.id] = { turns, svg: `<svg class="y-map" viewBox="0 0 ${W} ${H}" role="img" aria-label="Схема трассы"><path d="M${p.map(q => q.join(' ')).join('L')}"/>${dot('y-from', p[0])}${dot('y-to', p[p.length - 1])}</svg>` };
}

/* ── В заезде ── Полоса сверху; огни и отсечка всплывают под ней и ничего не сдвигают */
function RallyHud(root) {
  const box = doc().createElement('div'), pic = '<svg class="y-arrow" viewBox="0 0 64 64"><path d=""/></svg><b class="y-lvl"></b>'; box.className = 'y-hud'; box.hidden = true; root.appendChild(box);
  box.innerHTML = `<div class="y-strip"><div class="y-now">${pic}<div class="y-more"><b class="y-dist"></b><span>${FLAKE}<em class="y-word"></em></span></div></div>${`<div class="y-next"><i class="y-and">и</i>${pic}${FLAKE}</div>`.repeat(2)}</div><div class="y-pop"><b class="y-gap"></b> <span class="y-vs"></span></div><div class="y-lamps">${'<i></i>'.repeat(5)}</div>`;
  const $ = q => box.querySelector(q), slots = [...box.querySelectorAll('.y-now'), ...box.querySelectorAll('.y-next')].map(e => ({ e, key: '', path: e.querySelector('.y-arrow path'), lvl: e.querySelector('.y-lvl') })), strip = $('.y-strip'), dist = $('.y-dist'), pop = $('.y-pop'), lamps = $('.y-lamps'), lamp = [...lamps.querySelectorAll('i')]; let popT, lampT, was = '', good = '';
  const hud = {
    show(on = true) { box.hidden = !on; hud.reset(); }, // новый заезд начинаем с чистой полосы: доп могли перезапустить сразу после отсечки
    reset() { clearTimeout(popT); clearTimeout(lampT); pop.className = 'y-pop'; lamps.className = 'y-lamps'; hud.update(0, []); },
    update(s, notes) { // s: где машина, notes: driver.ahead(s)
      for (const [i, q] of slots.entries()) { const n = notes[i], tied = i > 0 && !!notes[i - 1]?.mods.includes('and'), key = n ? n.kind + n.s + tied : '-', cls = i ? 'y-next' : 'y-now'; if (key === q.key) continue; q.key = key; if (!n) { q.e.className = cls; continue; } q.path.setAttribute('d', arrow(n)); q.lvl.textContent = n.level || ''; q.e.className = `${cls} y-on y-l${n.level}${tied ? ' y-tied' : ''}${n.mods.includes('ice') ? ' y-icy' : ''}`; if (!i) $('.y-word').textContent = n.word; }
      strip.className = 'y-strip' + (notes.length ? ' y-on' : ''); if (!notes.length) return; const d = notes[0].s - s, t = d < 4 ? 'сейчас' : (d < 100 ? Math.round(d / 5) * 5 : Math.round(d / 10) * 10) + ' м'; if (t !== was) dist.textContent = was = t;
    },
    event(e) { // сюда по одному все события Run, лишние молча пропускаем
      if (e.type === 'light') { clearTimeout(lampT); lamps.className = 'y-lamps y-on'; lamp.forEach((q, i) => q.className = i < e.n ? 'y-lit' : ''); }
      else if (e.type === 'go') { lamps.className = 'y-lamps y-on y-go'; lampT = setTimeout(() => lamps.className = 'y-lamps y-go', 1100); }
      else if (e.type === 'split') { good = e.delta < 0 ? ' y-good' : ''; $('.y-gap').textContent = delta(e.delta); $('.y-vs').textContent = `к ${e.best === null ? 'лидеру' : 'лучшему'}, ${place(e.place)}`; pop.className = 'y-pop y-on' + good; clearTimeout(popT); popT = setTimeout(() => pop.className = 'y-pop' + good, 3000); }
    }
  }; return hud;
}

/* ── Экраны ── Пока открыт, клавиши до игры не доходят, кроме звука, музыки и полного экрана. Стрелки и Tab ходят по кнопкам, Esc закрывает */
const PASS = ['KeyM', 'KeyF', 'KeyK', 'BracketLeft', 'BracketRight', 'Minus', 'Equal'];
function screen(root, onEsc) {
  root.classList.add('y-screen'); root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); let from = null, live = false, stuck = '';
  const key = e => {
    if (e.ctrlKey || e.metaKey || e.altKey || PASS.includes(e.code)) return; e.stopPropagation(); if (e.repeat && !e.code.startsWith('Page')) { e.preventDefault(); stuck = e.code; return; } const move = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, Tab: e.shiftKey ? -1 : 1 }[e.code];
    if (move) { e.preventDefault(); const b = [...root.querySelectorAll('button')], i = b.indexOf(doc().activeElement); b[i < 0 ? 0 : (i + move + b.length) % b.length]?.focus(); } else if (e.code === 'Escape') { e.preventDefault(); onEsc(); }
  }, up = e => { if (e.code === stuck) { e.preventDefault(); stuck = ''; } }; // газ и ручник, зажатые ещё на трассе, кнопками не управляют
  return { get isOpen() { return live; }, open() { root.hidden = false; root.scrollTop = 0; if (!live) { live = true; from = doc().activeElement; doc().addEventListener('keydown', key, true); doc().addEventListener('keyup', up, true); } root.querySelector('.y-main')?.focus({ preventScroll: true }); }, close() { if (!live) return; live = false; root.hidden = true; doc().removeEventListener('keydown', key, true); doc().removeEventListener('keyup', up, true); from?.focus?.({ preventScroll: true }); } };
}
const btn = (id, text, main) => `<button type="button" class="y-btn${main ? ' y-main' : ''}" data-y="${id}">${text}</button>`, who = q => q.me ? '<b>Ты</b>' : `${q.name}<small>${q.land}</small>`, pressed = e => e.target.closest?.('[data-y]');
// Десять строк: у первого время, у остальных отставание
function board(rows, name) { const pen = rows.some(q => q.penalty); return `<table class="y-table" aria-label="${name}"><thead><tr><th>Место</th><th>Экипаж</th>${pen ? '<th>Штраф</th>' : ''}<th>Время</th></tr></thead><tbody>${rows.map(q => `<tr${q.me ? ' class="y-me"' : ''}><td>${q.place}</td><td>${who(q)}</td>${pen ? `<td>${q.penalty ? '+' + fine(q.penalty) : ''}</td>` : ''}<td>${q.out === true ? 'сход' : q.place === 1 ? fmt(q.total) : delta(q.gap)}</td></tr>`).join('')}</tbody></table>`; }

/* Список допов. onStart({ rally, fresh, stage }): rally: едем зачёт, fresh: зачёт начать заново, stage: какой доп. state: { champ, best } или функция, которая их вернёт */
function RallyMenu(root, { onStart, onClose, state }) {
  let sure = false; const get = () => { const o = typeof state === 'function' ? state() : state; return { champ: o?.champ || null, best: o?.best || {} }; }, shut = () => { s.close(); onClose?.(); }, s = screen(root, shut), go = (rally, fresh, stage) => { s.close(); onStart({ rally, fresh, stage }); };
  function draw() {
    const { champ, best } = get(), over = !!champ?.done, live = !!champ?.i && !over, rows = champ?.i ? champ.total() : null, lead = over ? `Ралли пройдено, ${place(champ.place)}.` : live ? `Пройдено ${champ.i} из ${STAGES.length}, корпус ${champ.hull}%.` : 'Четыре допа подряд, время складывается. Между допами чинят не всё, корпус лучше беречь.';
    const list = STAGES.map((st, i) => { const r = champ?.res[i], next = live && champ.i === i, b = best[st.id], { svg, turns } = sketch(st); return `<li${next ? ' class="y-due"' : ''}>${svg}<div class="y-info"><b>${su(st)} ${st.name}</b><span>${dec(R.lengthOf(st) / 1000, 1)} км, ${turns} ${plural(turns, 'поворот', 'поворота', 'поворотов')}, ${HOURS[st.time]}</span><small>${st.sub}</small></div><div class="y-act"><span>${b ? 'Лучшее ' + fmt(b.time) : 'Времени ещё нет'}</span>${r ? `<small>В ралли: ${r.out ? 'сход' : place(champ.table(i).find(q => q.me).place)}</small>` : next ? '<small>Следующий в ралли</small>' : ''}<button type="button" class="y-btn" data-y="stage" data-id="${st.id}" aria-label="Проехать отдельно: ${st.name}">Проехать отдельно</button></div></li>`; });
    const crew = `<table class="y-table y-crew" aria-label="Стартовый список"><tbody>${R.RIVALS.map((q, i) => `<tr><td>${i + 1}</td><td>${who(q)}</td><td>${q.note}</td></tr>`).join('')}<tr class="y-me"><td>10</td><td><b>Ты</b></td><td></td></tr></tbody></table>`;
    root.setAttribute('aria-labelledby', 'y-menuTitle'); root.innerHTML = `<header class="y-head"><h2 id="y-menuTitle">Ралли «Полярная ночь»</h2>${btn('close', 'Назад')}</header><div class="y-cols"><section class="y-side"><p>${lead}</p><div class="y-acts">${btn('rally', live ? 'Продолжить: ' + su(champ.stage) : over ? 'Новое ралли' : 'Начать ралли', true)}${live ? btn('fresh', sure ? 'Точно начать заново?' : 'Начать заново') : ''}</div><h3>${rows ? 'Общий зачёт' : 'Стартовый список'}</h3>${rows ? board(rows, 'Общий зачёт') : crew}<h3>Цифры штурмана</h3><div class="y-scale">${SCALE}</div><small>1 это шпилька, 6 почти прямо. «И» между стрелками: следующий поворот сразу за этим.</small></section><ol class="y-stages">${list.join('')}</ol></div>`;
  }
  root.addEventListener('click', e => {
    const b = pressed(e), { champ } = get(), y = b?.dataset.y; if (!b || !s.isOpen) return; if (y === 'close') shut(); else if (y === 'stage') go(false, false, R.stageOf(b.dataset.id)); else if (y === 'rally') { const fresh = !champ || champ.done; go(true, fresh, fresh ? STAGES[0] : champ.stage); }
    else if (y === 'fresh') { if (sure) return go(true, true, STAGES[0]); sure = true; draw(); root.querySelector('[data-y=fresh]').focus(); } // второе нажатие подтверждает
  });
  return { get isOpen() { return s.isOpen; }, open() { sure = false; draw(); s.open(); }, close: s.close };
}

/* Итог допа и финал ралли. run: закончившийся Run; champ: зачёт, куда результат уже добавлен, null для отдельного допа. onFresh не обязателен */
let shown = null;
function RallyResult(root, { run, champ = null, onNext, onAgain, onMenu, onFresh }) {
  shown?.close(); const r = run.result, st = run.stage, old = run.best, own = champ ? champ.table() : run.table(), me = own.find(q => q.me), all = champ?.total(), sum = all?.find(q => q.me), last = !!champ?.done, leave = f => { s.close(); root.removeEventListener('click', click); shown = null; f?.(); }, s = screen(root, () => leave(onMenu)); let tab = 'total', final = false;
  const row = (a, b, c) => `<dt>${a}</dt><dd${c ? ` class="${c}"` : ''}>${b}</dd>`, behind = q => place(q.place) + (q.place > 1 ? ', ' + delta(q.gap) : ''), cell = t => `<td${t < 0 ? ' class="y-good"' : ''}>${delta(t)}</td>`;
  function stage() {
    const o = [], rec = !r.out && (!old || r.total < old.time); if (r.out) o.push(row('Машина разбита', `${r.s}-й метр из ${Math.round(run.length)}`)); else { if (r.penalty) o.push(row('Чистое время', fmt(r.time)), row('Штраф за возврат', '+' + fine(r.penalty))); o.push(!old ? row('Лучшее время', 'первое на этом допе', 'y-good') : rec ? row('Быстрее прежнего', dec(old.time - r.total) + ' с', 'y-good') : row('Лучшее время', fmt(old.time))); }
    if (champ) o.push(row('Место на допе', r.out ? 'сход, +' + fine(R.OUT) : behind(me)), row('Место в ралли', behind(sum))); else if (!r.out) o.push(row('Место на допе', behind(me))); if (champ && !last) o.push(row('Корпус после ремонта', champ.hull + '%', champ.hull < 45 && 'y-bad'));
    const top = i => Math.min(...run.rivals.map(q => q.splits[i])), marks = r.splits.length ? `<table class="y-table y-marks" aria-label="Отсечки"><thead><tr><th>Отсечка</th><th>Время</th><th>К лидеру</th>${old ? '<th>К лучшему</th>' : ''}</tr></thead><tbody>${r.splits.map((t, i) => `<tr><td>${R.MARKS[i] * 100}%</td><td>${fmt(t)}</td>${cell(t - top(i))}${old ? cell(t - old.splits[i]) : ''}</tr>`).join('')}</tbody></table>` : '';
    return { head: `${su(st)} «${st.name}»`, big: r.out ? 'Сход' : fmt(r.total), bad: r.out, dl: o, marks, acts: (champ ? btn('next', last ? 'Итог ралли' : 'Следующий доп: ' + su(champ.stage), true) : '') + btn('again', 'Ещё раз', !champ) + btn('menu', 'В меню'), side: champ ? `<div class="y-tabs">${[['total', 'Ралли'], ['stage', 'Этот доп']].map(([id, t]) => `<button type="button" class="y-tab" data-y="${id}" aria-pressed="${tab === id}">${t}</button>`).join('')}</div>` : '<h3>Таблица допа</h3>', rows: champ && tab === 'total' ? all : own };
  }
  const finish = () => ({ head: 'Финиш ралли «Полярная ночь»', big: place(sum.place), dl: [row('Общее время', fmt(sum.total)), sum.place === 1 ? row('Отрыв от второго', dec(all[1].gap) + ' с', 'y-good') : row('До победителя', delta(sum.gap)), row('Штрафы', sum.penalty ? '+' + fine(sum.penalty) : 'нет'), ...champ.res.map((q, i) => row(`${su(STAGES[i])} ${STAGES[i].name}`, q.out ? 'сход' : `${fmt(q.total)}, ${place(champ.table(i).find(w => w.me).place)}`))], marks: '', acts: btn('menu', 'В меню', true) + (onFresh ? btn('fresh', 'Новое ралли') : ''), side: '<h3>Итоговая таблица</h3>', rows: all });
  function draw() { const o = final ? finish() : stage(); root.setAttribute('aria-labelledby', 'y-resTitle'); root.innerHTML = `<div class="y-cols y-res"><section class="y-side"><h2 id="y-resTitle">${o.head}</h2><p class="y-big${o.bad ? ' y-mid y-bad' : final ? ' y-mid' : ''}">${o.big}</p><dl>${o.dl.join('')}</dl>${o.marks}<div class="y-acts">${o.acts}</div></section><section class="y-stand">${o.side}${board(o.rows, 'Таблица')}</section></div>`; }
  function click(e) {
    const y = pressed(e)?.dataset.y; if (!y || !s.isOpen) return; if (y === 'total' || y === 'stage') { tab = y; draw(); root.querySelector(`[data-y=${y}]`).focus(); } else if (y === 'next' && last) { final = true; draw(); s.open(); } else leave({ next: onNext, again: onAgain, menu: onMenu, fresh: onFresh }[y]);
  }
  root.addEventListener('click', click); draw(); s.open(); return shown = { get isOpen() { return s.isOpen; }, close: () => leave() };
}
Object.assign(ND, { RallyHud, RallyMenu, RallyResult }); Object.assign(R, { arrow, sketch });
})();
