'use strict';
// Общая математика и генератор случайных чисел.
(() => {
const ND = globalThis.ND = globalThis.ND || {};
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Гладкий шум на плоскости, 0..1. Одинаков в игре, в тестах и при сборке сетки
const hash2 = (x, y) => { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function vnoise(x, y = 0) { const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const a = hash2(i, j), b = hash2(i + 1, j), c = hash2(i, j + 1), d = hash2(i + 1, j + 1); return a + (b - a) * u + (c - a + (a - b - c + d) * u) * v; }

function noisePixels(N = 256) { // R,G: fbm, B: белый шум, A: fbm для трещин; бесшовно
  const out = new Uint8Array(N * N * 4);
  const layer = (seed, base, oct) => {
    const f = new Float32Array(N * N); let amp = .5, per = base; const R = rng(seed);
    for (let o = 0; o < oct; o++, amp *= .55, per *= 2) {
      const g = new Float32Array(per * per).map(() => R());
      for (let y = 0; y < N; y++) { const fy = y / N * per, iy = fy | 0; let ty = fy - iy; ty = ty * ty * (3 - 2 * ty); for (let x = 0; x < N; x++) { const fx = x / N * per, ix = fx | 0; let tx = fx - ix; tx = tx * tx * (3 - 2 * tx); const a = g[iy * per + ix], b = g[iy * per + (ix + 1) % per], c = g[(iy + 1) % per * per + ix], d = g[(iy + 1) % per * per + (ix + 1) % per]; f[y * N + x] += amp * (a + (b - a) * tx + (c + (d - c) * tx - a - (b - a) * tx) * ty); } }
    }
    let lo = 9, hi = -9; for (const v of f) { lo = Math.min(lo, v); hi = Math.max(hi, v); } return f.map(v => (v - lo) / (hi - lo));
  };
  const r = layer(3, 4, 6), g = layer(9, 5, 5), a = layer(21, 4, 6), W = rng(77); for (let i = 0; i < N * N; i++) { out[i * 4] = r[i] * 255; out[i * 4 + 1] = g[i] * 255; out[i * 4 + 2] = W() * 255; out[i * 4 + 3] = a[i] * 255; } return out;
}
// Та же текстура, что видит шейдер: выборка с повтором и сглаживанием, канал ch
let pix; function noiseAt(u, v, ch) { pix ??= noisePixels(); u = (u - Math.floor(u)) * 256 - .5; v = (v - Math.floor(v)) * 256 - .5; const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, g = (x, y) => pix[((y & 255) * 256 + (x & 255)) * 4 + ch]; return (lerp(lerp(g(i, j), g(i + 1, j), a), lerp(g(i, j + 1), g(i + 1, j + 1), a), b)) / 255; }

// Матрицы 4×4 по столбцам, как ждёт WebGL
const mat = {
  mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
  persp(tanY, asp, n, f) { const o = new Float32Array(16); o[0] = 1 / (tanY * asp); o[5] = 1 / tanY; o[10] = -(f + n) / (f - n); o[11] = -1; o[14] = -2 * f * n / (f - n); return o; },
  // Матрица из осей и сдвига: X, Y, Z образуют столбцы
  basis(X, Y, Z, p = [0, 0, 0]) { return new Float32Array([X[0], X[1], X[2], 0, Y[0], Y[1], Y[2], 0, Z[0], Z[1], Z[2], 0, p[0], p[1], p[2], 1]); },
  // Обратная к жёсткому преобразованию
  view(X, Y, Z, p = [0, 0, 0]) { const d = (a) => -(a[0] * p[0] + a[1] * p[1] + a[2] * p[2]); return new Float32Array([X[0], Y[0], Z[0], 0, X[1], Y[1], Z[1], 0, X[2], Y[2], Z[2], 0, d(X), d(Y), d(Z), 1]); }
};
const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: a => Math.hypot(a[0], a[1], a[2]), norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
};

Object.assign(ND, { TAU, clamp, lerp, smooth, damp, rng, hash2, vnoise, noisePixels, noiseAt, mat, v3 });
})();
