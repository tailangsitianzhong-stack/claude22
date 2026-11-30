import * as THREE from 'three';

/**
 * マグマの質感。
 * - 黒〜赤黒い冷えた岩の殻（ひび割れたプレート）と、その割れ目から覗く白熱した溶岩
 * - 割れ目のパターンはゆっくり流れ、明るい部分は脈打つ
 * - 頂点を泡立つように揺らして、固体ではなく「どろどろした塊」に見せる
 * - heat を下げると冷えて黒い岩になる（腕のマグマが固まって崩れる演出に使う）
 * 発光（emissive）が強いので、ブルームで光がにじむ。
 */

// 3D シンプレックスノイズ（Ian McEwan / Ashima Arts, MIT License）
export const NOISE_GLSL = /* glsl */ `
vec3 mm_mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mm_mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mm_perm(vec4 x){ return mm_mod289(((x * 34.0) + 1.0) * x); }
vec4 mm_taylor(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mm_mod289(i);
  vec4 p = mm_perm(mm_perm(mm_perm(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = mm_taylor(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
float fbm3(vec3 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * snoise(p); p *= 2.03; a *= 0.5; }
  return s;
}
vec3 mm_hash3(vec3 p){
  p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
  return fract(sin(p) * 43758.5453123);
}
// セル（ボロノイ）: x = 最近点までの距離, y = 2 番目, z = セル ID
vec3 voronoi3(vec3 x, float t){
  vec3 p = floor(x), f = fract(x);
  float d1 = 8.0, d2 = 8.0, id = 0.0;
  for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec3 b = vec3(float(i), float(j), float(k));
    vec3 h = mm_hash3(p + b);
    vec3 r = b + 0.5 + 0.38 * sin(t + 6.2831 * h) - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = h.x; } else if (d < d2) { d2 = d; }
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
`;

export interface MagmaUniforms {
  uTime: { value: number };
  uHeat: { value: number };
  uScale: { value: number };
  uFlow: { value: number };
  uDisp: { value: number };
  uGlow: { value: number };
}

export function makeMagmaUniforms(o: Partial<{ heat: number; scale: number; flow: number; disp: number; glow: number }> = {}): MagmaUniforms {
  return {
    uTime: { value: 0 },
    uHeat: { value: o.heat ?? 1 },
    uScale: { value: o.scale ?? 2.2 },
    uFlow: { value: o.flow ?? 0.35 },
    uDisp: { value: o.disp ?? 0.05 },
    uGlow: { value: o.glow ?? 5.5 },
  };
}

/** マグマのマテリアル。uniforms を共有すれば同じ塊の部品の見た目がそろう */
export function makeMagmaMaterial(u: MagmaUniforms, opts: { worldSpace?: boolean } = {}) {
  const m = new THREE.MeshStandardMaterial({ color: 0x1a0d08, roughness: 0.85, metalness: 0, emissive: 0x000000 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime; uniform float uScale; uniform float uDisp; uniform float uFlow;
varying vec3 vMag;
${NOISE_GLSL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec3 base = ${opts.worldSpace ? '(modelMatrix * vec4(position, 1.0)).xyz' : 'position'} * uScale;
  float bub = snoise(base * 0.9 + vec3(0.0, -uTime * 0.9, uTime * 0.4));
  float bub2 = snoise(base * 2.3 + vec3(uTime * 1.3, 0.0, 0.0));
  transformed += normal * (bub * 0.7 + bub2 * 0.3) * uDisp;
  vMag = base;
}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime; uniform float uHeat; uniform float uFlow; uniform float uGlow;
varying vec3 vMag;
${NOISE_GLSL}
vec3 lavaRamp(float t){
  // 暗い赤 → 赤 → 橙 → 黄 → 白に近い黄
  vec3 c = mix(vec3(0.35, 0.02, 0.0), vec3(1.0, 0.12, 0.0), smoothstep(0.0, 0.35, t));
  c = mix(c, vec3(1.0, 0.45, 0.02), smoothstep(0.3, 0.65, t));
  c = mix(c, vec3(1.0, 0.72, 0.25), smoothstep(0.62, 0.95, t));
  return c;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
vec3 mp = vMag + vec3(0.0, -uTime * uFlow, uTime * uFlow * 0.4);
vec3 vor = voronoi3(mp * 1.15, uTime * 0.7);
float edge = vor.y - vor.x;
// 殻の割れ目（セルの境界）
// 割れ目：芯は白熱、外側へ赤く減衰
float crack = 1.0 - smoothstep(0.015, 0.09, edge);
float crackHalo = 1.0 - smoothstep(0.05, 0.22, edge);
// 殻の下の熱い部分（ゆっくりうねる）
float molten = fbm3(mp * 0.9 + vec3(0.0, uTime * 0.25, 0.0)) * 0.5 + 0.5;
float spots = smoothstep(0.68, 0.92, molten);
// プレートごとに冷え具合を変える
float plate = vor.z;
float pulse = 0.8 + 0.2 * sin(uTime * 5.0 + plate * 30.0);
float heat = clamp(crack * 1.0 + crackHalo * 0.28 + spots * 0.55, 0.0, 1.0);
heat *= uHeat * pulse;
// 冷えた殻の色：黒〜赤黒（プレートごとにむら）、熱が残る所はわずかに赤い
vec3 crust = mix(vec3(0.022, 0.016, 0.014), vec3(0.09, 0.035, 0.02), molten * 0.7 + plate * 0.3);
crust *= 0.75 + 0.5 * fract(plate * 7.13);
diffuseColor.rgb = mix(crust, vec3(0.45, 0.07, 0.01), clamp(heat * 0.8 + crackHalo * 0.2 * uHeat, 0.0, 1.0));
float mHeat = heat;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(0.92, 0.35, mHeat);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance = lavaRamp(mHeat) * pow(mHeat, 1.4) * uGlow;`);
  };
  // onBeforeCompile の中身が違うものを別プログラムとして扱わせる
  m.customProgramCacheKey = () => `magma-${opts.worldSpace ? 'w' : 'o'}`;
  return m;
}

/** 目・歯・口の中など、とにかく白熱して光る部分 */
export function makeHotMaterial(color = 0xffd27a, intensity = 7) {
  return new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: intensity, roughness: 1 });
}
