'use strict';
// Весь звук синтезируется: мотор, шины на разных покрытиях, погода, удары и шесть станций эфира.
// Тембры станций заранее считает OfflineAudioContext, вживую остаётся только «проиграть заготовку»: узлов мало, а звук плотный.
(() => {
const ND = globalThis.ND, { clamp, lerp, smooth, rng, vnoise, TAU } = ND;
const hz = n => 440 * Math.pow(2, (n - 69) / 12), CAP = 40, AHEAD = .2;
const MOTOR = { bmw: { k: 1, lp: 1, turbo: 0, whine: 0 }, merc: { k: .87, lp: .90, turbo: .28, whine: .55 }, vw: { k: 1.18, lp: 1.16, turbo: .92, whine: .15 } };
const TRACKS = {
  district: { title: 'Мокрый неон', chords: [[38, 53, 57, 62], [34, 53, 58, 62], [41, 53, 57, 60], [36, 52, 55, 60]], arp: [0, 1, 2, 3, 2, 1, 2, 3], lead: [74, 0, 72, 69, 0, 65, 67, 0] },
  tunnel: { title: 'Под городом', chords: [[38, 50, 57, 62], [38, 50, 58, 62], [38, 50, 55, 62], [38, 50, 57, 61]], arp: [0, 3, 0, 2, 0, 3, 1, 2], lead: [62, 0, 0, 65, 0, 0, 64, 0] },
  bridge: { title: 'Четыреста тросов', chords: [[34, 58, 62, 65], [36, 55, 60, 64], [38, 57, 62, 65], [41, 57, 60, 65]], arp: [0, 1, 2, 3, 1, 2, 3, 2], lead: [77, 76, 74, 0, 72, 0, 69, 72] },
  port: { title: 'Последний контейнер', chords: [[38, 53, 57, 60], [36, 52, 55, 58], [34, 50, 53, 58], [33, 49, 52, 57]], arp: [0, 0, 2, 0, 3, 0, 2, 1], lead: [69, 0, 65, 0, 62, 64, 65, 0] },
  // Зима: пустые квинты и ноны вместо терций, колокольчики вместо пилы, больше воздуха
  forest: { title: 'Снег до рассвета', cold: 1, chords: [[38, 57, 60, 64], [34, 57, 62, 65], [41, 55, 60, 64], [36, 55, 62, 64]], arp: [0, 2, 1, 3, 2, 1, 3, 2], lead: [81, 0, 0, 76, 0, 74, 0, 0] },
  village: { title: 'Тёплые окна', cold: 1, chords: [[41, 57, 60, 64], [45, 55, 60, 64], [34, 57, 60, 62], [36, 55, 60, 65]], arp: [0, 1, 2, 3, 2, 3, 1, 2], lead: [77, 0, 76, 0, 72, 0, 69, 0] },
  lake: { title: 'Тонкий лёд', cold: 1, chords: [[38, 57, 62, 64], [34, 57, 62, 64], [38, 55, 60, 64], [31, 58, 62, 64]], arp: [3, 0, 2, 0, 3, 1, 0, 2], lead: [88, 0, 0, 0, 81, 0, 86, 0] },
  pass: { title: 'Выше облаков', cold: 1, chords: [[31, 58, 62, 69], [39, 58, 62, 67], [34, 60, 62, 65], [33, 57, 60, 65]], arp: [0, 1, 2, 3, 1, 3, 2, 1], lead: [82, 0, 81, 77, 0, 74, 77, 0] }
};

/* ── Станции ── parts: [часть, тактов, слои]. Песня идёт по часам, даже когда её не слушают: вернулся на волну, а там уже припев.
   Ноты в MIDI; lead и tune: [шаг, нота, длина] на восемь тактов по 16 шагов */
const STATIONS = [
  { id: 'neon', vol: .92, name: 'Неон ФМ', freq: '104,7', bpm: 104, kit: 'npad cpad nbass narp nlead bell kick ksoft snare rim hat ohat' },
  { id: 'north', vol: .84, name: 'Север', freq: '98,2', bpm: 66, kit: 'cpad bell glass deep ksoft gale', songs: [
    { title: 'Полярная станция', ch: [[28, 55, 59, 62, 66], [36, 55, 59, 62, 64], [31, 55, 57, 59, 62], [38, 57, 62, 64, 67]], ice: [91, 95, 98, 100, 103],
      bells: [[[0, 83], [6, 78]], [[4, 79]], [[0, 76], [6, 74], [12, 79]], [[8, 71]], [[0, 81], [6, 78]], [[2, 74], [10, 76]], [[0, 76], [8, 69]], [[6, 71]]],
      parts: [['вступление', 4, 'pad gale one'], ['тема', 8, 'pad bell low'], ['сердце', 8, 'pad bell low heart ice'], ['спад', 4, 'pad gale one'], ['тема', 8, 'pad bell low heart ice high'], ['хвост', 4, 'pad gale one']] },
    { title: 'Иней на проводах', ch: [[30, 57, 61, 64, 68], [38, 57, 61, 64, 66], [33, 57, 59, 61, 64], [40, 59, 64, 66, 69]], ice: [90, 93, 97, 100, 102],
      bells: [[[0, 73], [3, 76], [6, 80], [9, 85]], [[0, 80], [6, 76]], [[0, 74], [3, 78], [6, 81], [9, 85]], [[4, 78], [10, 73]], [[0, 73], [3, 76], [6, 81], [9, 83]], [[2, 80]], [[0, 71], [3, 76], [6, 78], [9, 83]], [[6, 76], [12, 71]]],
      parts: [['вступление', 4, 'pad low one'], ['тема', 8, 'pad bell low ice'], ['сердце', 8, 'pad bell low heart ice high'], ['спад', 4, 'gale one low'], ['тема', 8, 'pad bell low heart ice'], ['хвост', 4, 'pad gale one']] }] },
  { id: 'wave', vol: .82, name: 'Синтвейв', freq: '101,3', bpm: 112, kit: 'spad sbass pluck slead kick gate hat ohat tom crash', songs: [
    { title: 'Последний закат', ch: [[33, 57, 60, 64], [29, 57, 60, 65], [36, 55, 60, 64], [31, 55, 59, 62]], chB: [[29, 57, 60, 65], [31, 55, 59, 62], [33, 57, 60, 64], [28, 55, 59, 64]], bass: 'r.r.R.r.r.r.R.r.', bassB: 'r.rrR.rrr.rrR.rr',
      lead: [[0, 76, 6], [6, 74, 2], [8, 72, 4], [12, 69, 4], [16, 71, 6], [22, 72, 2], [24, 74, 8], [32, 76, 6], [38, 79, 2], [40, 76, 4], [44, 72, 4], [48, 71, 12], [60, 67, 4], [64, 69, 4], [68, 72, 4], [72, 76, 6], [78, 77, 2], [80, 79, 6], [86, 77, 2], [88, 74, 8], [96, 76, 10], [106, 74, 2], [108, 72, 4], [112, 71, 4], [116, 72, 4], [120, 69, 8]],
      parts: [['вступление', 8, 'pad arp hat'], ['куплет', 16, 'pad arp bass drum'], ['припев', 16, 'pad arp bass drum lead B'], ['спад', 8, 'pad arp soft B'], ['припев', 16, 'pad arp bass drum lead high B'], ['хвост', 8, 'pad arp bass hat']] },
    { title: 'Хром и ветер', ch: [[28, 55, 59, 64], [28, 55, 59, 66], [36, 55, 60, 64], [38, 57, 62, 66]], chB: [[33, 57, 60, 64], [36, 55, 60, 64], [31, 55, 59, 62], [38, 57, 62, 66]], bass: 'r..r..R.r..r..R.', bassB: 'r.rrR.rrr.rrR.rr',
      lead: [[0, 76, 4], [4, 79, 4], [8, 81, 8], [16, 79, 6], [22, 76, 2], [24, 72, 8], [32, 74, 6], [38, 76, 2], [40, 79, 8], [48, 78, 8], [56, 74, 8], [64, 76, 4], [68, 79, 4], [72, 83, 8], [80, 84, 6], [86, 83, 2], [88, 79, 8], [96, 83, 4], [100, 81, 2], [102, 79, 2], [104, 74, 8], [112, 76, 4], [116, 78, 4], [120, 74, 8]],
      parts: [['вступление', 8, 'arp bass hat'], ['куплет', 16, 'pad arp bass drum'], ['припев', 16, 'pad arp bass drum lead B'], ['спад', 8, 'pad soft B'], ['припев', 16, 'pad arp bass drum lead high B'], ['хвост', 8, 'pad arp hat']] }] },
  { id: 'lofi', vol: 1, name: 'Лоу-фай', freq: '92,0', bpm: 78, swing: .34, kit: 'ep ubass gtr kdust sdust hdust vinyl', songs: [
    { title: 'Чай на кухне', ch: [[38, 53, 57, 60, 64], [31, 53, 57, 59, 64], [36, 52, 55, 59, 62], [33, 55, 59, 60, 64]], chB: [[41, 57, 60, 64, 67], [40, 55, 59, 62, 66], [33, 55, 58, 61, 64], [38, 53, 57, 60, 64]], kick: 'X......x..X.....',
      tune: [[2, 76, 2], [4, 74, 2], [6, 72, 5], [20, 71, 2], [22, 69, 5], [28, 67, 2], [30, 69, 2], [32, 71, 6], [40, 67, 6], [58, 64, 2], [60, 67, 2], [62, 69, 2], [66, 76, 2], [68, 77, 2], [70, 76, 2], [72, 72, 6], [82, 74, 2], [84, 76, 2], [86, 74, 2], [88, 69, 7], [96, 67, 8], [106, 64, 2], [108, 67, 4], [112, 64, 10]],
      parts: [['вступление', 4, 'ep'], ['куплет', 8, 'ep bass drum'], ['тема', 8, 'ep bass drum tune'], ['спад', 4, 'ep B bass'], ['куплет', 8, 'ep bass drum B'], ['тема', 8, 'ep bass drum tune ghost'], ['хвост', 4, 'ep bass']] },
    { title: 'Снег за окном', ch: [[41, 57, 60, 64, 67], [40, 55, 59, 62, 66], [38, 53, 57, 60, 64], [36, 52, 55, 59, 62]], chB: [[34, 53, 57, 60, 62], [33, 52, 55, 60, 64], [31, 53, 58, 62, 65], [36, 52, 58, 62, 64]], kick: 'X..x......X..x..',
      tune: [[0, 72, 3], [3, 74, 1], [4, 76, 6], [12, 74, 2], [14, 71, 6], [26, 69, 2], [28, 71, 2], [30, 72, 2], [32, 69, 6], [40, 65, 5], [50, 64, 2], [52, 67, 2], [54, 71, 8], [64, 72, 3], [67, 74, 1], [68, 79, 6], [78, 76, 2], [80, 74, 8], [90, 72, 2], [92, 69, 4], [98, 67, 2], [100, 69, 2], [102, 72, 6], [114, 71, 2], [116, 67, 9]],
      parts: [['вступление', 4, 'ep'], ['куплет', 8, 'ep bass drum'], ['тема', 8, 'ep bass drum tune'], ['спад', 4, 'ep B'], ['куплет', 8, 'ep bass drum B ghost'], ['тема', 8, 'ep bass drum tune'], ['хвост', 4, 'ep bass']] }] },
  { id: 'drive', vol: .76, name: 'Драйв', freq: '107,1', bpm: 172, kit: 'reese dsub stab zap dpad kfast sfast hat ohat ride crash riser', songs: [ // ch и bass: сдвиг от основного тона
    { title: 'Красная зона', root: 28, ch: [0, 0, 8, 10], bass: [[0, 0, 6], [10, 0, 4], [16, 3, 4], [22, 0, 5], [28, -2, 4], [32, 0, 6], [42, 0, 4], [48, 8, 7], [56, 10, 8]], stab: '...x..x......x..', kick: ['X.........X.....', 'X..x......X.....'], arp: [12, 15, 19, 22, 24, 22, 19, 15],
      parts: [['вступление', 8, 'hat pad arp'], ['разгон', 8, 'hat drum pad arp rise'], ['газ', 16, 'drum bass stab'], ['газ', 16, 'drum bass stab arp ride'], ['спад', 8, 'pad arp'], ['разгон', 8, 'hat pad arp rise'], ['газ', 16, 'drum bass stab ride'], ['газ', 16, 'drum bass arp ride'], ['хвост', 8, 'drum pad']] },
    { title: 'Турбояма', root: 30, ch: [0, -4, 3, -2], bass: [[0, 0, 3], [4, 0, 2], [10, 0, 5], [16, -4, 3], [20, -4, 2], [26, -4, 5], [32, 3, 3], [36, 3, 2], [42, 3, 5], [48, -2, 3], [52, -2, 2], [58, -2, 6]], stab: 'x.....x.....x...', kick: ['X.....x...X.....', 'X.X.......X..x..'], arp: [24, 19, 15, 12, 19, 15, 24, 22],
      parts: [['вступление', 8, 'drum pad'], ['разгон', 8, 'hat drum pad arp rise'], ['газ', 16, 'drum bass stab ride'], ['спад', 8, 'pad stab'], ['разгон', 8, 'hat pad arp rise'], ['газ', 16, 'drum bass stab arp'], ['газ', 16, 'drum bass arp ride'], ['хвост', 8, 'drum pad']] }] },
  { id: 'ether', vol: .8, name: 'Эфир', freq: '88,5', bpm: 75, kit: 'box talk bell' }
];
const WALTZ = [[0, 76], [4, 72], [8, 69], [12, 71], [16, 72], [20, 74], [24, 76], [36, 77], [40, 76], [44, 74], [48, 72], [60, 71], [64, 69], [68, 72], [72, 76], [76, 81], [80, 79], [84, 76], [88, 74], [92, 71], [96, 72]];
const MORSE = { D: '-..', E: '.', F: '..-.', I: '..', N: '-.', O: '---', R: '.-.', T: '-', 3: '...--', 4: '....-' }, SCENE = { 0: 'Позывные', 15: 'Голос без имени', 20: 'Сигналы времени' }, FAR = [['Вальс из ниоткуда', WALTZ], ['Закат по памяти', STATIONS[2].songs[0].lead], ['Снег издалека', STATIONS[3].songs[1].tune]]; // шкатулка в «Эфире» вспоминает и мелодии соседних станций

/* ── Кирпичи звука ── Работают и вживую, и в заготовке */
let NB; // общий белый шум
function tone(x, to, type, f, t, d, g, { cut, q = 3, a = .004, det = 0, slide, hold = 0, pan } = {}) {
  const o = x.createOscillator(), k = x.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + d); o.detune.value = det; k.gain.setValueAtTime(0, t); k.gain.linearRampToValueAtTime(g, t + a); if (hold) k.gain.setValueAtTime(g, t + hold); k.gain.exponentialRampToValueAtTime(.0008, t + d); let e = o.connect(k);
  if (cut) { const b = x.createBiquadFilter(); b.type = 'lowpass'; b.frequency.setValueAtTime(cut, t); b.frequency.exponentialRampToValueAtTime(Math.max(120, cut * .3), t + d); b.Q.value = q; e = e.connect(b); } if (pan !== undefined) { const p = x.createStereoPanner(); p.pan.value = pan; e = e.connect(p); } e.connect(to); o.start(t); o.stop(t + d + .02); return o;
}
function puff(x, to, t, d, g, type, f, q = .7, { a = 0, glide, pan, hold = 0 } = {}) {
  const s = x.createBufferSource(), b = x.createBiquadFilter(), k = x.createGain(); s.buffer = NB; s.loop = true; b.type = type; b.frequency.setValueAtTime(f, t); if (glide) b.frequency.exponentialRampToValueAtTime(glide, t + d); b.Q.value = q; if (a) { k.gain.setValueAtTime(.0008, t); k.gain.exponentialRampToValueAtTime(g, t + a); } else k.gain.setValueAtTime(g, t); if (hold) k.gain.setValueAtTime(g, t + hold); k.gain.exponentialRampToValueAtTime(.0008, t + d);
  let e = s.connect(b).connect(k); if (pan !== undefined) { const p = x.createStereoPanner(); p.pan.value = pan; e = e.connect(p); } e.connect(to); s.start(t, Math.random() * 2.5); s.stop(t + d + .03); return s;
}
const filt = (x, to, type, f, q = 0) => { const b = x.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; };
const shape = (x, to, k) => { const s = x.createWaveShaper(), c = new Float32Array(1025); for (let i = 0; i < 1025; i++) c[i] = Math.tanh((i / 512 - 1) * k) / Math.tanh(k); s.curve = c; s.connect(to); return s; };
const swell = (x, to, a, h, e, g) => { const k = x.createGain(); k.gain.setValueAtTime(0, 0); k.gain.linearRampToValueAtTime(g, a); k.gain.setValueAtTime(g, h); k.gain.linearRampToValueAtTime(0, e); k.connect(to); return k; }; // нарастание, полка, спад
const saws = (x, to, f, L, d, g, type = 'sawtooth') => L.forEach(([c, p]) => { const o = x.createOscillator(), k = x.createGain(), s = x.createStereoPanner(); o.type = type; o.frequency.value = f; o.detune.value = c; k.gain.value = g; s.pan.value = p; o.connect(k).connect(s).connect(to); o.start(0); o.stop(d); }); // [расстройка, место в стерео]
const glassy = (x, to, f, L, g) => { for (const [r, a, d, p] of L) tone(x, to, 'sine', f * r, 0, d, g * a, { a: .002, pan: p }); }; // негармоничные обертоны дают стекло и колокол
const fmv = (x, to, f, r, i0, i1, ti, d, g, a) => { const m = x.createOscillator(), k = x.createGain(), c = tone(x, to, 'sine', f, 0, d, g, { a }); m.frequency.value = f * r; k.gain.setValueAtTime(i0 * f * r, 0); k.gain.exponentialRampToValueAtTime(i1 * f * r, ti); m.connect(k).connect(c.frequency); m.start(0); m.stop(d); };
const drum = (x, to, f0, f1, f2, d, g, click) => { const s = x.createOscillator(), k = x.createGain(); s.frequency.setValueAtTime(f0, 0); s.frequency.exponentialRampToValueAtTime(f1, .055); s.frequency.exponentialRampToValueAtTime(f2, d); k.gain.setValueAtTime(0, 0); k.gain.linearRampToValueAtTime(g, .0015); k.gain.setValueAtTime(g, .02); k.gain.exponentialRampToValueAtTime(.0008, d); s.connect(k).connect(to); s.start(0); s.stop(d); if (click) puff(x, to, 0, .012, click, 'highpass', 1800); };
const METAL = [5231, 7139, 9203];

/* ── Тембры ── [каналов, секунд, нота образца, рисунок]. Рисуются один раз, дальше меняется только высота */
const KIT = {
  kick: [1, .4, 0, (x, o) => drum(x, o, 170, 56, 44, .38, .95, .22)],
  ksoft: [1, .6, 0, (x, o) => drum(x, filt(x, o, 'lowpass', 420), 92, 50, 41, .55, .95)],
  kdust: [1, .3, 0, (x, o) => drum(x, shape(x, filt(x, o, 'lowpass', 1700), 2.2), 125, 60, 50, .26, .7, .2)],
  kfast: [1, .24, 0, (x, o) => drum(x, shape(x, o, 1.6), 210, 66, 50, .21, .9, .4)],
  snare: [1, .3, 0, (x, o) => { puff(x, o, 0, .22, .55, 'bandpass', 1900, .6); puff(x, o, 0, .12, .2, 'highpass', 5200); tone(x, o, 'triangle', 215, 0, .12, .5, { slide: 130 }); }],
  gate: [2, .36, 0, (x, o) => { for (const p of [-.6, .6]) puff(x, o, 0, .3, .30, 'bandpass', p < 0 ? 1500 : 2300, .4, { hold: .19, pan: p }); puff(x, o, 0, .05, .4, 'highpass', 3000); tone(x, o, 'triangle', 205, 0, .13, .75, { slide: 150 }); }],
  sdust: [1, .22, 0, (x, o) => { const f = filt(x, o, 'lowpass', 4800); puff(x, f, 0, .16, .5, 'bandpass', 1350, .5); tone(x, f, 'triangle', 215, 0, .09, .5, { slide: 165 }); }],
  sfast: [1, .24, 0, (x, o) => { const s = shape(x, o, 1.8); tone(x, s, 'triangle', 238, 0, .10, .7, { slide: 178 }); puff(x, s, 0, .17, .42, 'highpass', 1700); puff(x, s, 0, .03, .4, 'bandpass', 4200, .8); }],
  rim: [1, .5, 0, (x, o) => { puff(x, o, 0, .40, .30, 'bandpass', 3100, .6); tone(x, o, 'sine', 520, 0, .05, .35, { slide: 380 }); }],
  hat: [1, .08, 0, (x, o) => { puff(x, o, 0, .045, .6, 'highpass', 8000); for (const f of METAL) tone(x, o, 'square', f, 0, .03, .035, { a: .001 }); }],
  ohat: [1, .32, 0, (x, o) => { puff(x, o, 0, .26, .5, 'highpass', 7200); for (const f of METAL) tone(x, o, 'square', f, 0, .2, .025, { a: .001 }); }],
  hdust: [1, .1, 0, (x, o) => puff(x, filt(x, o, 'lowpass', 8200), 0, .05, .6, 'highpass', 5200)],
  ride: [1, .7, 0, (x, o) => { const h = filt(x, o, 'highpass', 4200); for (const f of [2213, 3307, 4129, 5417, 6893, 8011]) tone(x, h, 'square', f, 0, .55, .05, { a: .001 }); puff(x, h, 0, .35, .10, 'highpass', 7000); }],
  crash: [2, 2.4, 0, (x, o) => { for (const p of [-.7, .7]) puff(x, o, 0, 2.2, .34, 'highpass', p < 0 ? 3600 : 4700, .5, { pan: p }); }],
  tom: [1, .4, 45, (x, o) => drum(x, o, 190, 112, 82, .34, .8, .1)],
  riser: [2, 5.6, 0, (x, o) => { for (const p of [-.6, .6]) puff(x, o, 0, 5.55, .34, 'bandpass', 500 + p * 90, 1.4, { a: 5.4, glide: 9000, pan: p }); }],
  gale: [2, 8, 0, (x, o) => { for (const p of [-.8, .8]) puff(x, swell(x, o, 3.4, 4.4, 7.9, .5), 0, 7.95, .5, 'bandpass', p < 0 ? 340 : 520, 1.6, { hold: 7.8, glide: p < 0 ? 820 : 300, pan: p }); }],
  // Неон ФМ
  npad: [2, 8, 57, (x, o) => saws(x, filt(x, swell(x, o, .5, 7, 7.95, 1), 'lowpass', 1500), hz(57), [[-11, -.7], [-4, -.2], [5, .3], [12, .7]], 8, .16)],
  nbass: [1, .5, 38, (x, o) => { tone(x, o, 'sawtooth', hz(38), 0, .34, .62, { cut: 1500 }); tone(x, o, 'square', hz(26), 0, .30, .28, { cut: 340 }); }],
  narp: [2, .45, 69, (x, o) => { for (const p of [-1, 1]) tone(x, o, 'sawtooth', hz(69), 0, .34, .4, { cut: 4800 - p * 400, det: p * 7, pan: p * .35 }); }],
  nlead: [2, .9, 74, (x, o) => { for (const p of [-1, 1]) tone(x, o, 'square', hz(74), 0, .8, .28, { cut: 3800, det: p * 9, a: .012, pan: p * .4 }); }],
  // Холодный набор: «Север» и зимние темы «Неона»
  cpad: [2, 9, 60, (x, o) => { const f = filt(x, swell(x, o, 1.1, 6.2, 8.95, 1), 'lowpass', 500); f.frequency.setValueAtTime(500, 0); f.frequency.linearRampToValueAtTime(1500, 3.2); f.frequency.linearRampToValueAtTime(600, 9); saws(x, f, hz(60), [[-9, -.8], [-3, .4], [4, -.3], [10, .8]], 9, .13); saws(x, f, hz(72), [[-5, .6], [6, -.6]], 9, .07, 'triangle'); puff(x, f, 0, 8.95, .035, 'bandpass', 2600, 2, { hold: 8 }); }],
  bell: [2, 4.6, 81, (x, o) => glassy(x, o, hz(81), [[1, 1, 4.2, -.1], [1.003, .5, 3.6, .3], [2.756, .42, 2.3, -.4], [5.404, .22, 1.1, .5], [8.933, .09, .45, 0]], .34)],
  glass: [2, 3.4, 93, (x, o) => glassy(x, o, hz(93), [[1, 1, 3, .5], [1.006, .8, 2.6, -.5], [2.41, .18, 1.2, 0]], .24)],
  deep: [1, 12, 33, (x, o) => { const e = swell(x, o, 1.2, 10, 11.9, .8); saws(x, e, hz(33), [[0, 0]], 12, .8, 'sine'); saws(x, e, hz(45), [[3, 0]], 12, .16, 'triangle'); }],
  // Синтвейв
  spad: [2, 4.8, 60, (x, o) => saws(x, filt(x, swell(x, o, .06, 3.9, 4.75, 1), 'lowpass', 2700), hz(60), [[-15, -.8], [-8, .5], [-3, -.3], [4, .3], [9, -.5], [16, .8]], 4.8, .11)],
  sbass: [1, .42, 33, (x, o) => { tone(x, o, 'sawtooth', hz(33), 0, .36, .6, { cut: 2100, q: 5 }); tone(x, o, 'square', hz(33), 0, .30, .34, { cut: 700, det: 6 }); tone(x, o, 'sine', hz(33), 0, .34, .3); }],
  pluck: [1, .4, 72, (x, o) => { tone(x, o, 'sawtooth', hz(72), 0, .32, .4, { cut: 6200, q: 4 }); tone(x, o, 'square', hz(72), 0, .26, .26, { cut: 3600, det: 8 }); }],
  slead: [2, 2.6, 76, (x, o) => { const f = filt(x, swell(x, o, .012, 1.9, 2.55, 1), 'lowpass', 4300, 1), v = x.createOscillator(), k = x.createGain(); v.frequency.value = 5.6; k.gain.setValueAtTime(0, .22); k.gain.linearRampToValueAtTime(11, .6); v.connect(k); v.start(0); for (const [c, p, t] of [[-8, -.5, 'sawtooth'], [8, .5, 'sawtooth'], [0, 0, 'square']]) { const q = x.createOscillator(), g = x.createGain(), s = x.createStereoPanner(); q.type = t; q.frequency.value = hz(76); q.detune.value = c; k.connect(q.detune); g.gain.value = t === 'square' ? .16 : .26; s.pan.value = p; q.connect(g).connect(s).connect(f); q.start(0); q.stop(2.6); } }],
  // Лоу-фай
  ep: [2, 3.2, 60, (x, o) => { for (const p of [-1, 1]) { const s = x.createStereoPanner(); s.pan.value = p * .45; s.connect(o); const l = filt(x, s, 'lowpass', 3400); fmv(x, l, hz(60) * (1 + p * .001), 1, 1.5, .18, 1.1, 3, .30, .004); fmv(x, l, hz(60) * (1 - p * .001), 14, .16, .001, .09, .5, .12, .001); } }],
  ubass: [1, 1.5, 33, (x, o) => { const f = filt(x, o, 'lowpass', 620); tone(x, f, 'triangle', hz(33), 0, 1.3, .85, { a: .008 }); tone(x, f, 'sine', hz(45), 0, .5, .25); puff(x, f, 0, .03, .25, 'bandpass', 700); }],
  gtr: [1, 1.8, 69, x => { const sr = x.sampleRate, n = Math.floor(sr * 1.8), b = x.createBuffer(1, n, sr), y = b.getChannelData(0), P = sr / hz(69) - .5, L = Math.floor(P), fr = P - L, R = rng(69), D = new Float32Array(L + 1); let w = 0, z = 0; for (let i = 0; i <= L; i++) { w += (R() * 2 - 1 - w) * .42; D[i] = w * 1.6; } for (let i = 0, p = 0; i < n; i++) { const a = D[p], v = a + (D[(p + 1) % (L + 1)] - a) * (1 - fr); D[p] = (v + z) * .49675; z = v; y[i] = v * Math.min(1, i / 60, (n - i) / 3000); p = (p + 1) % (L + 1); } return b; }], // струна Карплуса
  vinyl: [2, 5.3, 0, x => { const sr = x.sampleRate, n = Math.floor(sr * 5.3), b = x.createBuffer(2, n, sr), R = rng(33), Y = [0, 1].map(c => b.getChannelData(c)); for (const y of Y) { let p = 0, q = 0; for (let i = 0; i < n; i++) { p += (R() * 2 - 1 - p) * .16; q += (p - q) * .02; y[i] = (p - q) * .05; } } for (let k = 0; k < 190; k++) { const at = Math.floor(R() * n), big = R() < .13, a = (big ? .5 : .14) * (.4 + R()), pan = R(), L = Math.floor(sr * (big ? .0022 : .0007)), f = 1800 + R() * 3800; for (let i = 0; i < L; i++) { const v = a * Math.sin(TAU * f * i / sr) * Math.exp(-i / L * 4.5); Y[0][(at + i) % n] += v * (1 - pan * .7); Y[1][(at + i) % n] += v * (.3 + pan * .7); } } return b; }],
  // Драйв
  reese: [2, 2.8, 28, (x, o) => { for (const p of [-1, 1]) { const s = x.createStereoPanner(); s.pan.value = p * .55; s.connect(o); const f = filt(x, shape(x, filt(x, s, 'highpass', 70), 2.6), 'lowpass', 800, 5), l = x.createOscillator(), k = x.createGain(); l.frequency.value = .62 + p * .09; k.gain.value = 480; l.connect(k).connect(f.frequency); l.start(0); saws(x, f, hz(28), [[-19 * p, 0], [2, 0], [17 * p, 0]], 2.8, .24); saws(x, f, hz(40), [[9 * p, 0]], 2.8, .14, 'square'); } }],
  dsub: [1, 2, 28, (x, o) => saws(x, shape(x, o, 1.3), hz(28), [[0, 0]], 2, .85, 'sine')],
  stab: [2, .7, 64, (x, o) => [0, 3, 7, 10].forEach((n, i) => { for (const p of [-1, 1]) tone(x, o, 'sawtooth', hz(64 + n), 0, .42, .16, { cut: 4600, det: p * (7 + i), pan: p * .6, q: 2 }); })],
  zap: [1, .22, 76, (x, o) => { tone(x, o, 'square', hz(76), 0, .15, .34, { cut: 5200, q: 6 }); tone(x, o, 'sawtooth', hz(76), 0, .12, .24, { cut: 3000, det: 9 }); }],
  dpad: [2, 6, 64, (x, o) => { const f = filt(x, swell(x, o, .3, 5, 5.9, 1), 'lowpass', 2100); saws(x, f, hz(64), [[-12, -.8], [-2, .3], [11, .8]], 6, .12); saws(x, f, hz(71), [[-9, .6], [8, -.6]], 6, .09); }],
  // Эфир: шкатулка и голос, в котором не разобрать слов
  box: [1, 1.9, 76, (x, o) => { for (const [r, a, d] of [[1, 1, 1.7], [3.01, .32, .7], [6.13, .13, .25]]) tone(x, o, 'sine', hz(76) * r, 0, d, .5 * a, { a: .002 }); }],
  talk: [1, 6.4, 0, (x, o) => {
    const R = rng(885), s = x.createOscillator(), e = x.createGain(), V = [[730, 1090, 2440], [530, 1840, 2480], [300, 870, 2240], [440, 1020, 2240], [270, 2290, 3010], [640, 1190, 2390]], F = V[0].map((f, i) => { const g = x.createGain(), b = filt(x, g, 'bandpass', f, 9 + i); g.gain.value = [1, .55, .3][i]; g.connect(o); e.connect(b); return b; }); s.type = 'sawtooth'; s.connect(e); s.start(0); s.stop(6.4); e.gain.value = 0;
    for (let t = .15; t < 6;) { const d = .09 + R() * .13, v = V[Math.floor(R() * 6)]; s.frequency.setTargetAtTime(104 + 22 * Math.sin(t * 1.9) + R() * 14, t, .03); F.forEach((b, i) => b.frequency.setTargetAtTime(v[i], t, .022)); e.gain.setTargetAtTime(1.5 + R() * .8, t, .012); e.gain.setTargetAtTime(.02, t + d * .72, .014); if (R() < .4) puff(x, o, t + d * .85, .05, .12, 'bandpass', 3400, 1); t += d + (R() < .17 ? .28 + R() * .3 : .02); }
  }]
};
const READY = { gtr: 1, vinyl: 1 }; // эти рисунки сами возвращают готовый буфер

/* ── Партитуры ── q: время t, шаг b и его длина st, такт bar, такт внутри части k, слои has. Каждые 8 тактов рисунок меняется */
const on = (p, b) => ({ X: 1, x: .72, o: .4 })[p[b % p.length]] || 0, up = (n, lo) => n < lo ? n + 12 : n;
const PLAY = {
  neon(S, { t, b, i, bar, st, R }) { // слои открываются от скорости и заноса, гармония и мелодия от места
    const T = TRACKS[S.zone] || TRACKS.district, ch = T.chords[(bar >> 1) % 4], E = S.level, B = S.bus.neon, cold = T.cold, vr = (bar >> 3) % 4, rest = bar % 32 > 28, half = cold || vr === 2, hit = (a, v) => { S.hit16[a] = Math.max(S.hit16[a], v); };
    if (E > .10 && !rest && b % 4 === 0 && (!cold || b % 8 === 0 || E > .6)) { S.smp(cold ? 'ksoft' : 'kick', t, 0, B.kick); hit(0, 1); hit(2, .7); } if (E > .5 && !rest && !cold && bar % 4 === 3 && b === 14) S.smp('kick', t, 0, B.dry, .38);
    if (E > .26 && !rest && b % (half ? 16 : 8) === (half ? 8 : 4)) { if (cold) S.smp('rim', t, 0, B.rim); else S.smp('snare', t, 0, B.snare); hit(12, 1); hit(14, .8); } if (E > .45 && !cold && bar % 8 === 7 && b > 11) S.smp('snare', t, 0, B.mid, .30 + .14 * (b - 11));
    if (!b && bar % 2 === 0) for (const n of ch.slice(1)) S.smp(cold ? 'cpad' : 'npad', t, vr === 2 ? up(n, 58) : n, cold ? B.wet : B.mid, cold ? .24 : .17, { len: st * 32, rel: .5 });
    if (cold ? b % 4 === 0 || (E > .55 && b % 2 === 0) : b % 2 === 0 || E > .5 || (vr === 1 && E > .4 && b % 4 === 3)) { S.smp('nbass', t, ch[0] + (b % 8 === 6 ? 12 : vr === 3 && b === 14 ? 7 : 0), B.low, .58, { len: st * (cold ? 2.6 : 1.4) }); hit(1 + b % 4, .8); }
    if (E > (cold ? .4 : .66) && i % 2 === 0) { const k = (i >> 1) % 8, n = T.lead[vr % 2 && bar % 2 ? (k + 2) % 8 : k]; if (n && bar % 4 < 3) S.smp(cold ? 'bell' : 'nlead', t, n, B.echo, cold ? .40 * smooth(.4, .8, E) : .46 * smooth(.66, .9, E), { len: st * (cold ? 10 : 3), rel: cold ? .5 : .06 }); hit(17, .7); }
    if (E > .16 && (!cold || b % 2 === 0)) { const a = T.arp[(vr % 2 ? 15 - i % 16 : i) % 8], n = ch[1 + a % 3] + (a === 3 ? 24 : 12) + (vr === 1 && i % 4 === 2 ? 12 : 0), g = smooth(.16, .5, E); if (cold) S.smp('bell', t, n, B.echo, .15 * g, { len: .8, rel: .3 }); else S.smp('narp', t, n, i % 3 ? B.mid : B.echo, .32 * g, { len: st * 1.7 }); hit(8 + i % 8, .35 + E * .5); }
    if (E > (cold ? .5 : .36) && (!cold || b % 2 === 0)) { const op = b % 4 === 2; S.smp(op && !cold ? 'ohat' : 'hat', t, 0, op && !cold ? B.ohat : cold || R() < .4 ? B.soft : B.hat, undefined, { len: st * .9 }); hit(20, op ? .8 : .4); hit(22, .3); }
  },
  north(S, { t, b, bar, k, song, has, R, st }) {
    const B = S.bus.north, c = song.ch[(bar >> 1) % 4], odd = bar % 2;
    if (!b && !odd) { if (has('pad')) c.slice(1).forEach(n => S.smp('cpad', t, n, B.wet, .26, { len: st * 32, rel: 2 })); if (has('low')) S.smp('deep', t, up(c[0], 30), B.dry, .30, { len: st * 31, rel: 1.4 }); if (has('gale')) S.smp('gale', t, 0, B.gale); }
    if (has('bell')) for (const [s, n] of song.bells[bar % 8]) if (s === b) S.smp('bell', t + R() * .02, k > 7 && R() < .3 ? n - 12 : n, B.echo, .64 * (.75 + R() * .35)); if (has('one') && !odd && (b === 0 || b === 6)) S.smp('bell', t, c[b ? 4 : 2] + 12, B.echo, .52);
    if (has('heart') && (b === 0 || b === 3)) S.smp('ksoft', t, 0, b ? B.beat : B.heart); if (has('ice') && b % 4 === 2) S.smp('glass', t + R() * .03, song.ice[Math.floor(R() * 5)], B.wet, .12 + R() * .14, { len: .5, rel: .4 }); if (has('high') && b % 8 === 5) S.smp('glass', t, c[1 + Math.floor(R() * 4)] + 24, B.echo, .42, { len: 1.6, rel: .6 });
  },
  wave(S, { t, b, bar, k, song, has, st, last }) {
    const B = S.bus.wave, c = (has('B') ? song.chB : song.ch)[bar % 4], drum = has('drum'), run = k > 7;
    if (drum && (has('B') && run ? b % 4 === 0 : on(k % 4 === 3 ? 'X.....x.X.x.....' : 'X.......X.x.....', b))) { S.smp('kick', t, 0, B.kick); B.pump.gain.setTargetAtTime(.34, t, .008); B.pump.gain.setTargetAtTime(1, t + .07, .11); } // бочка на миг прижимает пады, отсюда «дыхание»
    if (drum && b % 8 === 4) S.smp('gate', t, 0, B.gate); if (drum || has('hat')) { if (b % 4 === 2) S.smp('ohat', t, 0, B.ohat, undefined, { len: st }); else if (run || b % 2 === 0) S.smp('hat', t, 0, b % 4 ? B.soft : B.hat); }
    if (!b && has('pad')) for (const n of c.slice(1)) S.smp('spad', t, n, B.pump, has('soft') ? .38 : .29, { len: st * 16, rel: .3 }); if (has('bass')) { const s = (run || has('B') ? song.bassB : song.bass)[b]; if (s !== '.') S.smp('sbass', t, up(c[0], 31) + (s === 'R' ? 12 : 0), B.dry, .84, { len: st * 1.4 }); }
    if (has('lead')) { const p = bar % 8 * 16 + b; for (const [s, n, L] of song.lead) if (s === p) { S.smp('slead', t, n, B.echo, .34, { len: st * L * .94, rel: .12 }); if (has('high') && L > 3) S.smp('pluck', t + st * 2, n + 12, B.echo, .30); } } if (has('soft') && !b && k % 2 === 0) S.smp('slead', t, c[3] + 12, B.echo, .20, { len: st * 14, rel: .5, a: .4 });
    if (has('arp')) { const n = [c[1], c[2], c[3], c[1] + 12, c[2] + 12, c[3] + 12]; S.smp('pluck', t, n[[0, 1, 2, 3, 4, 3, 2, 1, 0, 2, 1, 3, 2, 4, 3, 5][(b + (run ? 4 : 0)) % 16]] + 12, b % 3 ? B.pump : B.echo, (has('soft') ? .52 : .42) * (b % 4 ? .75 : 1), { len: st * 1.8 }); }
    if (last && drum && b > 9 && b % 2 === 0) S.smp('tom', t, 62 - b * 2, B.tom); if (!b && !k && drum) S.smp('crash', t, 0, B.crash);
  },
  lofi(S, { t, b, bar, k, song, has, R, st, last }) {
    const B = S.bus.lofi, C = has('B') ? song.chB : song.ch, c = C[bar % 4], h = t + R() * .012, odd = k % 2; if (!b && !S.lp) S.lp = S.loop('vinyl', B.dust);
    if (has('ep')) { if (!b) c.slice(1).forEach((n, i) => S.smp('ep', t + i * .014, n, B.mid, .48 - i * .03, { len: st * (odd ? 9 : 13), rel: .3 })); else if (b === (odd ? 10 : 7)) c.slice(2).forEach((n, i) => S.smp('ep', t + i * .008, n, B.mid, .27, { len: st * 3, rel: .2 })); }
    if (has('bass')) { const n = up(c[0], 33), next = up(C[(bar + 1) % 4][0], 33), w = { 0: [n, .80, 5], 7: [n, .54, 2.4], 10: [n + (odd ? 7 : 12), .60, 3], 14: [next + (odd ? 1 : -1), .50, 1.6] }[b]; if (w) S.smp('ubass', h, w[0], B.dry, w[1], { len: st * w[2] }); } // к следующему такту подходим на полтона
    if (has('drum')) { const kk = last && b > 8 ? 0 : on(song.kick, b); if (kk) S.smp('kdust', h, 0, kk > .8 ? B.kick : B.beat); if (b === 4 || b === 12) S.smp('sdust', h + .012, 0, B.snare); else if ((has('ghost') || k % 4 === 3) && b % 8 === 7) S.smp('sdust', t, 0, B.ghost); if (b % 2 === 0 || (b === 15 && odd)) S.smp('hdust', h, 0, b % 4 || R() < .3 ? B.soft : B.hat); }
    if (has('tune')) { const p = bar % 8 * 16 + b; for (const [s, n, L] of song.tune) if (s === p) S.smp('gtr', h, n, B.echo, .64 * (.8 + R() * .3), { len: st * (L + 1.5), rel: .25 }); }
  },
  drive(S, { t, b, bar, k, song, has, R, st, last }) {
    const B = S.bus.drive, rt = song.root, c = rt + song.ch[(bar >> 1) % 4] + 36, drum = has('drum'), rise = has('rise');
    if (drum) { if (on(song.kick[k % 4 === 3 || k > 7 ? 1 : 0], b) && !(last && b > 7)) { S.smp('kfast', t, 0, B.kick); B.pump.gain.setTargetAtTime(.5, t, .005); B.pump.gain.setTargetAtTime(1, t + .05, .07); } if (b === 4 || b === 12) S.smp('sfast', t, 0, B.snare); else if (k % 4 && (b === 7 || b === 9 || (b === 15 && k % 2))) S.smp('sfast', t, 0, B.ghost); if (last && b > 7 && b % 2 === 0) S.smp('sfast', t, 0, B.mid, .3 + b * .035); }
    if (has('bass')) { const p = bar % 4 * 16 + b; for (const [s, n, L] of song.bass) if (s === p) { S.smp('reese', t, rt + n, B.pump, .19, { len: st * L * .92, rel: .05 }); S.smp('dsub', t, up(rt + n, 27), B.pump, .32, { len: st * L * .9, rel: .05 }); } }
    if (drum || has('hat')) { if (has('ride') && b % 4 === 0) S.smp('ride', t, 0, B.ride, undefined, { len: .3 }); else if (b % 2 === 0) S.smp(b % 8 === 6 ? 'ohat' : 'hat', t, 0, b % 4 ? B.hat : B.soft, undefined, { len: st * 1.6 }); else if (R() < .35) S.smp('hat', t, 0, B.soft); }
    const sv = on(song.stab, b); if (sv && has('stab') && (k % 8 < 6 || k % 2)) S.smp('stab', t, c + (k % 8 === 5 ? 3 : 0), B.echo, .84 * sv); if (has('pad') && !b && bar % 2 === 0) S.smp('dpad', t, c, B.wet, .55, { len: st * 31, rel: .5 });
    if (has('arp')) S.smp('zap', t, rt + 36 + song.arp[(b + bar * 3) % 8] + (k > 7 && b % 4 === 3 ? 12 : 0), b % 3 ? B.mid : B.echo, .50 * (b % 4 ? .7 : 1) * (rise ? .4 + .1 * k : 1));
    if (rise && k === 4 && !b) S.smp('riser', t, 0, B.rise); if (rise && k > 5 && (k > 6 || b % 2 === 0)) S.smp('sfast', t, 0, B.dry, .10 + .03 * b); if (!b && !k && has('bass')) S.smp('crash', t, 0, B.crash);
  },
  ether(S, { t, b, bar, R }) { // без ритма: далёкие станции выплывают из помех и тонут. Шаг 0,2 с, круг 24 такта
    const B = S.bus.ether, x = S.ctx, u = bar % 24, osc = (to, f) => { const o = x.createOscillator(), k = x.createGain(); o.frequency.value = f; k.gain.value = 0; o.connect(k).connect(to); o.start(t); return [o, k.gain]; }; const [name, tune] = FAR[Math.floor(bar / 24) % 3]; if (!b && (SCENE[u] || u === 7)) S.scene = SCENE[u] || name;
    if (b % 4 === 0) B.fade.gain.setTargetAtTime(.35 + .75 * vnoise(bar * 4 + b / 4, 3) ** 1.4, t, .5); if (b % 2 === 0 && R() < .30) { const d = .04 + R() * .06; S.hold(puff(x, B.band, t, d, .10 + R() * .5, 'highpass', 900 + R() * 1800), t + d + .03, 3); }
    if (u === 1 && !b) { const [o, g] = osc(B.fade, 742), d = .068; let p = t + .05; for (const w of 'NEON DRIFT 34') { if (w === ' ') { p += d * 4; continue; } for (const c of MORSE[w]) { g.setTargetAtTime(.20, p, .004); p += d * (c === '-' ? 3 : 1); g.setTargetAtTime(0, p, .004); p += d; } p += d * 2; } o.stop(p + .1); S.hold(o, p + .1, 2); }
    if (u >= 7 && u < 14) { const p = (u - 7) * 16 + b; for (const [s, n] of tune) { if (s === p) S.smp('box', t + R() * .02, n + .18 * Math.sin(p * .13), B.fade, .42); if (s === p - 2 && s % 8 === 0) S.smp('box', t, n - 12, B.fade, .22); } } // шкатулка плывёт, как на старой плёнке
    if ((u === 15 || u === 17) && !b) S.smp('talk', t, 0, B.fade, .42); if (u === 20 && b % 5 === 0) { const L = b === 15 ? .5 : .09; S.hold(tone(x, B.fade, 'sine', 1000, t, L, .20, { hold: L * .9 }), t + L + .02, 2); } if (u === 21 && !b) S.smp('bell', t, 81, B.fade, .5);
    if ((u === 4 || u === 12 || u === 22) && !b) { const [o, g] = osc(B.band, 2400), L = 6 + R() * 4; o.frequency.setValueAtTime(2100 + R() * 500, t); o.frequency.exponentialRampToValueAtTime(260 + R() * 200, t + L * .55); o.frequency.exponentialRampToValueAtTime(1500 + R() * 900, t + L); g.setValueAtTime(0, t); g.linearRampToValueAtTime(.05, t + .8); g.setValueAtTime(.05, t + L - 1); g.linearRampToValueAtTime(0, t + L); o.stop(t + L); S.hold(o, t + L, 2); } // свист несущей
  }
};

/* ── Покрытия ── Доля каждого слоя: качение и его тон, шипение воды, хруст, шипы, шорох скольжения и его тон, визг резины, свист льда */
const SURF = {
  wet: { roll: .014, rf: 230, hiss: 1, crunch: 0, stud: 0, slide: .020, sf: 1700, sq: 1, wh: 0 }, dry: { roll: .046, rf: 320, hiss: .14, crunch: 0, stud: 0, slide: .05, sf: 1300, sq: 1.35, wh: 0 }, puddle: { roll: .060, rf: 380, hiss: 2.4, crunch: 0, stud: 0, slide: .14, sf: 1100, sq: .12, wh: 0 },
  snow: { roll: .21, rf: 190, hiss: 0, crunch: .40, stud: .02, slide: .30, sf: 2300, sq: 0, wh: 0 }, ice: { roll: .035, rf: 460, hiss: 0, crunch: .02, stud: .44, slide: .05, sf: 4300, sq: 0, wh: .16 }, powder: { roll: .46, rf: 130, hiss: 0, crunch: .17, stud: 0, slide: .34, sf: 820, sq: 0, wh: 0 }
};

class Sound {
  constructor() { this.ctx = null; this.on = true; this.level = 0; this.zone = 'district'; this.hit16 = new Float32Array(24); this.mix = { master: 1, engine: 1, tyres: 1, world: 1, music: 1 }; this.kit = {}; this.act = []; this.tuned = -1; this.w = {}; this.was = { rpm: 900, bump: 0, pud: -9, hot: false }; this.quiet = {}; this.cut = this.flare = this.ground = this.jolt = 0; } // jolt: самая сильная кочка с прошлого пересчёта, иначе на 144 кадрах их теряли бы
  get radio() { return this.rd; } set radio(r) { this.rd = r; if (r) r.wake = () => this.start(); if (this.ctx) this.link(); } // первое нажатие на магнитоле само разбудит звук
  start() {
    if (this.ctx) { this.ctx.resume(); this.link(); return; }
    try { this.build(this.ctx = new AudioContext()); this.ctx.resume(); } catch (e) { console.error(e); this.ctx = null; this.on = false; } // без звука игра должна ехать дальше
  }
  build(x) {
    const sr = x.sampleRate, G = (v, to) => { const g = x.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
    // Удар проскакивает мимо компрессора, поэтому последним стоит мягкий потолок: выше единицы колонки хрипят
    const top = x.createWaveShaper(), c = new Float32Array(2049); for (let i = 0; i < 2049; i++) { const u = (i / 1024 - 1) * 2.5, a = Math.abs(u); c[i] = a < .75 ? u : Math.sign(u) * (.75 + .25 * Math.tanh((a - .75) * 4)); } top.curve = c; top.connect(x.destination);
    const comp = x.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 8; comp.attack.value = .003; comp.release.value = .18; comp.connect(G(.4, top)); this.master = G(this.on ? .8 * this.vol('master') : 0, comp);
    this.world = filt(x, this.master, 'lowpass', 16000); this.grp = { engine: G(1, this.world), tyres: G(1, this.world), world: G(1, this.world) };
    const hall = (sec, k, dark) => { const n = Math.floor(sr * sec), b = x.createBuffer(2, n, sr), r = x.createConvolver(); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let y = 0; for (let i = 0; i < n; i++) { y += (Math.random() * 2 - 1 - y) * dark; d[i] = y * Math.exp(-i / n * k) * Math.min(1, i / 400); } } r.buffer = b; return r; }, rev = hall(2.4, 6, .45); this.revG = G(.10, rev); this.world.connect(this.revG); rev.connect(this.master);
    this.musicG = G(.9, this.master); this.music = filt(x, this.musicG, 'lowpass', 1700); this.bare = G(.4, this.music); // сюда приходит выход магнитолы; на паузе и в меню глохнет, как из-за двери. bare: игра без магнитолы
    NB = x.createBuffer(1, sr * 3, sr); { const d = NB.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const layer = (to, type, f, q, buf = NB) => { const s = x.createBufferSource(), g = G(0, to), b = filt(x, g, type, f, q); s.buffer = buf; s.loop = true; s.playbackRate.value = buf === NB ? .8 + Math.random() * .4 : 1; s.connect(b); s.start(0, Math.random()); return { b, g, s }; }, T = this.grp.tyres, W = this.grp.world;
    this.air = layer(W, 'bandpass', 500, .5); this.roof = layer(W, 'bandpass', 2100, .6); this.howl = layer(W, 'bandpass', 420, 2.4); this.howl2 = layer(W, 'bandpass', 1020, 6); this.fan = layer(W, 'lowpass', 520, .5);
    this.wet = layer(T, 'highpass', 3200, .4); this.skidA = layer(T, 'bandpass', 950, 5); this.skidB = layer(T, 'bandpass', 1650, 7); this.roll = layer(T, 'lowpass', 240, .5); this.slide = layer(T, 'bandpass', 2200, .55); this.whist = layer(T, 'bandpass', 3000, 16); this.crunch = layer(T, 'highpass', 90, 0, this.grains(3.1, 11)); this.stud = layer(T, 'highpass', 700, 0, this.studs(2.3, 5));
    // Мотор: на каждых оборотах две петли, под нагрузкой и на сбросе. Нагрузка ещё и греет сигнал в перегруз, а впуск рычит в такт вспышкам
    this.engLP = filt(x, this.grp.engine, 'lowpass', 900, 1); this.engG = G(0, this.engLP); this.engD = G(1, shape(x, this.engG, 1.5));
    this.eng = [1150, 2300, 3800, 5400, 7000].map(q => { const r = sr * 120 / Math.round(sr * 120 / q), o = { r }; for (const k of ['on', 'off']) { const s = o[k + 'S'] = x.createBufferSource(); s.buffer = this.engineLoop(r, k === 'on'); s.loop = true; s.playbackRate.value = 900 / r; o[k] = G(0, this.engD); s.connect(o[k]); } return o; });
    { const t = x.currentTime + .02; for (const e of this.eng) for (const s of [e.onS, e.offS]) s.start(t); } // все петли идут в одной фазе: пуск общий, и скорость с первого мига соответствует одним оборотам. Иначе соседние складываются как попало, на стыке пропадает до 4 дБ
    this.intake = layer(this.grp.engine, 'bandpass', 620, .7); { const a = x.createWaveShaper(), c = new Float32Array(1025); for (let i = 0; i < 1025; i++) c[i] = Math.min(1, Math.abs(i / 512 - 1) * 1.5) ** 1.5; a.curve = c; this.engD.connect(a); this.intK = G(0); a.connect(this.intK).connect(this.intake.g.gain); }
    this.turbo = layer(this.grp.engine, 'bandpass', 4200, 16); this.whineF = filt(x, this.grp.engine, 'bandpass', 900, 3); this.whineG = G(0, this.whineF); this.whine = x.createOscillator(); this.whine.type = 'square'; this.whine.connect(this.whineG); this.whine.start(); this.boost = 0;
    this.rack(x, G, hall); this.link(); this.timer = setInterval(() => this.schedule(), 40); this.timer.unref?.();
  }
  link() { const r = this.rd || null; if (this.linked === r) return; this.linked = r; this.fm.disconnect(); if (r) r.attach(this.ctx, { fm: this.fm, out: this.music, air: () => this.title() }); else this.fm.connect(this.bare); }
  rack(x, G, hall) { // стойка эфира: шины станций с отправками в общий зал и эхо. Узлы постоянные, при смене волны ничего не создаётся
    this.fm = G(1); this.gate = G(0, this.fm); this.fmTrim = G(1, this.gate); const comp = x.createDynamicsCompressor(); comp.threshold.value = -17; comp.knee.value = 10; comp.ratio.value = 3.2; comp.attack.value = .006; comp.release.value = .16; comp.connect(this.fmTrim); const I = filt(x, comp, 'highpass', 30), rev = hall(3.4, 6.5, .62), RV = G(1, rev); this.fmWet = G(1, I); rev.connect(this.fmWet);
    const el = x.createDelay(1.5), er = x.createDelay(1.5), DL = filt(x, el, 'lowpass', 3400); this.fmFb = G(.42, DL); for (const [d, p] of [[el, -.7], [er, .7]]) { const s = x.createStereoPanner(); s.pan.value = p; d.connect(s).connect(this.fmWet); } el.connect(er).connect(this.fmFb); this.echo = [el, er]; // эхо ходит слева направо
    const std = { dry: [], mid: [.16], wet: [.55], echo: [.30, .30] }, buses = (to, more) => { const o = {}; for (const [k, [r, d, g = 1]] of Object.entries({ ...std, ...more })) { o[k] = G(g, to); if (r) o[k].connect(G(r, RV)); if (d) o[k].connect(G(d, DL)); } return o; };
    this.neonLP = filt(x, I, 'lowpass', 1200, 1); this.neonBass = filt(x, I, 'lowpass', 500, 4); const wow = x.createDelay(.1), lfo = x.createOscillator(); wow.delayTime.value = .012; lfo.frequency.value = .55; lfo.connect(G(.00055)).connect(wow.delayTime); lfo.start(); wow.connect(I); const tape = filt(x, wow, 'lowpass', 4300); // плёнка: глухо и чуть плывёт
    this.bus = { // [в зал, в эхо, громкость]. У ударных громкость стоит на шине, поэтому удар это один узел
      neon: { ...buses(this.neonLP, { kick: [0, 0, .58], snare: [.16, 0, .95], rim: [.55, 0, 1.1], hat: [0, 0, .34], soft: [0, 0, .22], ohat: [0, 0, .48] }), low: this.neonBass }, north: buses(I, { wet: [.7], echo: [.5, .34], heart: [0, 0, .62], beat: [0, 0, .38], gale: [0, 0, 2] }),
      wave: buses(I, { pump: [.14], kick: [0, 0, .70], gate: [.16, 0, .95], hat: [0, 0, .30], soft: [0, 0, .20], ohat: [0, 0, .38], tom: [.16, 0, .62], crash: [0, 0, .50] }), lofi: { ...buses(tape, { mid: [.10], echo: [.16, .16], kick: [0, 0, .70], beat: [0, 0, .46], snare: [.10, 0, .95], ghost: [.10, 0, .25], hat: [0, 0, .36], soft: [0, 0, .22] }), dust: G(.42, I) },
      drive: buses(I, { pump: [.03], kick: [0, 0, .56], snare: [.12, 0, .85], ghost: [0, 0, .20], hat: [0, 0, .64], soft: [0, 0, .34], ride: [0, 0, .42], crash: [0, 0, .50], rise: [0, 0, .60] }) };
    const band = filt(x, filt(x, I, 'lowpass', 2700), 'highpass', 330), hiss = x.createBufferSource(); this.bus.ether = { band, fade: G(.5, band) }; hiss.buffer = NB; hiss.loop = true; hiss.playbackRate.value = .9; this.bed = G(0, filt(x, I, 'bandpass', 1500, .4)); this.tun = G(0, this.fm); this.tunF = filt(x, this.tun, 'bandpass', 1400, .6); hiss.connect(this.bed); hiss.connect(this.tunF); hiss.start();
  }
  engineLoop(rpm, load) {
    const x = this.ctx, sr = x.sampleRate, cyc = Math.round(sr * 120 / rpm), n = cyc * 12, y = new Float32Array(n), R = rng(rpm + (load ? 0 : 7)), gain = Array.from({ length: 6 }, () => .62 + R() * .76), L = Math.round(sr * .022), A = new Float32Array(L), N = new Float32Array(L);
    for (let i = 0; i < L; i++) { const t = i / sr; A[i] = Math.sin(TAU * (load ? 96 : 84) * t) * Math.exp(-t * (load ? 210 : 150)) * Math.min(1, i / (load ? 6 : 26)) + (load ? .62 : .26) * Math.sin(TAU * (load ? 218 : 176) * t + .6) * Math.exp(-t * 320); N[i] = (load ? .95 : .30) * Math.exp(-t * (load ? 560 : 420)); } // форма вспышки одна, меняются сила, момент и шум
    for (let k = 0; k < 72; k++) { const t0 = Math.round((k / 6 + (R() - .5) * (load ? .012 : .022)) * cyc), a = gain[k % 6] * (load ? .84 + R() * .32 : .70 + R() * .6); for (let i = 0; i < L; i++) y[(t0 + i + n) % n] += a * (A[i] + (R() - .5) * N[i]); }
    const z = new Float32Array(y); for (const [f, q, g] of load ? [[122, 3, .55], [262, 4, .75], [545, 5, .95], [1240, 4, .85], [2300, 3, .60]] : [[98, 3.4, 1], [205, 5, .85], [410, 6, .34], [900, 5, .12]]) { const w = TAU * f / sr, al = Math.sin(w) / (2 * q), a0 = 1 + al, b0 = al / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - al) / a0; let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) { const v = b0 * (y[i] - x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; if (pass) z[i] += v * g * 3; } }
    let m = 0, s = 0; for (let i = 0; i < n; i++) s += z[i] / n; for (let i = 0; i < n; i++) { z[i] = Math.tanh((z[i] - s) * (load ? 1.5 : .9)); m = Math.max(m, Math.abs(z[i])); } const b = x.createBuffer(1, n, sr), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = z[i] / m * .8; return b;
  }
  ring(sec, draw) { const x = this.ctx, n = Math.floor(x.sampleRate * sec), b = x.createBuffer(1, n, x.sampleRate), y = b.getChannelData(0); draw(y, n, x.sampleRate); let m = 0; for (const v of y) m = Math.max(m, Math.abs(v)); for (let i = 0; i < n; i++) y[i] *= .9 / m; return b; } // петля без шва
  grains(sec, seed) { // хруст снега: сотни мелких зёрен и редкие глухие комья
    return this.ring(sec, (y, n, sr) => { const R = rng(seed); for (let k = 0; k < sec * 300; k++) { const lump = R() < .16, at = Math.floor(R() * n), L = Math.floor(sr * (lump ? .010 + R() * .016 : .0025 + R() * .009)), f = lump ? 180 + R() * 320 : 1100 + R() * R() * 4600, r = Math.exp(-Math.PI * f / (lump ? 1.6 : 3.2) / sr), c = 2 * r * Math.cos(TAU * f / sr), a = (lump ? 1.5 : .6) * (.25 + R() * R()) * (1 - r) * 2; let u = 0, v = 0; for (let i = 0; i < L; i++) { const w = (R() * 2 - 1) * a + c * u - r * r * v, e = i / L; v = u; u = w; y[(at + i) % n] += w * 4 * e * (1 - e); } } });
  }
  studs(sec, seed) { // шипы по льду: рисунок протектора повторяется, поэтому на скорости цоканье сливается в сухую трель
    return this.ring(sec, (y, n, sr) => { const R = rng(seed), P = Array.from({ length: 19 }, () => [R(), .3 + R() * .7, 2600 + R() * 3900]), L = Math.floor(sr * .0055); for (let k = 0; k < 16; k++) for (const [p, g, f] of P) { const at = Math.floor((k + p + (R() - .5) * .012) / 16 * n) + n, a = g * (.4 + R() * .6); for (let i = 0; i < L; i++) { const t = i / sr; y[(at + i) % n] += a * (Math.sin(TAU * f * t) * Math.exp(-t * 1500) + .5 * Math.sin(TAU * f * 1.71 * t) * Math.exp(-t * 2400) + .35 * Math.sin(TAU * 940 * t) * Math.exp(-t * 800)); } } });
  }
  toggle(v = !this.on) { this.on = v; if (this.ctx) this.master.gain.setTargetAtTime(v ? .8 * this.vol('master') : 0, this.ctx.currentTime, .05); }
  vol(k) { return clamp(this.mix?.[k] ?? 1, 0, 1) ** 1.6; } // середина ползунка примерно вдвое тише на слух

  /* st: rpm, gas, speed, skid, rain, tunnel, live, energy, zone, muffle; по желанию kind, loose, slip, spin, bump, air, wind, fan, shift */
  update(st) {
    const x = this.ctx; if (!x) return; if (st.bump > this.jolt) this.jolt = st.bump; const n = x.currentTime, dt = n - (this.at || 0); if (dt < .025) return; this.at = n; const to = (p, v, c = .06) => { if (p.was !== v) { p.was = v; p.setTargetAtTime(v, n, c); } }, num = (v, d = 0) => Number.isFinite(v) ? v : d, one = v => clamp(num(v), 0, 1); // сбой в физике не должен ронять кадр: звук на NaN бросает исключение
    const L = st.live ? 1 : 0, W = this.was, kind = SURF[st.kind] ? st.kind : 'wet', ice = kind === 'snow' || kind === 'ice' || kind === 'powder', sp = Math.abs(num(st.speed)), v = clamp(sp / 50, 0, 1.25), gas = one(st.gas), skid = one(st.skid), slip = one(st.slip ?? st.skid), spin = one(Math.abs(st.spin)), loose = one(st.loose), rain = one(st.rain ?? (ice ? 0 : 1)), turn = num(st.rpm, 900);
    to(this.master.gain, this.on ? .8 * this.vol('master') : 0); for (const g in this.grp) to(this.grp[g].gain, this.vol(g));

    // Мотор. Передача слышна провалом: по полю shift или по резкому падению оборотов под газом
    const shift = st.shift > 0 || (gas > .15 && W.rpm - turn > 420 && !st.air); if (shift && n > this.cut + .12) { this.cut = n + .13; if (L) this.clunk(n); } const gap = n < this.cut;
    if (gas > .6 && turn > 4300) W.hot = true; else if (W.hot && gas < .14) { W.hot = false; if (L && !gap && Math.random() < .75) this.pops(n, turn); } else if (turn < 3400) W.hot = false; W.rpm = turn; this.flare = lerp(this.flare, st.air ? 1 : 0, Math.min(1, dt * (st.air ? 5 : 12)));
    const M = (typeof st.motor === 'string' && Object.hasOwn(MOTOR, st.motor) ? MOTOR[st.motor] : MOTOR.bmw), rev = clamp(turn * (1 + .09 * this.flare * gas), 600, 9000), rpm = rev * M.k, load = gap ? 0 : smooth(.02, .75, gas) * (1 - .45 * this.flare), lr = Math.log(rpm), A = this.eng, last = A.length - 1;
    A.forEach((e, i) => { const a = Math.log(e.r), g = lr <= a ? (i ? smooth(Math.log(A[i - 1].r), a, lr) : 1) : i < last ? 1 - smooth(a, Math.log(A[i + 1].r), lr) : 1; to(e.on.gain, g * load, .035); to(e.off.gain, g * (1 - load) * .9, .035); to(e.onS.playbackRate, rpm / e.r, .02); to(e.offS.playbackRate, rpm / e.r, .02); });
    const top = rev > 6820 && gas > .5, lim = top && Math.sin(n * 92) > .1 ? .45 : 1; to(this.engD.gain, .8 + 1.7 * load, .05); to(this.engG.gain, L * lim * (gap ? .034 : .060 + .054 * load + .022 * rpm / 7000), gap || top ? .014 : .05); to(this.engLP.frequency, gap ? 520 : (480 + load * 2300 + rpm * .26) * M.lp, gap ? .02 : .06); to(this.intK.gain, L * load * smooth(1500, 6200, rpm) * .30); to(this.intake.b.frequency, (380 + rpm * .085) * M.lp);
    const psi = this.boost; this.boost = lerp(psi, M.turbo * load * smooth(2300, 4600, turn), Math.min(1, dt * (load ? 2.4 : 14))); to(this.turbo.g.gain, L * this.boost ** 1.5 * .30, .05); to(this.turbo.b.frequency, 2400 + 4300 * this.boost, .06);
    if (L && psi > .5 && this.boost < psi * .8 && this.may('blow', .5)) this.hiss(n, .16, .10 * psi, 'bandpass', 3100, this.grp.engine);
    to(this.whineG.gain, L * M.whine * smooth(2, 16, sp) * (.35 + .65 * load) * .010); to(this.whine.frequency, 60 + sp * 34); to(this.whineF.frequency, 200 + sp * 62);

    // Шины: доли покрытий перетекают друг в друга, поэтому колея, лёд и снег не щёлкают на стыках. В воздухе тихо
    const S = {}, k = Math.min(1, dt * 14); for (const q in SURF) { const w = this.w[q] = lerp(this.w[q] ?? (q === kind ? 1 : 0), q === kind ? 1 : 0, k); for (const p in SURF[q]) S[p] = (S[p] || 0) + SURF[q][p] * w; } this.ground = lerp(this.ground, st.air ? 0 : 1, Math.min(1, dt * (st.air ? 30 : 18))); const Z = L * this.ground, mv = smooth(.4, 5, sp), soft = 1 + .35 * loose;
    to(this.wet.g.gain, Z * (.004 + v * .034) * S.hiss * (rain * .8 + .2)); to(this.roll.g.gain, Z * (S.roll * mv * (.22 + 1.5 * v) * soft + spin * S.crunch * .25)); to(this.roll.b.frequency, S.rf * (.8 + v * .9)); to(this.crunch.g.gain, Z * S.crunch * mv * (.55 + .75 * v) * soft); to(this.crunch.s.playbackRate, .5 + v * 1.25 + spin * .35); to(this.stud.g.gain, Z * S.stud * mv * (.35 + 1.1 * v)); to(this.stud.s.playbackRate, .34 + v * 1.5 + spin * .5);
    const rub = Math.max(smooth(.3, 1, slip), spin * .7) ** 1.25 * smooth(.6, 9, Math.max(sp, spin * 9)); to(this.slide.g.gain, Z * S.slide * rub * (.45 + v), .05); to(this.slide.b.frequency, S.sf * (.78 + .5 * v + .1 * Math.sin(n * 7.3))); to(this.whist.g.gain, Z * S.wh * smooth(.12, .7, slip) * smooth(4, 15, sp)); to(this.whist.b.frequency, 2700 + sp * 16 + 170 * Math.sin(n * 3.1) + 60 * Math.sin(n * 11.7)); // slip это доля от предела сцепления: на обычном ходу около трети, и колесо ещё катится. Визжит только skid
    const q = Z * S.sq * (1 - loose) ** 2 * smooth(.05, .8, skid); to(this.skidA.g.gain, q * .26, .04); to(this.skidB.g.gain, q * .10, .04); to(this.skidA.b.frequency, 780 + sp * 9 + 60 * Math.sin(n * 23)); to(this.skidB.b.frequency, 1450 + sp * 14); if (kind === 'puddle') { if (n - W.pud > .8 && Z > .5 && sp > 5) this.splash(clamp(sp / 34, .15, 1)); W.pud = n; } // лужи идут одна за другой: плещет первая, дальше шумит сам слой

    // Погода и кабина
    const wd = one(st.wind), fan = one(st.fan), gu = vnoise(n * .42, 5), gz = vnoise(n * 1.3, 9), near = L ? 1 : .6, bp = one(this.jolt); this.jolt = 0; to(this.air.g.gain, L * v * v * .20 * (1 + .4 * this.flare)); to(this.air.b.frequency, 260 + v * 520); to(this.roof.g.gain, rain * (L ? .050 : .035)); to(this.revG.gain, st.tunnel ? .55 : .08, .3);
    to(this.howl.g.gain, near * wd * (.12 + .62 * gu * gu), .2); to(this.howl.b.frequency, 260 + 420 * gu + 90 * gz, .25); to(this.howl2.g.gain, near * wd * .24 * smooth(.45, .95, gu) * (.4 + .6 * gz), .15); to(this.howl2.b.frequency, 760 + 520 * gu + 120 * gz, .2); to(this.fan.g.gain, fan * .11, .3); to(this.fan.b.frequency, 340 + 420 * fan, .3);
    if (wd > .15 && this.may('gust', 3.2 + Math.random() * 6)) this.wind(wd * (.4 + Math.random() * .6)); if (L && bp > .28 && bp > W.bump + .06 && this.may('bump', .14)) { this.knock(n, bp); if (Math.random() < .3 + bp * .3 && this.may('creak', 1.1)) this.creak(n + .03, bp); } W.bump = bp;

    // Музыка: на паузе и в меню глуше. Пока открыто окно «Музыка», слышно как есть, иначе настройки не проверить
    const E = this.level = one(st.energy ?? this.level), open = this.rd?.shown; this.zone = st.zone || this.zone; to(this.music.frequency, open ? 19000 : st.muffle ? 340 : L ? 19000 : 1700, .25); to(this.musicG.gain, 1.25 * this.vol('music') * (open ? 1 : st.muffle ? .62 : L ? 1 : .8), .25); to(this.neonLP.frequency, 700 + 7200 * E * E + 900 * E + (TRACKS[this.zone]?.cold ? 1500 : 0), .35); to(this.neonBass.frequency, 320 + E * 1000, .3);
  }
  may(k, gap) { const n = this.ctx.currentTime; if (n < (this.quiet[k] || 0)) return false; this.quiet[k] = n + gap; return true; } // не чаще, чем раз в gap секунд

  /* ── Эфир ── */
  title() { const s = STATIONS[Math.max(0, this.tuned)]; return s.songs ? this.prog?.song.title || s.name : s.id === 'neon' ? (TRACKS[this.zone] || TRACKS.district).title : this.scene || 'Помехи'; }
  bake(names) { // заготовки считаются по одной и в чужом потоке, кадр игры их не ждёт
    for (const n of names) if (!this.kit[n]) { const [ch, sec, note, draw] = KIT[n], K = this.kit[n] = { note, buf: null }; this.queue = (this.queue || Promise.resolve()).then(async () => { const sr = Math.min(48000, this.ctx.sampleRate); if (READY[n]) K.buf = draw(this.ctx); else { const c = new OfflineAudioContext(ch, Math.ceil(sec * sr), sr); draw(c, c.destination); K.buf = await c.startRendering(); } }).catch(e => { console.error('Тембр ' + n, e); K.buf = this.ctx.createBuffer(1, 64, 48000); }); }
  }
  ready(i) { return STATIONS[i].kit.split(' ').every(n => this.kit[n]?.buf); }
  busy(t) { let n = 0; this.act = this.act.filter(a => a.end > t && (n += a.n, true)); return n; } // сколько узлов сейчас занято голосами эфира
  hold(s, end, n) { this.act.push({ s, end, n }); }
  smp(name, t, note, to, g, { len, rel = .06, a = 0 } = {}) { // без g громкость берётся с шины
    const K = this.kit[name], x = this.ctx; const solo = g === undefined; if (!K?.buf || this.busy(x.currentTime) + (solo ? 1 : 2) > CAP) return; const r = note && K.note ? Math.pow(2, (note - K.note) / 12) : 1, full = K.buf.duration / r, s = x.createBufferSource(); let end = t + full; s.buffer = K.buf; s.playbackRate.value = r; if (solo) { s.connect(to); s.start(t); if (len) s.stop(end = Math.min(end, t + len)); this.hold(s, end, 1); return; }
    const k = x.createGain(); if (a) { k.gain.setValueAtTime(0, t); k.gain.linearRampToValueAtTime(g, t + a); } else k.gain.setValueAtTime(g, t); if (len && len < full) { k.gain.setTargetAtTime(0, t + len, rel / 3); end = Math.min(end, t + len + rel * 1.7); } s.connect(k).connect(to); s.start(t); s.stop(end); this.hold(s, end, 2);
  }
  loop(name, to) { const s = this.ctx.createBufferSource(); s.buffer = this.kit[name].buf; s.loop = true; s.connect(to); s.start(); this.hold(s, 1e9, 1); return s; }
  hush(t) { for (const a of this.act) if (a.end > t) { try { a.s.stop(t); } catch { /* уже кончился */ } a.end = t; } this.lp = null; }
  tune(i, quick) { // короткий шум настройки, потом новая волна с начала фразы
    const n = this.ctx.currentTime, s = STATIONS[i], hush = this.tuned < 0 || quick, d = 45 / s.bpm, p = (g, v, c) => { g.cancelScheduledValues(n); g.setTargetAtTime(v, n, c); }; this.tuned = i; this.prog = null; this.scene = ''; p(this.gate.gain, 0, .012); p(this.fmWet.gain, 0, .012); p(this.fmFb.gain, 0, .01); p(this.bed.gain, s.id === 'ether' ? .085 : 0, .1); this.hush(n + .06); this.from = n + (hush ? .06 : .42);
    if (!hush) { p(this.tun.gain, .15, .015); const f = this.tunF.frequency; f.cancelScheduledValues(n); f.setValueAtTime(700 + Math.random() * 900, n); f.exponentialRampToValueAtTime(1500 + Math.random() * 1800, n + .4); } for (const e of this.echo) e.delayTime.setValueAtTime(d < .28 ? d * 2 : d, n + .1); this.fmTrim.gain.setValueAtTime(s.vol, n + .1); this.bake(s.kit.split(' ')); // эхо на три шестнадцатых
  }
  heard() { return !this.rd || (this.rd.source === 'fm' && this.rd.playing); }
  schedule() {
    const x = this.ctx; if (!x || x.state !== 'running') return; const n = x.currentTime, want = this.rd ? this.rd.station : this.station || 0;
    if (!this.heard()) { if (this.live) { this.live = false; this.hush(n + .05); for (const g of [this.gate, this.tun, this.bed]) g.gain.setTargetAtTime(0, n, .012); } return; } // играет флешка: эфир молчит и ничего не тратит
    if (want !== this.tuned || !this.live) { const quick = want === this.tuned; this.live = true; this.tune(want, quick); } if (!this.ready(want) || (!this.prog && n < this.from)) return; const s = STATIONS[want], st = 60 / s.bpm / 4;
    if (!this.prog) { // волна поймана: место в песне берём по часам, как у настоящего радио
      this.prog = { bar: Math.floor((n + 97 + want * 53) / st / 64) * 4, b: 0, at: -1 }; this.place(s, this.prog.bar); this.next = n + .05; for (const [g, v, c] of [[this.gate, 1, .04], [this.tun, 0, .05], [this.fmWet, 1, .25], [this.fmFb, .42, .3]]) g.gain.setTargetAtTime(v, n + .03, c); if (!this.rest) { this.rest = true; this.bake(STATIONS.flatMap(q => q.kit.split(' '))); }
    }
    const P = this.prog; if (this.next < n) { const k = Math.ceil((n + .05 - this.next) / st); this.next += k * st; P.b += k; P.bar += P.b >> 4; P.b &= 15; } // страница подвисла: пропускаем, а не догоняем
    while (this.next < n + AHEAD) { const bar = P.bar; if (P.at !== bar) { P.at = bar; this.place(s, bar); P.R = rng(bar * 131 + want * 17); } PLAY[s.id](this, { t: Math.max(n + .005, this.next + (P.b % 2 ? (s.swing || 0) * st : 0)), st, b: P.b, bar, i: bar * 16 + P.b, k: P.k, last: P.last, song: P.song, has: l => P.lay?.has(l), R: P.R }); if (++P.b > 15) { P.b = 0; P.bar++; } this.next += st; }
  }
  place(s, bar) { // песня и её часть по номеру такта
    const P = this.prog; if (!s.songs) { P.song = { title: '' }; return; } const len = q => q.parts.reduce((a, p) => a + p[1], 0); let b = bar % s.songs.reduce((a, q) => a + len(q), 0);
    for (const q of s.songs) for (const [name, n, lay] of q.parts) { if (b < n) { Object.assign(P, { song: q, part: name, k: b, last: b % 8 === 7 || b === n - 1, lay: new Set(lay.split(' ')) }); return; } b -= n; }
  }
  spectrum(i) { const v = this.hit16[i]; this.hit16[i] *= .80; return clamp(v * .9 + this.level * .15 * Math.abs(Math.sin(i * 2.1 + performance.now() * .003)), 0, 1); }

  /* ── Разовые звуки ── */
  voice(type, f, t, d, g, to, o) { return tone(this.ctx, to, type, f, t, d, g, o); }
  hiss(t, d, g, type, f, to, q = .7, o) { return puff(this.ctx, to, t, d, g, type, f, q, o); }
  impact(p, kind) {
    if (!this.ctx) return; const t = this.ctx.currentTime, g = clamp(p, .08, 1), W = this.grp.world, r = Math.random, snow = (n, from, len, v) => { for (let i = 0; i < n; i++) this.hiss(t + from + r() * len, .03 + r() * .08, v * g * (.4 + r()), 'bandpass', 1400 + r() * 2700, W, .8, { a: .01, pan: r() * 1.6 - .8 }); };
    if (kind === 'bank') { this.hiss(t, .22 + g * .24, 1.5 * g, 'lowpass', 220 + 200 * g, W, .4); this.voice('sine', 84, t, .20 + g * .18, .95 * g, W, { slide: 34 }); this.hiss(t + .05, .5 + g * .6, .06 * g, 'bandpass', 900, W, .5, { a: .09, glide: 2200 }); snow(8 + g * 12, .20, .4 + g * .9, .12); } // «пух», следом осыпается снег
    else if (kind === 'tree') { this.hiss(t, .08, 2.4 * g, 'bandpass', 2200, W, .5); this.hiss(t + .045 + r() * .03, .07, 1.7 * g, 'bandpass', 1700, W, .6); for (let i = 0; i < 3 + g * 4; i++) { const a = t + (i ? .012 + r() * .16 : 0), f = 260 + r() * 620; this.voice('triangle', f, a, .04 + r() * .06, .55 * g, W, { slide: f * .55, a: .0008 }); this.hiss(a, .03, 1.2 * g, 'bandpass', 1300 + r() * 2200, W, .9); } this.voice('sine', 104, t, .26 + g * .24, .85 * g, W, { slide: 30, a: .002 }); this.hiss(t, .22, .5 * g, 'lowpass', 620, W, .5); snow(5 + g * 8, .22, 1.1, .12); } // треск, глухой удар, снег с веток
    else if (kind === 'land') { for (const [d, k] of [[0, 1], [.055, .6]]) { this.voice('sine', 88, t + d, .16 + g * .16, 1.25 * g * k, W, { slide: 34, a: .003 }); this.hiss(t + d, .10 + g * .08, .9 * g * k, 'lowpass', 480, W, .5); } // сначала перед, следом зад
      if (g > .3) for (const f of [186, 331, 547]) this.voice('triangle', f * (.96 + r() * .08), t + .012, .07 + r() * .08, .07 * g, W, { a: .001 }); if (g > .2) this.creak(t + .09, g); }
    else { this.hiss(t, .16 + g * .5, .55 * g, 'lowpass', 700 + 2600 * g, W, .5); this.voice('sine', 120, t, .22 + g * .3, .7 * g, W, { slide: 32, a: .002 }); if (g > .35) for (const f of [413, 677, 1130, 1810]) this.voice('triangle', f * (.96 + r() * .08), t, .25 + r() * .5, .075 * g, W, { a: .001 }); if (g > .6) for (let i = 0; i < 9; i++) this.hiss(t + .05 + r() * .5, .04 + r() * .07, .12, 'highpass', 4200 + r() * 4000, W); }
  }
  wind(p = .5) { if (!this.ctx) return; const t = this.ctx.currentTime, g = clamp(p, .05, 1), r = Math.random, d = 1.8 + r() * 1.8, pan = r() * 1.4 - .7, W = this.grp.world; this.hiss(t, d, .80 * g, 'bandpass', 380 + r() * 200, W, 1.1, { a: d * .42, glide: 700 + r() * 500, pan }); this.hiss(t + d * .15, d * .8, .14 * g, 'bandpass', 2600 + r() * 900, W, .6, { a: d * .3, glide: 1700, pan: -pan }); } // порыв налетел и ушёл в сторону
  splash(p) { const t = this.ctx.currentTime, W = this.grp.tyres; this.hiss(t, .20 + p * .30, .50 * p, 'bandpass', 700, W, .4, { a: .02, glide: 2300 }); this.hiss(t, .14, .5 * p, 'lowpass', 300, W, .5); this.hiss(t + .08, .45, .13 * p, 'highpass', 3600, W, .5, { a: .06 }); }
  clunk(t) { const W = this.grp.engine; this.hiss(t + .02, .035, .055, 'lowpass', 620, W); this.voice('sine', 118, t + .02, .05, .06, W, { slide: 66, a: .002 }); }
  pops(t, rpm) { const n = 1 + Math.floor(Math.random() * 3), h = smooth(4000, 7000, rpm), W = this.grp.engine; for (let i = 0, a = t + .07 + Math.random() * .16; i < n; i++, a += .06 + Math.random() * .32) { const g = (.10 + .16 * h) * (.5 + Math.random() * .5); this.hiss(a, .045 + Math.random() * .03, g, 'bandpass', 380 + Math.random() * 420, W, .6); this.voice('sine', 128, a, .06, g * .9, W, { slide: 52, a: .001 }); } } // недогоревшая смесь хлопает в выпуске
  knock(t, p) { const W = this.grp.world; this.voice('sine', 70 + 20 * p, t, .09 + .06 * p, .26 * p * p, W, { slide: 38, a: .003 }); this.hiss(t, .06 + .05 * p, .13 * p, 'lowpass', 300 + 300 * p, W, .5); }
  creak(t, p) { const n = 2 + Math.floor(Math.random() * 2), f = 330 + Math.random() * 260; for (let i = 0; i < n; i++) this.voice('sawtooth', f * (1 + i * .07), t + i * .055 + Math.random() * .02, .05 + Math.random() * .03, .013 * (.4 + p), this.grp.world, { slide: f * (1.25 - i * .1), a: .012, cut: 1500, q: 6, pan: .35 }); } // пластик торпедо
  grind() { if (!this.ctx) return; const t = this.ctx.currentTime, W = this.grp.engine; for (let i = 0; i < 5; i++) this.hiss(t + i * .028, .020, .11, 'bandpass', 1500 + i * 130, W); this.voice('sawtooth', 96, t, .15, .05, W, { slide: 70, a: .004 }); } // передача не воткнулась: хруст шестерён
  click() { if (!this.ctx) return; const t = this.ctx.currentTime, W = this.grp.world; this.hiss(t, .012, .20, 'highpass', 2600, W); this.voice('triangle', 1800, t, .016, .06, W, { slide: 800, a: .001 }); this.hiss(t + .058, .009, .10, 'highpass', 3600, W); } // кнопка салона: нажата и отпущена
  horn(on) { // две дудки в терцию, пока держат кнопку
    const x = this.ctx, h = this.hoot; if (h) { this.hoot = null; h.g.gain.setTargetAtTime(0, x.currentTime, .025); for (const o of h.o) o.stop(x.currentTime + .25); } if (!x || !on) return;
    const g = x.createGain(), f = x.createBiquadFilter(), t = x.currentTime; f.type = 'bandpass'; f.frequency.value = 1050; f.Q.value = .5; g.gain.value = 0; g.gain.setTargetAtTime(.34, t, .012); f.connect(g); g.connect(this.grp.world);
    this.hoot = { g, o: [415, 520].map(q => { const o = x.createOscillator(); o.type = 'sawtooth'; o.frequency.value = q; o.connect(f); o.start(t); return o; }) };
  }
  chime(up = true, n = 2) { if (!this.ctx) return; const t = this.ctx.currentTime; for (let i = 0; i < n; i++) this.voice('sine', hz((up ? 74 : 62) + [0, 5, 9, 12][i % 4] * (up ? 1 : -1)), t + i * .075, .34, .11, this.master, { a: .003 }); }
  beep(go) { if (this.ctx) this.voice('square', go ? 880 : 440, this.ctx.currentTime, go ? .5 : .16, .07, this.master, { cut: 2400 }); }
  thump() { if (this.ctx) this.hiss(this.ctx.currentTime, .12, .035, 'lowpass', 260, this.grp.world); }
  whoosh(side) { if (this.ctx) this.hiss(this.ctx.currentTime, .42, .42, 'bandpass', 1500, this.grp.world, 1.1, { a: .07, glide: 380, pan: side * .8 }); }
  peerHorn(dist, pan = 0) { if (!this.ctx || !Number.isFinite(dist) || dist < 0 || dist > 180 || !this.may('phorn', .35)) return; const t = this.ctx.currentTime, g = .22 / (1 + dist * .045), p = Number.isFinite(pan) ? clamp(pan, -.85, .85) : 0; for (const f of [392, 494]) this.voice('sawtooth', f, t, .28, g, this.grp.world, { cut: 1400, a: .015, pan: p }); }
}
Object.assign(ND, { Sound, TRACKS, STATIONS });
})();
