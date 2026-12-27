'use strict';
// Рельеф снега вокруг машины. Три карты сверху: опорная (форма дороги и вала), подробная и средняя (комья, колеи, следы).
// По ним приподнимается густая сетка, поэтому у снега настоящий силуэт, а тени от фар считаются по той же высоте.
(() => {
const ND = globalThis.ND, { clamp } = ND, S = 128, BN = 1280, PN = 32, CELL = .05, REACH = [7, 14, 28, 48], /* шаг опорной карты кратен её точке: перенос не сдвигает решётку */ TOP = REACH.length - 1, BIG = CELL * PN * 2 ** TOP;
const mod = (a, b) => a - Math.floor(a / b) * b;

class Relief {
  // Нужны вещественные текстуры со сглаживанием. Где их нет, остаётся прежний снег с рисованным рельефом
  static able(gl) { return !!gl.getExtension('OES_texture_float_linear') && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096 && gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) > 3; }
  constructor(R) {
    const gl = R.gl, N = matchMedia('(pointer: coarse)').matches ? 1024 : 2048; this.R = R; this.gl = gl; this.o = null; this.y = 0; this.dirty = []; this.done = 0; this.n = 0; this.fresh = null; this.eye = [0, 0];
    const wrap = (t, w) => { gl.bindTexture(gl.TEXTURE_2D, t); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, w); };
    this.base = R.rt(BN, BN, [R.tex(BN, BN, gl.RGBA32F), R.tex(BN, BN, gl.RGBA16F)], R.tex(BN, BN, gl.DEPTH_COMPONENT24, gl.NEAREST));
    this.levels = [.02, .05].map(c => { const cell = c * 2048 / N, t = gl.createTexture(), f = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, Math.log2(N) + 1, gl.RG16F, N, N); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); wrap(t, gl.REPEAT); if (R.an) gl.texParameterf(gl.TEXTURE_2D, R.an.TEXTURE_MAX_ANISOTROPY_EXT, 8); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, f, N, cell, size: cell * N, step: 32, at: null, wet: false }; });
    // Лоскут 32×32 клетки, один на все уровни подробности
    const v = [], ix = []; for (let j = 0; j <= PN; j++) for (let i = 0; i <= PN; i++) v.push(i, j); for (let j = 0; j < PN; j++) for (let i = 0; i < PN; i++) { const a = j * (PN + 1) + i, b = a + PN + 1; ix.push(a, b, b + 1, a, b + 1, a + 1); } // диагональ одна во всех клетках: сложенный лоскут совпадает с крупным треугольник в треугольник
    this.nI = ix.length; this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); R.buf(new Float32Array(v)); R.attr([[0, 2]], 2); R.buf(new Uint16Array(ix), gl.ELEMENT_ARRAY_BUFFER); this.pb = R.buf(new Float32Array(4 * 600), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); R.attr([[1, 4]], 4, 1); gl.bindVertexArray(null); this.list = new Float32Array(4 * 600); this.pick = new Float32Array(4 * 600);
  }
  marks(buf) { const R = this.R, gl = this.gl, v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, buf); R.attr([[0, 4], [1, 4], [2, 4], [3, 4]], 16, 1); gl.bindVertexArray(null); return v; }
  // Отпечатки участка: следы прежних машин, лунки у стволов, тропинки
  addChunk(k, D, bufs) {
    if (k.box) this.dirty.push(k.box); if (!D || !D.length) return; let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (let i = 0; i < D.length; i += 16) for (let j = 0; j < 8; j += 2) { x0 = Math.min(x0, D[i + j]); x1 = Math.max(x1, D[i + j]); z0 = Math.min(z0, D[i + j + 1]); z1 = Math.max(z1, D[i + j + 1]); }
    const b = this.R.buf(D); bufs.push(b); k.d = this.marks(b); k.nD = D.length / 16; k.dbox = [x0, z0, x1, z1];
  }
  reset() { for (const l of this.levels) l.at = null; this.o = null; this.dirty.length = 0; }

  update(sc, chunks) {
    const c = sc.eye, gl = this.gl, T = sc.tracks; if (T && !this.ring) { this.ringB = this.R.buf(T.data.byteLength, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); this.ring = this.marks(this.ringB); this.done = 0; }
    const off = this.o ? Math.max(Math.abs(c[0] - this.o[0] - S / 2), Math.abs(c[2] - this.o[1] - S / 2)) : 1e9, near = this.dirty.filter(b => b[0] < c[0] + S && b[2] > c[0] - S && b[1] < c[2] + S && b[3] > c[2] - S); this.dirty.length = 0;
    gl.disable(gl.BLEND); if (off > 7.4 || near.length) this.bake(c, chunks, sc.s || 0); this.eye = [c[0] - this.o[0], c[2] - this.o[1]]; this.seen = chunks; this.mark(T);
    for (const l of this.levels) { const st = l.step, X = Math.round((c[0] / l.cell - l.N / 2) / st) * st, Z = Math.round((c[2] / l.cell - l.N / 2) / st) * st, a = l.at, N = l.N; l.at = [X, Z];
      if (!a || Math.abs(X - a[0]) >= N || Math.abs(Z - a[1]) >= N) this.paint(l, X, Z, X + N, Z + N, T); else {
        for (const b of near) { const q = [b[0], b[1], b[2], b[3]].map((v, i) => Math[i < 2 ? 'floor' : 'ceil'](v / l.cell)); this.paint(l, Math.max(X, q[0]), Math.max(Z, q[1]), Math.min(X + N, q[2]), Math.min(Z + N, q[3]), T); }
        const dx = X - a[0], dz = Z - a[1]; if (dx) this.paint(l, dx > 0 ? a[0] + N : X, Z, dx > 0 ? X + N : a[0], Z + N, T); if (dz) this.paint(l, X, dz > 0 ? a[1] + N : Z, X + N, dz > 0 ? Z + N : a[1], T); }
      if (l.wet) { gl.bindTexture(gl.TEXTURE_2D, l.t); gl.generateMipmap(gl.TEXTURE_2D); l.wet = false; } }
    gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND); this.choose();
  }
  // Опорная карта: те же сетки участков, нарисованные сверху
  bake(c, chunks, s) {
    const R = this.R, gl = this.gl, B = this.base; this.o = [c[0], c[2]].map(v => Math.round((v - S / 2) / BIG) * BIG); this.y = Math.round(c[1]); R.to(B); gl.disable(gl.SCISSOR_TEST); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clearBufferfv(gl.COLOR, 0, [-1e3, 0, 0, 9]); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]); gl.clearBufferfv(gl.DEPTH, 0, [1]); R.use(R.p.rbase, { uS: S, uS0: s % 1920 });
    const u = R.p.rbase.u; for (const k of chunks) { const b = k.box; if (!k.g || b && (b[0] > this.o[0] + S || b[2] < this.o[0] || b[1] > this.o[1] + S || b[3] < this.o[1])) continue; gl.uniform3f(u.uOff.l, k.o.x - this.o[0], k.o.y - this.y, k.o.z - this.o[1]); gl.uniform1f(u.uZ.l, k.zone); gl.bindVertexArray(k.g); gl.drawElements(gl.TRIANGLES, k.nG, gl.UNSIGNED_INT, 0); } gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
  }
  // Перерисовать прямоугольник карты, координаты в её точках. Карта замкнута в кольцо, поэтому на стыке прямоугольник режем
  paint(l, x0, z0, x1, z1, T) {
    if (x1 <= x0 || z1 <= z0) return; const N = l.N; for (let i = Math.floor(x0 / N); i * N < x1; i++) for (let j = Math.floor(z0 / N); j * N < z1; j++) this.piece(l, Math.max(x0, i * N), Math.max(z0, j * N), Math.min(x1, i * N + N), Math.min(z1, j * N + N), i * N, j * N, T); l.wet = true;
  }
  piece(l, x0, z0, x1, z1, X, Z, T) {
    const R = this.R, gl = this.gl, c = l.cell, sh = [X - Math.round(this.o[0] / c), Z - Math.round(this.o[1] / c)], a = [x0 * c, z0 * c, x1 * c, z1 * c], hit = (b, i) => b[i] < a[2] && b[i + 2] > a[0] && b[i + 1] < a[3] && b[i + 3] > a[1]; gl.bindFramebuffer(gl.FRAMEBUFFER, l.f); gl.viewport(0, 0, l.N, l.N); gl.enable(gl.SCISSOR_TEST); gl.scissor(x0 - X, z0 - Z, x1 - x0, z1 - z0);
    gl.disable(gl.BLEND); R.use(R.p.micro, { uBA: this.base.texs[0], uBN: this.base.texs[1], uNoise: R.noise, uSnT: R.snowT, uShift: sh, uCell: c, uS: S, uMod: this.o.map(v => mod(v, 128)), uY: mod(this.y, 128) }); gl.bindVertexArray(R.vaoN); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); for (const deep of [0, 1]) { gl.blendEquation(deep ? gl.MIN : gl.FUNC_ADD); R.use(R.p.mark, { uDeep: deep, uO: this.o, uShift: sh, uCell: c, uN: l.N, uNoise: R.noise, uMod: this.o.map(v => mod(v, 128)) });
    for (const k of this.seen) if (k.nD && hit(k.dbox, 0)) { gl.bindVertexArray(k.d); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, k.nD); }
    if (T && T.total) { gl.bindVertexArray(this.ring); T.live((i, n, g) => { if (hit(T.box, g * 4)) this.strip(i, n); }); } }
    gl.blendEquation(gl.FUNC_ADD);
  }
  strip(i, n) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.ringB); for (let k = 0; k < 4; k++) gl.vertexAttribPointer(k, 4, gl.FLOAT, false, 64, i * 64 + k * 16); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); }
  // Новые следы: их прямоугольник рисуется заново целиком. Если класть их поверх готового, поздняя колея засыпала бы раннюю борозду
  mark(T) {
    if (!T || T.total === this.done && T.age === this.age) return; const gl = this.gl; if (T.age !== this.age) { this.age = T.age; this.done = T.from || 0; } const N = T.N, a = Math.max(this.done, T.total - N), n = T.total - a; this.done = T.total; if (!n) return; const i = a % N, m = Math.min(n, N - i), parts = m < n ? [[i, m], [0, n - m]] : [[i, m]], D = T.data;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ringB); const boxes = [];
    for (const [p, q] of parts) {
      gl.bufferSubData(gl.ARRAY_BUFFER, p * 64, D, p * 16, q * 16);
      for (let k = p * 16; k < (p + q) * 16; k += 16) {
        let sx0 = 1e9, sz0 = 1e9, sx1 = -1e9, sz1 = -1e9;
        for (let j = 0; j < 8; j += 2) { const x = D[k + j], z = D[k + j + 1]; if (x < sx0) sx0 = x; if (x > sx1) sx1 = x; if (z < sz0) sz0 = z; if (z > sz1) sz1 = z; }
        let b = boxes.find(q => sx0 <= q[2] + 8 && sx1 >= q[0] - 8 && sz0 <= q[3] + 8 && sz1 >= q[1] - 8);
        if (!b && boxes.length < 2) boxes.push(b = [sx0, sz0, sx1, sz1]);
        else { b ||= boxes[0]; if (sx0 < b[0]) b[0] = sx0; if (sz0 < b[1]) b[1] = sz0; if (sx1 > b[2]) b[2] = sx1; if (sz1 > b[3]) b[3] = sz1; }
      }
    }
    for (const l of this.levels) if (l.at) { const [X, Z] = l.at, c = l.cell; for (const [x0, z0, x1, z1] of boxes) this.paint(l, Math.max(X, Math.floor(x0 / c)), Math.max(Z, Math.floor(z0 / c)), Math.min(X + l.N, Math.ceil(x1 / c)), Math.min(Z + l.N, Math.ceil(z1 / c)), T); }
  }
  // Лоскуты сетки: ближе мельче. Край каждого уровня плавно переходит в соседний, щелей нет
  choose() {
    const [cx, cz] = this.eye, A = this.list; let n = 0; const visit = (l, x, z) => { const P = CELL * PN * 2 ** l, d = Math.hypot(Math.max(x - cx, 0, cx - x - P), Math.max(z - cz, 0, cz - z - P)); if (l && d < REACH[l - 1]) { const h = P / 2; visit(l - 1, x, z); visit(l - 1, x + h, z); visit(l - 1, x, z + h); visit(l - 1, x + h, z + h); return; } if (n < 600) { const c = P / PN; A[n * 4] = Math.round(x / c); A[n * 4 + 1] = Math.round(z / c); A[n * 4 + 2] = c; A[n++ * 4 + 3] = l === TOP ? 1e9 : REACH[l]; } }; // угол в целых клетках: общие узлы соседей совпадают до бита. Крупнее верхнего уровня соседа нет, ему съезжать некуда
    const R = REACH[TOP], P = BIG; for (let i = Math.floor((cx - R) / P); i * P < cx + R; i++) for (let j = Math.floor((cz - R) / P); j * P < cz + R; j++) if (Math.hypot(Math.max(i * P - cx, 0, cx - i * P - P), Math.max(j * P - cz, 0, cz - j * P - P)) < R) visit(TOP, i * P, j * P); this.n = n;
  }
  // Какой круг сетка занимает: там прежняя земля не рисуется
  cut(cam) { return [this.o[0] + this.eye[0] - cam.pos[0], this.o[1] + this.eye[1] - cam.pos[2], REACH[TOP] - .3]; }
  uniforms() { const o = this.o, [a, b] = this.levels; return { uBA: this.base.texs[0], uBN: this.base.texs[1], uC0: a.t, uC1: b.t, uS: S, uMod: o.map(v => mod(v, 128)), uY: mod(this.y, 128), uT0: o.map(v => mod(v, a.size)), uT1: o.map(v => mod(v, b.size)), uK: [1 / a.size, 1 / b.size, a.cell, b.cell], uC: [...this.eye, REACH[TOP]] }; }
  draw(V, cam, sc, base, cars, nCars, mirror) {
    const R = this.R, gl = this.gl, A = this.list, B = this.pick, ex = cam.pos[0] - this.o[0], ez = cam.pos[2] - this.o[1], X = cam.X, Z = cam.Z, tx = cam.tan[0] * 1.08, kx = Math.hypot(1, tx), dy = sc.eye[1] - 1.1 - cam.pos[1]; let n = 0;
    for (let i = 0; i < this.n; i++) { const q = A[i * 4 + 2], c = q * PN, dx = A[i * 4] * q + c / 2 - ex, dz = A[i * 4 + 1] * q + c / 2 - ez, r = c * .72 + .4 + .12 * Math.hypot(dx, dz), f = -(dx * Z[0] + dy * Z[1] + dz * Z[2]); if (f < -r || Math.abs(dx * X[0] + dy * X[1] + dz * X[2]) > f * tx + r * kx) continue; /* запас на холмы и крен */ for (let k = 0; k < 4; k++) B[n * 4 + k] = A[i * 4 + k]; n++; }
    if (!n) return; gl.bindBuffer(gl.ARRAY_BUFFER, this.pb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, B, 0, n * 4); const h = sc.lights.filter(l => l.type === 2 && l.own), q = l => [l.x - this.o[0], l.y - this.y, l.z - this.o[1]];
    R.use(R.p.near, { ...base, ...this.uniforms(), uSnT: R.snowT, uCar: cars, uCarN: nCars, uCam: [ex, cam.pos[1] - this.y, ez], uL0: h[0] ? q(h[0]) : [0, 0, 0], uL1: h[1] ? q(h[1]) : [0, 0, 0], uHL: h.length > 1 && !mirror ? 1 : 0 }); gl.bindVertexArray(this.vao); gl.drawElementsInstanced(gl.TRIANGLES, this.nI, gl.UNSIGNED_SHORT, 0, n); this.drawn = n;
  }
}
ND.Relief = Relief;
})();
