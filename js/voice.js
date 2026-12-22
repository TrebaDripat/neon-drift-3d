'use strict';
// Голос штурмана поверх speechSynthesis. Берём только голос, установленный в системе: облачный отправил бы текст в сеть. Нет такого: say() молчит, хватает значков.
(() => {
const ND = globalThis.ND, { clamp, lerp } = ND, now = () => Date.now() / 1000;
class Voice {
  constructor({ synth = globalThis.speechSynthesis, Phrase = globalThis.SpeechSynthesisUtterance } = {}) {
    Object.assign(this, { synth, Phrase, on: true, rate: 1.25, volume: 1, k: 1, voice: null, cur: null, next: '', end: 0, live: false, onstart: null, onend: null }); if (!synth || !Phrase) return;
    synth.addEventListener?.('voiceschanged', () => this.pick()); let n = 0; const look = () => { this.pick(); if (!this.voice && ++n < 24) setTimeout(look, 500); }; look(); // список голосов приходит не сразу, а событие есть не везде
  }
  get ok() { return !!this.voice; }
  pick() { const a = this.synth.getVoices().filter(v => v.localService === true && /^ru([-_]|$)/i.test(v.lang)); this.voice = a.find(v => /pavel|павел|yuri|юрий|dmitr|дмитр/i.test(v.name)) || a[0] || null; }
  // Новая фраза важнее старой: та уже про пройденный поворот. Если старой осталось чуть-чуть, даём договорить слово
  say(text, hot = false) {
    if (!this.voice || !this.on || !text) return false; clearTimeout(this.gap); this.next = text; const left = this.cur ? this.end - now() : 0; if (!hot && left > 0 && left < .6) this.gap = setTimeout(() => this.swap(), left * 1000); else this.swap(); return true;
  }
  swap() { const cut = !!this.cur; this.halt(); if (cut) { this.synth.cancel(); this.gap = setTimeout(() => this.speak(), 40); } else this.speak(); } // сразу после cancel() Chrome может проглотить фразу
  speak() {
    const text = this.next, u = this.cur = new this.Phrase(text), len = ND.rally.sec(text); let t0 = 0, last = 0; this.next = ''; Object.assign(u, { voice: this.voice, lang: this.voice.lang, rate: this.rate, volume: this.volume }); this.end = now() + len * this.k;
    const done = fair => { if (this.cur !== u) return; if (fair && t0) this.tune((last || now() - .3) - t0 + .2, len); this.halt(); if (this.next) this.speak(); else this.quiet(); };
    u.onstart = () => { t0 = now(); this.end = t0 - .2 + len * this.k; }; u.onboundary = e => { last = now() + (text.length - e.charIndex) / 20; }; u.onend = () => done(true); u.onerror = () => done(false); // last: когда смолкнет последнее слово, после него движок тянет ещё полсекунды тишины
    this.guard = setTimeout(() => { t0 = 0; this.synth.cancel(); done(false); }, len * 2000 + 3000); if (!this.live) { this.live = true; this.onstart?.(); } this.synth.resume?.(); this.synth.speak(u); // движок иногда забывает прислать конец
  }
  // k: насколько голос медленнее расчёта, по нему штурман выбирает момент. Chrome в Windows округляет скорость 1,25 до обычной, поэтому медленный голос подгоняем
  tune(took, len) { this.k = clamp(lerp(this.k, took / len, .4), .7, 1.8); if (this.k > 1.12 && this.rate < 2) { this.rate = Math.min(2, this.rate * 1.3); this.k = 1.05; } }
  halt() { clearTimeout(this.guard); clearTimeout(this.gap); this.cur = null; }
  quiet() { if (this.live) { this.live = false; this.onend?.(); } }
  stop() { const was = this.cur; this.next = ''; this.halt(); if (was) this.synth.cancel(); this.quiet(); }
}
Object.assign(ND, { Voice });
})();
