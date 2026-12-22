'use strict';
// Магнитола: эфир или своя музыка, кнопки, табло и обработка звука. Без DOM, поэтому проверяется в Node с подделками.
// Своя музыка остаётся в браузере: описания и файлы лежат в IndexedDB, наружу ничего не уходит.
(() => {
const ND = globalThis.ND, { clamp } = ND;

/* ── Чтение тегов ── Файл читается кусками: нужное лежит в начале и в конце */
class Peek {
  constructor(f) { this.f = f; this.size = f.size; this.a = 0; this.u = new Uint8Array(0); }
  async at(o, n) { // n байт с места o, у края файла меньше
    o = Math.min(o, this.size); n = Math.min(n, this.size - o); if (o < this.a || o + n > this.a + this.u.length) { this.a = o; this.u = new Uint8Array(await this.f.slice(o, Math.min(this.size, o + Math.max(n, 65536))).arrayBuffer()); }
    return this.u.subarray(o - this.a, o - this.a + n);
  }
}
const be = (u, o, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + (u[o + i] || 0); return v; }, le = (u, o, n) => { let v = 0; while (n--) v = v * 256 + (u[o + n] || 0); return v; };
const syn = (u, o) => (u[o] & 127) * 2097152 + (u[o + 1] & 127) * 16384 + (u[o + 2] & 127) * 128 + (u[o + 3] & 127), asc = (u, o, n) => String.fromCharCode(...u.subarray(o, o + n));

const DEC = {}, dec = (u, e) => (DEC[e] ??= new TextDecoder(e)).decode(u), REV = new Map(); for (let i = 128; i < 160; i++) REV.set(dec(new Uint8Array([i]), 'windows-1252').charCodeAt(0), i);
const LETTER = new Set([161, 162, 165, 168, 170, 175, 178, 179, 180, 184, 186, 191]); for (let i = 192; i < 256; i++) LETTER.add(i); // буквы cp1251, вместе с украинскими и белорусскими
const utf = u => { try { const s = new TextDecoder('utf-8', { fatal: true }).decode(u, { stream: true }); return /[^\0-\x7f]/.test(s) ? s : ''; } catch { return ''; } }; // последней букве можно быть обрубленной: в ID3v1 помещается 30 байт
// Русские теги часто записаны в cp1251, а помечены как latin1. Различаем по словам: в «Beyoncé» рядом с «é» стоят обычные буквы, а русское слово состоит из таких байтов целиком
function fix(u) {
  if (!u.some(b => b > 127)) return dec(u, 'utf-8'); const s = utf(u); if (s) return s;
  let cyr = 0, lat = 0, one = 0, word = 0, A = 0, H = 0; const end = () => { if (H && A && H <= A * 2) lat += H; else if (H > 1) cyr += H; else if (H) one++; else if (A > 1) word++; A = H = 0; };
  for (const b of u) if (LETTER.has(b)) H++; else if ((b | 32) > 96 && (b | 32) < 123) A++; else end(); end(); return dec(u, cyr > lat || (!lat && one && !word) ? 'windows-1251' : 'windows-1252');
}
const fixU = s => { const u = []; for (const c of s) { const k = c.codePointAt(0), b = k < 256 ? k : REV.get(k); if (b === undefined) return s; u.push(b); } return fix(new Uint8Array(u)); }; // то же, но испорченный текст уже успели сохранить в юникоде
const tidy = s => (s || '').replace(/[\u0000-\u001f\u007f\ufeff\u200b]+/g, ' ').replace(/\s+/g, ' ').trim();

const WANT = { TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TPE2: 'band', TP2: 'band', TALB: 'album', TAL: 'album', TITLE: 'title', ARTIST: 'artist', ALBUMARTIST: 'band', 'ALBUM ARTIST': 'band', ALBUM: 'album', '©nam': 'title', '©ART': 'artist', aART: 'band', '©alb': 'album', INAM: 'title', IART: 'artist', IPRD: 'album' };
function frameText(d, v) {
  const e = d[0], b = d.subarray(1); let s; if (e === 1 || e === 2) { const big = b[0] === 254 && b[1] === 255 || (e === 2 && !(b[0] === 255 && b[1] === 254)); s = fixU(dec(b.subarray(0, b.length & ~1), big ? 'utf-16be' : 'utf-16le').split('\u0000').map(q => q.replace(/\ufeff/g, '')).join('\u0000')); }
  else if (e === 3) { s = dec(b, 'utf-8'); s = s.includes('\ufffd') ? fix(b) : fixU(s); } else s = fix(b);
  const a = s.split('\u0000').map(tidy).filter(Boolean); return v === 4 ? a : a.slice(0, 1); // несколько значений через ноль бывает только в 2.4
}
async function id3(p, o = 0) {
  const h = await p.at(o, 10), v = h[3], fl = h[5]; if (h.length < 10 || asc(h, 0, 3) !== 'ID3' || v < 2 || v > 4) return null; const size = syn(h, 6), out = { end: o + 10 + size + (v === 4 && fl & 16 ? 10 : 0) }; if (v === 2 && fl & 64) return out;
  let get = (a, n) => p.at(a, n), q = o + 10, end = o + 10 + size; const un = u => { const r = new Uint8Array(u.length); let n = 0; for (let i = 0; i < u.length; i++) { r[n++] = u[i]; if (u[i] === 255 && u[i + 1] === 0) i++; } return r.subarray(0, n); };
  if (fl & 128 && v < 4) { const u = un(await p.at(q, Math.min(size, 1 << 21))); get = async (a, n) => u.subarray(a, a + n); q = 0; end = u.length; } if (fl & 64 && v > 2) { const x = await get(q, 4); q += v === 4 ? syn(x, 0) : 4 + be(x, 0, 4); }
  const H = v === 2 ? 6 : 10, L = v === 2 ? 3 : 4, name = u => /^[A-Z][A-Z0-9 ]+$/.test(asc(u, 0, L)); let need = 4;
  while (q + H < end && need) {
    const f = (await get(q, H)).slice(); if (!name(f)) break; let n = v === 2 ? be(f, 3, 3) : v === 3 ? be(f, 4, 4) : syn(f, 4); if (v === 4 && be(f, 4, 4) !== n) { const m = be(f, 4, 4), ok = async a => { if (a >= end) return a === end; const u = await get(a, 4); return !u[0] || name(u); }; if (!await ok(q + H + n) && await ok(q + H + m)) n = m; } // iTunes писал в 2.4 обычный размер
    const k = WANT[asc(f, 0, L)], g = v > 2 ? f[9] : 0; if (k && !out[k] && n > 1 && n < 4096 && !(v === 3 ? g & 192 : g & 12)) { let d = await get(q + H, n); if (v === 4 && (g | fl >> 6) & 2) d = un(d); const t = frameText(d.subarray((g & (v === 3 ? 32 : 64) ? 1 : 0) + (v === 4 && g & 1 ? 4 : 0)), v); if (t.length) { out[k] = k === 'title' || k === 'album' ? t[0] : t.join(', '); need--; } }
    q += H + n;
  }
  return out;
}
async function id3v1(p) { const u = (await p.at(Math.max(0, p.size - 128), 128)).slice(); if (u.length < 128 || asc(u, 0, 3) !== 'TAG') return null; const s = (o, n) => { const b = u.subarray(o, o + n), z = b.indexOf(0); return tidy(fix(z < 0 ? b : b.subarray(0, z))); }; return { title: s(3, 30), artist: s(33, 30), album: s(63, 30) }; }

const KB = [[0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]], HZ = [44100, 48000, 32000], ADTS = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
function mp3Frame(u, i) { const v = u[i + 1] >> 3 & 3, k = KB[v === 3 ? 1 : 0][u[i + 2] >> 4], r = HZ[u[i + 2] >> 2 & 3]; if (u[i] !== 255 || (u[i + 1] & 230) !== 226 || v === 1 || !k || !r) return null; const sr = r / (v === 3 ? 1 : v === 2 ? 2 : 4), n = v === 3 ? 1152 : 576; return { sr, n, k, len: Math.floor(n * 125 * k / sr) + (u[i + 2] >> 1 & 1), side: (u[i + 3] >> 6 === 3 ? (v === 3 ? 17 : 9) : v === 3 ? 32 : 17) }; }
async function mpeg(p, o, tail) { // длительность по первому кадру: Xing, Info, VBRI или постоянный поток
  for (let w = 0; w < 4 && o + w * 65000 < p.size; w++) { const u = await p.at(o + w * 65000, 65536); for (let i = 0; i + 4 <= u.length; i++) { const f = mp3Frame(u, i); if (!f) continue; const j = i + f.len, a = o + w * 65000 + i; if (j + 3 < u.length ? u[j] !== 255 || (u[j + 1] & 254) !== (u[i + 1] & 254) || (u[j + 2] & 12) !== (u[i + 2] & 12) : a + f.len < p.size - tail - 4) continue;
    const x = i + 4 + f.side, tag = asc(u, x, 4), N = (tag === 'Xing' || tag === 'Info') && be(u, x + 4, 4) & 1 ? be(u, x + 8, 4) : asc(u, i + 36, 4) === 'VBRI' ? be(u, i + 50, 4) : 0; return N ? N * f.n / f.sr : (p.size - tail - a) / f.k / 125; } }
  return 0;
}
async function adts(p, o) { const u = await p.at(o, 65536); let i = 0, n = 0; const r = ADTS[u[2] >> 2 & 15]; while (i + 6 < u.length && u[i] === 255 && (u[i + 1] & 246) === 240) { const L = (u[i + 3] & 3) << 11 | u[i + 4] << 3 | u[i + 5] >> 5; if (L < 7) break; i += L; n++; } return n > 1 && r ? (p.size - o) / (i / n) * 1024 / r : 0; }

function comments(u, out) { // блок VorbisComment
  let q = 4 + le(u, 0, 4), n = le(u, q, 4); q += 4; while (n-- > 0 && q + 4 <= u.length) { const L = le(u, q, 4), e = q + 4 + L; if (L < 4096 && e <= u.length) { const b = u.subarray(q + 4, e), i = b.indexOf(61), k = WANT[asc(b, 0, i).toUpperCase()], t = tidy(fixU(fix(b.subarray(i + 1)))); if (k && t) out[k] = out[k] && k !== 'title' && k !== 'album' ? out[k] + ', ' + t : out[k] || t; } q = e; } return out;
}
async function flac(p, o) {
  const out = {}; let q = o + 4; for (let k = 0; k < 64; k++) { const h = (await p.at(q, 4)).slice(), n = be(h, 1, 3), t = h[0] & 127; if (h.length < 4 || t === 127) break; if (!t) { const d = await p.at(q + 4, 34), r = be(d, 10, 3) >> 4; if (r) out.dur = ((d[13] & 15) * 4294967296 + be(d, 14, 4)) / r; } else if (t === 4) comments(await p.at(q + 4, Math.min(n, 3e6)), out); if (h[0] & 128) break; q += 4 + n; } return out;
}
async function ogg(p) {
  const out = {}; let q = 0, id = -1, codec = '', rate = 48000, pre = 0, part = [], len = 0;
  for (let k = 0; k < 4096 && q + 27 < p.size && len < 3e6; k++) {
    const h = (await p.at(q, 282)).slice(); if (asc(h, 0, 4) !== 'OggS') break; const seg = h.subarray(27, 27 + h[26]), body = q + 27 + h[26], size = seg.reduce((a, b) => a + b, 0), s = le(h, 14, 4);
    if (h[5] & 2) { const d = await p.at(body, Math.min(size, 64)); if (id < 0) { if (asc(d, 0, 7) === '\u0001vorbis') { codec = 'vorbis'; rate = le(d, 12, 4); } else if (asc(d, 0, 8) === 'OpusHead') { codec = 'opus'; pre = le(d, 10, 2); } else if (asc(d, 1, 4) === 'FLAC') { codec = 'flac'; rate = be(d, 27, 3) >> 4; } if (codec) id = s; } }
    else if (s === id) { let n = 0, done = false; for (const g of seg) { n += g; if (g < 255) { done = true; break; } } part.push((await p.at(body, n)).slice()); len += n; if (done) { const u = new Uint8Array(len); let a = 0; for (const b of part) { u.set(b, a); a += b.length; } comments(u.subarray(codec === 'opus' ? 8 : codec === 'flac' ? 4 : 7), out); break; } }
    q = body + size;
  }
  if (!codec) return null; const t = await p.at(Math.max(0, p.size - 65536), 65536); for (let i = t.length - 27; i >= 0; i--) if (t[i] === 79 && asc(t, i, 4) === 'OggS' && le(t, i + 14, 4) === id) { const g = le(t, i + 6, 8); if (g < 1e15) { out.dur = Math.max(0, g - pre) / (rate || 48000); break; } } return out;
}
async function mp4(p) {
  const out = {}; const walk = async (a, end) => {
    for (let n = 0; a + 8 <= end && n < 4000; n++) {
      const h = (await p.at(a, 16)).slice(), t = asc(h, 4, 4); let L = be(h, 0, 4), H = 8; if (L === 1) { L = be(h, 8, 8); H = 16; } else if (!L) L = end - a; if (L < H) return; const s = a + H, e = Math.min(end, a + L);
      if (t === 'moov' || t === 'udta' || t === 'ilst') await walk(s, e); else if (t === 'meta') await walk(asc(await p.at(s, 8), 4, 4) === 'hdlr' ? s : s + 4, e); // у QuickTime нет поля версии
      else if (t === 'mvhd') { const d = await p.at(s, 32), w = d[0] === 1; out.dur = (w ? be(d, 24, 8) : be(d, 16, 4)) / (be(d, w ? 20 : 12, 4) || 1); } else if (WANT[t] && !out[WANT[t]] && e - s > 16 && e - s < 4096) { const d = await p.at(s, e - s); if (asc(d, 4, 4) === 'data') { const b = d.subarray(16, be(d, 0, 4)); out[WANT[t]] = tidy(fixU(be(d, 9, 3) === 2 ? dec(b, 'utf-16be') : fix(b))); } }
      a = e;
    }
  }; await walk(0, p.size); return out;
}
async function wav(p) { const out = {}; let q = 12, r = 0; for (let k = 0; k < 64 && q + 8 <= p.size; k++) { const h = (await p.at(q, 20)).slice(), t = asc(h, 0, 4), n = le(h, 4, 4); if (t === 'fmt ') r = le(h, 16, 4); else if (t === 'data') out.dur = Math.min(n, p.size - q - 8) / (r || 1); else if (t === 'LIST' && asc(h, 8, 4) === 'INFO') { const u = (await p.at(q + 12, Math.min(n - 4, 65536))).slice(); for (let i = 0; i + 8 <= u.length;) { const L = le(u, i + 4, 4), w = WANT[asc(u, i, 4)]; if (w) { const b = u.subarray(i + 8, i + 8 + L), z = b.indexOf(0); out[w] = tidy(fix(z < 0 ? b : b.subarray(0, z))); } i += 8 + L + (L & 1); } } else if (/^id3 $/i.test(t)) Object.assign(out, await id3(p, q + 8), { dur: out.dur }); q += 8 + n + (n & 1); } return out; }

// Имя файла вместо тегов: «01. Исполнитель - Название (official video).mp3»
const SITE = '(?:[a-z0-9-]+\\.)+(?:net|com|ru|org|fm|me|pro|club|info|su|ua|mobi|cc|io|biz|by|kz|pm|online|site|xyz|top|vip)', JUNK = new RegExp(`\\s*[([{]\\s*(?:(?:the\\s+)?official(?:\\s+(?:music|lyrics?|hd|4k|audio|video|visuali[sz]er|clip|version))*|(?:music|lyrics?|promo)\\s*(?:video|clip)|lyrics?|audio(?:\\s*only)?|video(?:\\s*clip)?|visuali[sz]er|(?:full\\s*)?(?:hd|hq|4k|1080p|720p)(?:\\s*(?:video|audio))?|\\d{2,3}\\s*kbps|mp3|m\\/?v|clip(?:\\s*officiel)?|(?:официальн\\S*\\s*)?(?:видео)?клип\\S*|премьера[^)\\]}]*|(?:официальн\\S*\\s*)?(?:видео|аудио)|текст(?:\\s*песни)?|[^)\\]}]*${SITE}(?![a-z])[^)\\]}]*)\\s*[)\\]}]`, 'gi');
const junk = s => { const r = s.replace(JUNK, '').replace(new RegExp(`\\s*(?:[-–—|]\\s*)?(?:www\\.${SITE}|(?:zaycev|muzofond|hitmo\\w*|mp3\\w*|muzmo|sefon|drivemusic|musify|patefon)\\.\\w{2,4})(?=\\s|$)`, 'gi'), '').replace(/-(?=[\w-]{11}$)(?=\S*\d)(?=\S*[A-Z])(?=\S*[a-z])\S+$/, '').replace(/^\s*[-–—]\s*|\s*[-–—|]\s*$/g, ''); return tidy(r) || tidy(s); };
function nameTags(name) {
  let s = name.normalize('NFC').replace(/\.[a-z0-9]{2,5}$/i, ''); if (/%[0-9a-f]{2}/i.test(s)) try { s = decodeURIComponent(s); } catch { /* просто процент в названии */ } s = s.replace(/\s*\[[\w-]{11}\]$/, ''); const low = !/\s/.test(s) && s.includes('_'); if (!/\s/.test(s)) s = s.replace(/_/g, ' ').replace(/(\S)\+(?=\S)/g, '$1 '); s = junk(tidy(s));
  const n = s.match(/^(?:\d{1,2}-\d{2}(?=[\s.])[\s.]*|\d{1,3}\s*[.)](?!\d)\s*|0\d{1,2}\s+(?![-–—])|\[\d{1,3}\]\s*|(\d{1,3})\s*[-–—]\s+)(?=\S)/); if (n) { const r = s.slice(n[0].length); if (!n[1] || n[1].length < 3 || /\s[-–—]\s/.test(r)) s = r; }
  let a = s.split(/\s+[-–—]+\s+|\s*[–—]\s*/).filter(Boolean); if (a.length > 2) { const b = a.filter(q => !/^\d{1,3}$/.test(q)); if (b.length < a.length && b.length > 1) a = [b[0], b[b.length - 1]]; } if (a.length < 2 && low) { const m = s.match(/^([^-]{2,})-([^-]{2,})$/); if (m) a = [tidy(m[1]), tidy(m[2])]; }
  return a.length > 1 ? { artist: a[0], title: a.slice(1).join(' - ') } : { artist: '', title: a[0] || tidy(name) };
}

const MIME = { mp3: 'audio/mpeg', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'audio/mp4', webm: 'audio/webm' }, EXT = { mp3: 'mp3', aac: 'aac', flac: 'flac', ogg: 'ogg', oga: 'ogg', opus: 'ogg', wav: 'wav', m4a: 'mp4', m4b: 'mp4', mp4: 'mp4', webm: 'webm', weba: 'webm' };
const ALIEN = { wma: 'WMA', asf: 'WMA', aif: 'AIFF', aiff: 'AIFF', aifc: 'AIFF', ape: 'APE', wv: 'WavPack', mid: 'MIDI', midi: 'MIDI', amr: 'AMR', ac3: 'AC3', dts: 'DTS', dsf: 'DSD', dff: 'DSD', mpc: 'Musepack', tta: 'TTA', m4p: 'M4P с защитой', ra: 'RealAudio', caf: 'CAF', mka: 'MKA', mkv: 'MKV', avi: 'AVI', mov: 'MOV', wmv: 'WMV', mp2: 'MP2', xm: 'XM', mod: 'MOD' };
const NOBODY = /^(?:<?unknown>?(?:\s+(?:artist|album))?|неизвест\S*(?:\s+(?:исполнитель|артист))?|невідом\S*(?:\s+виконавець)?|no\s+(?:artist|title)|artist|title|untitled|(?:audio\s*)?track\s*\d+|(?:дорожка|доріжка|трек)\s*\d+|-+)$/i, real = s => s && !NOBODY.test(s) ? s : '';
async function readTags(f) { // → { mime, title, artist, album, dur } или { why }
  if (!f.size) return { why: 'пустой файл' }; const p = new Peek(f), ext = (f.name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase(); let t0 = null, o = 0, kind = '', t = {}; for (let q; q = await id3(p, o); o = q.end) t0 = { ...q, ...t0 }; const h = (await p.at(o, 64)).slice(), m = asc(h, 0, 4); // тегов бывает два подряд, первый главнее
  if (m === 'fLaC') { kind = 'flac'; t = await flac(p, o); } else if (m === 'OggS') { kind = 'ogg'; t = await ogg(p); if (!t) return { why: 'такой звук в OGG браузер не играет' }; } else if (m === 'RIFF' && asc(h, 8, 4) === 'WAVE') { kind = 'wav'; t = await wav(p); } else if (asc(h, 4, 4) === 'ftyp' && ext !== 'm4p' && ext !== 'mov') { kind = 'mp4'; t = await mp4(p); }
  else if (be(h, 0, 4) === 0x1A45DFA3) { if (!asc(h, 0, 64).includes('webm')) return { why: 'формат MKV браузер не играет' }; kind = 'webm'; } else if (h[0] === 255 && (h[1] & 246) === 240) { kind = 'aac'; t.dur = await adts(p, o); }
  else if (!ALIEN[ext]) { const v1 = await id3v1(p); if (ext === 'mp3' || t0 || /mpe?g/.test(f.type) || mp3Frame(h, 0)) { t.dur = await mpeg(p, o, v1 ? 128 : 0); if (t.dur) kind = 'mp3'; else return { why: 'внутри не музыка' }; } }
  if (kind === 'mp3' || kind === 'aac') { const v1 = await id3v1(p); if (v1) for (const k in v1) t[k] ||= v1[k]; } if (t0) for (const k of ['title', 'artist', 'band', 'album']) if (t0[k]) t[k] = t0[k];
  if (!kind) return { why: ALIEN[ext] ? `формат ${ALIEN[ext]} браузер не играет` : EXT[ext] ? 'внутри не музыка' : 'это не музыка' };
  const n = nameTags(f.name); let title = junk(real(t.title) || ''), artist = real(t.artist) || real(t.band) || ''; artist = artist.replace(/\s+-\s+Topic$|VEVO$/i, ''); if (title && !artist && / [-–—] /.test(title)) { const q = nameTags(title + '.mp3'); title = q.title; artist = q.artist; }
  return { mime: MIME[kind], title: title || n.title, artist: artist || n.artist, album: t.album || '', dur: Number.isFinite(t.dur) && t.dur > 0 ? t.dur : 0 };
}

/* ── Хранилище ── Описания отдельно от файлов, чтобы список поднимался сразу */
class TrackDB {
  constructor(name = 'neon-drift-music') { this.name = name; }
  open() {
    return this.p ??= new Promise((ok, no) => {
      if (!globalThis.indexedDB) return no(new Error('нет IndexedDB')); const q = indexedDB.open(this.name, 1); q.onupgradeneeded = () => { q.result.createObjectStore('meta', { keyPath: 'id' }); q.result.createObjectStore('file'); };
      q.onsuccess = () => { q.result.onclose = q.result.onversionchange = () => { q.result.close?.(); this.p = null; }; ok(q.result); }; q.onerror = () => no(q.error); q.onblocked = () => no(new Error('база занята другой вкладкой'));
    });
  }
  async run(mode, f) { const d = await this.open(); return new Promise((ok, no) => { const t = d.transaction(['meta', 'file'], mode); let r; t.oncomplete = () => ok(r); t.onabort = t.onerror = e => no(t.error || e?.target?.error || new Error('запись отменена')); f(t.objectStore('meta'), t.objectStore('file'), q => q.onsuccess = () => r = q.result); }); }
  all() { return this.run('readonly', (m, f, get) => get(m.getAll())); }
  blob(id) { return this.run('readonly', (m, f, get) => get(f.get(id))); }
  put(t, b) { if (b && !this.asked) { this.asked = true; const n = globalThis.navigator; if (n?.userAgentData) n.storage?.persist?.().catch(() => {}); } /* просим не выбрасывать базу; Firefox на это показывает вопрос, поэтому его не трогаем */ return this.run('readwrite', (m, f) => { m.put(t); if (b) f.put(b, t.id); }); }
  del(id) { return this.run('readwrite', (m, f) => { m.delete(id); f.delete(id); }); }
  clear() { return this.run('readwrite', (m, f) => { m.clear(); f.clear(); }); }
}

/* ── Магнитола ── */
const BANDS = [80, 250, 1000, 3150, 10000], KNOBS = ['sub', 'rattle', 'thresh', 'room', 'reflect', 'fade'], MAX = 30;
const PRESETS = [
  { id: 'seat', name: 'Место водителя', lcd: 'САЛОН', eq: [2, .5, .5, 1, -1], sub: 35, rattle: 24, thresh: 50, room: 45, reflect: 32, fade: 76, bal: 0 },
  { id: 'bass', name: 'Бас', lcd: 'БАС', eq: [5, 2, -1, .5, 1], sub: 62, rattle: 46, thresh: 60, room: 52, reflect: 24, fade: 64, bal: 0 },
  { id: 'voice', name: 'Голос', lcd: 'ГОЛОС', eq: [-5, -2, 2.5, 3.5, .5], sub: 8, rattle: 0, thresh: 70, room: 18, reflect: 20, fade: 88, bal: 0 },
  { id: 'flat', name: 'Ровно', lcd: 'РОВНО', eq: [0, 0, 0, 0, 0], sub: 0, rattle: 0, thresh: 50, room: 0, reflect: 0, fade: 100, bal: 0 }
];
const copy = o => ({ eq: [...o.eq], sub: o.sub, rattle: o.rattle, thresh: o.thresh, room: o.room, reflect: o.reflect, fade: o.fade, bal: o.bal }), REP = ['', 'one', 'all'], SAY = { '': 'БЕЗ ПОВТОРА', one: 'ПОВТОР ТРЕКА', all: 'ПОВТОР ВСЕХ' }, order = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
const loud = v => Math.pow(clamp(v / MAX, 0, 1), 1.8); // ухо слышит разы, а не доли: на 15 из 30 примерно вдвое тише

class Radio {
  constructor({ load, save, db, random = Math.random } = {}) {
    this.io = { load: load || (() => null), save: save || (() => {}) }; this.db = db || new TrackDB(); this.rand = random; this.fns = new Set(); this.mem = new Map();
    this.tracks = []; this.track = null; this.loaded = null; this.note = ''; this.busy = null; this.deck = []; this.di = -1; this.tok = this.wiped = 0; this.turned = 0; this.shown = false; this.say(''); // shown: окно «Музыка» открыто или магнитола приближена, тогда меню и пауза музыку не глушат
    let s; try { s = this.io.load(); } catch { /* начнём с заводских */ } s = s && typeof s === 'object' ? s : {}; const num = (v, a, b, d) => typeof v === 'number' && v >= a && v <= b ? v : d, good = o => o && Array.isArray(o.eq) && o.eq.length === 5 && [...o.eq, ...KNOBS.map(k => o[k]), o.bal].every(Number.isFinite) ? this.fit(o) : null;
    this.vol = Math.round(num(s.vol, 0, MAX, 18)); this.muted = false; this.source = s.source === 'usb' ? 'usb' : 'fm'; this.station = Math.round(num(s.station, 0, 5, 0)); this.playing = s.playing !== false; this.rep = REP.includes(s.rep) ? s.rep : 'all'; this.shuf = s.shuf === true; this.original = s.original === true;
    this.mine = good(s.mine) || copy(PRESETS[0]); this.preset = this.presets.some(p => p.id === s.preset) ? s.preset : 'seat'; this.dsp = copy(this.presets.find(p => p.id === this.preset)); this.pos = num(s.pos, 0, 1e6, 0); this.was = { cur: s.cur, pos: this.pos, list: Array.isArray(s.list) ? s.list : [] }; this.ready = this.boot();
  }
  async boot() {
    const w = this.was; let L = []; try { L = await this.db.all() || []; this.was = null; } catch { this.note = 'Хранилище браузера не открылось. Прежних треков не видно, новые доживут до закрытия страницы.'; } const at = new Map(w.list.map((id, i) => [id, i])), n = t => at.has(t.id) ? at.get(t.id) : 1e9;
    this.tracks = L.filter(t => t && t.id && t.title).sort((a, b) => n(a) - n(b) || (a.added || 0) - (b.added || 0)); this.track = this.tracks.find(t => t.id === w.cur) || this.tracks[0] || null; if (this.track?.id !== w.cur) this.pos = 0; if (!this.track && this.source === 'usb') this.playing = false; this.emit('list'); this.begin();
  }
  keep() { // was: список ещё поднимается или база не открылась, тогда прошлый порядок не затираем
    try { this.io.save({ vol: this.vol, source: this.source, station: this.station, playing: this.playing, rep: this.rep, shuf: this.shuf, original: this.original, preset: this.preset, mine: this.mine, ...(this.was || { cur: this.track?.id ?? null, pos: Math.round(this.time * 10) / 10, list: this.tracks.map(t => t.id) }) }); } catch { /* играем и без сохранений */ }
  }
  on(fn) { this.fns.add(fn); return () => this.fns.delete(fn); } // события: list, track, state, time, sound, panel, busy
  emit(type, data) { for (const f of [...this.fns]) try { f(type, data); } catch (e) { console.error(e); } }
  say(text) { this.msg = { text, at: null }; }
  get stations() { return ND.STATIONS || [{ name: 'Эфир', freq: '' }]; }
  get presets() { return [...PRESETS, { id: 'mine', name: 'Мой', lcd: 'МОЙ', ...this.mine }]; }
  get onair() { return this.ctx && this.air ? this.air() || '' : ''; } // что сейчас в эфире
  get time() { return this.loaded ? this.from || this.el.currentTime || 0 : this.pos; } // from: файл открывается, это место он займёт
  get dur() { const d = this.loaded ? this.el.duration : 0; return Number.isFinite(d) && d > 0 ? d : this.track?.dur || 0; }

  /* Кнопки на панели */
  press(id) {
    const usb = this.source === 'usb', n = /^p[1-6]$/.test(id) ? +id[1] : 0;
    if (id === 'vol') this.mute(); else if (id === 'menu') this.setSource(usb ? 'fm' : 'usb'); else if (id === 'eject') this.emit('panel'); else if (id === 'up') this.next(); else if (id === 'down') this.prev();
    else if (n && !usb) this.tune(n - 1); else if (n === 1) this.jump(-10); else if (n === 2) this.jump(10); else if (n === 3) this.repeat(); else if (n === 4) this.shuffle(); else if (n === 5) this.use(this.presets[(this.presets.findIndex(p => p.id === this.preset) + 1) % 5].id); else if (n === 6) this.toggle(); else return false; return true;
  }
  hold(id) { if (id === 'menu') this.emit('panel'); else if (this.source === 'usb' && (id === 'up' || id === 'down')) this.jump(id === 'up' ? 30 : -30); else return this.press(id); return true; }
  turn(d) { this.turned += +d || 0; const n = Math.trunc(this.turned); if (n) { this.turned -= n; this.setVolume(this.vol + n); } }
  setVolume(v) { this.vol = Math.round(clamp(+v || 0, 0, MAX)); this.muted = false; this.say('ГРОМКОСТЬ ' + this.vol); this.apply(); this.changed('state'); }
  mute(v = !this.muted) { this.muted = v; this.say(v ? 'БЕЗ ЗВУКА' : 'ГРОМКОСТЬ ' + this.vol); this.apply(); this.emit('state'); }
  repeat(r = REP[(REP.indexOf(this.rep) + 1) % 3]) { this.rep = REP.includes(r) ? r : ''; this.say(SAY[this.rep]); this.changed('state'); }
  shuffle(v = !this.shuf) { this.shuf = !!v; if (v) this.deal(this.track); else this.deck = []; this.say(v ? 'ВПЕРЕМЕШКУ' : 'ПО ПОРЯДКУ'); this.changed('state'); }
  tune(i) { const L = this.stations, n = L.length; this.station = ((Math.round(i) % n) + n) % n; if (this.source === 'usb') { this.pos = this.time; this.source = 'fm'; } this.playing = true; const s = L[this.station]; this.say(`${s.name} ${s.freq}`.toUpperCase().trim()); this.wake?.(); this.sync(); this.changed('state'); }
  setSource(s) {
    s = s === 'usb' ? 'usb' : 'fm'; this.say(s === 'usb' ? 'USB' : 'ЭФИР'); if (s !== this.source) { this.pos = this.time; this.source = s; } else if (this.playing) return; this.play();
  }
  changed(type) { this.keep(); this.emit(type); }

  /* Проигрывание */
  play() { const usb = this.source === 'usb'; this.wake?.(); if (usb && !this.track) { this.playing = false; this.sync(); this.changed('state'); return; } this.playing = true; if (usb && this.track.bad) { const t = this.near(1); if (t) this.track = t; else for (const q of this.tracks) q.bad = ''; this.pos = 0; } this.begin(); this.sync(); this.changed('state'); }
  pause() { this.playing = false; this.sync(); this.changed('state'); }
  toggle() { if (this.playing) this.pause(); else this.play(); if (this.source === 'fm' || this.track) this.say(this.playing ? 'ИГРАЕТ' : 'ПАУЗА'); }
  seek(sec) { const d = this.dur; sec = clamp(+sec || 0, 0, d ? Math.max(0, d - .25) : 1e6); if (this.loaded && this.from) this.from = sec; else if (this.loaded) this.el.currentTime = sec; this.pos = sec; this.emit('time'); }
  jump(d) { if (!this.track) return; this.seek(this.time + d); this.say(`${d < 0 ? 'НАЗАД' : 'ВПЕРЁД'} ${Math.abs(d)} С`); }
  next() { if (this.source === 'fm') return this.tune(this.station + 1); this.go(this.near(1)); }
  prev() { if (this.source === 'fm') return this.tune(this.station - 1); if (this.time > 3) { this.say('С НАЧАЛА'); return this.seek(0); } this.go(this.near(-1)); }
  select(id) { const t = this.tracks.find(q => q.id === id); if (!t) return; t.bad = ''; if (this.shuf && !this.deck.length) this.deal(t); else if (this.shuf) { const i = this.deck.indexOf(id); if (i >= 0) { this.deck.splice(i, 1); if (i <= this.di) this.di--; } this.deck.splice(++this.di, 0, id); } this.source = 'usb'; this.playing = true; this.wake?.(); this.go(t); }
  go(t) { if (!t) return; this.say(`ТРЕК ${this.tracks.indexOf(t) + 1}/${this.tracks.length}`); this.load(t); this.changed('track'); }
  // Соседний трек. end: прошлый кончился сам, тогда важен повтор
  near(dir, end) {
    if (this.shuf) return this.draw(dir, end); const L = this.tracks, n = L.length; let i = L.indexOf(this.track); if (i < 0 && dir < 0) i = 0;
    for (let k = 1; k <= n; k++) { const j = i + dir * k; if (end && this.rep !== 'all' && (j < 0 || j >= n)) return null; const t = L[((j % n) + n) % n]; if (!t.bad) return t; } return null;
  }
  deal(first) { const a = this.tracks.filter(t => !t.bad && t !== first).map(t => t.id); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } if (first) a.unshift(first.id); this.deck = a; this.di = first ? 0 : -1; }
  draw(dir, end) { // вперемешку: колода раздаётся целиком, трек не повторится, пока не сыграны все
    if (!this.deck.length) this.deal(this.track); for (;;) {
      const j = this.di + dir; if (j < 0) return this.track; if (j >= this.deck.length) { if (end && this.rep !== 'all') return null; const last = this.track?.id; this.deal(); const n = this.deck.length; if (!n) return null; if (n > 1 && this.deck[0] === last) { const k = 1 + Math.floor(this.rand() * (n - 1)); [this.deck[0], this.deck[k]] = [this.deck[k], this.deck[0]]; } dir = 1; continue; }
      this.di = j; const t = this.tracks.find(q => q.id === this.deck[j]); if (t && !t.bad) return t;
    }
  }
  begin() { if (this.ctx && this.source === 'usb' && this.track && this.loaded !== this.track && this.want !== this.track) this.load(this.track, this.pos); } // продолжить с того места, где остановились
  elem() {
    if (this.el) return this.el; const el = this.el = new Audio(); el.preload = 'auto'; const mine = f => () => { if (this.loaded) f(); };
    el.addEventListener('ended', mine(() => this.ended())); el.addEventListener('error', mine(() => this.broken(this.loaded, this.tok))); el.addEventListener('timeupdate', mine(() => this.emit('time')));
    el.addEventListener('loadedmetadata', mine(() => { const d = el.duration, t = this.loaded; if (this.from) { try { el.currentTime = Math.min(this.from, Math.max(0, (d || 1e9) - 2)); } catch { /* с начала */ } this.from = 0; } if (Number.isFinite(d) && d > 0 && Math.abs(d - t.dur) > .5) { t.dur = d; if (!t.temp) this.db.put(this.plain(t)).catch(() => {}); this.emit('list'); } this.emit('time'); }));
    // Кнопки на клавиатуре и в системе управляют проигрывателем напрямую: подстраиваемся под них
    el.addEventListener('pause', mine(() => { if (el.paused && !el.ended && this.playing && this.source === 'usb' && this.ctx?.state === 'running') { this.playing = false; this.changed('state'); } })); el.addEventListener('play', mine(() => { if (el.paused) return; if (this.source !== 'usb') el.pause(); else if (!this.playing) { this.playing = true; this.changed('state'); } })); return el;
  }
  free() { this.loaded = null; if (this.url) { const u = this.url; this.url = ''; this.el.removeAttribute('src'); this.el.load(); URL.revokeObjectURL(u); } }
  async load(t, from = 0) {
    const k = ++this.tok; if (this.loaded) this.el.pause(); this.loaded = null; this.track = t; this.pos = from; if (!this.ctx) return; this.want = t; let b = this.mem.get(t.id); try { b ||= await this.db.blob(t.id); } catch { /* ниже решим, что файла нет */ } if (k !== this.tok) return; this.want = null; if (!b) return this.broken(t, k, 'файл пропал из хранилища');
    const el = this.elem(), old = this.url; this.from = from; this.url = URL.createObjectURL(b); this.loaded = t; el.src = this.url; if (old) URL.revokeObjectURL(old); this.sync(); this.emit('track');
  }
  spin() { const k = this.tok, t = this.loaded; this.el.play()?.catch?.(e => { if (k !== this.tok || this.source !== 'usb' || e?.name === 'AbortError') return; if (e?.name === 'NotAllowedError') { this.playing = false; this.emit('state'); } else this.broken(t, k); }); }
  sync() { // звучит только выбранный источник; пока звук игры остановлен, файл тоже стоит
    const run = this.playing && this.ctx?.state === 'running', usb = this.source === 'usb', el = this.el; if (this.ctx) { this.to(this.n.fm.gain, this.playing && !usb ? 1 : 0, .02); this.to(this.n.usb.gain, this.playing && usb ? 1 : 0, .008); }
    if (!this.loaded) return; if (run && usb) { if (el.paused) this.spin(); } else if (!el.paused) el.pause();
  }
  ended() {
    if (this.source !== 'usb') return; if (this.el.currentTime < .25) return this.broken(this.loaded, this.tok, 'в файле нет звука'); if (this.rep === 'one') { this.el.currentTime = 0; return this.spin(); } const t = this.near(1, true); if (t && t !== this.track) return this.go(t);
    this.el.currentTime = 0; if (t) return this.spin(); this.playing = false; this.say('КОНЕЦ СПИСКА'); this.sync(); this.changed('state');
  }
  broken(t, k, why = 'файл не читается') { // пометить и ехать дальше; каждый битый файл пробуется один раз, поэтому круга не будет. Если уже ушли на эфир, он играет дальше, а замену выберет play()
    if (k !== this.tok || !t || t.bad) return; t.bad = why; this.want = null; if (this.el) this.free(); this.emit('list'); if (this.source !== 'usb') return; const n = this.near(1, true); if (n) { this.say('ФАЙЛ НЕ ЧИТАЕТСЯ'); this.load(n); this.changed('track'); return; }
    this.tok++; this.playing = false; this.pos = 0; this.say(this.tracks.every(q => q.bad) ? 'ФАЙЛЫ НЕ ЧИТАЮТСЯ' : 'КОНЕЦ СПИСКА'); this.sync(); this.changed('state');
  }

  /* Список */
  plain(t) { const { id, name, title, artist, album, dur, size, mime, added } = t; return { id, name, title, artist, album, dur, size, mime, added }; }
  add(files) { const L = [...files]; return this.adding = (this.adding || Promise.resolve()).catch(() => {}).then(() => this.take(L)); } // список файлов живой, поэтому копируем сразу
  async take(L) {
    await this.ready; const w = this.wiped, gone = () => w !== this.wiped, res = { added: 0, skipped: [], memory: false }, had = this.tracks.length, where = f => f.path || f.webkitRelativePath || f.name; L.sort((a, b) => order.compare(where(a), where(b)));
    for (let i = 0; i < L.length; i++) {
      const f = L[i], no = why => res.skipped.push({ name: f.name, why }); this.busy = { n: i, total: L.length }; this.emit('busy'); let m; try { m = await readTags(f); } catch { no('файл не читается'); continue; } if (gone()) break; // «Очистить всё» останавливает и чтение
      if (m.why) { no(m.why); continue; } if (!this.can(m.mime)) { no('этот браузер такой формат не играет'); continue; } if (this.tracks.some(t => t.name === f.name && t.size === f.size)) { no('уже в списке'); continue; }
      const t = { id: Date.now().toString(36) + (this.seq = (this.seq || 0) + 1).toString(36) + Math.floor(Math.random() * 1296).toString(36), name: f.name, title: m.title, artist: m.artist, album: m.album, dur: m.dur, size: f.size, mime: m.mime, added: Date.now() }, b = f.type === m.mime ? f : f.slice(0, f.size, m.mime);
      try { await this.db.put(this.plain(t), b); } catch (e) { this.mem.set(t.id, b); t.temp = res.memory = true; this.note = /quota/i.test(e?.name + e?.message) ? 'В хранилище браузера кончилось место. Часть музыки доживёт только до закрытия страницы.' : 'Браузер не даёт сохранить музыку. Она останется до закрытия страницы.'; } if (gone()) break;
      this.tracks.push(t); if (this.shuf && this.deck.length) this.deck.splice(this.di + 1 + Math.floor(this.rand() * (this.deck.length - this.di)), 0, t.id); this.track ||= t; res.added++; this.keep(); this.emit('list');
      if (!had && (res.added === 1 || (this.source === 'usb' && !this.playing && this.track.bad))) { this.source = 'usb'; this.play(); } // вставили флешку: заиграла с первого файла, а если он битый, со следующего
    }
    this.busy = null; this.emit('busy'); if (gone()) res.added = 0; else if (!had && res.added) this.say(`ТРЕКОВ: ${res.added}`); return res;
  }
  can(mime) { const el = this.elem(); return !el.canPlayType || el.canPlayType(mime) !== ''; }
  async remove(id) {
    const i = this.tracks.findIndex(t => t.id === id); if (i < 0) return; const [t] = this.tracks.splice(i, 1), j = this.deck.indexOf(id); if (j >= 0) { this.deck.splice(j, 1); if (j <= this.di) this.di--; } this.mem.delete(id); if (!this.tracks.some(q => q.temp)) this.note = '';
    if (this.track === t) { this.tok++; this.want = null; if (this.el) this.free(); this.pos = 0; const n = this.tracks.length, q = this.shuf ? this.draw(1) : [...Array(n).keys()].map(k => this.tracks[(i + k) % n]).find(k => !k.bad); this.track = null; if (q && this.source === 'usb') this.load(q); else this.track = q || this.tracks[0] || null; if (!q && this.source === 'usb') { this.playing = false; this.sync(); } this.emit('track'); }
    this.changed('list'); try { await this.db.del(id); } catch { /* в памяти его уже нет */ }
  }
  move(id, to) { const i = this.tracks.findIndex(t => t.id === id); if (i < 0) return; const [t] = this.tracks.splice(i, 1); this.tracks.splice(clamp(Math.round(to), 0, this.tracks.length), 0, t); this.changed('list'); }
  async clear() { this.tok++; this.wiped++; this.want = null; if (this.el) this.free(); this.tracks = []; this.deck = []; this.di = -1; this.track = null; this.pos = 0; this.mem.clear(); this.note = ''; if (this.source === 'usb') this.playing = false; this.sync(); this.changed('list'); this.emit('track'); try { await this.db.clear(); } catch { /* базы и так нет */ } }

  /* Звук салона */
  fit(o) { const r = { eq: BANDS.map((_, i) => clamp(o.eq[i], -12, 12)), bal: clamp(o.bal, -100, 100) }; for (const k of KNOBS) r[k] = clamp(o[k], 0, 100); return r; }
  set(o = {}) { // любая ручная правка становится набором «Мой»
    if (o.id && this.presets.some(p => p.id === o.id)) return this.use(o.id); const d = { ...this.dsp, eq: [...this.dsp.eq] }; let hand = false; if (Array.isArray(o.eq)) { o.eq.forEach((v, i) => { if (i < 5 && Number.isFinite(v)) d.eq[i] = v; }); hand = true; } for (const k of [...KNOBS, 'bal']) if (Number.isFinite(o[k])) { d[k] = o[k]; hand = true; }
    if ('original' in o) this.original = !!o.original; if (hand) { this.dsp = this.fit(d); this.mine = copy(this.dsp); this.preset = 'mine'; } this.apply(); this.changed('sound');
  }
  use(id) { const p = this.presets.find(q => q.id === id); if (!p) return; this.preset = id; this.dsp = copy(p); this.original = false; this.say('ЭКВАЛАЙЗЕР ' + p.lcd); this.apply(); this.changed('sound'); }
  duck(on) { this.ducked = !!on; if (this.ctx) this.to(this.n.duck.gain, on ? .34 : 1, on ? .07 : .35); }
  to(p, v, c = .03) { p.setTargetAtTime(v, this.ctx.currentTime, c); }

  // fm: узел эфира, out: шина музыки, air: необязательная функция, отвечает названием песни в эфире. Вызывать можно до и после появления треков
  attach(x, { fm, out, air } = {}) {
    if (!x || this.ctx === x) return; if (this.ctx && this.el) { this.pos = this.time; this.free(); this.el = null; } this.ctx = x; this.air = air;
    const G = v => { const g = x.createGain(); g.gain.value = v; return g; }, F = (type, f, q = 0, g = 0) => { const b = x.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = g; return b; }, D = s => { const d = x.createDelay(.05); d.delayTime.value = s; return d; }, line = (...a) => { a.reduce((p, q) => { p.connect(q); return q; }); return a[a.length - 1]; }, curve = f => { const c = new Float32Array(2049); for (let i = 0; i < 2049; i++) c[i] = f(i / 1024 - 1); const s = x.createWaveShaper(); s.curve = c; return s; };
    const n = this.n = { fm: G(0), usb: G(0), bus: G(1), eq: BANDS.map((f, i) => F(i ? i < 4 ? 'peaking' : 'highshelf' : 'lowshelf', f, i && i < 4 ? .8 : 0)), sub: G(0), trig: G(1), buzz: G(0), rattle: G(0), room: F('peaking', 110, 1.7), wet: G(0), front: G(1), rear: G(0), L: G(1), R: G(1), vol: G(0), raw: G(0), duck: G(this.ducked ? .34 : 1), an: x.createAnalyser() };
    n.bus.channelCount = 2; n.bus.channelCountMode = 'explicit'; if (fm) fm.connect(n.fm); n.fm.connect(n.bus); x.createMediaElementSource(this.elem()).connect(n.usb); n.usb.connect(n.bus); const eq = line(n.bus, ...n.eq), sum = G(1);
    // Ниже 90 Гц отдельная дорога: двери играют бас как есть, багажник добавляет своё. Разрез по Линквицу, поэтому сумма ровная
    const B = -3.01, hi = line(eq, F('highpass', 90, B), F('highpass', 90, B)), lo = line(eq, F('lowpass', 90, B), F('lowpass', 90, B)), mono = G(1); mono.channelCount = 1; mono.channelCountMode = 'explicit'; lo.connect(sum); lo.connect(mono); line(mono, n.sub, F('peaking', 46, 1.1, 3), curve(v => .85 * Math.tanh(v * 1.35)), sum);
    // Дребезг: бас сам открывает шум крышки багажника, когда размах превышает порог (мёртвая зона в кривой)
    const bz = x.createBuffer(1, Math.floor(x.sampleRate * 1.7), x.sampleRate), d = bz.getChannelData(0), ns = x.createBufferSource(); { const R = ND.rng(34), w = [[320, 9], [745, 14], [1380, 12], [2650, 7]].map(([f, q]) => { const r = Math.exp(-Math.PI * f / q / x.sampleRate); return { a: 2 * r * Math.cos(2 * Math.PI * f / x.sampleRate), b: -r * r, g: (1 - r) * 5, y: 0, z: 0 }; }); let m = 0; for (let i = 0; i < d.length; i++) { const e = (R() * 2 - 1) * (R() < .02 ? 3 : .6); let s = 0; for (const k of w) { const y = e * k.g + k.a * k.y + k.b * k.z; k.z = k.y; k.y = y; s += y; } d[i] = s; m = Math.max(m, Math.abs(s)); } for (let i = 0; i < d.length; i++) d[i] /= m; }
    ns.buffer = bz; ns.loop = true; ns.start(); line(ns, n.buzz, n.rattle, sum); mono.connect(n.trig); n.sub.connect(n.trig); line(n.trig, curve(v => clamp((Math.abs(v) - .5) * 2.2, 0, 1)), F('lowpass', 260, B)).connect(n.buzz.gain);
    // Перед и зад: задние колонки глуше и опаздывают, у каждой стороны своя задержка, чтобы не гудело на одной ноте
    const sp = x.createChannelSplitter(2), mg = x.createChannelMerger(2), dl = D(.0113), dr = D(.0139); hi.connect(n.front); line(n.front, sum); hi.connect(sp); sp.connect(dl, 0); sp.connect(dr, 1); dl.connect(mg, 0, 0); dr.connect(mg, 0, 1); line(mg, F('lowpass', 4300, -4), F('highpass', 150, B), n.rear, sum);
    // Салон: гул на 110 Гц и отражения от стёкол и крыши
    const ir = x.createBuffer(2, Math.floor(x.sampleRate * .1), x.sampleRate), cv = x.createConvolver(); { const R = ND.rng(110), early = [[1.1, 2.3, 3.9, 5.2, 7.8, 10.4, 13.9], [1.4, 2, 3.4, 5.9, 7.1, 11.2, 14.6]]; for (let c = 0; c < 2; c++) { const q = ir.getChannelData(c); let y = 0, e = 0; for (let i = 0; i < q.length; i++) { y += (R() * 2 - 1 - y) * .5; q[i] = y * .16 * Math.exp(-i / x.sampleRate / .019) * Math.min(1, i / x.sampleRate / .004); } early[c].forEach((ms, i) => { const at = Math.round(ms / 1000 * x.sampleRate), g = (i % 3 === 1 ? -1 : 1) * .62 * Math.pow(.78, i); for (let k = 0; k < 9; k++) q[at + k] += g * [.05, .12, .2, .25, .2, .1, .05, .02, .01][k]; }); for (const v of q) e += v * v; e = .8 / Math.sqrt(e); for (let i = 0; i < q.length; i++) q[i] *= e; } } cv.normalize = false; cv.buffer = ir;
    const s2 = x.createChannelSplitter(2), m2 = x.createChannelMerger(2), post = G(1); line(sum, n.room, post); line(n.room, F('highpass', 180, B), cv, n.wet, post); line(post, s2); s2.connect(n.L, 0); s2.connect(n.R, 1); n.L.connect(m2, 0, 0); n.R.connect(m2, 0, 1); n.an.fftSize = 2048; n.an.smoothingTimeConstant = .5; n.an.minDecibels = -92; n.an.maxDecibels = -20; this.fd = new Uint8Array(1024); this.bar = new Float32Array(16);
    // Ограничитель без колена: его собственное усиление известно точно, поэтому тихий звук выходит той же громкости
    const lim = x.createDynamicsCompressor(), T = -5, Q = 20; lim.threshold.value = T; lim.knee.value = 0; lim.ratio.value = Q; lim.attack.value = .002; lim.release.value = .14; line(m2, n.vol, lim, G(Math.pow(10, .6 * (T - T / Q) / 20)), n.duck); line(n.bus, n.raw, n.duck); m2.connect(n.an); if (out) n.duck.connect(out);
    x.addEventListener?.('statechange', () => this.ctx === x && this.sync()); this.apply(true); this.begin(); this.sync();
  }
  apply(now) {
    if (!this.ctx) return; const d = this.dsp, n = this.n, raw = this.original, set = now ? (p, v) => { p.value = v; } : (p, v) => this.to(p, v), g = this.muted ? 0 : loud(this.vol), k = v => v / 100; d.eq.forEach((v, i) => set(n.eq[i].gain, v)); set(n.sub.gain, 1.45 * Math.pow(k(d.sub), 1.15));
    set(n.trig.gain, .5 / (.05 * Math.pow(19, k(d.thresh))) * Math.sqrt(loud(this.vol) / loud(20))); set(n.rattle.gain, 1.1 * k(d.rattle) ** 1.4); set(n.room.gain, 5.5 * k(d.room)); set(n.wet.gain, .95 * k(d.reflect)); set(n.front.gain, Math.sqrt(k(d.fade))); set(n.rear.gain, .92 * Math.sqrt(1 - k(d.fade))); set(n.L.gain, 1 - Math.max(0, k(d.bal))); set(n.R.gain, 1 + Math.min(0, k(d.bal))); set(n.vol.gain, raw ? 0 : g); set(n.raw.gain, raw ? g : 0);
  }

  /* Табло */
  bars() { const n = this.n; if (!n || this.muted || !this.playing) { this.bar?.fill(0); return; } n.an.getByteFrequencyData(this.fd); const hz = this.ctx.sampleRate / n.an.fftSize; for (let i = 0; i < 16; i++) { const a = Math.max(1, Math.round(45 * Math.pow(300, i / 16) / hz)), b = Math.max(a + 1, Math.round(45 * Math.pow(300, (i + 1) / 16) / hz)); let m = 0; for (let q = a; q < b && q < this.fd.length; q++) m = Math.max(m, this.fd[q]); this.bar[i] = m ? clamp(1.35 * Math.max(0, m / 255 * 1.12 + i * .021 - .24) ** 1.6, 0, 1) : 0; } }
  lcd(now = performance.now()) {
    const usb = this.source === 'usb', t = this.track, m = this.msg, s = this.stations[this.station] || this.stations[0], d = this.dur; if (m.text) { m.at ??= now; if (now - m.at > 1600 || now < m.at) m.text = ''; } this.bars();
    const i = this.tracks.indexOf(t), none = !this.tracks.length, st = `${s.name} ${s.freq}`.trim(); return {
      title: !usb ? this.onair || s.name : none ? 'НЕТ МУЗЫКИ' : t ? t.title : 'USB', sub: !usb ? !this.playing ? 'ПАУЗА' : this.onair ? st : `FM ${s.freq}`.trim() : none ? '⏏ добавить' : t?.artist || `Трек ${i + 1} из ${this.tracks.length}`, msg: m.text, prog: usb && t && d ? clamp(this.time / d, 0, 1) : null,
      icons: { src: usb ? 'USB' : 'FM', play: this.playing && (!usb || !!t), rep: this.rep, shuf: this.shuf, mute: this.muted, eq: this.original ? 'ФАЙЛ' : this.presets.find(p => p.id === this.preset).lcd }, level: k => this.bar?.[k] || 0 };
  }
}
Object.assign(ND, { Radio, TrackDB, readTags, nameTags });
})();
