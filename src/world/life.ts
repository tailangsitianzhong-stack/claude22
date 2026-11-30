import * as THREE from 'three';
import { RNG } from '../core/noise';

/** 街の「動き」：煙突の煙、カモメ、はためく旗、灯台の光線 */

export class Smoke {
  points: THREE.Points;
  uniforms = { uTime: { value: 0 }, uWind: { value: new THREE.Vector2(1.2, 0.5) }, uLight: { value: new THREE.Color(1, 1, 1) } };
  constructor(sources: THREE.Vector3[], perSource = 14) {
    const n = sources.length * perSource;
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    const rng = new RNG(99);
    let k = 0;
    for (const s of sources) {
      const rate = rng.range(0.6, 1.4);
      for (let i = 0; i < perSource; i++) {
        pos[k * 3] = s.x; pos[k * 3 + 1] = s.y; pos[k * 3 + 2] = s.z;
        seed[k] = i / perSource + rate * 10;
        k++;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `
        attribute float seed;
        uniform float uTime; uniform vec2 uWind;
        varying float vA;
        void main(){
          float rate = 0.09 + fract(seed * 7.13) * 0.04;
          float age = fract(uTime * rate + fract(seed));
          vec3 p = position;
          p.y += age * 8.5;
          p.xz += uWind * age * age * 9.0;
          p.x += sin(age * 6.0 + seed * 20.0) * 0.6 * age;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = min((2.0 + age * 8.0) * 300.0 / -mv.z, 90.0);
          vA = (1.0 - age) * smoothstep(0.0, 0.08, age);
        }`,
      fragmentShader: `
        uniform vec3 uLight;
        varying float vA;
        void main(){
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          float a = smoothstep(0.5, 0.05, d) * vA * 0.16;
          gl_FragColor = vec4(uLight * vec3(0.78, 0.77, 0.75), a);
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.name = 'chimneySmoke';
  }
  update(t: number, light: THREE.Color) {
    this.uniforms.uTime.value = t;
    this.uniforms.uLight.value.copy(light);
  }
}

export class Gulls {
  mesh: THREE.InstancedMesh;
  private data: { c: THREE.Vector3; r: number; sp: number; ph: number; h: number; tilt: number }[] = [];
  private uniforms = { uTime: { value: 0 } };
  private m = new THREE.Matrix4();
  constructor(n: number, centers: THREE.Vector3[]) {
    // 体と翼（翼の先端ほど wing=1）
    const g = new THREE.BufferGeometry();
    const v = [
      0, 0, 0.45, 0, 0.05, -0.4, 0.12, 0, 0, // 体
      0, 0, 0.45, -0.12, 0, 0, 0, 0.05, -0.4,
      0, 0, 0.15, 0, 0, -0.15, 0.6, 0.05, 0, // 右翼内側
      0.6, 0.05, 0, 0, 0, -0.15, 1.1, -0.05, -0.2,
      0, 0, 0.15, -0.6, 0.05, 0, 0, 0, -0.15, // 左翼
      -0.6, 0.05, 0, -1.1, -0.05, -0.2, 0, 0, -0.15,
    ];
    const wing = [0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0.5, 0, 1, 0, 0.5, 0, 0.5, 1, 0];
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setAttribute('wing', new THREE.Float32BufferAttribute(wing, 1));
    g.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.8, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.uniforms.uTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute float wing;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
float ph = float(gl_InstanceID) * 1.7;
transformed.y += wing * sin(uTime * 7.0 + ph) * 0.55 * (0.5 + 0.5 * sin(uTime * 0.6 + ph));`);
    };
    this.mesh = new THREE.InstancedMesh(g, mat, n);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    const rng = new RNG(7);
    for (let i = 0; i < n; i++) {
      this.data.push({
        c: rng.pick(centers).clone().add(new THREE.Vector3(rng.range(-30, 30), 0, rng.range(-30, 30))),
        r: rng.range(12, 55), sp: rng.range(0.08, 0.2) * (rng.chance(0.5) ? 1 : -1), ph: rng.range(0, 6.28),
        h: rng.range(12, 38), tilt: rng.range(0.1, 0.3),
      });
    }
  }
  update(t: number) {
    this.uniforms.uTime.value = t;
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1.4, 1.4, 1.4);
    const e = new THREE.Euler();
    this.data.forEach((d, i) => {
      const a = d.ph + t * d.sp;
      const p = new THREE.Vector3(d.c.x + Math.cos(a) * d.r, d.h + Math.sin(t * 0.3 + d.ph) * 3, d.c.z + Math.sin(a) * d.r);
      const heading = Math.atan2(-Math.sin(a) * Math.sign(d.sp), Math.cos(a) * Math.sign(d.sp));
      e.set(0, heading, -Math.sign(d.sp) * d.tilt, 'YXZ');
      q.setFromEuler(e);
      this.m.compose(p, q, s);
      this.mesh.setMatrixAt(i, this.m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** 旗：頂点シェーダーでなびかせる */
export function makeFlagMaterial(tex: THREE.Texture, uniforms: { uTime: { value: number } }) {
  const m = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.85 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
float u = uv.x;
transformed.z += sin(u * 7.0 - uTime * 5.0 + position.y * 0.6) * 0.35 * u * (1.0 + position.x * 0.04);
transformed.y -= u * u * 0.25;`);
  };
  return m;
}

export function makeFlag(tex: THREE.Texture, w: number, h: number, uniforms: { uTime: { value: number } }) {
  const g = new THREE.PlaneGeometry(w, h, 20, 8).translate(w / 2, -h / 2, 0);
  const mesh = new THREE.Mesh(g, makeFlagMaterial(tex, uniforms));
  mesh.castShadow = true;
  return mesh;
}

/** 灯台の回転する光線 */
export class LighthouseBeam {
  group = new THREE.Group();
  private mat: THREE.ShaderMaterial;
  light: THREE.PointLight;
  constructor(pos: THREE.Vector3) {
    this.group.position.copy(pos);
    const g = new THREE.ConeGeometry(18, 420, 24, 1, true);
    g.translate(0, -210, 0);
    g.rotateZ(Math.PI / 2);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uI: { value: 0 } },
      vertexShader: `varying float vX; varying vec3 vN; varying vec3 vV;
        void main(){ vX = -position.x / 420.0; vec4 mv = modelViewMatrix * vec4(position,1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uI; varying float vX; varying vec3 vN; varying vec3 vV;
        void main(){ float edge = pow(abs(dot(vN, vV)), 1.5);
        float a = (1.0 - vX) * (1.0 - vX) * edge * uI * 0.35;
        gl_FragColor = vec4(1.0, 0.92, 0.7, a); }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    for (const a of [0, Math.PI]) {
      const m = new THREE.Mesh(g, this.mat);
      m.rotation.y = a;
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.light = new THREE.PointLight(0xffe2a8, 0, 90, 1.6);
    this.group.add(this.light);
  }
  update(t: number, night: number) {
    this.group.rotation.y = t * 0.6;
    this.mat.uniforms.uI.value = night;
    this.light.intensity = night * 900;
    this.group.visible = night > 0.02;
  }
}
