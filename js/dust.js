'use strict';
// Снежная пыль и брызги из-под колёс, выброс снега при ударе в вал. Облачка живут в мире, рисует их render.js.
(() => {
const ND = globalThis.ND, { clamp, smooth } = ND, N = 460;
class Dust {
  constructor() { this.p = new Float32Array(N * 11); this.data = new Float32Array(N * 8); this.n = 0; this.i = 0; this.acc = [0, 0, 0, 0]; }
  clear() { this.p.fill(0); this.n = 0; }
  add(x, y, z, vx, vy, vz, r, grow, life, a) { this.p.set([x, y, z, vx, vy, vz, r, grow, life, life, a], this.i * 11); this.i = (this.i + 1) % N; }
  // Колёса бросают снег назад и в сторону скольжения. Чем рыхлее и быстрее, тем больше
  step(dt, car, gust) {
    const p = this.p, k = Math.exp(-dt * 1.9), J = Math.random; for (let i = 0; i < N * 11; i += 11) { if (p[i + 8] <= 0) continue; p[i + 8] -= dt; p[i] += p[i + 3] * dt; p[i + 1] += p[i + 4] * dt; p[i + 2] += p[i + 5] * dt; p[i + 3] = gust[0] * .5 + (p[i + 3] - gust[0] * .5) * k; p[i + 4] = (p[i + 4] + .25) * k - .25; p[i + 5] = gust[2] * .5 + (p[i + 5] - gust[2] * .5) * k; p[i + 6] += p[i + 7] * dt; }
    if (!car.wheels || car.air) return; const sh = Math.sin(car.h), ch = Math.cos(car.h), wx = car.u * sh + car.v * ch, wz = -car.u * ch + car.v * sh, v = car.speed;
    car.wheels.forEach((w, i) => {
      const snow = w.kind === 'snow' || w.kind === 'powder', wet = w.kind === 'puddle'; if (!snow && !wet) return; const slip = clamp(w.slip || 0, 0, 1.5), rate = (snow ? (i > 1 ? 9 : 3) * smooth(3, 17, v) + slip * v * 1.5 + Math.abs(w.spin || 0) * 16 : smooth(5, 16, v) * 24) * (w.kind === 'powder' ? 1.9 : 1); this.acc[i] = Math.min(this.acc[i] + rate * dt, 3);
      while (this.acc[i] > 1) { this.acc[i]--; const side = i % 2 ? 1 : -1, out = side * (.5 + J() * 1.2) + clamp(-car.v * .22, -2, 2), up = (wet ? 1.6 : .5) + J() * (wet ? 1.6 : 1) + slip * .8, keep = wet ? .55 : .35; this.add(w.x + (J() - .5) * .2, car.y + .10, w.z + (J() - .5) * .2, wx * keep + ch * out, up, wz * keep + sh * out, wet ? .10 : .16, wet ? .55 : .85 + slip * .5, wet ? .45 : .9 + J() * .9, wet ? .16 : .11 + slip * .15); }
    });
  }
  stepPeer(dt, peer, cold, ref, wet = 1) { // снежная пыль или брызги из-под колёс напарника
    if (!peer || !peer.live || peer.air) return;
    if (ref && Math.hypot(peer.x - ref.x, peer.z - ref.z) > 95) return;
    if (!cold && wet < .5) return;
    const v = Math.hypot(peer.u, peer.v); if (v < 3.5) return;
    const J = Math.random, sh = Math.sin(peer.h), ch = Math.cos(peer.h), wx = peer.u * sh + peer.v * ch, wz = -peer.u * ch + peer.v * sh, slip = peer.skid || 0;
    const rate = (cold ? 18 * smooth(3, 18, v) + slip * v * 2.4 : 8 * smooth(8, 22, v) + slip * 14); this.pacc = Math.min((this.pacc || 0) + rate * dt, 4);
    while (this.pacc > 1) { this.pacc--; const side = J() < .5 ? -1 : 1, x = peer.x - sh * 1.3 + ch * side * .75, z = peer.z + ch * 1.3 + sh * side * .75, out = side * (.4 + J() * 1.0) + clamp(-peer.v * .2, -2, 2); this.add(x, peer.y + .12, z, wx * .35 + ch * out, (cold ? .55 : 1.1) + J() * .9 + slip * .7, wz * .35 + sh * out, cold ? .16 : .10, cold ? .85 + slip * .5 : .5, cold ? .85 + J() * .7 : .4, cold ? .10 + slip * .14 : .11); }
  }
  // Нос вошёл в снег: сноп над капотом
  burst(car, power) { const sh = Math.sin(car.h), ch = Math.cos(car.h), J = Math.random, wx = car.u * sh + car.v * ch, wz = -car.u * ch + car.v * sh; for (let i = 0; i < 26 + power * 60; i++) { const a = (J() - .5) * 1.7, f = 2.1 + J() * .5; this.add(car.x + sh * f + ch * a, car.y + .35 + J() * .4, car.z - ch * f + sh * a, wx * .75 + (J() - .5) * 3, 1.6 + J() * 3.4 * (.5 + power), wz * .75 + (J() - .5) * 3, .16 + J() * .16, .9 + J() * .8, .6 + J() * .9, .34 + power * .25); } }
  // Свет облачку считаем один раз на процессоре: воздух вокруг и луч фар
  fill(sc, cam) {
    const p = this.p, D = this.data, hl = sc.lights[0], q = sc.lights[1], hx = (hl.x + q.x) / 2, hy = (hl.y + q.y) / 2, hz = (hl.z + q.z) / 2, B = sc.carM, A = sc.env.amb, F = sc.env.fog, g = sc.lag || 0, Q = sc.near || [], q3 = [0, 0, 0]; let n = 0;
    for (let i = 0; i < N * 11; i += 11) { const life = p[i + 8]; if (life <= 0) continue; const x = p[i] - p[i + 3] * g, y = p[i + 1] - p[i + 4] * g, z = p[i + 2] - p[i + 5] * g, dx = x - hx, dy = y - hy, dz = z - hz, d = Math.hypot(dx, dy, dz) + .01, f = -(dx * B.Z[0] + dy * B.Z[1] + dz * B.Z[2]) / d, s = (dx * B.X[0] + dy * B.X[1] + dz * B.X[2]) / d, lit = f > .1 ? Math.exp(-s * s * 5) * smooth(.1, .5, f) / (d * d + 12) * .16 : 0, t = life / p[i + 9], tail = f < 0 ? .10 / (1 + d * .2) : 0; q3[0] = q3[1] = q3[2] = 0; for (let j = 0; j < Q.length; j++) { const l = Q[j], a = l.x - x, b = l.y - y, c = l.z - z, w = a * a + b * b + c * c, R = l.R * l.R; if (w < R) { const k = .13 * (1 - w / R) ** 2 / (w + 2); q3[0] += l.c[0] * k; q3[1] += l.c[1] * k; q3[2] += l.c[2] * k; } } /* фонари над дорогой */ D.set([x - cam.pos[0], y - cam.pos[1], z - cam.pos[2], p[i + 6], (A[0] * 1.1 + F[0] * .5) + q3[0] + hl.c[0] * lit + tail * .30, (A[1] * 1.1 + F[1] * .5) + q3[1] + hl.c[1] * lit + tail * .02, (A[2] * 1.1 + F[2] * .5) + q3[2] + hl.c[2] * lit + tail * .012, i / 11 + Math.min(.999, p[i + 10] * Math.min(1, t * 1.6) * smooth(1, .88, t))], n++ * 8); /* целая часть: номер облачка, по нему выбирается его форма */ }
    this.n = n; return D;
  }
}
ND.Dust = Dust;
})();
