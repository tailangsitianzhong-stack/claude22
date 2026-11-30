import * as THREE from 'three';
import { Simplex2, clamp, lerp, smoothstep } from '../core/noise';
import { FORT, HARBOR, HEADLAND, ISLET, QUAY_Y, TOWN, WINDMILL, CHURCH, PLAZA } from './layout';
import { terrainDetail } from '../core/textures';

const S = new Simplex2(2026);

/** 楕円の内側距離（m, 正 = 内側）と正規化半径 */
function ellipse(x: number, z: number, cx: number, cz: number, a: number, b: number) {
  const dx = (x - cx) / a, dz = (z - cz) / b;
  const r = Math.sqrt(dx * dx + dz * dz);
  return { r, s: (1 - r) * Math.min(a, b) };
}

function naturalCoast(x: number): number {
  return 64 + 14 * Math.sin(x * 0.013 + 1.0) + 7 * S.noise(x * 0.012, 3.3);
}

/** 海岸線までの符号付き距離（m）。正 = 陸側 */
export function coastDistance(x: number, z: number): number {
  const wE = smoothstep(HARBOR.x1, HARBOR.x1 + 30, x);
  const wW = 1 - smoothstep(HARBOR.x0 - 30, HARBOR.x0, x);
  const w = clamp(wE + wW, 0, 1);
  const zs = lerp(HARBOR.zQuay, naturalCoast(x), w);
  let s = zs - z;
  s = Math.max(s, ellipse(x, z, FORT.x, FORT.z, FORT.a, FORT.b).s);
  s = Math.max(s, ellipse(x, z, HEADLAND.x, HEADLAND.z, HEADLAND.a, HEADLAND.b).s);
  s = Math.max(s, ellipse(x, z, ISLET.x, ISLET.z, ISLET.a, ISLET.b).s);
  return s;
}

export function inHarborBasin(x: number, z: number): boolean {
  return x > HARBOR.x0 - 20 && x < HARBOR.x1 + 10 && z > HARBOR.zQuay && z < 205;
}

export function townMask(x: number, z: number): number {
  const m = 14;
  return smoothstep(TOWN.x0 - m, TOWN.x0 + 4, x) * (1 - smoothstep(TOWN.x1 - 4, TOWN.x1 + m, x)) *
    smoothstep(TOWN.z0 - m, TOWN.z0 + 4, z);
}

/** 街の造成面の高さ（ゆるやかに北へ上る） */
function townSurface(x: number, z: number): number {
  let h = QUAY_Y + Math.max(0, HARBOR.zQuay - 20 - z) * 0.056;
  h += S.noise(x * 0.008, z * 0.008) * 0.6;
  // 広場は平らに
  const px = Math.abs(x - PLAZA.cx) - PLAZA.w / 2, pz = Math.abs(z - PLAZA.cz) - PLAZA.d / 2;
  const plazaW = 1 - smoothstep(0, 18, Math.max(px, pz));
  const plazaH = QUAY_Y + (HARBOR.zQuay - 20 - PLAZA.cz) * 0.056;
  h = lerp(h, plazaH, plazaW);
  // 大聖堂は一段高い基壇の上
  const cx = Math.abs(x - CHURCH.x) - 16, cz = Math.abs(z - CHURCH.z) - 26;
  const chW = 1 - smoothstep(0, 10, Math.max(cx, cz));
  h = lerp(h, plazaH + 1.2, chW);
  return h;
}

/** 自然の起伏（街の外） */
function elevation(x: number, z: number): number {
  let e = QUAY_Y + Math.max(0, HARBOR.zQuay - 20 - z) * 0.056;
  e += S.fbm(x * 0.006, z * 0.006, 4) * 3;
  // 北の丘陵
  const north = smoothstep(-120, -320, z);
  e += north * (26 + 22 * S.fbm(x * 0.0035 + 10, z * 0.0035, 5));
  // 遠景の山並み
  e += smoothstep(-450, -1100, z) * (90 + 70 * S.fbm(x * 0.002, z * 0.002, 4));
  // 東西の陸地も少しずつ高く
  e += smoothstep(150, 600, Math.abs(x)) * 18 * (0.6 + 0.4 * S.noise(x * 0.004, z * 0.004));
  // 風車の丘
  const dw = Math.hypot(x - WINDMILL.x, z - WINDMILL.z);
  e += 12 * Math.exp(-(dw * dw) / (2 * 55 * 55));
  // 灯台の岬の台地
  const hd = ellipse(x, z, HEADLAND.x, HEADLAND.z, HEADLAND.a, HEADLAND.b);
  e = Math.max(e, HEADLAND.y * smoothstep(1.35, 0.8, hd.r) + S.fbm(x * 0.02, z * 0.02, 3) * 2.5);
  // 小島
  const il = ellipse(x, z, ISLET.x, ISLET.z, ISLET.a, ISLET.b);
  e = Math.max(e, ISLET.y * smoothstep(1.1, 0.5, il.r) + S.noise(x * 0.05, z * 0.05) * 1.5);
  // 要塞の台地：外周（堀・斜堤）は低く、中庭だけ高い。稜堡の内側は城壁側で埋める
  const fd = ellipse(x, z, FORT.x, FORT.z, FORT.a, FORT.b);
  e = lerp(e, FORT.y - 6.5, smoothstep(1.25, 0.85, fd.r));
  e = lerp(e, FORT.y, smoothstep(0.46, 0.36, fd.r));
  return e;
}

/** 崖になりやすさ 0..1 */
export function cliffiness(x: number, z: number): number {
  const hd = ellipse(x, z, HEADLAND.x, HEADLAND.z, HEADLAND.a, HEADLAND.b).r;
  const fd = ellipse(x, z, FORT.x, FORT.z, FORT.a, FORT.b).r;
  const il = ellipse(x, z, ISLET.x, ISLET.z, ISLET.a, ISLET.b).r;
  return Math.max(smoothstep(1.5, 0.95, hd), smoothstep(1.4, 0.95, fd) * 0.85, smoothstep(1.4, 0.9, il) * 0.6);
}

/** 地形の高さ（ゲームロジックからも使う） */
export function terrainHeight(x: number, z: number): number {
  const s = coastDistance(x, z);
  const harbor = x > HARBOR.x0 && x < HARBOR.x1 && z > HARBOR.zQuay - 40 && z < HARBOR.zQuay + 160;
  const cliff = cliffiness(x, z);
  if (s >= 0) {
    const tm = townMask(x, z);
    const e = lerp(elevation(x, z), townSurface(x, z), tm);
    let slope = lerp(0.065, 2.4, cliff);
    if (harbor) slope = 30; // 岸壁は垂直
    // 浜辺にわずかな砂丘
    const beach = e - s * slope > 0 ? S.noise(x * 0.05, z * 0.05) * 0.25 : 0;
    return Math.min(e, s * slope + beach);
  }
  // 海底
  const d = -s;
  let depth = Math.min(28, 0.6 + d * lerp(0.06, 0.35, cliff));
  if (inHarborBasin(x, z)) depth = Math.max(depth, Math.min(7.5, 1 + d * 3));
  depth += S.noise(x * 0.03, z * 0.03) * 0.8;
  return -depth;
}

/** 斜面の傾き（0 = 平坦） */
export function terrainSlope(x: number, z: number): number {
  const e = 1.0;
  const hx = terrainHeight(x + e, z) - terrainHeight(x - e, z);
  const hz = terrainHeight(x, z + e) - terrainHeight(x, z - e);
  return Math.hypot(hx, hz) / (2 * e);
}

/** 中心ほど細かい非一様グリッド（遠くまで届く地形・海面用） */
export function warpedGrid(segments: number, extent: number, cx: number, cz: number, lin = 0.14): THREE.BufferGeometry {
  const n = segments + 1;
  const pos = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const warp = (u: number) => Math.sign(u) * extent * (lin * Math.abs(u) + (1 - lin) * Math.abs(u) ** 3);
  for (let j = 0; j < n; j++) {
    const zv = warp((j / segments) * 2 - 1) + cz;
    for (let i = 0; i < n; i++) {
      const xv = warp((i / segments) * 2 - 1) + cx;
      const k = j * n + i;
      pos[k * 3] = xv; pos[k * 3 + 1] = 0; pos[k * 3 + 2] = zv;
      uv[k * 2] = xv; uv[k * 2 + 1] = zv;
    }
  }
  const idx = new Uint32Array(segments * segments * 6);
  let p = 0;
  for (let j = 0; j < segments; j++) for (let i = 0; i < segments; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    idx[p++] = a; idx[p++] = c; idx[p++] = b;
    idx[p++] = b; idx[p++] = c; idx[p++] = d;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

const C = {
  sand: new THREE.Color(0xd8c49a),
  wetSand: new THREE.Color(0xa89270),
  seabed: new THREE.Color(0x8a7d62),
  deep: new THREE.Color(0x4a4a40),
  grass: new THREE.Color(0x5d7a35),
  lush: new THREE.Color(0x46652a),
  dry: new THREE.Color(0xa59a58),
  dirt: new THREE.Color(0x7a6448),
  rock: new THREE.Color(0x8a8378),
  darkRock: new THREE.Color(0x5e5a54),
  field: new THREE.Color(0xc9a85a),
  plowed: new THREE.Color(0x6e5232),
};

export function fieldPattern(x: number, z: number): number {
  // 丘陵の段々畑（区画ごとに色が変わる）
  if (z > -150 || z < -420) return -1;
  if (Math.abs(x) < 60 && z > -320) return -1;
  const fx = Math.floor((x + z * 0.3) / 46);
  const fz = Math.floor((z - x * 0.2) / 34);
  const h = Math.abs(Math.sin(fx * 12.9898 + fz * 78.233) * 43758.5453) % 1;
  return h;
}

export function createTerrain(): { mesh: THREE.Mesh; heightTex: THREE.DataTexture; heightBounds: THREE.Vector4 } {
  const g = warpedGrid(520, 2600, 0, -40, 0.18);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const n = pos.count;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, terrainHeight(x, z));
  }
  g.computeVertexNormals();
  const nrm = g.getAttribute('normal');
  const col = new Float32Array(n * 3);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ny = nrm.getY(i);
    const s = coastDistance(x, z);
    const n1 = S.noise(x * 0.02, z * 0.02) * 0.5 + 0.5;
    const n2 = S.noise(x * 0.07 + 40, z * 0.07) * 0.5 + 0.5;
    if (y < -0.4) {
      c.copy(C.seabed).lerp(C.deep, clamp(-y / 18, 0, 1));
    } else if (y < 0.5 && s < 14) {
      c.copy(C.wetSand);
    } else {
      // 草地（乾いた夏草と緑のまだら）
      c.copy(C.grass).lerp(C.dry, clamp(n1 * 0.9 + (y - 10) * 0.012, 0, 1));
      c.lerp(C.lush, clamp((n2 - 0.6) * 2, 0, 0.6));
      // 段々畑
      const f = fieldPattern(x, z);
      if (f >= 0 && ny > 0.94) {
        const fc = f < 0.4 ? C.field : f < 0.6 ? C.plowed : f < 0.8 ? C.lush : C.dry;
        c.lerp(fc, 0.75);
      }
      // 砂浜
      const beachT = 1 - smoothstep(10, 40, s);
      const tm = townMask(x, z);
      if (cliffiness(x, z) < 0.5) c.lerp(C.sand, beachT * (1 - tm) * (y < 4 ? 1 : 0.3));
      // 町の中の地面（踏み固めた土）
      c.lerp(C.dirt, tm * 0.8 * (0.6 + n2 * 0.4));
      // 斜面は岩肌
      const rockT = smoothstep(0.82, 0.62, ny);
      c.lerp(n1 > 0.5 ? C.rock : C.darkRock, rockT);
    }
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const detail = terrainDetail();
  // ワールド座標の UV を 8m タイルへ
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < n; i++) uv.setXY(i, uv.getX(i) / 8, uv.getY(i) / 8);

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: detail.map,
    bumpMap: detail.bump,
    bumpScale: 1.2,
    roughness: 0.95,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = true;

  // 海面シェーダー用の高さマップ（波打ち際の泡・水深の色）
  const R = 512;
  const bounds = new THREE.Vector4(-520, -120, 1040, 640); // x0, z0, w, h
  const data = new Uint8Array(R * R * 4);
  for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
    const x = bounds.x + (i / (R - 1)) * bounds.z;
    const z = bounds.y + (j / (R - 1)) * bounds.w;
    const h = terrainHeight(x, z);
    const v = clamp((h + 12) / 24, 0, 1) * 255;
    const k = (j * R + i) * 4;
    data[k] = v; data[k + 1] = v; data[k + 2] = v; data[k + 3] = 255;
  }
  const heightTex = new THREE.DataTexture(data, R, R, THREE.RGBAFormat);
  heightTex.magFilter = THREE.LinearFilter;
  heightTex.minFilter = THREE.LinearFilter;
  heightTex.needsUpdate = true;

  return { mesh, heightTex, heightBounds: bounds };
}
