'use strict';
// Ввод: клавиши, геймпад, сенсорные кнопки и мышь. Мышь осматривается и нажимает кнопки в салоне.
(() => {
const ND = globalThis.ND, { clamp } = ND, SCROLL = ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
class Input {
  // on: key(code), keyUp(code), hover(x, y), press(x, y) → занято ли, release(), look(dx, dy), lookEnd(), wheel(n, x, y), blur()
  constructor(view, on) {
    this.keys = new Set(); this.touch = { used: matchMedia('(pointer: coarse)').matches }; this.pad = null; this.btn = []; this.on = on; const field = e => ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName);
    addEventListener('keydown', e => { if (e.ctrlKey || e.metaKey || e.altKey) return; const f = field(e); if (SCROLL.includes(e.code) && !f) e.preventDefault(); if (f && e.repeat && ['Space', 'Enter'].includes(e.code)) e.preventDefault(); if (!f || !['Space', 'Enter', ...SCROLL].includes(e.code)) this.keys.add(e.code); if (!e.repeat) on.key(e.code, f); });
    addEventListener('keyup', e => { this.keys.delete(e.code); on.keyUp(e.code); }); addEventListener('blur', () => { this.keys.clear(); on.blur(); });
    view.addEventListener('contextmenu', e => e.preventDefault()); let drag = null; const at = e => [e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2];
    view.addEventListener('pointerdown', e => { if (e.button || drag && drag.id !== e.pointerId) return; const used = on.press(...at(e)); if (e.pointerType !== 'touch' || used) e.preventDefault(); drag = { x: e.clientX, y: e.clientY, used, id: e.pointerId }; try { view.setPointerCapture(e.pointerId); } catch { /* указатель уже отпущен */ } });
    view.addEventListener('pointermove', e => { if (drag && drag.id !== e.pointerId) return; if (drag && !drag.used) { const k = 2.1 / Math.max(innerWidth, 700); on.look((drag.x - e.clientX) * k, (e.clientY - drag.y) * k); drag.x = e.clientX; drag.y = e.clientY; } else if (!drag) on.hover(...at(e)); });
    const end = e => { if (!drag || drag.id !== e.pointerId) return; if (drag.used) on.release(); else on.lookEnd(); drag = null; }; view.addEventListener('pointerup', end); view.addEventListener('pointercancel', end); view.addEventListener('pointerleave', () => { if (!drag) on.hover(9, 9); });
    view.addEventListener('wheel', e => { if (on.wheel(-Math.sign(e.deltaY), ...at(e))) e.preventDefault(); }, { passive: false });
    document.querySelectorAll('#touch [data-key]').forEach(b => b.onclick = () => { b.blur(); on.key(b.dataset.key); });
    document.querySelectorAll('#touch .box [data-key]').forEach(b => { b.onclick = null; b.onpointerdown = e => { e.preventDefault(); on.key(b.dataset.key); }; }); // click от второго пальца, пока первый держит руль, браузер не присылает
    document.querySelectorAll('#touch [data-k]').forEach(b => { const k = b.dataset.k; b.onpointerdown = e => { b.setPointerCapture(e.pointerId); this.touch[k] = this.touch.used = true; b.className = 'on'; e.preventDefault(); }; b.onpointerup = b.onpointercancel = () => { this.touch[k] = false; b.className = ''; }; });
  }
  has(...c) { return c.some(k => this.keys.has(k)); }
  drive() {
    const T = this.touch; let steer = (this.has('KeyD', 'ArrowRight') || T.right ? 1 : 0) - (this.has('KeyA', 'ArrowLeft') || T.left ? 1 : 0), gas = this.has('KeyW', 'ArrowUp') ? 1 : 0, brake = this.has('KeyS', 'ArrowDown') || T.brake ? 1 : 0, hand = this.has('Space') || !!T.hand;
    if (this.has('KeyW', 'KeyS', 'ArrowUp', 'ArrowDown')) T.used = false; if (T.used) gas = brake ? 0 : 1; const p = this.pad = navigator.getGamepads?.().find(q => q && q.connected && q.axes.length > 1) || null;
    if (p) {
      const a = p.axes[0], b = p.buttons.map(q => q.pressed); const w = Math.abs(a) > .08 ? Math.sign(a) * Math.pow((Math.abs(a) - .08) / .92, 1.5) : 0; if (Math.abs(w) > Math.abs(steer)) steer = w; gas = Math.max(gas, p.buttons[7]?.value || 0); brake = Math.max(brake, p.buttons[6]?.value || 0); hand ||= !!b[0];
      const X = p.axes[2] || 0, Y = p.axes[3] || 0; if (Math.hypot(X, Y) > .15) { this.on.look(X * .035, -Y * .022); this.eye = true; } else if (this.eye) { this.eye = false; this.on.lookEnd(); }
      ['', 'pad:near', 'pad:wiper', 'pad:reset', 'pad:prev', 'pad:next', '', '', 'pad:menu', 'pad:pause', '', '', 'pad:up', 'pad:down', 'pad:left', 'pad:right'].forEach((n, i) => { if (n && b[i] !== !!this.btn[i]) b[i] ? this.on.key(n) : this.on.keyUp(n); }); this.btn = b;
    }
    return { steer, gas, brake, hand };
  }
  // Дрожь геймпада: занос, кочки, удары
  rumble(strong, weak, hit) { const v = this.pad?.vibrationActuator, now = performance.now(); if (!v || !hit && now < (this.next || 0) || strong + weak < .05) return; this.next = now + 90; v.playEffect?.('dual-rumble', { duration: 110, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) }).catch(() => {}); }
}
ND.Input = Input;
})();
