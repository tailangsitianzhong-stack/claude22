import * as THREE from 'three';
import type { CollisionWorld } from '../collision';
import { NOISE_GLSL } from './magmaMaterial';
import { quality } from '../../quality';

/** 画質に応じた数の間引き（1 未満なら確率で出さない）。n 個の粒を出すとき、実際に出す数を返す */
const thin = (n: number) => { const k = n * quality.fx; const f = Math.floor(k); return f + (Math.random() < k - f ? 1 : 0); };
const keep = () => quality.fx >= 1 || Math.random() < quality.fx;

/**
 * 演出用のエフェクト（すべて使い回しのプール）：
 * - 火の粉（加算合成の点）
 * - 煙・蒸気（ふわっと広がる点）
 * - 溶岩のしずく（重力で落ち、地面に当たると小さな焦げ跡）
 * - 焦げ跡・溶岩だまり（ひび割れが光ってから冷えて黒くなるデカール）
 * - 衝撃波の輪、閃光（点光源）
 */

const rand = (a: number, b: number) => a + Math.random() * (b - a);

// ---------------------------------------------------------------- 点のパーティクル

interface PSpec { cap: number; additive: boolean; kind: 'ember' | 'smoke'; }

class PointPool {
  points: THREE.Points;
  private n = 0;
  private cap: number;
  private pos: Float32Array; private col: Float32Array; private size: Float32Array; private alpha: Float32Array;
  private vel: Float32Array; private life: Float32Array; private max: Float32Array; private grow: Float32Array;
  private grav: Float32Array; private drag: Float32Array; private size0: Float32Array; private temp: Float32Array;
  uniforms = { uScale: { value: 600 } };
  constructor(private spec: PSpec) {
    const cap = (this.cap = spec.cap);
    this.pos = new Float32Array(cap * 3); this.col = new Float32Array(cap * 3);
    this.size = new Float32Array(cap); this.alpha = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3); this.life = new Float32Array(cap); this.max = new Float32Array(cap);
    this.grow = new Float32Array(cap); this.grav = new Float32Array(cap); this.drag = new Float32Array(cap);
    this.size0 = new Float32Array(cap); this.temp = new Float32Array(cap);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const ember = spec.kind === 'ember';
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; uniform float uScale;
        varying vec3 vC; varying float vA;
        void main(){ vC = color; vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(size * uScale / -mv.z, 1.0, 256.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: ember
        ? `varying vec3 vC; varying float vA;
          void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d); a *= a;
            gl_FragColor = vec4(vC * a * vA, 1.0); }`
        : `varying vec3 vC; varying float vA;
          void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c);
            float a = smoothstep(0.5, 0.15, d) * vA;
            gl_FragColor = vec4(vC, a); }`,
      transparent: true,
      depthWrite: false,
      blending: spec.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = ember ? 6 : 5;
  }

  spawn(p: THREE.Vector3, v: THREE.Vector3, life: number, size: number, o: { grow?: number; grav?: number; drag?: number; temp?: number; color?: THREE.Color; alpha?: number } = {}) {
    if (this.n >= this.cap) return;
    const i = this.n++;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.life[i] = 0; this.max[i] = life;
    this.size0[i] = size; this.size[i] = size;
    this.grow[i] = o.grow ?? 0; this.grav[i] = o.grav ?? 0; this.drag[i] = o.drag ?? 0.5;
    this.temp[i] = o.temp ?? 1;
    this.alpha[i] = o.alpha ?? 1;
    const c = o.color ?? new THREE.Color(1, 1, 1);
    this.col.set([c.r, c.g, c.b], i * 3);
  }

  update(dt: number) {
    const ember = this.spec.kind === 'ember';
    let i = 0;
    while (i < this.n) {
      this.life[i] += dt;
      if (this.life[i] >= this.max[i]) {
        // 末尾と入れ替えて消す
        const j = --this.n;
        if (i !== j) {
          for (const a of [this.pos, this.vel, this.col]) a.copyWithin(i * 3, j * 3, j * 3 + 3);
          for (const a of [this.life, this.max, this.size, this.alpha, this.grow, this.grav, this.drag, this.size0, this.temp]) a[i] = a[j];
        }
        continue;
      }
      const t = this.life[i] / this.max[i];
      const d = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= d; this.vel[i * 3 + 2] *= d;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.grav[i] * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] = this.size0[i] * (1 + this.grow[i] * t);
      if (ember) {
        // 白熱 → 橙 → 赤 → 消える（HDR の明るさでブルームさせる）
        const h = this.temp[i] * (1 - t);
        const k = 6 * h * h + 0.2;
        this.col[i * 3] = k * 1.0;
        this.col[i * 3 + 1] = k * (0.18 + 0.6 * h * h);
        this.col[i * 3 + 2] = k * 0.05 * h;
        this.alpha[i] = Math.min(1, (1 - t) * 3);
      } else {
        this.alpha[i] = Math.sin(Math.min(1, t * 6) * Math.PI * 0.5) * (1 - t) * 0.7;
      }
      i++;
    }
    const g = this.points.geometry;
    g.setDrawRange(0, this.n);
    for (const k of ['position', 'color', 'size', 'alpha']) (g.getAttribute(k) as THREE.BufferAttribute).needsUpdate = true;
  }
}

// ---------------------------------------------------------------- 溶岩のしずく

class DropPool {
  mesh: THREE.InstancedMesh;
  private d: { p: THREE.Vector3; v: THREE.Vector3; s: number; life: number; alive: boolean }[] = [];
  private m4 = new THREE.Matrix4();
  private c = new THREE.Color();
  onLand?: (p: THREE.Vector3, s: number, water: boolean) => void;
  constructor(cap: number, private col: CollisionWorld) {
    const g = new THREE.IcosahedronGeometry(1, 1);
    const m = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: true });
    this.mesh = new THREE.InstancedMesh(g, m, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    for (let i = 0; i < cap; i++) this.d.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), s: 0, life: 0, alive: false });
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  }
  spawn(p: THREE.Vector3, v: THREE.Vector3, s: number) {
    const o = this.d.find((q) => !q.alive);
    if (!o) return;
    o.p.copy(p); o.v.copy(v); o.s = s; o.life = 0; o.alive = true;
  }
  update(dt: number) {
    let n = 0;
    for (const o of this.d) {
      if (!o.alive) continue;
      o.life += dt;
      o.v.y -= 16 * dt;
      o.p.addScaledVector(o.v, dt);
      const g = this.col.groundAt(o.p.x, o.p.z, o.p.y + 0.2, 0.3);
      const water = g < -0.2 && o.p.y < 0;
      if (o.p.y <= Math.max(g, water ? 0 : -999) || o.life > 4) {
        o.alive = false;
        this.onLand?.(new THREE.Vector3(o.p.x, water ? 0 : g, o.p.z), o.s, water);
        continue;
      }
      // 飛びながら引き伸ばす
      const sp = o.v.length();
      const st = 1 + Math.min(2, sp * 0.08);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), o.v.clone().normalize());
      this.m4.compose(o.p, q, new THREE.Vector3(o.s, o.s * st, o.s));
      this.mesh.setMatrixAt(n, this.m4);
      const h = Math.max(0, 1 - o.life / 2.5);
      this.c.setRGB(0.15 + 4.5 * h, 0.04 + 1.3 * h * h, 0.02 + 0.2 * h * h * h);
      this.mesh.setColorAt(n, this.c);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- 焦げ跡・溶岩だまり

class Decal {
  mesh: THREE.Mesh;
  age = 0;
  life = 0;
  alive = false;
  u = { uAge: { value: 0 }, uSeed: { value: 0 }, uHot: { value: 1 }, uCool: { value: 4 }, uTime: { value: 0 } };
  constructor() {
    const m = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uAge; uniform float uSeed; uniform float uHot; uniform float uCool; uniform float uTime;
        varying vec2 vUv;
        ${NOISE_GLSL}
        void main(){
          vec2 c = vUv - 0.5;
          float r = length(c) * 2.0;
          float edgeN = snoise(vec3(c * 4.0, uSeed)) * 0.18 + snoise(vec3(c * 11.0, uSeed + 3.0)) * 0.07;
          float mask = 1.0 - smoothstep(0.55 + edgeN, 0.98 + edgeN, r);
          if (mask < 0.01) discard;
          // 黒く焦げた地面
          float soot = mask * (0.75 + 0.25 * snoise(vec3(c * 7.0, uSeed + 9.0)));
          // 溶岩だまり：中心ほど熱く、ひびが光る。時間とともに冷える
          vec3 vo = voronoi3(vec3(c * 7.0, uSeed + uTime * 0.05), 0.0);
          float crack = 1.0 - smoothstep(0.03, 0.14, vo.y - vo.x);
          float core = 1.0 - smoothstep(0.0, 0.75, r + edgeN);
          float heat = uHot * exp(-uAge / uCool);
          float glow = (crack * 0.8 + core * 0.6) * core * heat;
          glow *= 0.85 + 0.15 * sin(uTime * 4.0 + vo.z * 20.0);
          vec3 hotc = mix(vec3(1.0, 0.15, 0.0), vec3(1.0, 0.7, 0.2), clamp(glow, 0.0, 1.0)) * glow * 5.0;
          float fade = 1.0 - smoothstep(0.75, 1.0, uAge / max(0.01, ${'uCool'} * 3.0));
          vec3 col = mix(vec3(0.02, 0.015, 0.012), hotc, clamp(glow * 1.5, 0.0, 1.0)) + hotc * 0.5;
          gl_FragColor = vec4(col, soot * 0.92 * fade);
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
    this.mesh.visible = false;
    this.mesh.renderOrder = 3;
  }
}

// ---------------------------------------------------------------- 本体

export class FX {
  group = new THREE.Group();
  embers = new PointPool({ cap: Math.round(4000 * Math.max(0.4, quality.fx)), additive: true, kind: 'ember' });
  smoke = new PointPool({ cap: Math.round(900 * Math.max(0.4, quality.fx)), additive: false, kind: 'smoke' });
  drops: DropPool;
  private decals: Decal[] = [];
  private rings: { mesh: THREE.Mesh; t: number; life: number; size: number; alive: boolean }[] = [];
  private lights: { l: THREE.PointLight; t: number; life: number; power: number }[] = [];
  private emitters: { p: THREE.Vector3; until: number; rate: number; acc: number; r: number }[] = [];
  private time = 0;

  constructor(col: CollisionWorld) {
    this.drops = new DropPool(Math.round(500 * Math.max(0.4, quality.fx)), col);
    this.group.add(this.embers.points, this.smoke.points, this.drops.mesh);
    for (let i = 0, n = Math.round(70 * Math.max(0.5, quality.fx)); i < n; i++) { const d = new Decal(); this.decals.push(d); this.group.add(d.mesh); }
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(
        new THREE.RingGeometry(0.85, 1, 48),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 0.6, 0.14), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      );
      m.visible = false;
      this.rings.push({ mesh: m, t: 0, life: 1, size: 1, alive: false });
      this.group.add(m);
    }
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xff7a2a, 0, 30, 1.6);
      this.lights.push({ l, t: 1, life: 1, power: 0 });
      this.group.add(l);
    }
    // しずくが落ちたら小さな焦げ跡と火の粉（水なら蒸気）
    this.drops.onLand = (p, s, water) => {
      if (water) {
        this.steam(p, 0.6, 3);
      } else {
        this.decal(p, s * 5 + 0.3, 'up', { hot: 0.9, cool: 1.6 });
        this.burst(p, 4, 2.5, 0.8);
      }
    };
  }

  setViewport(height: number, fov: number) {
    const s = height / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    this.embers.uniforms.uScale.value = s;
    this.smoke.uniforms.uScale.value = s;
  }

  /** 火の粉をまき散らす */
  burst(p: THREE.Vector3, n: number, speed: number, up = 1, size = 0.09) {
    for (let i = 0, m = thin(n); i < m; i++) {
      const v = new THREE.Vector3(rand(-1, 1), rand(0.2, 1) * up, rand(-1, 1)).normalize().multiplyScalar(speed * rand(0.4, 1.2));
      this.embers.spawn(p, v, rand(0.5, 1.4), size * rand(0.6, 1.6), { grav: 3, drag: 1.2, temp: rand(0.7, 1) });
    }
  }

  /** 火の粉を 1 粒（軌跡用） */
  ember(p: THREE.Vector3, v: THREE.Vector3, life = 0.6, size = 0.1) {
    if (!keep()) return;
    this.embers.spawn(p, v, life, size, { grav: -1.2, drag: 1.5, temp: rand(0.7, 1) });
  }

  smokePuff(p: THREE.Vector3, v: THREE.Vector3, size = 0.8, life = 2.2, dark = 0.2) {
    if (!keep()) return;
    const g = dark + rand(-0.05, 0.05);
    this.smoke.spawn(p, v, life * rand(0.8, 1.2), size, { grow: 2.2, drag: 1.0, grav: -0.6, color: new THREE.Color(g, g * 0.95, g * 0.9) });
  }

  steam(p: THREE.Vector3, size: number, n: number) {
    for (let i = 0, m = thin(n); i < m; i++) {
      this.smoke.spawn(p.clone().add(new THREE.Vector3(rand(-0.3, 0.3), 0.1, rand(-0.3, 0.3))), new THREE.Vector3(rand(-0.4, 0.4), rand(1.2, 2.4), rand(-0.4, 0.4)),
        rand(1.2, 2.2), size * rand(0.7, 1.3), { grow: 2.5, drag: 1.2, grav: -0.5, color: new THREE.Color(0.85, 0.85, 0.86) });
    }
  }

  drop(p: THREE.Vector3, v: THREE.Vector3, s: number) {
    if (!keep()) return;
    this.drops.spawn(p, v, s);
  }

  /** 焦げ跡・溶岩だまり。facing: 'up' = 地面、ベクトル = 壁の向き */
  decal(p: THREE.Vector3, size: number, facing: 'up' | THREE.Vector3, o: { hot?: number; cool?: number } = {}) {
    let d = this.decals.find((q) => !q.alive);
    if (!d) d = this.decals.reduce((a, b) => (a.age / a.life > b.age / b.life ? a : b));
    d.alive = true;
    d.age = 0;
    d.u.uCool.value = o.cool ?? 4;
    d.life = d.u.uCool.value * 3;
    d.u.uHot.value = o.hot ?? 1;
    d.u.uSeed.value = Math.random() * 100;
    d.mesh.visible = true;
    d.mesh.scale.setScalar(size);
    if (facing === 'up') {
      d.mesh.position.set(p.x, p.y + 0.04, p.z);
      d.mesh.rotation.set(-Math.PI / 2, 0, Math.random() * 6.28);
    } else {
      d.mesh.position.copy(p).addScaledVector(facing, 0.05);
      d.mesh.lookAt(p.clone().add(facing));
      d.mesh.rotateZ(Math.random() * 6.28);
    }
  }

  ring(p: THREE.Vector3, size: number, life = 0.55, facing: 'up' | THREE.Vector3 = 'up') {
    const r = this.rings.find((q) => !q.alive) ?? this.rings[0];
    r.alive = true; r.t = 0; r.life = life; r.size = size;
    r.mesh.visible = true;
    r.mesh.position.copy(p).add(new THREE.Vector3(0, facing === 'up' ? 0.15 : 0, 0));
    if (facing === 'up') r.mesh.rotation.set(-Math.PI / 2, 0, 0);
    else r.mesh.lookAt(p.clone().add(facing));
  }

  flash(p: THREE.Vector3, power: number, life = 0.5, color = 0xff7a2a) {
    if (!quality.skillLights) return;
    const l = this.lights.reduce((a, b) => (a.t / a.life > b.t / b.life ? a : b));
    l.l.position.copy(p);
    l.l.color.setHex(color);
    l.t = 0; l.life = life; l.power = power;
  }

  /** しばらく火の粉と煙を出し続ける場所（燃え残り） */
  smolder(p: THREE.Vector3, secs: number, rate = 30, r = 1) {
    this.emitters.push({ p: p.clone(), until: this.time + secs, rate, acc: 0, r });
  }

  update(dt: number) {
    this.time += dt;
    this.embers.update(dt);
    this.smoke.update(dt);
    this.drops.update(dt);
    for (const d of this.decals) {
      if (!d.alive) continue;
      d.age += dt;
      d.u.uAge.value = d.age;
      d.u.uTime.value = this.time;
      if (d.age > d.life) { d.alive = false; d.mesh.visible = false; }
    }
    for (const r of this.rings) {
      if (!r.alive) continue;
      r.t += dt;
      const k = r.t / r.life;
      if (k >= 1) { r.alive = false; r.mesh.visible = false; continue; }
      r.mesh.scale.setScalar(r.size * (0.2 + 0.8 * (1 - (1 - k) ** 3)));
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - k) ** 1.5;
    }
    for (const l of this.lights) {
      l.t += dt;
      const k = Math.min(1, l.t / l.life);
      l.l.intensity = quality.skillLights ? l.power * (1 - k) * (1 - k) * (0.85 + Math.random() * 0.3) : 0;
    }
    for (let i = this.emitters.length - 1; i >= 0; i--) {
      const e = this.emitters[i];
      if (this.time > e.until) { this.emitters.splice(i, 1); continue; }
      const left = (e.until - this.time);
      e.acc += dt * e.rate * Math.min(1, left / 2) * quality.fx;
      while (e.acc > 1) {
        e.acc -= 1;
        const p = e.p.clone().add(new THREE.Vector3(rand(-e.r, e.r), 0.1, rand(-e.r, e.r)));
        this.embers.spawn(p, new THREE.Vector3(rand(-0.3, 0.3), rand(1, 2.6), rand(-0.3, 0.3)), rand(0.5, 1.2), rand(0.06, 0.16), { grav: -0.5, drag: 0.8, temp: rand(0.6, 1) });
        if (Math.random() < 0.25) this.smokePuff(p.clone().add(new THREE.Vector3(0, 0.5, 0)), new THREE.Vector3(rand(-0.2, 0.2), rand(0.8, 1.4), rand(-0.2, 0.2)), 0.6, 2.4, 0.16);
      }
    }
  }
}
