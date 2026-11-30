import * as THREE from 'three';
import { warpedGrid } from './terrain';

/**
 * 海。ゲルストナー波で頂点を動かし、地形の高さマップで
 * 水深による色（浅瀬のエメラルド→沖の紺）と波打ち際の白波を出す。
 */

export interface Wave { dir: [number, number]; length: number; steep: number; }

export const WAVES: Wave[] = [
  { dir: [0.18, -1], length: 64, steep: 0.16 },
  { dir: [-0.55, -0.83], length: 33, steep: 0.13 },
  { dir: [0.5, -0.86], length: 19, steep: 0.1 },
  { dir: [-0.92, -0.38], length: 9.5, steep: 0.07 },
];

export const waterState = { scale: 0.6 };

/** 港内（防波堤の内側）では波が弱まる */
export function shelter(x: number, z: number): number {
  const inX = smooth(-190, -170, x) * (1 - smooth(90, 130, x));
  const inZ = 1 - smooth(170, 215, z);
  return 1 - 0.8 * inX * inZ;
}
function smooth(a: number, b: number, v: number) {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** CPU 側の波高（船を揺らす用。シェーダーと同じ式） */
export function waveHeight(x: number, z: number, t: number): number {
  let y = 0;
  const amp = waterState.scale * shelter(x, z);
  for (const w of WAVES) {
    const len = Math.hypot(w.dir[0], w.dir[1]);
    const dx = w.dir[0] / len, dz = w.dir[1] / len;
    const k = (2 * Math.PI) / w.length;
    const c = Math.sqrt(9.8 / k);
    const f = k * (dx * x + dz * z - c * t);
    y += (w.steep / k) * Math.sin(f) * amp;
  }
  return y;
}

export function createWater(heightTex: THREE.Texture, bounds: THREE.Vector4) {
  const geo = warpedGrid(420, 6000, 0, 260, 0.1);
  const pos = geo.getAttribute('position');
  const nrm = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) nrm[i * 3 + 1] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.07,
    metalness: 0.0,
    transparent: true,
    envMapIntensity: 1.0,
  });

  const uniforms = {
    uTime: { value: 0 },
    uWaveScale: { value: waterState.scale },
    uHeightTex: { value: heightTex },
    uHB: { value: bounds },
    uNight: { value: 0 },
  };

  const waveDecl = WAVES.map((w, i) => {
    const len = Math.hypot(w.dir[0], w.dir[1]);
    return `const vec4 W${i} = vec4(${(w.dir[0] / len).toFixed(4)}, ${(w.dir[1] / len).toFixed(4)}, ${w.length.toFixed(3)}, ${w.steep.toFixed(3)});`;
  }).join('\n');

  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uWaveScale;
uniform sampler2D uHeightTex;
uniform vec4 uHB;
varying vec3 vWPos;
varying float vDepth;
varying float vCrest;
${waveDecl}
float shelterF(vec2 p){
  float inX = smoothstep(-190.0, -170.0, p.x) * (1.0 - smoothstep(90.0, 130.0, p.x));
  float inZ = 1.0 - smoothstep(170.0, 215.0, p.y);
  return 1.0 - 0.8 * inX * inZ;
}
float groundH(vec2 p){
  vec2 uv = (p - uHB.xy) / uHB.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return -12.0;
  return texture2D(uHeightTex, uv).r * 24.0 - 12.0;
}
void gerstner(vec4 w, vec2 p, float amp, inout vec3 disp, inout vec3 nrm){
  float k = 6.2831853 / w.z;
  float c = sqrt(9.8 / k);
  float f = k * (dot(w.xy, p) - c * uTime);
  float a = w.w / k * amp;
  float s = sin(f), co = cos(f);
  disp.x += w.x * a * co * 0.9;
  disp.z += w.y * a * co * 0.9;
  disp.y += a * s;
  float wa = w.w * amp;
  nrm.x -= w.x * wa * co;
  nrm.z -= w.y * wa * co;
  nrm.y -= 0.9 * w.w * wa * s;
}`)
      .replace('#include <beginnormal_vertex>', `
vec2 p0 = position.xz;
float depth0 = -groundH(p0);
vDepth = depth0;
float amp = uWaveScale * shelterF(p0) * clamp(smoothstep(-0.5, 5.0, depth0), 0.05, 1.0);
float dist = length(p0 - cameraPosition.xz);
amp *= 1.0 - smoothstep(1500.0, 4000.0, dist) * 0.8;
vec3 disp = vec3(0.0);
vec3 wn = vec3(0.0, 1.0, 0.0);
gerstner(W0, p0, amp, disp, wn);
gerstner(W1, p0, amp, disp, wn);
gerstner(W2, p0, amp, disp, wn);
gerstner(W3, p0, amp, disp, wn);
vCrest = disp.y / max(0.2, amp * 2.2);
vec3 objectNormal = normalize(wn);
#ifdef USE_TANGENT
vec3 objectTangent = vec3(1.0, 0.0, 0.0);
#endif`)
      .replace('#include <begin_vertex>', `vec3 transformed = vec3(position) + disp;
vWPos = transformed;`);

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uNight;
varying vec3 vWPos;
varying float vDepth;
varying float vCrest;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), u.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), u.x), u.y);
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float d = vDepth;
vec3 shallow = vec3(0.09, 0.30, 0.28);
vec3 mid = vec3(0.025, 0.14, 0.17);
vec3 deep = vec3(0.01, 0.05, 0.085);
vec3 wc = mix(shallow, mid, smoothstep(0.5, 6.0, d));
wc = mix(wc, deep, smoothstep(6.0, 26.0, d));
wc *= mix(1.0, 0.25, uNight);
// 波打ち際の泡（打ち寄せて引く帯）
float shore = 1.0 - smoothstep(0.0, 2.2, d);
float band = sin(d * 5.0 - uTime * 1.6 + vnoise(vWPos.xz * 0.15) * 6.0) * 0.5 + 0.5;
float fn = vnoise(vWPos.xz * 0.9 + uTime * 0.3) * vnoise(vWPos.xz * 0.23 - uTime * 0.1);
float foam = shore * smoothstep(0.35, 0.9, band * 0.6 + fn * 0.9);
foam = max(foam, (1.0 - smoothstep(0.0, 0.35, d)) * 0.85);
// 白波（うねりの頂上）
float crest = smoothstep(0.75, 1.0, vCrest) * smoothstep(0.62, 0.85, vnoise(vWPos.xz * 0.6 + uTime * 0.25)) * smoothstep(9.0, 20.0, d);
foam = clamp(foam + crest * 0.45, 0.0, 1.0);
diffuseColor.rgb = mix(wc, vec3(0.92, 0.95, 0.95) * mix(1.0, 0.3, uNight), foam);
diffuseColor.a = mix(0.55, 0.97, smoothstep(0.2, 7.0, d));
diffuseColor.a = max(diffuseColor.a, foam);
`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  vec2 q = vWPos.xz;
  float t = uTime;
  float e = 0.15;
  float h0 = vnoise(q * 0.6 + vec2(t * 0.35, t * 0.2)) + 0.5 * vnoise(q * 1.7 - vec2(t * 0.5, -t * 0.3));
  float hx = vnoise((q + vec2(e, 0.0)) * 0.6 + vec2(t * 0.35, t * 0.2)) + 0.5 * vnoise((q + vec2(e, 0.0)) * 1.7 - vec2(t * 0.5, -t * 0.3));
  float hz = vnoise((q + vec2(0.0, e)) * 0.6 + vec2(t * 0.35, t * 0.2)) + 0.5 * vnoise((q + vec2(0.0, e)) * 1.7 - vec2(t * 0.5, -t * 0.3));
  float fade = 1.0 - smoothstep(60.0, 600.0, length(vWPos - cameraPosition));
  vec3 rn = normalize(vec3(-(hx - h0) / e * 0.12 * fade, 1.0, -(hz - h0) / e * 0.12 * fade));
  vec3 rv = normalize((viewMatrix * vec4(rn, 0.0)).xyz);
  normal = normalize(normal + (rv - (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.8, foam);`);
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ocean';
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.renderOrder = 1;

  return {
    mesh,
    update(t: number, night: number) {
      uniforms.uTime.value = t;
      uniforms.uWaveScale.value = waterState.scale;
      uniforms.uNight.value = night;
    },
  };
}
