import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Batcher } from '../core/batcher';
import { RNG } from '../core/noise';
import { terrainHeight } from './terrain';
import { cBox, cCircle, cRamp, cRoof } from './colliders';

/** 街の小物：樽・木箱・袋・荷車・街灯・屋台・井戸・洗濯物など */

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export function barrel(b: Batcher, x: number, y: number, z: number, s = 1, lying = false) {
  const g = b.cached('barrel', () =>
    new THREE.LatheGeometry([[0, 0], [0.3, 0], [0.36, 0.2], [0.4, 0.45], [0.36, 0.7], [0.3, 0.9], [0, 0.9]].map(([r, h]) => new THREE.Vector2(r, h)), 12));
  const o = lying ? { rz: Math.PI / 2, sx: s, sy: s, sz: s } : { sx: s, sy: s, sz: s };
  b.geom('wood', g, x + (lying ? 0.45 * s : 0), y + (lying ? 0.4 * s : 0), z, o);
  if (!lying) {
    for (const h of [0.15, 0.75]) b.cylinder('iron', x, y + h * s, z, 0.355 * s, 0.355 * s, 0.05 * s, 12);
    cCircle(x, y, z, 0.38 * s, 0.9 * s);
  } else {
    cBox(x + 0.45 * s, y, z, 0.9 * s, 0.8 * s, 0.8 * s);
  }
}

export function crate(b: Batcher, x: number, y: number, z: number, s: number, ry = 0) {
  b.box('wood', x, y + s / 2, z, s, s, s, { ry });
  cBox(x, y, z, s, s, s, ry);
  b.push(x, y, z, ry);
  for (const sy of [0.04, s - 0.04]) {
    b.box('woodDark', 0, sy, s / 2 + 0.005, s + 0.02, 0.08, 0.02);
    b.box('woodDark', 0, sy, -s / 2 - 0.005, s + 0.02, 0.08, 0.02);
  }
  b.box('woodDark', 0, s / 2, s / 2 + 0.01, 0.08, s * 1.3, 0.02, { rz: 0.78 });
  b.pop();
}

export function sack(b: Batcher, x: number, y: number, z: number, ry: number) {
  const g = b.cached('sack', () => {
    const s = new THREE.SphereGeometry(0.35, 10, 8);
    s.scale(1, 0.7, 1.3);
    return s;
  });
  b.geom('canvas', g, x, y + 0.22, z, { ry, color: 0xd8c8a0 });
}

export function cart(b: Batcher, x: number, y: number, z: number, ry: number) {
  b.push(x, y, z, ry);
  cBox(0, 0, 0.1, 1.95, 1.5, 3.0);
  b.box('wood', 0, 0.95, 0, 1.6, 0.12, 2.8);
  b.box('wood', 0.75, 1.25, 0, 0.08, 0.5, 2.8);
  b.box('wood', -0.75, 1.25, 0, 0.08, 0.5, 2.8);
  b.box('wood', 0, 1.25, -1.36, 1.6, 0.5, 0.08);
  for (const sx of [-1, 1]) {
    b.cylinder('woodDark', sx * 0.92, 0.65, 0.2, 0.65, 0.65, 0.1, 14, { rz: Math.PI / 2 });
    b.cylinder('iron', sx * 0.92, 0.65, 0.2, 0.67, 0.67, 0.06, 14, { rz: Math.PI / 2, open: true });
  }
  b.box('woodDark', 0, 0.65, 0.2, 1.9, 0.08, 0.08);
  b.box('woodDark', -0.35, 0.85, 2.4, 0.07, 0.07, 2.2, { rx: 0.25 });
  b.box('woodDark', 0.35, 0.85, 2.4, 0.07, 0.07, 2.2, { rx: 0.25 });
  barrel(b, 0.35, 1.0, -0.6, 0.8);
  sack(b, -0.3, 1.0, 0.5, 0.3);
  b.pop();
}

/** 街灯。灯りの位置を返す */
export function lampPost(b: Batcher, x: number, z: number, y?: number): THREE.Vector3 {
  const g = y ?? terrainHeight(x, z);
  b.cylinder('ashlar', x, g + 0.25, z, 0.28, 0.34, 0.5, 8);
  cCircle(x, g, z, 0.34, 0.36); // 台座は段差として上がれる高さ
  cCircle(x, g + 0.5, z, 0.12, 3.1);
  cBox(x, g + 3.5, z, 0.55, 0.85, 0.55);
  b.cylinder('iron', x, g + 2.0, z, 0.06, 0.09, 3.2, 8);
  b.box('iron', x, g + 3.55, z, 0.5, 0.06, 0.5);
  b.box('lamp', x, g + 3.85, z, 0.38, 0.55, 0.38);
  for (const [dx, dz] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) b.box('iron', x + dx, g + 3.85, z + dz, 0.04, 0.58, 0.04);
  b.cylinder('iron', x, g + 4.25, z, 0.04, 0.34, 0.25, 4, { ry: Math.PI / 4 });
  b.geom('iron', b.cached('lball', () => new THREE.SphereGeometry(0.06, 6, 4)), x, g + 4.42, z, {});
  return new THREE.Vector3(x, g + 3.85, z);
}

export function bench(b: Batcher, x: number, z: number, ry: number) {
  const g = terrainHeight(x, z);
  b.push(x, g, z, ry);
  b.box('wood', 0, 0.45, 0, 1.8, 0.07, 0.45);
  cBox(0, 0, 0, 1.85, 0.49, 0.5);
  cBox(0, 0.49, -0.2, 1.85, 0.48, 0.1);
  b.box('wood', 0, 0.75, -0.2, 1.8, 0.35, 0.05, { rx: -0.15 });
  for (const sx of [-0.75, 0.75]) b.box('iron', sx, 0.22, 0, 0.06, 0.45, 0.4);
  b.pop();
}

/** 市場の屋台 */
export function marketStall(b: Batcher, x: number, z: number, ry: number, rng: RNG) {
  const g = terrainHeight(x, z);
  const col = rng.pick([0xb83a32, 0x2f5f8a, 0x3f7a4a, 0xc48a2a, 0x8a3a6a, 0xe8e0d0]);
  b.push(x, g, z, ry);
  for (const [px, pz] of [[-1.4, -1], [1.4, -1], [-1.4, 1], [1.4, 1]]) b.box('woodDark', px, 1.2, pz, 0.1, 2.4 + (pz < 0 ? 0.4 : 0), 0.1);
  // 当たり判定：台・柱・日よけ
  cBox(0, 0, 0.3, 2.9, 0.9, 1.4);
  for (const [px, pz] of [[-1.4, -1], [1.4, -1], [-1.4, 1], [1.4, 1]]) cCircle(px, 0, pz, 0.09, 2.4);
  cRamp(0, 0.1, 3.2, 2.6, 2.8, 2.4, 0, 0.12);
  cBox(0.9, 0, -0.6, 0.7, 0.62, 0.7);
  b.box('wood', 0, 0.85, 0.3, 2.9, 0.08, 1.4);
  b.box('woodDark', 0, 0.45, 0.3, 2.8, 0.8, 1.3);
  b.quad('cloth', V(-1.6, 2.4, 1.4), V(1.6, 2.4, 1.4), V(1.6, 2.8, -1.2), V(-1.6, 2.8, -1.2), col, [[0, 0], [3, 0], [3, 1], [0, 1]]);
  b.quad('cloth', V(-1.6, 2.1, 1.4), V(1.6, 2.1, 1.4), V(1.6, 2.4, 1.4), V(-1.6, 2.4, 1.4), col, [[0, 0], [3, 0], [3, 1], [0, 1]]);
  // 品物
  const goods = rng.pick(['fruit', 'fish', 'cloth', 'pots', 'bread'] as const);
  const gc = goods === 'fruit' ? [0xd84a2a, 0xe8a030, 0x7aa83a, 0xc8302a] : goods === 'fish' ? [0x9aa8b0, 0x8090a0, 0xb0b8c0]
    : goods === 'cloth' ? [0x8a2a3a, 0x2a4a8a, 0xe8d8b0, 0x3a7a5a] : goods === 'pots' ? [0xb06a40, 0x9a5a38, 0xc8b8a0] : [0xc89a5a, 0xb07a3a, 0xe0c080];
  for (let i = 0; i < 14; i++) {
    const px = rng.range(-1.2, 1.2), pz = rng.range(-0.2, 0.9);
    if (goods === 'cloth') b.box('plain', px, 0.95, pz, 0.5, 0.12, 0.4, { color: rng.pick(gc), ry: rng.range(-0.3, 0.3) });
    else if (goods === 'pots') b.cylinder('plain', px, 1.05, pz, 0.12, 0.16, 0.3, 8, { color: rng.pick(gc) });
    else if (goods === 'fish') b.box('plain', px, 0.92, pz, 0.35, 0.06, 0.1, { color: rng.pick(gc), ry: rng.range(0, 3) });
    else b.geom('plain', b.cached('fruit', () => new THREE.SphereGeometry(0.09, 6, 4)), px, 0.97, pz, { color: rng.pick(gc), sx: goods === 'bread' ? 2 : 1 });
  }
  crate(b, 1.0, 0, -0.6, 0.6, 0.2);
  if (rng.chance(0.5)) barrel(b, -1.0, 0, -0.6, 0.8);
  b.pop();
}

export function well(b: Batcher, x: number, z: number) {
  const g = terrainHeight(x, z);
  b.cylinder('rubble', x, g + 0.45, z, 0.95, 1.0, 0.9, 12, { open: false });
  cCircle(x, g - 0.5, z, 1.0, 1.4);
  for (const sx of [-0.85, 0.85]) cBox(x + sx, g, z, 0.14, 2.35, 0.14);
  cRoof('gable', x, z, 2.4, 1.8, g + 2.2, g + 2.8);
  b.cylinder('pool', x, g + 0.85, z, 0.75, 0.75, 0.03, 12);
  for (const sx of [-0.85, 0.85]) b.box('woodDark', x + sx, g + 1.4, z, 0.12, 2.0, 0.12);
  b.box('woodDark', x, g + 2.3, z, 1.9, 0.12, 0.12);
  b.cylinder('woodDark', x, g + 1.9, z, 0.15, 0.15, 1.6, 8, { rz: Math.PI / 2 });
  b.quad('roofTile', V(x - 1.2, g + 2.2, z + 0.9), V(x + 1.2, g + 2.2, z + 0.9), V(x + 1.2, g + 2.8, z), V(x - 1.2, g + 2.8, z));
  b.quad('roofTile', V(x + 1.2, g + 2.2, z - 0.9), V(x - 1.2, g + 2.2, z - 0.9), V(x - 1.2, g + 2.8, z), V(x + 1.2, g + 2.8, z));
  b.box('rope', x, g + 1.4, z, 0.03, 1.0, 0.03);
  b.cylinder('wood', x, g + 0.95, z, 0.16, 0.13, 0.25, 8);
}

export function woodpile(b: Batcher, x: number, z: number, rng: RNG) {
  const g = terrainHeight(x, z);
  const ry = rng.range(0, Math.PI);
  b.push(x, g, z, ry);
  cBox(-0.1, 0, 0, 2.0, 1.1, 1.4);
  for (let l = 0; l < 4; l++) for (let i = 0; i < 6 - l; i++) {
    b.cylinder('woodDark', -0.9 + i * 0.32 + l * 0.16, 0.15 + l * 0.27, 0, 0.14, 0.14, 1.4, 6, { rx: Math.PI / 2, color: 0xc0a080 });
  }
  b.pop();
}

/** 洗濯物（2 本の柱の間のロープ）*/
export function laundry(b: Batcher, x: number, z: number, rng: RNG) {
  const g = terrainHeight(x, z);
  const ry = rng.range(0, Math.PI);
  const len = rng.range(3.5, 5);
  b.push(x, g, z, ry);
  for (const s of [-1, 1]) {
    b.box('woodDark', s * len / 2, 1.2, 0, 0.1, 2.4, 0.1);
    cCircle(s * len / 2, 0, 0, 0.08, 2.4);
  }
  b.box('rope', 0, 2.25, 0, len, 0.025, 0.025);
  const cols = [0xf2efe6, 0xe0d8c8, 0x7a9ac8, 0xc85a4a, 0xe8d090, 0x9ab89a, 0xf0f0f0];
  let t = -len / 2 + 0.3;
  while (t < len / 2 - 0.5) {
    const w = rng.range(0.4, 0.9), h = rng.range(0.5, 1.0);
    b.quad('canvas', V(t, 2.25 - h, 0), V(t + w, 2.25 - h, 0), V(t + w, 2.25, 0), V(t, 2.25, 0), rng.pick(cols));
    t += w + rng.range(0.1, 0.3);
  }
  b.pop();
}

export function garden(b: Batcher, x: number, z: number, rng: RNG) {
  const g = terrainHeight(x, z);
  const ry = rng.range(0, Math.PI);
  b.push(x, g, z, ry);
  for (let r = 0; r < 4; r++) {
    b.box('dirt', 0, 0.06, -1.5 + r, 3.6, 0.12, 0.6, { color: 0x6a5032 });
    for (let k = 0; k < 6; k++) {
      b.geom('foliage', b.cached('veg', () => new THREE.IcosahedronGeometry(0.22, 0)), -1.5 + k * 0.6, 0.25, -1.5 + r, { color: rng.pick([0x4a7a2a, 0x5a8a3a, 0x3a6a2a, 0x7a8a3a]) });
    }
  }
  b.pop();
}

/** 岩（磯・崖下）*/
export function rock(b: Batcher, x: number, y: number, z: number, s: number, rng: RNG) {
  const g = b.cached(`rock${rng.int(0, 3)}`, () => {
    // 頂点を共有させてから歪ませる（面ごとに別々に歪ませると、面の間にすき間ができて穴が見える）
    const base = new THREE.DodecahedronGeometry(1, 1);
    base.deleteAttribute('normal');
    base.deleteAttribute('uv');
    const geo = mergeVertices(base);
    const p = geo.getAttribute('position');
    const seed = rng.int(0, 999);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const k = 0.75 + (Math.abs(Math.sin(x * 12.99 + y * 78.23 + z * 37.71 + seed) * 43758.5453) % 1) * 0.45;
      p.setXYZ(i, x * k, y * k * 0.75, z * k);
    }
    geo.computeVertexNormals();
    return geo;
  });
  b.geom('rubble', g, x, y, z, { sx: s, sy: s, sz: s, ry: rng.range(0, 6), rx: rng.range(-0.3, 0.3), color: 0xb0a898 });
  cCircle(x, y - s * 0.8, z, s * 0.82, s * 1.45);
}

/** 田舎の石垣（地形に沿う）*/
export function stoneWall(b: Batcher, pts: [number, number][], h = 1.1, skip?: (x: number, z: number) => boolean) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(len / 3);
    const ry = Math.atan2(bx - ax, bz - az);
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      if (skip?.(x, z)) continue;
      const g = terrainHeight(x, z);
      b.box('rubble', x, g + h / 2 - 0.2, z, 0.8, h + 0.4, len / n + 0.05, { ry });
      cBox(x, g - 0.6, z, 0.8, h + 0.6, len / n + 0.05, ry);
    }
  }
}

/** 木の柵 */
export function fence(b: Batcher, pts: [number, number][], skip?: (x: number, z: number) => boolean) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(len / 2.2);
    const ry = Math.atan2(bx - ax, bz - az);
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      if (skip?.(x, z)) continue;
      b.box('woodDark', x, terrainHeight(x, z) + 0.6, z, 0.12, 1.2, 0.12);
    }
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      if (skip?.(x, z)) continue;
      const g = terrainHeight(x, z);
      b.box('wood', x, g + 0.95, z, 0.05, 0.1, len / n, { ry });
      cBox(x, g - 0.3, z, 0.1, 1.35, len / n, ry);
      b.box('wood', x, g + 0.5, z, 0.05, 0.1, len / n, { ry });
    }
  }
}
