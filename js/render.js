'use strict';
// Конвейер кадра: салон (в стороне) → маска закрытого им мира → G-буфер → свет → отражения → сглаживание по времени → смаз и дождь → капот и зеркала → стекло → блики → салон поверх → вывод.
(() => {
const ND = globalThis.ND, { mat, v3, clamp } = ND, S = ND.shaders, NEAR = .35, FAR = 1400, MAXL = 640, SM = 1024, HW = 2048, HH = 1024;
const COPY = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uTex; void main(){ o=texture(uTex,uv); }`;
const STILL = [0, 0, 0, 0];
const ID = mat.basis([1, 0, 0], [0, 1, 0], [0, 0, 1]), ID3 = [1, 0, 0, 0, 1, 0, 0, 0, 1], rot3 = m => [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]], CITY = new Float32Array(16);

// Пропорции лицевой панели номера в tools/cars — 520 × 110 мм.
function plates() {
  const c = document.createElement('canvas'); c.width = 520; c.height = 440;
  const ctx = c.getContext('2d');
  ['ND M3 E36', 'ND 190 E', 'ND 02 GTI', 'ND 030'].forEach((text, i) => {
    const y = i * 110;
    ctx.fillStyle = '#e5e6dc'; ctx.fillRect(0, y, 520, 110);
    ctx.fillStyle = '#133e94'; ctx.fillRect(0, y, 48, 110);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 27px Arial'; ctx.fillText('ND', 4, y + 85);
    ctx.fillStyle = '#10151c'; ctx.font = 'bold 89px Arial'; ctx.fillText(text, 76, y + 87, 420);
  });
  return c;
}

class Renderer {
  constructor(canvas) {
    this.cv = canvas; const gl = this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('Нужен браузер с WebGL 2. Включи аппаратное ускорение или открой игру в свежем Chrome, Edge или Firefox.');
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('Видеокарта не умеет рисовать в HDR-текстуры, игра не запустится.');
    gl.getExtension('OES_texture_float_linear'); this.tq = gl.getExtension('EXT_disjoint_timer_query_webgl2'); this.par = gl.getExtension('KHR_parallel_shader_compile');
    this.scale = .85; this.auto = true; this.frame = 0; this.chunks = new Map(); this.pending = []; this.ms = []; this.gpu = 0; this.up = 0; this.hold = 0; this.gaps = []; this.at = 0; this.period = 16.7; this.every = 1; this.top = 1; this.topT = 0; this.wait = 3e4; this.upAt = -1e9; this.was = null; this.studio = 0; this.treeNear = 42; this.vaoN = gl.createVertexArray();
    const probe = t => { if (this.frame) return; if (this.at && t - this.at > 3) this.gaps.push(t - this.at); this.at = t; requestAnimationFrame(probe); }; requestAnimationFrame(probe); // частота монитора, пока грузимся и видеокарта свободна
    const P = (v, f) => this.program(v, f);
    this.p = { strip: P(S.VS_STRIP, S.FS_STRIP), box: P(S.VS_BOX, S.FS_BOX), prop: P(S.VS_PROP, S.FS_PROP), leaf: P(S.VS_LEAF, S.FS_LEAF), ghost: P(S.VS_PROP, S.FS_GHOST), base: P(S.FULL, S.FS_BASE), light: P(S.VS_LIGHT, S.FS_LIGHT), ssr: P(S.FULL, S.FS_SSR), taa: P(S.FULL, S.FS_TAA), blur: P(S.FULL, S.FS_BLUR), rain: P(S.VS_RAIN, S.FS_RAIN), glass: P(S.FULL, S.FS_GLASS), depth: P(S.VS_CAB, S.FS_DEPTH), cab: P(S.VS_CAB, S.FS_CAB), panel: P(S.VS_PANEL, S.FS_PANEL), flare: P(S.VS_FLARE, S.FS_FLARE), down: P(S.FULL, S.FS_DOWN), up: P(S.FULL, S.FS_UP), streak: P(S.FULL, S.FS_STREAK), post: P(S.FULL, S.FS_POST), copy: P(S.FULL, COPY), tile: P(S.FULL, S.FS_TILE), hide: P(S.VS_HIDE, S.FS_DEPTH),
      snow: P(S.VS_SNOW, S.FS_SNOW), tree: P(S.VS_TREE, S.FS_TREE), bake: P(S.VS_TREE, S.FS_TREE_BAKE), imp: P(S.VS_IMP, S.FS_IMP), flake: P(S.VS_FLAKE, S.FS_FLAKE), puff: P(S.VS_PUFF, S.FS_PUFF), treeD: P(S.VS_TREE, S.FS_TREE_D), boxD: P(S.VS_BOX, S.FS_NONE), propD: P(S.VS_PROP, S.FS_NONE), snowD: P(S.VS_SNOW, S.FS_NONE), near: P(S.VS_NEAR, S.FS_NEAR), rbase: P(S.VS_RBASE, S.FS_RBASE), micro: P(S.FULL, S.FS_MICRO), mark: P(S.VS_MARK, S.FS_MARK) };
  }
  program(vs, fs) { const gl = this.gl, p = gl.createProgram(), sh = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([k, t]) => { const s = gl.createShader(k); gl.shaderSource(s, t); gl.compileShader(s); gl.attachShader(p, s); return s; }); gl.linkProgram(p); return { p, sh }; }
  ready() { return !this.par || Object.values(this.p).every(q => this.gl.getProgramParameter(q.p, this.par.COMPLETION_STATUS_KHR)); }
  finish() {
    const gl = this.gl, samplers = [gl.SAMPLER_2D, gl.SAMPLER_2D_SHADOW, gl.SAMPLER_2D_ARRAY, gl.SAMPLER_2D_ARRAY_SHADOW];
    for (const [name, P] of Object.entries(this.p)) {
      if (!gl.getProgramParameter(P.p, gl.LINK_STATUS)) throw new Error('Шейдер ' + name + ': ' + P.sh.map(s => gl.getShaderInfoLog(s)).join('\n') + gl.getProgramInfoLog(P.p));
      P.u = {}; let unit = 0; gl.useProgram(P.p);
      for (let i = 0, n = gl.getProgramParameter(P.p, gl.ACTIVE_UNIFORMS); i < n; i++) { const a = gl.getActiveUniform(P.p, i), l = gl.getUniformLocation(P.p, a.name), U = { l, t: a.type, n: a.size }; if (samplers.includes(a.type)) { U.unit = unit++; U.arr = a.type === gl.SAMPLER_2D_ARRAY || a.type === gl.SAMPLER_2D_ARRAY_SHADOW; gl.uniform1i(l, U.unit); } P.u[a.name.replace('[0]', '')] = U; }
    }
    this.assets(); this.resize(true);
  }
  buf(data, target, usage) { const gl = this.gl, b = gl.createBuffer(); target ??= gl.ARRAY_BUFFER; gl.bindBuffer(target, b); gl.bufferData(target, data, usage ?? gl.STATIC_DRAW); return b; }
  attr(list, stride, div = 0) { const gl = this.gl; let off = 0; for (const [loc, n] of list) { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, stride * 4, off * 4); gl.vertexAttribDivisor(loc, div); off += n; } }
  model(name) { // запечённая модель: положение u16, нормаль i8, материал, затенение, свет через окна
    const gl = this.gl, g = ND.cabin.decode(name), vb = this.buf(g.v), sets = g.a.length ? g.a : [null], ib = this.buf(g.i, gl.ELEMENT_ARRAY_BUFFER);
    return { n: g.n, type: g.big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, lo: g.lo, size: g.size, vao: sets.map(a => { const v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, vb); for (const [l, n, t, nrm, o] of [[0, 3, gl.UNSIGNED_SHORT, true, 0], [2, 1, gl.UNSIGNED_SHORT, false, 6], [1, 3, gl.BYTE, true, 8], [3, 1, gl.UNSIGNED_BYTE, true, 11]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, t, nrm, 12, o); } if (a) { this.buf(a); gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, 4, 0); } gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bindVertexArray(null); return v; }) };
  }
  texture(src, w, h, { mip = true, repeat = false } = {}) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); if (src instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, src); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    const wr = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wr); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wr); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (this.an && mip) gl.texParameterf(gl.TEXTURE_2D, this.an.TEXTURE_MAX_ANISOTROPY_EXT, 8); if (mip) gl.generateMipmap(gl.TEXTURE_2D); return t;
  }
  assets() {
    const gl = this.gl, A = gl.TEXTURE_2D_ARRAY, C = ND.cabin; this.an = gl.getExtension('EXT_texture_filter_anisotropic');
    this.noise = this.texture(ND.noisePixels(), 256, 256, { repeat: true }); this.signs = this.texture(ND.signAtlas()); this.plates = this.texture(plates()); this.dials = this.texture(C.dials()); this.lampT = this.texture(C.lamps()); const sh = C.sheet(); this.sheet = this.texture(sh.c); this.sheetUV = sh.uv;
    this.screen = new C.Screen(); this.screen.draw({ big: '0214', dots: 1, small: 7, deg: true, title: 'NEON DRIFT', sub: 'FM 104.7', level: () => .2 }); this.screenTex = this.texture(this.screen.c, 0, 0);
    const D = C.detail(); this.det = gl.createTexture(); gl.bindTexture(A, this.det); gl.texStorage3D(A, Math.log2(D.size) + 1, gl.RGBA8, D.size, D.size, D.layers); gl.texSubImage3D(A, 0, 0, 0, 0, D.size, D.size, D.layers, gl.RGBA, gl.UNSIGNED_BYTE, D.data); gl.texParameteri(A, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(A, gl.TEXTURE_MAG_FILTER, gl.LINEAR); if (this.an) gl.texParameterf(A, this.an.TEXTURE_MAX_ANISOTROPY_EXT, 8); gl.generateMipmap(A);
    // Порядок обхода: u × v = n, иначе отсечение задних граней спрячет ближние стены
    const q = []; for (const [n, u, v] of [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]]]) for (const [a, b] of [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, -.5], [.5, .5], [-.5, .5]]) q.push(n[0] * .5 + u[0] * a + v[0] * b, n[1] * .5 + u[1] * a + v[1] * b, n[2] * .5 + u[2] * a + v[2] * b, ...n); this.cube = this.buf(new Float32Array(q));
    this.cab = Object.fromEntries(['static', 'outer', 'wheel', 'wheelMerc', 'wheelVw', 'wheelClassic', 'classicRings', 'hand', 'sleeve', 'blade', 'charm', 'vol', 'knob'].map(k => [k, this.model(k)]));
    this.wheels = { bmw: this.cab.wheel, merc: this.cab.wheelMerc, vw: this.cab.wheelVw, classic: this.cab.wheelClassic };
    const bl = C.blockerMesh(), bv = gl.createVertexArray(); gl.bindVertexArray(bv); this.buf(bl); this.attr([[0, 3]], 3); gl.bindVertexArray(null); this.block = { n: bl.length / 3, vao: [bv] };
    this.smT = gl.createTexture(); gl.bindTexture(A, this.smT); gl.texStorage3D(A, 1, gl.DEPTH_COMPONENT24, SM, SM, 3); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(A, k, v); this.smF = [0, 1, 2].map(i => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, this.smT, 0, i); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); return f; });
    const cy = [], K = 12; for (let i = 0; i < K; i++) { const a = i / K * Math.PI * 2, b = (i + 1) / K * Math.PI * 2, p = [Math.cos(a) * .5, Math.sin(a) * .5], q = [Math.cos(b) * .5, Math.sin(b) * .5], v = (r, y) => cy.push(r[0], y, r[1], r[0] * 2, 0, r[1] * 2); v(p, -.5); v(p, .5); v(q, .5); v(p, -.5); v(q, .5); v(q, -.5); cy.push(0, .5, 0, 0, 1, 0, q[0], .5, q[1], 0, 1, 0, p[0], .5, p[1], 0, 1, 0); } this.cyl = this.buf(new Float32Array(cy)); this.cylN = cy.length / 6;
    this.props = Object.fromEntries(Object.entries({ sedan: 0, van: 1, walker: 2, stander: 2, bmw: 3, merc: 4, vw: 5, classic: 6 }).map(([k, kind]) => { const m = this.model(k); m.kind = kind; m.ib = this.buf(new Float32Array(8 * 160), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); gl.bindVertexArray(m.vao[0]); gl.bindBuffer(gl.ARRAY_BUFFER, m.ib); for (const [l, o] of [[5, 0], [6, 16]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 32, o); gl.vertexAttribDivisor(l, 1); } gl.bindVertexArray(null); return [k, m]; }));
    this.lightBuf = this.buf(new Float32Array(MAXL * 12), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); this.lightVao = gl.createVertexArray(); gl.bindVertexArray(this.lightVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.lightBuf); this.attr([[0, 4], [1, 4], [2, 4]], 12, 1);
    this.flareBuf = this.buf(new Float32Array(96 * 8), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); this.flareVao = gl.createVertexArray(); gl.bindVertexArray(this.flareVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.flareBuf); this.attr([[0, 4], [1, 4]], 8, 1); gl.bindVertexArray(null);
    this.lightData = new Float32Array(MAXL * 12); this.mirror = this.view(512, 150, true);
    // Тень от фар: одна карта на обе, смотрит вперёд из середины бампера
    this.hsT = this.tex(HW, HH, gl.DEPTH_COMPONENT24, gl.LINEAR); gl.bindTexture(gl.TEXTURE_2D, this.hsT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL); this.hsF = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.hsF); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.hsT, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
  }
  // Фасады, витрины и листва рисуются при первом заезде в город
  city() {
    if (this.facC) return; const gl = this.gl, A = gl.TEXTURE_2D_ARRAY; const F = ND.facades.build(), arr = d => { const t = gl.createTexture(); gl.bindTexture(A, t); gl.texStorage3D(A, Math.log2(F.size) + 1, gl.RGBA8, F.size, F.size, F.layers); gl.texSubImage3D(A, 0, 0, 0, 0, F.size, F.size, F.layers, gl.RGBA, gl.UNSIGNED_BYTE, d); gl.texParameteri(A, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(A, gl.TEXTURE_MAG_FILTER, gl.LINEAR); if (this.an) gl.texParameterf(A, this.an.TEXTURE_MAX_ANISOTROPY_EXT, 8); gl.generateMipmap(A); return t; }; this.facC = arr(F.color); this.facD = arr(F.detail); this.leafT = this.texture(ND.facades.leaves());
  }
  /* ── Зима ── Деревья, их снимки с восьми сторон и фактура снега готовятся при первом заезде на снег */
  winter() {
    if (this.flora) return; const gl = this.gl, A = gl.TEXTURE_2D_ARRAY, T = ND.trees, P = T.paint(), F = T.FOREST(), n = F.length, dim = new Float32Array(n * 4); this.treeC = this.texture(P.col, P.w, P.h); this.treeN = this.texture(P.nrm, P.w, P.h); for (const t of [this.treeC, this.treeN]) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); }
    const W = T.snowTex(); this.snowT = gl.createTexture(); gl.bindTexture(A, this.snowT); gl.texStorage3D(A, Math.log2(W.size) + 1, gl.RGBA16F, W.size, W.size, W.layers); gl.texSubImage3D(A, 0, 0, 0, 0, W.size, W.size, W.layers, gl.RGBA, gl.FLOAT, W.data); gl.texParameteri(A, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(A, gl.TEXTURE_MAG_FILTER, gl.LINEAR); if (this.an) gl.texParameterf(A, this.an.TEXTURE_MAX_ANISOTROPY_EXT, 8); gl.generateMipmap(A);
    const inst = b => { gl.bindBuffer(gl.ARRAY_BUFFER, b); for (const [l, o] of [[5, 0], [6, 16]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 32, o); gl.vertexAttribDivisor(l, 1); } };
    this.flora = F.map((t, i) => { const vao = gl.createVertexArray(), ib = this.buf(new Float32Array(8 * 400), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); gl.bindVertexArray(vao); this.buf(t.v); this.attr([[0, 3], [1, 3], [2, 2], [3, 2]], 10); this.buf(t.i, gl.ELEMENT_ARRAY_BUFFER); inst(ib); gl.bindVertexArray(null); dim.set([t.H, t.W, .4, 0], i * 4); return { vao, ib, n: t.i.length, H: t.H, W: t.W }; });
    this.impB = this.buf(new Float32Array(8 * 4096), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); this.impV = gl.createVertexArray(); gl.bindVertexArray(this.impV); inst(this.impB); gl.bindVertexArray(null); this.dim = dim; this.treeData = F.map(() => new Float32Array(8 * 400)); this.impData = new Float32Array(8 * 4096);
    // Снимки: рисуем вдвое крупнее и уменьшаем
    const w = 192, h = 384, big = this.rt(w * 2, h * 2, [this.tex(w * 2, h * 2, gl.RGBA8), this.tex(w * 2, h * 2, gl.RGBA8)], this.tex(w * 2, h * 2, gl.DEPTH_COMPONENT24, gl.NEAREST)), atlas = [0, 1].map(() => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 6, gl.RGBA8, w * 8, h * n); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, f }; });
    this.flora.forEach((t, i) => { for (let j = 0; j < 8; j++) {
      const a = j / 8 * Math.PI * 2, o = new Float32Array(16), X = [Math.cos(a), 0, Math.sin(a)], Z = [-Math.sin(a), 0, Math.cos(a)]; o[0] = 1 / t.W; o[5] = 2 / (t.H + .4); o[13] = .8 / (t.H + .4) - 1; o[10] = -1 / (t.W * 1.6); o[15] = 1; this.to(big); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clearBufferfv(gl.COLOR, 0, [.58, .63, .63, 0]); gl.clearBufferfv(gl.COLOR, 1, [.5, .85, .5, .7]); gl.clearBufferfv(gl.DEPTH, 0, [1]);
      this.use(this.p.bake, { uVP: mat.mul(o, mat.view(X, [0, 1, 0], Z)), uTC: this.treeC, uTN: this.treeN, uNoise: this.noise, uT: 0, uWind: 0, uFr: 0 }); gl.bindVertexArray(t.vao); gl.disableVertexAttribArray(5); gl.disableVertexAttribArray(6); gl.vertexAttrib4f(5, 0, 0, 0, 0); gl.vertexAttrib4f(6, 1, 1, 0, .5); gl.drawElements(gl.TRIANGLES, t.n, gl.UNSIGNED_SHORT, 0); gl.enableVertexAttribArray(5); gl.enableVertexAttribArray(6);
      atlas.forEach((q, k) => { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, big.f); gl.readBuffer(gl.COLOR_ATTACHMENT0 + k); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, q.f); gl.blitFramebuffer(0, 0, w * 2, h * 2, j * w, i * h, (j + 1) * w, (i + 1) * h, gl.COLOR_BUFFER_BIT, gl.LINEAR); }); } });
    atlas.forEach(q => { gl.bindTexture(gl.TEXTURE_2D, q.t); gl.generateMipmap(gl.TEXTURE_2D); gl.deleteFramebuffer(q.f); }); this.relief = ND.Relief.able(gl) ? new ND.Relief(this) : null; this.impC = atlas[0].t; this.impN = atlas[1].t; gl.bindVertexArray(null); gl.bindFramebuffer(gl.FRAMEBUFFER, big.f); gl.readBuffer(gl.COLOR_ATTACHMENT0); this.free(big); gl.disable(gl.DEPTH_TEST);
  }
  // Какие деревья рисовать целиком, а какие снимком. Возвращает число снимков, целые лежат в treeData
  grow(list, cam, near) {
    const P = cam.pos, X = cam.X, Z = cam.Z, tx = cam.tan[0] * 1.06, cnt = this.flora.map(() => 0), I = this.impData, blur = 7; let m = 0;
    for (const k of list) for (const t of k.T) { const dx = t[0] - P[0], dy = t[1] - P[1], dz = t[2] - P[2], f = -(dx * Z[0] + dz * Z[2]); if (f < -5) continue; if (Math.abs(dx * X[0] + dz * X[2]) > Math.max(f, 0) * tx + 5.5) continue; const d = Math.hypot(dx, dz), v = t[6], sh = v > 4 ? near * .6 : near; let a = 1 - clamp((d - sh + blur) / blur, 0, 1); if (a > 0 && cnt[v] < 400) { const o = cnt[v]++ * 8, D = this.treeData[v]; D[o] = dx; D[o + 1] = dy; D[o + 2] = dz; D[o + 3] = t[3]; D[o + 4] = t[4]; D[o + 5] = a; D[o + 6] = t[5]; D[o + 7] = t[7]; } if (a < 1 && m < 4096) { const o = m++ * 8; I[o] = dx; I[o + 1] = dy; I[o + 2] = dz; I[o + 3] = t[3]; I[o + 4] = t[4]; I[o + 5] = 1 - a; I[o + 6] = v; I[o + 7] = t[7]; } }
    this.cnt = cnt; return m;
  }
  putTrees() { const gl = this.gl; this.flora.forEach((t, i) => { if (!this.cnt[i]) return; gl.bindBuffer(gl.ARRAY_BUFFER, t.ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.treeData[i], 0, this.cnt[i] * 8); }); }
  drawTrees() { const gl = this.gl; this.flora.forEach((t, i) => { if (this.cnt[i]) { gl.bindVertexArray(t.vao); gl.drawElementsInstanced(gl.TRIANGLES, t.n, gl.UNSIGNED_SHORT, 0, this.cnt[i]); } }); }
  // Глубина с точки зрения фар: деревья, столбы, коробки, машины и люди впереди
  headShadow(sc, cam) {
    const gl = this.gl, h = sc.lights.filter(l => l.type === 2 && l.own); if (h.length < 2) { this.hv = null; return; }
    if (this.lazy && this.hv) { const m = this.hv, q = this.hvAt; for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) m[12 + i] += m[k * 4 + i] * (cam.pos[k] - q[k]); this.hvAt = cam.pos.slice(); return; } // карта с прошлого кадра, сдвинута вместе с камерой
    this.hvAt = cam.pos.slice(); const B = sc.carM, p = [(h[0].x + h[1].x) / 2 - cam.pos[0], (h[0].y + h[1].y) / 2 - cam.pos[1], (h[0].z + h[1].z) / 2 - cam.pos[2]]; this.hv = mat.mul(mat.persp(.62, HW / HH, .5, 85), mat.view(B.X, B.Y, B.Z, p));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.hsF); gl.viewport(0, 0, HW, HH); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.2, 3);
    const list = this.seen.filter(k => Math.hypot(k.mx - cam.pos[0], k.mz - cam.pos[2]) < 150); if (sc.env.cold) { this.use(this.p.snowD, { uVP: this.hv, uOrg: [0, 0, 0] }); for (const k of list) { gl.uniform3f(this.p.snowD.u.uOff.l, k.o.x - cam.pos[0], k.o.y - cam.pos[1] - .34, k.o.z - cam.pos[2]); gl.bindVertexArray(k.g); gl.drawElements(gl.TRIANGLES, k.nG, gl.UNSIGNED_INT, 0); } } /* земля опущена на глубину следов: иначе колея оказалась бы под ней в тени */ this.use(this.p.boxD, { uVP: this.hv }); for (const k of list) { gl.uniform3fv(this.p.boxD.u.uOff.l, [k.o.x - cam.pos[0], k.o.y - cam.pos[1], k.o.z - cam.pos[2]]); if (k.nB) { gl.bindVertexArray(k.b); gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, k.nB); } if (k.nY) { gl.bindVertexArray(k.y); gl.drawArraysInstanced(gl.TRIANGLES, 0, this.cylN, k.nY); } }
    for (const [g, d] of Object.entries(this.sets)) if (d.length) { const m = this.props[g], c = []; for (let i = 0; i < d.length; i += 8) { const f = -(d[i] * B.Z[0] + d[i + 2] * B.Z[2]); if (f > -4 && f < 89) for (let j = 0; j < 8; j++) c.push(d[i + j]); } if (!c.length) continue; gl.bindBuffer(gl.ARRAY_BUFFER, m.ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(c)); this.use(this.p.propD, { uVP: this.hv, uMotion: m.motion || STILL, uLo: m.lo, uSz: m.size }); gl.bindVertexArray(m.vao[0]); gl.drawElementsInstanced(gl.TRIANGLES, m.n, m.type, 0, c.length / 8); }
    if (sc.env.cold) { this.use(this.p.treeD, { uVP: this.hv, uTC: this.treeC, uT: sc.t, uWind: sc.env.wind }); this.drawTrees(); } gl.disable(gl.POLYGON_OFFSET_FILL);
  }
  addChunk(k) {
    const gl = this.gl, a = gl.createVertexArray(), b = gl.createVertexArray(), bufs = []; gl.bindVertexArray(a); bufs.push(this.buf(k.V)); this.attr([[0, 3], [1, 3], [2, 3]], 9); bufs.push(this.buf(k.I, gl.ELEMENT_ARRAY_BUFFER));
    gl.bindVertexArray(b); gl.bindBuffer(gl.ARRAY_BUFFER, this.cube); this.attr([[0, 3], [1, 3]], 6); bufs.push(this.buf(k.B)); this.attr([[2, 4], [3, 4], [4, 4], [5, 1]], 13, 1);
    const y = gl.createVertexArray(); gl.bindVertexArray(y); gl.bindBuffer(gl.ARRAY_BUFFER, this.cyl); this.attr([[0, 3], [1, 3]], 6); bufs.push(this.buf(k.Y)); this.attr([[2, 4], [3, 4], [4, 4], [5, 1]], 13, 1); const f = gl.createVertexArray(); gl.bindVertexArray(f); bufs.push(this.buf(k.F)); this.attr([[0, 4], [1, 4]], 8, 1); gl.bindVertexArray(null);
    let g = null; if (k.G) { g = gl.createVertexArray(); gl.bindVertexArray(g); bufs.push(this.buf(k.G)); this.attr([[0, 3], [1, 3], [2, 4]], 10); bufs.push(this.buf(k.GI, gl.ELEMENT_ARRAY_BUFFER)); gl.bindVertexArray(null); }
    this.chunks.set(k.c, { ...k, a, b, y, f, g, nI: k.I.length, nG: k.GI ? k.GI.length : 0, bufs, V: null, I: null, B: null, Y: null, F: null, G: null, GI: null, D: null }); if (g && this.relief) this.relief.addChunk(this.chunks.get(k.c), k.D, bufs);
  }
  hide(c, S) { // сбитый щит: доска и две стойки сжаты в точку
    const k = this.chunks.get(c), gl = this.gl, z = new Float32Array(3); if (k) for (const [b, i] of [[2, S.b], [3, S.y], [3, S.y + 1]]) { gl.bindBuffer(gl.ARRAY_BUFFER, k.bufs[b]); gl.bufferSubData(gl.ARRAY_BUFFER, i * 52 + 16, z); }
  }
  dropChunk(c) { const k = this.chunks.get(c), gl = this.gl; if (!k) return; k.bufs.forEach(b => gl.deleteBuffer(b)); for (const v of [k.a, k.b, k.y, k.f, k.g, k.d]) if (v) gl.deleteVertexArray(v); this.chunks.delete(c); }
  tex(w, h, f, filter) { const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, f, w, h); filter ??= gl.LINEAR; for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; }
  rt(w, h, texs, depth) { const gl = this.gl, f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); texs.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)); if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0); if (texs.length > 1) gl.drawBuffers(texs.map((_, i) => gl.COLOR_ATTACHMENT0 + i)); return { f, w, h, t: texs[0], texs, depth }; }
  hdr(w, h, depth) { return this.rt(w, h, [this.tex(w, h, this.gl.RGBA16F)], depth); }
  view(w, h, small, hide) { const gl = this.gl, N = gl.NEAREST; const g = this.rt(w, h, [this.tex(w, h, gl.RGBA8, N), this.tex(w, h, gl.RGBA16F, N), this.tex(w, h, gl.R11F_G11F_B10F, N)], this.tex(w, h, gl.DEPTH_COMPONENT24, N)); return { w, h, g, lit: this.hdr(w, h, hide), out: small ? null : this.hdr(w, h, hide) }; }
  free(o) { const gl = this.gl; if (!o) return; if (Array.isArray(o)) return o.forEach(q => this.free(q)); if (o.f) { o.texs.forEach(t => gl.deleteTexture(t)); if (o.depth) gl.deleteTexture(o.depth); gl.deleteFramebuffer(o.f); } else if (o.g) { this.free(o.g); this.free(o.lit); this.free(o.out); } }
  resize(force) {
    const gl = this.gl, d = Math.min(devicePixelRatio || 1, 2), W = Math.max(8, Math.round(innerWidth * d)), H = Math.max(8, Math.round(innerHeight * d)); if (!force && this.cv.width === W && this.cv.height === H) return; this.cv.width = W; this.cv.height = H;
    if (this.R) { const R = this.R; [R.main, R.hist, R.wld, R.soft, R.fin, R.bloom, R.streak, R.cabT, R.tile].forEach(o => this.free(o)); gl.deleteFramebuffer(R.ms); R.rb.forEach(b => gl.deleteRenderbuffer(b)); }
    this.treeNear = 20 + 22 * this.scale; const w = Math.max(8, Math.round(W * this.scale)), h = Math.max(8, Math.round(H * this.scale)), bloom = []; for (let i = 1; i <= 7; i++) { if (i > 2 && Math.min(w >> i, h >> i) < 4) break; bloom.push(this.hdr(w >> i, h >> i)); }
    const ms = gl.createFramebuffer(), n = Math.min(4, Math.max(0, ...(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) || [0]))), rb = [[gl.COLOR_ATTACHMENT0, gl.RGBA16F], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24]].map(([a, f]) => { const b = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, b); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, f, w, h); gl.bindFramebuffer(gl.FRAMEBUFFER, ms); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, a, gl.RENDERBUFFER, b); return b; });
    const hide = this.tex(w, h, gl.DEPTH_COMPONENT24, gl.NEAREST); /* общая глубина экранных проходов: 0 под салоном, 1 где виден мир */
    this.R = { w, h, tile: this.rt(128, 72, [this.tex(128, 72, gl.RGBA8, gl.NEAREST)]), main: this.view(w, h, false, hide), hist: [this.hdr(w, h, hide), this.hdr(w, h, hide)], wld: this.hdr(w, h, hide), soft: [this.hdr(w >> 1, h >> 1), this.hdr(w >> 2, h >> 2)], fin: this.hdr(w, h, hide), bloom, streak: this.hdr(w >> 2, h >> 2), cabT: this.hdr(w, h), ms, rb }; this.prev = null;
  }
  use(P, vals) {
    const gl = this.gl; gl.useProgram(P.p);
    for (const k in vals) { const U = P.u[k], v = vals[k]; if (!U || v === undefined) continue; switch (U.t) { case gl.FLOAT: U.n > 1 ? gl.uniform1fv(U.l, v) : gl.uniform1f(U.l, v); break; case gl.INT: gl.uniform1i(U.l, v); break; case gl.FLOAT_VEC2: gl.uniform2fv(U.l, v); break; case gl.FLOAT_VEC3: gl.uniform3fv(U.l, v); break; case gl.FLOAT_VEC4: gl.uniform4fv(U.l, v); break; case gl.FLOAT_MAT3: gl.uniformMatrix3fv(U.l, false, v); break; case gl.FLOAT_MAT4: gl.uniformMatrix4fv(U.l, false, v); break; default: gl.activeTexture(gl.TEXTURE0 + U.unit); gl.bindTexture(U.arr ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, v); } }
  }
  to(t) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.f : null); gl.viewport(0, 0, t ? t.w : this.cv.width, t ? t.h : this.cv.height); }
  full(P, target, vals) { const gl = this.gl; this.to(target); this.use(P, vals); gl.bindVertexArray(this.vaoN); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  add(on) { const gl = this.gl; if (on) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); } else gl.disable(gl.BLEND); }

  // Мир с одной камеры. cam: {pos, X, Y, Z, tan:[x,y]}
  world(V, cam, sc, { ssr = false, mirror = false } = {}) {
    const gl = this.gl, vp = mat.mul(this.proj(cam, V), mat.view(cam.X, cam.Y, cam.Z)), E = sc.env, cold = !!E.cold, base = { uVP: vp, uT: sc.t, uWet: E.wet, uNoise: this.noise, uSigns: this.signs, uFC: this.facC, uFD: this.facD, uLeaf: this.leafT, uLedL: E.ledL, uLedR: E.ledR, uSnowK: cold ? 1 : 0, uFr: this.frame % 64, uFwd: v3.mul(sc.carM.Z, -1) };
    // На снегу дорога петляет, поэтому участки отбираем по месту, а не по пути
    const list = this.seen = [...this.chunks.values()].filter(k => { if (cold) return -((k.mx - cam.pos[0]) * cam.Z[0] + (k.mz - cam.pos[2]) * cam.Z[2]) > -118; const m = k.s0 + 40 - sc.s; return mirror ? m < 60 && m > -170 : m > -75; }), off = k => [k.o.x - cam.pos[0], k.o.y - cam.pos[1], k.o.z - cam.pos[2]];
    // Машины и люди: подвижные и стоящие у обочины
    const sets = this.sets = { sedan: [], van: [], walker: [], stander: [], bmw: [], merc: [], vw: [], classic: [] }, P = cam.pos, near = []; const put = (g, x, y, z, h, c, k, far) => { if (!Object.hasOwn(sets, g)) return; const dx = x - P[0], dy = y - P[1], dz = z - P[2], d2 = dx * dx + dz * dz; if (d2 > far * far || sets[g].length >= 160 * 8 || -(dx * cam.Z[0] + dz * cam.Z[2]) < -9) return; sets[g].push(dx, dy, dz, h, c[0], c[1], c[2], k); if (g !== 'walker' && g !== 'stander') near.push([d2, dx, dz, Math.sin(h), Math.cos(h)]); };
    // В комнате один напарник. Зеркало, основной проход и карта теней используют одну позу.
    for (const q of sc.cars) if (q.motion && Object.hasOwn(this.props, q.model)) this.props[q.model].motion = q.motion;
    for (const q of sc.cars) put(q.model || (q.big ? 'van' : 'sedan'), q.x, q.y, q.z, q.h, q.col, (q.brake ? 1 : 0) | (q.rev ? 2 : 0) | (q.hazard ? 4 : 0) | (q.high ? 8 : 0), 460); for (const k of list) for (const q of k.P) put(q.g, q.x, q.y, q.z, q.h, q.c, q.k, q.g === 'sedan' || q.g === 'van' ? 260 : mirror ? 0 : 130); near.sort((a, b) => a[0] - b[0]); const cars = new Float32Array(48); near.slice(0, 12).forEach((q, i) => cars.set(q.slice(1), i * 4));
    const far = cold ? this.grow(list, cam, mirror ? 0 : this.treeNear) : 0; if (cold && !mirror) this.putTrees(); if (!mirror) this.headShadow(sc, cam);
    this.to(V.g); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]); gl.clearBufferfv(gl.COLOR, 1, [0, 1, 0, 0]); gl.clearBufferfv(gl.COLOR, 2, [0, 0, 0, 1]); gl.clearBufferfv(gl.DEPTH, 0, [1]); const hide = this.mask && !mirror; if (hide) this.stamp(V.g, cam);
    if (cold) { const rel = this.relief; if (rel) rel.draw(V, cam, sc, base, cars, Math.min(12, near.length), mirror); this.use(this.p.snow, { ...base, uCut: rel ? rel.cut(cam) : [0, 0, 0], uSnT: this.snowT, uCar: cars, uCarN: Math.min(12, near.length) }); for (const k of list) { gl.uniform3fv(this.p.snow.u.uOff.l, off(k)); gl.uniform3fv(this.p.snow.u.uOrg.l, [((k.o.x % 128) + 128) % 128, k.o.y, ((k.o.z % 128) + 128) % 128]); gl.uniform1f(this.p.snow.u.uZ.l, k.zone); gl.bindVertexArray(k.g); gl.drawElements(gl.TRIANGLES, k.nG, gl.UNSIGNED_INT, 0); } }
    else { this.use(this.p.strip, { ...base, uCar: cars, uCarN: Math.min(12, near.length) }); for (const k of list) { gl.uniform3fv(this.p.strip.u.uOff.l, off(k)); gl.uniform1f(this.p.strip.u.uZ.l, k.zone); gl.bindVertexArray(k.a); gl.drawElements(gl.TRIANGLES, k.nI, gl.UNSIGNED_INT, 0); } }
    gl.enable(gl.CULL_FACE); this.use(this.p.box, base); for (const k of list) { if (!k.nB) continue; gl.uniform3fv(this.p.box.u.uOff.l, off(k)); gl.bindVertexArray(k.b); gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, k.nB); } gl.disable(gl.CULL_FACE);
    for (const k of list) { if (!k.nY) continue; gl.uniform3fv(this.p.box.u.uOff.l, off(k)); gl.bindVertexArray(k.y); gl.drawArraysInstanced(gl.TRIANGLES, 0, this.cylN, k.nY); }
    if (cold) { if (!mirror) { this.use(this.p.tree, { ...base, uTC: this.treeC, uTN: this.treeN, uWind: E.wind }); this.drawTrees(); } if (far) { gl.bindBuffer(gl.ARRAY_BUFFER, this.impB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.impData, 0, far * 8); this.use(this.p.imp, { ...base, uIC: this.impC, uIN: this.impN, uDim: this.dim }); gl.bindVertexArray(this.impV); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, far); } }
    else { this.use(this.p.leaf, base); for (const k of list) { if (!k.nF || k.s0 - sc.s > (mirror ? 0 : 260)) continue; gl.uniform3fv(this.p.leaf.u.uOff.l, off(k)); gl.bindVertexArray(k.f); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, k.nF); } }
    for (const [g, d] of Object.entries(sets)) { if (!d.length) continue; const m = this.props[g]; gl.bindBuffer(gl.ARRAY_BUFFER, m.ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(d)); this.use(this.p.prop, { ...base, uLo: m.lo, uSz: m.size, uKind: m.kind, uMotion: m.motion || STILL, uPlates: this.plates }); gl.bindVertexArray(m.vao[0]); gl.drawElementsInstanced(gl.TRIANGLES, m.n, m.type, 0, d.length / 8); }
    hide || gl.disable(gl.DEPTH_TEST); gl.depthMask(false); /* дальше проверку глубины ведёт R.hide */
    const D = { uDepth: V.g.depth, uTan: cam.tan, uCX: cam.X, uCY: cam.Y, uCZ: cam.Z, uFogC: E.fog, uHaze: E.haze, uSig: E.sig, uFr: this.frame % 64, uG0: V.g.texs[0], uG1: V.g.texs[1], uG2: V.g.texs[2], uVP: vp, uSky: E.sky || CITY, uSkyT: sc.t, uNoise: this.noise };
    this.full(this.p.base, V.lit, { ...D, uAmb: E.amb, uAO: mirror ? 0 : 1, uHemi: E.hemi ?? .45 });
    let n = 0; const L = this.lightData, fl = []; const add = l => { if (n >= MAXL) return; const x = l.x - cam.pos[0], y = l.y - cam.pos[1], z = l.z - cam.pos[2], ahead = -(x * cam.Z[0] + y * cam.Z[1] + z * cam.Z[2]); if (l.flare && ahead > 1 && ahead < 330) fl.push([x, y, z, l, ahead]); if (ahead < -l.R || ahead > 520) return; L.set([x, y, z, l.R, l.c[0], l.c[1], l.c[2], l.cos, l.dir[0], l.dir[1], l.dir[2], l.type], n++ * 12); };
    for (const k of list) k.L.forEach(add); for (const l of sc.lights) if (mirror || !l.rear) add(l);
    if (n) { gl.bindBuffer(gl.ARRAY_BUFFER, this.lightBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, L, 0, n * 12); this.use(this.p.light, { ...D, uRes: [V.w, V.h], uScat: E.scat, uCast: mirror ? 0 : 1, uBeam: E.beam ?? .16, uClose: cold ? 44 : 16, /* глаз прикрывается от белого вала перед капотом: иначе рельеф тонет в засветке */ uHS: this.hsT, uHV: this.hv || CITY, uHSOn: this.hv && !mirror ? 1 : 0 }); this.add(true); gl.bindVertexArray(this.lightVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); this.add(false); }
    if (sc.ghost && !mirror) { const q = sc.ghost, m = (q.model && Object.hasOwn(this.props, q.model) ? this.props[q.model] : null) || this.props.sedan; gl.bindBuffer(gl.ARRAY_BUFFER, m.ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([q.x - cam.pos[0], q.y - cam.pos[1], q.z - cam.pos[2], q.h, .30, 1, .62, 0])); this.use(this.p.ghost, { ...D, uLo: m.lo, uSz: m.size, uRes: [V.w, V.h], uT: sc.t }); this.add(true); gl.bindVertexArray(m.vao[0]); gl.drawElementsInstanced(gl.TRIANGLES, m.n, m.type, 0, 1); this.add(false); }
    if (V.out) this.full(this.p.ssr, V.out, { ...D, uLit: V.lit.t, uOn: ssr ? 1 : 0 });
    this.nLights = n; return { vp, D, fl };
  }
  proj(cam, V) { const p = mat.persp(cam.tan[1], cam.tan[0] / cam.tan[1], NEAR, FAR); if (cam.jit) { p[8] = cam.jit[0] * 2 / V.w; p[9] = cam.jit[1] * 2 / V.h; } return p; }

  render(sc) {
    if (!innerWidth || !innerHeight) return; const gl = this.gl; this.resize(); this.adapt(sc.now); this.frame++; const R = this.R, F = this.frame, cam = sc.cam, q0 = this.tq && this.pending.length < 4 ? gl.createQuery() : null; if (q0) gl.beginQuery(this.tq.TIME_ELAPSED_EXT, q0);
    if (sc.env.cold && this.relief) this.relief.update(sc, [...this.chunks.values()]); this.lazy = !!(F & 1) && !!this.prev && sc.dt < .0095; // при 100+ к/с зеркала и тени чередуются, кадры выходят ровнее
    if (F & 1 || !this.mirrorOk) { const m = this.world(this.mirror, sc.rear, sc, { mirror: true }); this.puffs(sc, sc.rear, this.mirror.lit, m.vp, this.mirror.g.depth); this.mirrorOk = true; }
    const hal = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }, j = F % 8 + 1; cam.jit = [hal(j, 2) - .5, hal(j, 3) - .5];
    const U = this.bare ? null : this.cabinSetup(sc, R); if (U) this.inner(sc, R, U); this.mask = !!U && !this.studio; if (this.mask) this.cover(sc, R, R.hist[F & 1]);
    const { D, fl } = this.world(R.main, cam, sc, { ssr: true }), clean = mat.mul(this.proj({ ...cam, jit: null }, R), mat.view(cam.X, cam.Y, cam.Z)), pv = this.prev || { vp: clean, pos: cam.pos }, mv = [0, 1, 2].map(i => cam.pos[i] - pv.pos[i]), a = R.hist[F & 1], b = R.hist[(F + 1) & 1];
    this.full(this.p.taa, a, { ...D, uCur: R.main.out.t, uHist: b.t, uRes: [R.w, R.h], uPrev: pv.vp, uMove: mv, uMix: this.prev ? .13 : 1 });
    this.full(this.p.blur, R.wld, { ...D, uCur: a.t, uPrev: pv.vp, uMove: mv, uShut: clamp(.0105 / Math.max(sc.dt, .004), 0, 1.6) }); this.prev = { vp: clean, pos: cam.pos.slice() };
    this.full(this.p.down, R.soft[0], { uTex: R.wld.t, uPx: [1 / R.w, 1 / R.h], uFirst: 1 }); this.full(this.p.down, R.soft[1], { uTex: R.soft[0].t, uPx: [1 / R.soft[0].w, 1 / R.soft[0].h], uFirst: 0 });
    if (sc.env.rain > .02) { this.to(R.wld); this.use(this.p.rain, { uVP: clean, uCam: cam.pos.map((v, i) => v % [26, 15, 26][i]), uVel: sc.vel, uCX: cam.X, uT: sc.t % 1560, uSoft: R.soft[1].t, uDepth: R.main.g.depth, uRain: sc.env.rain }); this.add(true); gl.bindVertexArray(this.vaoN); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 5200); this.add(false); }
    if (sc.env.cold && sc.env.snow > .02) { const h = sc.lights[0], q = sc.lights[1]; this.to(R.wld); this.use(this.p.flake, { uVP: clean, uCam: cam.pos.map((v, i) => v % [34, 15, 34][i]), uVel: sc.vel, uDrift: sc.drift || [0, 0, 0], uGust: sc.gust || [0, 0, 0], uT: sc.t % 1500, uSoft: R.soft[1].t, uDepth: R.main.g.depth, uRain: 1 + sc.env.wind * .8, uBig: 1 + sc.env.wind * .5, uAmb: sc.env.amb, uHP: [(h.x + q.x) / 2 - cam.pos[0], (h.y + q.y) / 2 - cam.pos[1], (h.z + q.z) / 2 - cam.pos[2]], uHD: v3.mul(sc.carM.Z, -1), uHC: h.c.map(v => v * .055) }); this.add(true); gl.bindVertexArray(this.vaoN); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.round(4200 + 14000 * sc.env.snow)); this.add(false); }
    this.puffs(sc, cam, R.wld, clean, R.main.g.depth);
    if (this.bare) { this.full(this.p.copy, R.fin, { uTex: R.wld.t }); this.flares(fl, clean, cam, R); return this.finishFrame(sc, R, F, q0); }
    const h = sc.head; this.outer(sc, R, U); if (this.mask) gl.enable(gl.DEPTH_TEST);
    this.full(this.p.glass, R.fin, { uW: R.wld.t, uSoft: R.soft[1].t, uNoise: this.noise, uTan: cam.tan, uHX: h.X, uHY: h.Y, uHZ: h.Z, uHO: h.o, uT: sc.t, uDamp: sc.damp, uSpd: sc.speed, uCrack: sc.crack, uWipe: sc.wipe, uAsp: [cam.tan[1] / cam.tan[0], 1], uE: U.uE, uCold: sc.env.cold ? sc.env.snow : 0, uFrost: sc.frost || 0, uSplash: sc.splash || [9, 0], uLit: sc.env.amb.map(v => v * .9) });
    gl.disable(gl.DEPTH_TEST); this.flares(fl, clean, cam, R); this.over(R.cabT, R.fin); this.finishFrame(sc, R, F, q0);
  }
  puffs(sc, cam, target, vp, depth) {
    if (!sc.dust) return; if (!sc.near) { const c = sc.eye; sc.near = []; for (const k of this.chunks.values()) for (const l of k.L) if (Math.hypot(l.x - c[0], l.z - c[2]) < l.R + 25) sc.near.push(l); } const gl = this.gl, D = sc.dust.fill(sc, cam), n = sc.dust.n; if (!n) return; if (!this.puffV) { this.puffB = this.buf(new Float32Array(D.length), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); this.puffV = gl.createVertexArray(); gl.bindVertexArray(this.puffV); gl.bindBuffer(gl.ARRAY_BUFFER, this.puffB); for (const [l, o] of [[5, 0], [6, 16]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 32, o); gl.vertexAttribDivisor(l, 1); } }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.puffB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, D, 0, n * 8); this.to(target); this.use(this.p.puff, { uVP: vp, uCX: cam.X, uCY: cam.Y, uDepth: depth, uNoise: this.noise }); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.bindVertexArray(this.puffV); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); gl.disable(gl.BLEND);
  }
  finishFrame(sc, R, F, q0) {
    const gl = this.gl; let src = R.fin; R.bloom.forEach((m, i) => { this.full(this.p.down, m, { uTex: src.t, uPx: [1 / src.w, 1 / src.h], uFirst: i ? 0 : 1 }); src = m; }); this.full(this.p.streak, R.streak, { uTex: R.bloom[1].t, uPx: 1 / R.streak.w });
    this.add(true); for (let i = R.bloom.length - 1; i > 0; i--) { const m = R.bloom[i]; this.full(this.p.up, R.bloom[i - 1], { uTex: m.t, uPx: [1 / m.w, 1 / m.h], uGain: .82 }); } this.add(false);
    this.full(this.p.post, null, { uTex: R.fin.t, uBloom: R.bloom[0].t, uStreak: R.streak.t, uRes: [this.cv.width, this.cv.height], uExp: sc.env.exp * (this.studio ? .8 : 1), uFr: F % 997, uHurt: sc.hurt, uFade: sc.fade, uGray: sc.gray });
    if (q0) { gl.endQuery(this.tq.TIME_ELAPSED_EXT); this.pending.push(q0); }
  }
  flares(fl, vp, cam, R) {
    if (!fl.length) return; const gl = this.gl, d = new Float32Array(96 * 8); let n = 0; fl.sort((a, b) => a[4] - b[4]); for (const [x, y, z, l, w] of fl.slice(0, 96)) { const m = Math.max(...l.c), k = l.flare * (.30 + 1.25 / (1 + (w / 30) ** 2)) * Math.exp(-w * .006); d.set([x, y, z, Math.min(1, l.flare) ** .5 * (.17 + .30 / (1 + (w / 34) ** 2)), l.c[0] / m * k, l.c[1] / m * k, l.c[2] / m * k, 0], n++ * 8); }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.flareBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, d, 0, n * 8); this.to(R.fin); this.use(this.p.flare, { uVP: vp, uDepth: R.main.g.depth, uA: cam.tan[0] / cam.tan[1] }); this.add(true); gl.bindVertexArray(this.flareVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); this.add(false);
  }

  /* ── Салон ── */
  // Уличные огни в координатах салона. Три самых сильных дают настоящие тени, остальные красят воздух за своим окном
  cabinSetup(sc, R) {
    const gl = this.gl, C = sc.carM, o = sc.eye, near = [], E = sc.env, uE = new Float32Array(12), glow = (w, c, k) => { for (let i = 0; i < 3; i++) uE[w * 3 + i] += c[i] * k; };
    const push = l => { const x = l.x - o[0], y = l.y - o[1], z = l.z - o[2], d2 = x * x + y * y + z * z; if (l.own || d2 > l.R * l.R) return; let k = 1; const d = Math.sqrt(d2); if (l.type === 1) { const c = -(x * l.dir[0] + y * l.dir[1] + z * l.dir[2]) / d; k = clamp((c - l.cos) / .4, 0, 1); } const u = 1 - (d / l.R) ** 4; k *= u * u; if (k < .003) return; const p = [x * C.X[0] + y * C.X[1] + z * C.X[2], x * C.Y[0] + y * C.Y[1] + z * C.Y[2], x * C.Z[0] + y * C.Z[1] + z * C.Z[2]], c = l.c.map(v => v * k), e = ND.cabin.enters(p); near.push({ p, d, c, e, w: (c[0] + c[1] + c[2]) / (d2 + 1) * (e + .02) }); };
    for (const k of this.chunks.values()) if (Math.abs(k.s0 + 40 - sc.s) < 95) k.L.forEach(push); sc.lights.forEach(push); near.sort((a, b) => b.w - a.w);
    const old = this.lazy && this.lamps3, cut = near[3]?.w || 0, { lp, lc, sv } = old || (this.lamps3 = { lp: new Float32Array(12), lc: new Float32Array(9), sv: new Float32Array(48) }); if (!old) this.shadowN = 0;
    near.forEach((q, i) => {
      let rest = 1; if (i < 3) { const s = clamp((q.w - cut) / (q.w * .35 + 1e-6), 0, 1); rest = 1 - s; if (s > 0 && !old) { lp.set([...q.p, 1], i * 4); lc.set(q.c.map(v => v * s * 2.7), i * 3); sv.set(this.shadowView(q.p), i * 16); this.shadowN = i + 1; } }
      const dir = v3.mul(q.p, 1 / q.d), I = (E.cold ? .60 : 1.15) * (rest * .9 + .25) / (q.d * q.d + 6), side = [Math.max(0, -dir[2]), Math.max(0, -dir[0]), Math.max(0, dir[0]), Math.max(0, dir[2])]; side.forEach((s, w) => s > 0 && glow(w, q.c, I * s * (1 - .55 * Math.max(0, dir[1]))));
    });
    const amb = [0, 1, 2].map(i => (E.fog[i] * 1.3 + E.haze[i] * .40 + E.amb[i] * .75) * (E.cab || 6)), road = E.cold ? [1.0, .91, .71] : [.30, .31, .33]; /* дорога перед капотом отражает фары в салон, снег сильнее */ glow(0, amb, 1); glow(0, road, sc.power); for (const w of [1, 2, 3]) glow(w, amb, .8);
    const h = sc.head, vp = mat.mul(mat.persp(sc.cam.tan[1], sc.cam.tan[0] / sc.cam.tan[1], .045, 7), mat.view(h.X, h.Y, h.Z, h.o)), pose = ND.cabin.pose(sc.cab);
    const U = { uVP: vp, uNoise: this.noise, uDet: this.det, uSM: this.smT, uSoft: R.soft[0].t, uSV: sv, uLP: lp, uLC: lc, uE, uEye: h.o, uDash: (this.carDash || [.30, 1, .56]).map(v => v * sc.power), uRadio: [1, .62, .46].map(v => v * sc.power), uPaint: this.carPaint || [.05, .12, .14], uClassic: this._carId === 'classic' ? 1 : 0, uStitch: this.carStitch || [.85, .94, .82], uStudio: this.studio, uT: sc.t, uWet: sc.damp, uScr: vp, pose, uE2: E.cold ? uE.map((v, i) => Math.min(v, .10 + v * .06)) : uE };
    if (old) return U; gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 4); gl.viewport(0, 0, SM, SM);
    for (let i = 0; i < this.shadowN; i++) { if (!lp[i * 4 + 3]) continue; gl.bindFramebuffer(gl.FRAMEBUFFER, this.smF[i]); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT); const m = sv.subarray(i * 16, i * 16 + 16), P = this.p.depth, one = (g, M, v = 0) => { this.use(P, { uVP: m, uM: M, uNM: ID3, uLo: g.lo || [0, 0, 0], uSz: g.size || [1, 1, 1] }); gl.bindVertexArray(g.vao[v]); g.type ? gl.drawElements(gl.TRIANGLES, g.n, g.type, 0) : gl.drawArrays(gl.TRIANGLES, 0, g.n); }; one(this.block, ID); one(this.cab.static, ID); one(this.cab.wheel, pose.wheel); pose.hands.forEach(M => one(this.cab.hand, M)); pose.sleeves.forEach(q => one(this.cab.sleeve, q.m)); one(this.cab.charm, pose.charm); }
    gl.disable(gl.POLYGON_OFFSET_FILL); return U;
  }
  shadowView(p) { const c = [.36, -.22, -.25], r = 1.30; let f = v3.sub(c, p), d = v3.len(f); f = v3.mul(f, 1 / d); if (d < 2.4) d = 2.4; const e = v3.sub(c, v3.mul(f, d)), Z = v3.mul(f, -1), X = v3.norm(v3.cross(Math.abs(Z[1]) > .97 ? [0, 0, -1] : [0, 1, 0], Z)), Y = v3.cross(Z, X); return mat.mul(mat.persp(r / Math.sqrt(d * d - r * r), 1, Math.max(.1, d - r - .1), d + r + .1), mat.view(X, Y, Z, e)); }
  openMS(R) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, R.ms); gl.viewport(0, 0, R.w, R.h); gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); }
  closeMS(R, to) { const gl = this.gl; gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, R.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.f); gl.blitFramebuffer(0, 0, R.w, R.h, 0, 0, R.w, R.h, gl.COLOR_BUFFER_BIT, gl.NEAREST); }
  over(src, target) { const gl = this.gl; gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); this.full(this.p.copy, target, { uTex: src.t }); gl.disable(gl.BLEND); }
  // Мир под непрозрачным салоном не считаем: плитки, закрытые салоном с запасом, пишут в глубину «ближе всего», и проверка глубины отсекает там и мир, и экранные проходы. Запас нужен смазу, каплям и истории TAA.
  // Под плитками ровный свет: туда иногда смотрят отражения с капота, корпуса зеркал и блестящих стен. В истории там ноль, это знак «начать заново»
  cover(sc, R, hist) { const gl = this.gl, fill = [...sc.env.amb.map(v => v * 3), 1]; this.full(this.p.tile, R.tile, { uTex: R.cabT.t }); for (const [t, c] of [[hist, [0, 0, 0, 0]], [R.wld, fill], [R.main.lit, fill]]) { this.to(t); gl.clearBufferfv(gl.COLOR, 0, c); } this.stamp(R.main.lit, sc.cam); }
  stamp(t, cam) { const gl = this.gl; this.to(t); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clearBufferfv(gl.DEPTH, 0, [1]); gl.colorMask(false, false, false, false); this.use(this.p.hide, { uTex: this.R.tile.t, uTan: cam.tan, uCX: cam.X, uCY: cam.Y, uCZ: cam.Z }); gl.bindVertexArray(this.vaoN); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 128 * 72); gl.colorMask(true, true, true, true); }
  part(U, g, M, NM, kind, v = 0) { const gl = this.gl; this.use(this.p.cab, { uM: M, uNM: NM, uLo: g.lo, uSz: g.size, uKind: kind }); gl.bindVertexArray(g.vao[v]); if (g === this.cab.outer || g === this.cab.blade) gl.vertexAttrib4f(4, 1, 1, 1, 1); gl.drawElements(gl.TRIANGLES, g.n, g.type, 0); }
  pan(U, name, mode, v) { const gl = this.gl, p = ND.cabin.panels[name]; this.use(this.p.panel, { uVP: U.uVP, uM: p.m, uSize: [p.w, p.h], uMode: mode, uE: U.uE, uEye: U.uEye, uUV: this.sheetUV[name] || [0, 0, 1, 1], uGain: 1, uDim: 1, ...v }); gl.bindVertexArray(this.vaoN); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
  outer(sc, R, U) { // то, что за стеклом: капот, зеркала, дворники
    this.openMS(R); const { pose, ...u } = U; this.use(this.p.cab, { ...u, uE: U.uE2, uOut: 1 }); this.part(U, this.cab.outer, ID, ID3, 5); pose.blades.forEach(M => this.part(U, this.cab.blade, M, rot3(M), 6)); const m = { uTex: this.mirror.lit.t, uRound: .028, uBeads: sc.damp, uT: sc.t }; this.pan(U, 'mirrorL', 2, { ...m, uCrop: [.60, .02, 1, .98] }); this.pan(U, 'mirrorR', 2, { ...m, uCrop: [0, .02, .40, .98] }); this.closeMS(R, R.fin); this.over(R.fin, R.wld); // fin до стекла свободен
  }
  inner(sc, R, U) {
    const gl = this.gl, { pose, ...u } = U, dim = sc.power; this.openMS(R); this.use(this.p.cab, { ...u, uOut: 0 });
    this.part(U, this.cab.static, ID, ID3, 0); this.part(U, this.cab.wheel, pose.wheel, rot3(pose.wheel), 1); pose.hands.forEach((M, i) => this.part(U, this.cab.hand, M, rot3(M), 2, i)); pose.sleeves.forEach((q, i) => this.part(U, this.cab.sleeve, q.m, q.n, 3, i)); this.part(U, this.cab.charm, pose.charm, rot3(pose.charm), 4); this.part(U, this.cab.vol, pose.vol, rot3(pose.vol), 8); pose.knobs.forEach((M, i) => this.part(U, this.cab.knob, M, rot3(M), 8, i));
    if (this._carId === 'classic') this.part(U, this.cab.classicRings, ID, ID3, 0);
    this.pan(U, 'dials', this._carId === 'classic' ? 5 : 0, { uTex: this.dials, uCluster: ND.cabin.clusters[this._carId || 'bmw'], uLampT: this.lampT, uVal: sc.dials, uLamp: sc.lamps, uGain: .62, uDim: dim }); this.pan(U, 'lcd', 1, { uTex: this.screenTex, uUV: [0, 0, 1, .535], uGain: .50, uDim: dim }); this.pan(U, 'clock', 1, { uTex: this.screenTex, uUV: [0, .5625, .625, .9004], uGain: .80, uDim: dim }); this.pan(U, 'mirror', 2, { uTex: this.mirror.lit.t, uRound: .0175, uBeads: 0, uCrop: [.03, .06, .97, .94], uT: 0 });
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); gl.depthMask(false); for (const [n, g] of [['keys', .55], ['radio', .50], ['obc', .42], ['climate', .50], ['light', .42], ['stalkL', .012], ['stalkR', .012]]) this.pan(U, n, 3, { uTex: this.sheet, uGain: g, uDim: n[0] === 's' ? 1 : dim });
    // Огоньки включённых кнопок, метки на ручках и рамка под указателем
    const mark = (m, at, h, r, c, a, line = 0) => { const M = m.slice(); for (let i = 0; i < 3; i++) M[12 + i] = m[12 + i] + m[i] * at[0] + m[4 + i] * at[1] + m[8 + i] * at[2]; this.use(this.p.panel, { uVP: U.uVP, uM: M, uSize: [(h[0] + .004) * 2, (h[1] + .004) * 2], uMode: 4, uVal: [...c, a * dim], uCrop: [...h, r, line], uE: U.uE, uEye: U.uEye }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
    mark(pose.vol, [0, .0108, .0140], [.0008, .0026], .0007, [1, .30, .12], .9); pose.knobs.forEach((m, i) => mark(m, [0, .0085, .0186], [.0007, .0042], .0006, [.40, 1, .62], .5)); for (const q of sc.cab.marks || []) mark(q.m || pose.wheel, q.at, q.h, q.r, q.c, q.a, q.line); gl.disable(gl.BLEND); this.closeMS(R, R.cabT);
  }
  setCar(spec, paint) {
    if (!spec) return; const gl = this.gl; this.carDash = spec.glow; this.carStitch = spec.stitch; this.carPaint = paint || spec.color;
    if (this.dials && this._carId !== spec.id) { this._carId = spec.id; this.cab.wheel = this.wheels[spec.id]; const cv = ND.cabin.dials(spec); gl.bindTexture(gl.TEXTURE_2D, this.dials); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, cv); gl.generateMipmap(gl.TEXTURE_2D); }
  }
  updateScreen(st) { const gl = this.gl; this.screen.draw(st); gl.bindTexture(gl.TEXTURE_2D, this.screenTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.screen.c); gl.generateMipmap(gl.TEXTURE_2D); }
  // Чёткость подстраивается сама. Судим по опозданиям кадров к монитору: таймер видеокарты прихватывает ожидание, он только подсказка.
  // Не хватает и 70 % чёткости, чтобы успеть к каждому обновлению 120+ Гц: целимся через одно, мылить дальше незачем
  adapt(now) {
    const gl = this.gl, gap = now - this.at, mid = (a, p) => a.sort((x, y) => x - y)[Math.floor(a.length * p)]; this.at = now; if (gap > 3 && gap < 120) this.gaps.push(gap);
    while (this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) { const q = this.pending.shift(); if (!gl.getParameter(this.tq.GPU_DISJOINT_EXT)) this.ms.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); }
    if (this.frame && this.gaps.length < 45) return; const G = this.gaps.splice(0), over = t => G.filter(g => g > t).length / G.length; if (G.length > 9) this.period = Math.min(this.period, mid(G, .2)); if (!this.frame) { this.hold = now + 1500; return; }
    const P = this.period, n0 = Math.max(1, Math.round(6.4 / P)), set = (v, t) => { this.scale = clamp(v, .45, 1); this.up = 0; this.hold = now + t; this.resize(true); }; this.every = Math.max(this.every, n0); this.gpu = this.ms.length ? mid(this.ms, .5) : mid(G, .5); this.ms.length = 0; if (!this.auto || now < this.hold) return;
    if (this.every > n0 && over((this.every - .7) * P) < .05) this.every--; const T = this.every * P, late = over(T + P * .3); if (now > this.topT) this.top = 1;
    if (late > .10 && this.scale > .451 && (!this.tq || this.gpu > T * .66)) {
      if (now - this.upAt < 5e3) { this.top = this.scale * .93; this.topT = now + (this.wait = Math.min(this.wait * 2, 12e4)); } // проба вверх не удалась, следующая нескоро
      const avg = G.reduce((a, b) => a + b) / G.length, w = this.was; if (w && avg < w.avg * .95) w.vain = 0; else if (w && ++w.vain > 1) { this.was = null; return set(w.scale, 2e4); } // точек меньше, а кадры не быстрее: тормозит не видеокарта, возвращаем чёткость
      this.was = { avg, scale: w ? w.scale : this.scale, vain: w ? w.vain : 0 }; if (this.scale <= .70 && T + P < 17.5) { this.every++; this.was = null; set(.85, 1200); } else set(this.scale * clamp(Math.sqrt(T * .86 / this.gpu), .75, .93), 700);
    } else if (late < .02) this.was = null; if (late < .02 && this.scale < this.top - .01) { if (++this.up > 4) { this.upAt = now; set(Math.min(this.top, this.scale * 1.18), 500); } } else this.up = 0;
  }
}
ND.Renderer = Renderer;
})();
