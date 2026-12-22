'use strict';
// Голова водителя: качается за перегрузкой, смотрит вдоль дороги, по мыши оглядывается, по клавише наклоняется к магнитоле.
(() => {
const ND = globalThis.ND, { clamp, lerp, smooth, damp, v3 } = ND, EYE = [-.36, 1.14, .15], BASE = -.108;
function axes(yaw, pitch, roll) { // курс, тангаж (нос вверх), крен (правый борт вниз)
  const f = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)], X = [Math.cos(yaw), 0, Math.sin(yaw)], Z = v3.mul(f, -1), Y = v3.cross(Z, X), c = Math.cos(roll), s = Math.sin(roll); return { X: v3.sub(v3.mul(X, c), v3.mul(Y, s)), Y: v3.add(v3.mul(Y, c), v3.mul(X, s)), Z };
}
class Head {
  constructor() { this.look = { yaw: 0, pitch: 0, on: false, free: 0 }; this.focus = false; this.reset(); }
  reset() { Object.assign(this, { p: [0, 0, 0], v: [0, 0, 0], yaw: 0, f: 0, shake: 0, t: 0, slump: 0, py: null, vy: 0, wide: 0, focus: false }); this.look.yaw = this.look.pitch = 0; }
  // Удар: голову бросает навстречу. Пределы держим, чтобы не заглянуть сквозь детали салона
  kick(side, power, calm) { const k = power * (calm ? .3 : 1); this.v[0] -= side * k * 1.5; this.v[2] -= (side ? .5 : 1.7) * k; this.v[1] += (Math.random() - .5) * k; this.shake = Math.max(this.shake, k * 1.2); }
  drag(dx, dy) { const L = this.look; L.on = true; L.free = 0; L.yaw = clamp(L.yaw + dx, -1.45, 1.35); L.pitch = clamp(L.pitch + dy, -.62, .55); }
  step(dt, car, ahead, calm, driving, live = true) {
    if (dt <= 0) return; const L = this.look; this.f = clamp(this.f + (this.focus ? dt / .34 : -dt / .28), 0, 1); if (!L.on) { L.free += dt; if (driving && L.free > .35) { const k = 1 - Math.exp(-dt * 5.5); L.yaw -= L.yaw * k; L.pitch -= L.pitch * k; } } if (!live) return; // на паузе живёт только взгляд
    const g = calm ? .45 : 1, w = 11, z = .62, want = [clamp(-car.ay * .0062, -.05, .05) * g, 0, clamp(car.ax * .0058, -.05, .035) * g]; this.t += dt;
    if (this.py !== null) { const vy = clamp((car.y - this.py) / dt, -6, 6), ay = clamp((vy - this.vy) / dt, -30, 30); this.vy = vy; want[1] = clamp(-ay * .0011, -.028, .028) * g; } this.py = car.y; // сиденье проседает на кочках
    for (let i = 0; i < 3; i++) { this.v[i] += (-(this.p[i] - want[i]) * w * w - 2 * z * w * this.v[i]) * dt; this.p[i] += this.v[i] * dt; } this.p[0] = clamp(this.p[0], -.085, .085); this.p[1] = clamp(this.p[1], -.045, .045); this.p[2] = clamp(this.p[2], -.125, .045);
    this.shake *= Math.exp(-dt * 3.4); let e = Math.atan2(Math.sin(ahead - car.h), Math.cos(ahead - car.h)); this.yaw = damp(this.yaw, clamp(e * .24 + car.r * .035, -.21, .21), 5, dt); this.wide = damp(this.wide, smooth(14, 46, car.speed), 2.5, dt);
  }
  // Поза головы в салоне и угол обзора
  pose(asp, fov, slump) {
    const t = this.t, sh = this.shake, L = this.look, e = smooth(0, 1, this.f), C = ND.cabin.geo, H0 = [this.yaw * (1 - slump) + L.yaw + sh * .035 * Math.sin(t * 47), BASE + L.pitch - slump * .20 + sh * .04 * Math.sin(t * 59 + 1), slump * .16 + sh * .045 * Math.sin(t * 43 + 2)], o0 = [this.p[0] + sh * .014 * Math.sin(t * 71), this.p[1] - slump * .05, this.p[2] - slump * .13];
    let ty = Math.tan((fov + this.wide * 8) * Math.PI / 360); if (ty * asp < .80) ty = .80 / asp; ty = Math.min(ty, 1.15); if (e <= 0) return { ...axes(...H0), o: o0, tan: [ty * asp, ty] };
    const E = C.near[0], c = [12, 13, 14].map((q, i) => C.cs[q] - C.cs[4 + i] * .003), d = v3.sub(c, E), l = v3.len(d), H1 = [Math.atan2(d[0], -d[2]), Math.asin(d[1] / l), 0], tx = Math.max(.47, .265 * asp), k = i => lerp(H0[i], H1[i], e), t1 = tx / asp;
    return { ...axes(k(0), k(1), k(2)), o: o0.map((v, i) => lerp(v, E[i], e)), tan: [lerp(ty * asp, tx, e), lerp(ty, t1, e)] };
  }
}
Object.assign(ND, { Head, axes, EYE });
})();
