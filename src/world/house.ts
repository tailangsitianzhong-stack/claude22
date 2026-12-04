import * as THREE from 'three';
import type { Batcher } from '../core/batcher';
import { RNG } from '../core/noise';
import { terrainHeight } from './terrain';
import type { CollisionWorld } from '../game/collision';
import { cBox, cRamp, cRoof, cTag } from './colliders';

/**
 * 18 世紀の町家ジェネレーター。
 * 漆喰・レンガ・切石・木骨造の 4 様式 × 切妻・妻入り・寄棟・マンサード屋根。
 * 窓枠の石材、よろい戸、バルコニーの鉄柵、店の日よけと吊り看板、煙突まで部品単位で組み立てる。
 */

export type WallStyle = 'plaster' | 'brick' | 'stone' | 'timber' | 'wood';
export type RoofType = 'gable' | 'gableFront' | 'hip' | 'mansard' | 'shed';

export interface HousePlan {
  id: number;
  kind: 'house' | 'warehouse' | 'grand' | 'hut' | 'shed';
  x: number; z: number; ry: number;
  w: number; d: number; floors: number;
  style: WallStyle;
  roof: RoofType;
  roofMat: 'roofTile' | 'slate';
  shop: boolean;
  detached: boolean;
  seed: number;
}

export interface BuildingRecord {
  id: number;
  kind: string;
  center: THREE.Vector3;
  ry: number;
  size: THREE.Vector3; // w, h, d
  floors: number;
  style?: string;
  roof?: string;
  /** 地面（基礎の下端）と最上部の高さ */
  y0: number;
  y1: number;
  /** 将来の破壊システム用：階×列のチャンク数 */
  chunks: { cols: number; floors: number };
}

export interface CityContext {
  b: Batcher;
  col: CollisionWorld;
  records: BuildingRecord[];
  chimneys: THREE.Vector3[];
  wallLamps: THREE.Vector3[];
  laundry: [THREE.Vector3, THREE.Vector3][];
}

export const PLASTER_COLORS = [
  0xf1e6cf, 0xe9d3a8, 0xe5c18a, 0xd9a877, 0xeed8c4, 0xe7c3b4, 0xd8b7a2,
  0xf3efe6, 0xdfe1d6, 0xc9d3cf, 0xbcc9cf, 0xe8dfb0, 0xd7c8a0, 0xc99a7a,
];
const SHUTTER_COLORS = [0x3f5f3c, 0x2f4f5c, 0x5a7a8a, 0x6d3a2a, 0x8a8a7a, 0x2e3e2a, 0x4a6b4f, 0x7d5a3a];
const DOOR_COLORS = [0x5a3a24, 0x3a2a1c, 0x2f4a3a, 0x6a2a22, 0x2a3a50, 0x705034];
const FASCIA_COLORS = [0x2c4a34, 0x5c2626, 0x23324a, 0x3e2e1e, 0x6a5228];
const AWNING_COLORS = [0xb83a32, 0x2f5f8a, 0x3f7a4a, 0xc48a2a, 0x8a3a6a];

const _p = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** +Z 向きの壁面にガラス（UV 0..1） */
function glassQuad(b: Batcher, key: string, x0: number, x1: number, y0: number, y1: number, z: number) {
  b.quad(key, _p(x0, y0, z), _p(x1, y0, z), _p(x1, y1, z), _p(x0, y1, z), undefined, [[0, 0], [1, 0], [1, 1], [0, 1]]);
}

function texQuad(b: Batcher, key: string, x0: number, x1: number, y0: number, y1: number, z: number, color?: number, u = 1, v = 1) {
  b.quad(key, _p(x0, y0, z), _p(x1, y0, z), _p(x1, y1, z), _p(x0, y1, z), color, [[0, 0], [u, 0], [u, v], [0, v]]);
}

const SKIP_BACK = 32;

interface WinOpts {
  lit: boolean;
  shutters: number | null; // 色 or なし
  shuttersClosed: boolean;
  trimKey: string;
  keystone: boolean;
  flower: boolean;
  rng: RNG;
}

/** 窓 1 つ（+Z 面、z=壁面） */
export function windowUnit(b: Batcher, x: number, ySill: number, ww: number, wh: number, z: number, o: WinOpts) {
  const x0 = x - ww / 2, x1 = x + ww / 2, y1 = ySill + wh;
  glassQuad(b, o.lit ? 'glassLit' : 'glass', x0, x1, ySill, y1, z + 0.012);
  // 石の額縁
  const t = o.trimKey;
  b.box(t, x0 - 0.08, ySill + wh / 2, z + 0.06, 0.16, wh + 0.1, 0.12, { skip: SKIP_BACK });
  b.box(t, x1 + 0.08, ySill + wh / 2, z + 0.06, 0.16, wh + 0.1, 0.12, { skip: SKIP_BACK });
  b.box(t, x, y1 + 0.11, z + 0.07, ww + 0.36, 0.22, 0.14, { skip: SKIP_BACK });
  if (o.keystone) b.box(t, x, y1 + 0.16, z + 0.1, 0.24, 0.34, 0.2, { skip: SKIP_BACK });
  b.box(t, x, ySill - 0.04, z + 0.1, ww + 0.42, 0.09, 0.22, { skip: SKIP_BACK });
  // 窓の中桟（奥行きを感じさせる横木）
  b.box('painted', x, ySill + 0.03, z + 0.03, ww, 0.06, 0.06, { color: 0xe8e4da, skip: SKIP_BACK });
  if (o.shutters !== null) {
    const sw = ww / 2;
    if (o.shuttersClosed) {
      texQuad(b, 'shutter', x0, x, ySill, y1, z + 0.05, o.shutters);
      texQuad(b, 'shutter', x, x1, ySill, y1, z + 0.05, o.shutters);
    } else {
      texQuad(b, 'shutter', x0 - 0.17 - sw, x0 - 0.17, ySill, y1, z + 0.035, o.shutters);
      texQuad(b, 'shutter', x1 + 0.17, x1 + 0.17 + sw, ySill, y1, z + 0.035, o.shutters);
    }
  }
  if (o.flower) {
    b.box('woodDark', x, ySill + 0.08, z + 0.22, ww + 0.05, 0.18, 0.22);
    const cols = [0xc8283a, 0xe86a8a, 0xf2f0e8, 0xd84a2a, 0x8a3aa8];
    for (let i = 0; i < 4; i++) {
      const fx = x - ww / 2 + 0.15 + (i / 3) * (ww - 0.3);
      b.box('foliage', fx, ySill + 0.27, z + 0.22, 0.24, 0.18, 0.2, { color: 0x3a6a2a });
      b.box('plain', fx, ySill + 0.36, z + 0.24, 0.14, 0.1, 0.14, { color: o.rng.pick(cols) });
    }
  }
}

function balcony(b: Batcher, x: number, y: number, width: number, z: number) {
  const depth = 0.75;
  b.box('trim', x, y - 0.08, z + depth / 2, width, 0.16, depth);
  // 持ち送り（コンソール）
  b.box('trim', x - width / 2 + 0.2, y - 0.35, z + 0.25, 0.16, 0.4, 0.45);
  b.box('trim', x + width / 2 - 0.2, y - 0.35, z + 0.25, 0.16, 0.4, 0.45);
  // 鉄の手すり
  const top = y + 1.0;
  b.box('iron', x, top, z + depth - 0.03, width - 0.05, 0.05, 0.05);
  b.box('iron', x - width / 2 + 0.03, top, z + depth / 2, 0.05, 0.05, depth);
  b.box('iron', x + width / 2 - 0.03, top, z + depth / 2, 0.05, 0.05, depth);
  b.box('iron', x, y + 0.12, z + depth - 0.03, width - 0.05, 0.04, 0.04);
  const n = Math.floor(width / 0.13);
  for (let i = 0; i <= n; i++) {
    const bx = x - width / 2 + 0.03 + (i / n) * (width - 0.06);
    b.box('iron', bx, y + 0.5, z + depth - 0.03, 0.025, 1.0, 0.025);
  }
  for (const sx of [-1, 1]) for (let i = 1; i < 5; i++) {
    b.box('iron', x + sx * (width / 2 - 0.03), y + 0.5, z + (i / 5) * depth, 0.025, 1.0, 0.025);
  }
  // 当たり判定：床・手すり（前と左右）
  cBox(x, y - 0.16, z + depth / 2, width, 0.16, depth);
  cBox(x, y, z + depth - 0.03, width, 1.05, 0.08);
  for (const sx of [-1, 1]) cBox(x + sx * (width / 2 - 0.03), y, z + depth / 2, 0.08, 1.05, depth);
}

function door(b: Batcher, x: number, y: number, z: number, w: number, h: number, color: number, trimKey: string, fanlight: boolean, lit: boolean) {
  texQuad(b, 'door', x - w / 2, x + w / 2, y, y + h, z + 0.015, color);
  b.box(trimKey, x - w / 2 - 0.11, y + h / 2 + 0.2, z + 0.07, 0.22, h + 0.4, 0.14, { skip: SKIP_BACK });
  b.box(trimKey, x + w / 2 + 0.11, y + h / 2 + 0.2, z + 0.07, 0.22, h + 0.4, 0.14, { skip: SKIP_BACK });
  let top = y + h;
  if (fanlight) {
    const g = b.cached(`fan:${w}`, () => new THREE.CircleGeometry(w / 2, 14, 0, Math.PI));
    b.geom(lit ? 'glassLit' : 'glass', g, x, top, z + 0.015, { native: true });
    top += w / 2;
  }
  b.box(trimKey, x, top + 0.14, z + 0.09, w + 0.6, 0.28, 0.18, { skip: SKIP_BACK });
  b.box(trimKey, x, top + 0.34, z + 0.16, w + 0.8, 0.12, 0.32, { skip: SKIP_BACK });
}

/** 切妻屋根（棟は X 方向）。yE: 軒の高さ、ph: 屋根の高さ */
function gableRoof(b: Batcher, key: string, wallKey: string, wallColor: THREE.Color | number | undefined,
  w: number, d: number, yE: number, ph: number, ovF = 0.45, ovS = 0.3, closeGables = true) {
  const X = w / 2 + ovS;
  const D = d / 2 + ovF;
  const drop = ovF * (ph / (d / 2));
  const ye = yE - drop, yr = yE + ph;
  b.quad(key, _p(-X, ye, D), _p(X, ye, D), _p(X, yr, 0), _p(-X, yr, 0));
  b.quad(key, _p(X, ye, -D), _p(-X, ye, -D), _p(-X, yr, 0), _p(X, yr, 0));
  // 軒先の鼻隠し
  b.box('woodDark', 0, ye - 0.06, D - 0.04, 2 * X, 0.14, 0.1);
  b.box('woodDark', 0, ye - 0.06, -D + 0.04, 2 * X, 0.14, 0.1);
  // 棟瓦
  b.box(key, 0, yr + 0.05, 0, 2 * X + 0.05, 0.16, 0.34, { color: 0xd0d0d0 });
  cRoof('gable', 0, 0, 2 * X, 2 * D, ye, yr + 0.1);
  if (closeGables) {
    const hw = w / 2, hd = d / 2;
    b.tri(wallKey, _p(hw, yE, hd), _p(hw, yE, -hd), _p(hw, yr - 0.05, 0), wallColor);
    b.tri(wallKey, _p(-hw, yE, -hd), _p(-hw, yE, hd), _p(-hw, yr - 0.05, 0), wallColor);
    // 破風板
    const len = Math.hypot(D, yr - ye);
    const ang = Math.atan2(yr - ye, D);
    for (const sx of [-1, 1]) {
      b.box('woodDark', sx * (X - 0.04), (ye + yr) / 2, D / 2, 0.08, 0.2, len, { rx: ang });
      b.box('woodDark', sx * (X - 0.04), (ye + yr) / 2, -D / 2, 0.08, 0.2, len, { rx: -ang });
    }
  }
  return yr;
}

function hipRoof(b: Batcher, key: string, w: number, d: number, yE: number, ph: number, ov = 0.45) {
  const X = w / 2 + ov, D = d / 2 + ov;
  const drop = ov * (ph / (d / 2));
  const ye = yE - drop, yr = yE + ph;
  const rx = Math.max(0.01, X - D);
  b.quad(key, _p(-X, ye, D), _p(X, ye, D), _p(rx, yr, 0), _p(-rx, yr, 0));
  b.quad(key, _p(X, ye, -D), _p(-X, ye, -D), _p(-rx, yr, 0), _p(rx, yr, 0));
  b.tri(key, _p(X, ye, D), _p(X, ye, -D), _p(rx, yr, 0));
  b.tri(key, _p(-X, ye, -D), _p(-X, ye, D), _p(-rx, yr, 0));
  b.box('woodDark', 0, ye - 0.06, D - 0.04, 2 * X, 0.14, 0.1);
  b.box('woodDark', 0, ye - 0.06, -D + 0.04, 2 * X, 0.14, 0.1);
  b.box('woodDark', X - 0.04, ye - 0.06, 0, 0.1, 0.14, 2 * D);
  b.box('woodDark', -X + 0.04, ye - 0.06, 0, 0.1, 0.14, 2 * D);
  if (rx > 0.05) b.box(key, 0, yr + 0.05, 0, 2 * rx + 0.3, 0.16, 0.34, { color: 0xd0d0d0 });
  if (ov > 0.1) cRoof('hip', 0, 0, 2 * X, 2 * D, ye, yr + 0.05);
  return yr;
}

function mansardRoof(b: Batcher, w: number, d: number, yE: number) {
  const key = 'slate';
  const inset = Math.min(1.1, d * 0.12);
  const lowH = 2.7;
  const X = w / 2 + 0.2, D = d / 2 + 0.2;
  const yb = yE + lowH;
  const Xi = X - inset, Di = D - inset;
  b.quad(key, _p(-X, yE, D), _p(X, yE, D), _p(Xi, yb, Di), _p(-Xi, yb, Di));
  b.quad(key, _p(X, yE, -D), _p(-X, yE, -D), _p(-Xi, yb, -Di), _p(Xi, yb, -Di));
  b.quad(key, _p(X, yE, D), _p(X, yE, -D), _p(Xi, yb, -Di), _p(Xi, yb, Di));
  b.quad(key, _p(-X, yE, -D), _p(-X, yE, D), _p(-Xi, yb, Di), _p(-Xi, yb, -Di));
  // 折れ目の飾り縁
  b.box('trim', 0, yb, Di, 2 * Xi + 0.2, 0.14, 0.16);
  b.box('trim', 0, yb, -Di, 2 * Xi + 0.2, 0.14, 0.16);
  b.box('trim', Xi, yb, 0, 0.16, 0.14, 2 * Di);
  b.box('trim', -Xi, yb, 0, 0.16, 0.14, 2 * Di);
  // 当たり判定：急な下段は斜面に沿った 4 段の箱（壁の線から少しずつ奥へ。よじ登れる）、緩い上段は寄棟
  for (let k = 0; k < 4; k++) {
    const inK = inset * (k + 0.5) / 4;
    cBox(0, yE + (k * lowH) / 4, 0, 2 * (X - inK), lowH / 4 + 0.02, 2 * (D - inK));
  }
  cRoof('hip', 0, 0, 2 * Xi + 0.1, 2 * Di + 0.1, yb, yb + 1.15);
  return hipRoof(b, key, 2 * Xi, 2 * Di, yb, 1.1, 0.05);
}

/** 屋根窓（ドーマー）+Z 向き。屋根勾配の上に載せる */
function dormer(b: Batcher, roofKey: string, x: number, y: number, z: number, lit: boolean) {
  const w = 1.3, h = 1.5, dep = 1.6;
  b.box('painted', x, y + h / 2, z - dep / 2 + 0.1, w, h, dep, { color: 0xe6e1d6 });
  glassQuad(b, lit ? 'glassLit' : 'glass', x - 0.4, x + 0.4, y + 0.2, y + 1.25, z + 0.11);
  b.push(x, 0, z - dep / 2 + 0.1, 0);
  gableRoofDepthwise(b, roofKey, w, dep, y + h, 0.7);
  b.pop();
  cBox(x, y, z - dep / 2 + 0.1, w + 0.1, h, dep);
  cRoof('gable', x, z - dep / 2 + 0.1, dep + 0.2, w + 0.3, y + h, y + h + 0.7, Math.PI / 2);
}

/** 棟が Z 方向の小屋根（ドーマー・妻入り用） */
function gableRoofDepthwise(b: Batcher, key: string, w: number, d: number, yE: number, ph: number) {
  const X = w / 2 + 0.15, D = d / 2 + 0.1;
  const yr = yE + ph;
  b.quad(key, _p(X, yE, D), _p(X, yE, -D), _p(0, yr, -D), _p(0, yr, D));
  b.quad(key, _p(-X, yE, -D), _p(-X, yE, D), _p(0, yr, D), _p(0, yr, -D));
  b.tri('painted', _p(-w / 2, yE, D - 0.1), _p(w / 2, yE, D - 0.1), _p(0, yr - 0.05, D - 0.1), 0xe6e1d6);
}

function chimney(ctx: CityContext, key: string, color: number | undefined, x: number, yBase: number, z: number, top: number) {
  const b = ctx.b;
  const h = top - yBase;
  b.box(key, x, yBase + h / 2, z, 0.85, h, 0.6, { color });
  b.box('trim', x, top + 0.06, z, 1.0, 0.12, 0.75);
  b.cylinder('roofTile', x - 0.18, top + 0.3, z, 0.11, 0.13, 0.4, 8, { color: 0xb0b0b0 });
  b.cylinder('roofTile', x + 0.18, top + 0.26, z, 0.11, 0.13, 0.32, 8, { color: 0xb0b0b0 });
  ctx.chimneys.push(b.toWorld(x - 0.18, top + 0.55, z));
  cBox(x, yBase, z, 0.9, h + 0.15, 0.65);
}


export function buildHouse(ctx: CityContext, p: HousePlan) {
  const b = ctx.b;
  const rng = new RNG(p.seed);
  const { w, d } = p;
  const cs = Math.cos(p.ry), sn = Math.sin(p.ry);
  const toW = (lx: number, lz: number): [number, number] => [p.x + lx * cs + lz * sn, p.z - lx * sn + lz * cs];

  // 敷地の高さ
  let gMin = Infinity, gMax = -Infinity;
  for (const [lx, lz] of [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2], [0, 0], [0, d / 2]]) {
    const [wx, wz] = toW(lx, lz);
    const h = terrainHeight(wx, wz);
    gMin = Math.min(gMin, h); gMax = Math.max(gMax, h);
  }
  const [fx, fz] = toW(0, d / 2 + 1.5);
  const street = terrainHeight(fx, fz);
  const floorY = Math.max(gMax, street) + 0.15;
  const H0 = p.kind === 'warehouse' ? 4.4 : p.kind === 'shed' ? 2.5 : p.kind === 'hut' ? 2.9 : 3.7;
  const Hf = p.kind === 'warehouse' ? 3.6 : 3.15;
  const wallH = H0 + (p.floors - 1) * Hf;
  const top = floorY + wallH;

  b.push(p.x, 0, p.z, p.ry, [rng.next() * 4, rng.next() * 4]);
  cTag(`${p.kind}:${p.id}`);

  const tint = new THREE.Color(rng.pick(PLASTER_COLORS));
  let wallKey: string = p.style === 'stone' ? 'ashlar' : p.style;
  let wallColor: THREE.Color | number | undefined = p.style === 'plaster' ? tint : undefined;
  if (p.style === 'timber') wallColor = new THREE.Color(0xffffff).lerp(tint, 0.35);
  if (p.style === 'wood') wallColor = new THREE.Color(rng.pick([0xc8b8a0, 0x9a8a78, 0xb0a088, 0x8a9aa8]));
  if (p.style === 'brick') wallColor = new THREE.Color(1, 1, 1).multiplyScalar(rng.range(0.85, 1.05));
  const trimKey = p.style === 'wood' ? 'woodDark' : 'trim';

  // 基礎（斜面の家は石積みの基壇が見える）
  b.box(p.style === 'stone' ? 'ashlar' : 'rubble', 0, (gMin - 1.2 + floorY + 0.35) / 2, 0, w + 0.12, floorY + 0.35 - (gMin - 1.2), d + 0.12);

  // 壁
  const wallBase = floorY + 0.35;
  let frontZ = d / 2;
  let jetty = 0;
  if (p.style === 'timber') {
    // 1 階は石、上階は木骨で前にせり出す（ジェッティ）
    b.box('plaster', 0, wallBase + (H0 - 0.35) / 2, 0, w, H0 - 0.35, d, { color: tint });
    jetty = 0.4;
    const uh = wallH - H0;
    if (uh > 0) {
      b.box('timber', 0, floorY + H0 + uh / 2, jetty / 2, w, uh, d + jetty, { color: wallColor });
      b.box('woodDark', 0, floorY + H0 - 0.1, d / 2 + jetty / 2, w + 0.05, 0.24, jetty + 0.06);
      // 持ち送りの梁
      for (let i = 0; i <= Math.floor(w / 1.4); i++) {
        b.box('woodDark', -w / 2 + 0.15 + i * ((w - 0.3) / Math.floor(w / 1.4)), floorY + H0 - 0.35, d / 2 + jetty / 2, 0.16, 0.3, jetty, {});
      }
    }
  } else {
    b.box(wallKey, 0, wallBase + (wallH - 0.35) / 2, 0, w, wallH - 0.35, d, { color: wallColor });
  }

  // 当たり判定：壁（基礎込み）。木骨造は上階が前にせり出す
  if (p.style === 'timber' && wallH > H0) {
    cBox(0, gMin - 2, 0, w + 0.12, floorY + H0 - (gMin - 2), d + 0.12);
    cBox(0, floorY + H0, jetty / 2, w, wallH - H0 + 0.1, d + jetty);
  } else {
    cBox(0, gMin - 2, 0, w + 0.12, top + 0.25 - (gMin - 2), d + 0.12);
  }

  const quoins = (p.style === 'plaster' || p.style === 'brick') && rng.chance(0.75);
  if (quoins) {
    let alt = false;
    for (let y = wallBase + 0.25; y < top - 0.2; y += 0.56) {
      const bw = alt ? 0.62 : 0.38;
      for (const sx of [-1, 1]) {
        b.box('trim', sx * (w / 2 - bw / 2 + 0.035), y, d / 2 - bw / 2 + 0.035, bw, 0.5, bw, { skip: SKIP_BACK });
        b.box('trim', sx * (w / 2 - bw / 2 + 0.035), y, -d / 2 + bw / 2 - 0.035, bw, 0.5, bw, { skip: 16 });
      }
      alt = !alt;
    }
  }
  if (p.style !== 'timber' && p.style !== 'wood') {
    // 胴蛇腹（階の境の帯）
    for (let f = 1; f < p.floors; f++) {
      const y = floorY + H0 + (f - 1) * Hf;
      b.box('trim', 0, y, 0, w + 0.1, 0.17, d + 0.1);
    }
    // 軒蛇腹
    b.box('trim', 0, top - 0.08, 0, w + 0.22, 0.22, d + 0.22);
    b.box('trim', 0, top + 0.1, 0, w + 0.42, 0.18, d + 0.42);
  }

  // 雨どい
  if (rng.chance(0.45) && p.style !== 'wood') {
    const sx = rng.chance(0.5) ? 1 : -1;
    b.cylinder('iron', sx * (w / 2 - 0.15), (wallBase + top) / 2, d / 2 + 0.12, 0.06, 0.06, top - wallBase, 6);
  }

  // ---- 窓・扉 ----
  const lit = () => rng.chance(0.38);
  const shutterCol = rng.chance(p.style === 'wood' ? 0.2 : 0.65) ? rng.pick(SHUTTER_COLORS) : null;
  const doorCol = rng.pick(DOOR_COLORS);
  const spacing = p.kind === 'warehouse' ? 3.2 : 2.45;
  const nCols = Math.max(1, Math.floor((w - 0.6) / spacing));
  const colX = (i: number) => -w / 2 + (w * (i + 0.5)) / nCols;
  const doorCol_i = nCols >= 3 ? Math.floor(nCols / 2) : rng.int(0, nCols - 1);
  const hasBalcony = p.kind !== 'warehouse' && p.floors >= 3 && rng.chance(0.4);
  const flowerP = p.kind === 'warehouse' ? 0 : rng.range(0, 0.4);
  const keystone = p.style !== 'wood' && rng.chance(0.5);

  for (const side of [1, -1]) {
    // side=1: 正面, -1: 背面
    b.push(0, 0, 0, side === 1 ? 0 : Math.PI);
    const zf = side === 1 ? frontZ : d / 2;
    for (let f = 0; f < p.floors; f++) {
      const yb = f === 0 ? floorY : floorY + H0 + (f - 1) * Hf;
      const fh = f === 0 ? H0 : Hf;
      const zz = f === 0 ? zf : zf + (side === 1 ? jetty : 0);
      const isTop = f === p.floors - 1 && p.floors >= 4;
      for (let i = 0; i < nCols; i++) {
        const x = colX(i);
        if (f === 0 && side === 1 && i === doorCol_i) {
          const grand = p.kind === 'grand';
          const dw = p.kind === 'warehouse' ? 2.6 : grand ? 1.6 : 1.15;
          const dh = p.kind === 'warehouse' ? 3.3 : grand ? 2.9 : p.kind === 'shed' ? 1.95 : p.kind === 'hut' ? 2.15 : 2.45;
          door(b, x, floorY, zz, dw, dh, doorCol, trimKey, p.kind !== 'warehouse' && dh + 0.6 + dw / 2 < fh, lit());
          // 階段
          const rise = floorY - street;
          if (rise > 0.12) {
            const steps = Math.min(8, Math.ceil(rise / 0.18));
            for (let s = 0; s < steps; s++) {
              const stepTop = floorY - s * (rise / steps);
              const bottom = street - 0.3;
              b.box('trim', x, (stepTop + bottom) / 2, zz + 0.17 + s * 0.32, dw + 0.7, stepTop - bottom, 0.34);
              cBox(x, bottom, zz + 0.17 + s * 0.32, dw + 0.7, stepTop - bottom, 0.34);
            }
          }
          if (rng.chance(0.2)) {
            b.box('iron', x + dw / 2 + 0.5, floorY + 2.6, zz + 0.25, 0.05, 0.05, 0.5);
            b.box('lamp', x + dw / 2 + 0.5, floorY + 2.4, zz + 0.5, 0.24, 0.34, 0.24);
            ctx.wallLamps.push(b.toWorld(x + dw / 2 + 0.5, floorY + 2.4, zz + 0.5));
          }
          continue;
        }
        if (p.kind === 'warehouse' && i === doorCol_i && f > 0 && side === 1) {
          // 荷揚げ扉（各階）
          texQuad(b, 'door', x - 1.0, x + 1.0, yb + 0.3, yb + 2.7, zz + 0.015, 0x6a5030);
          b.box('woodDark', x, yb + 0.25, zz + 0.25, 2.3, 0.12, 0.5);
          if (f === p.floors - 1) {
            // 荷揚げ用の腕木と滑車
            b.box('woodDark', x, top + 0.6, zz + 1.0, 0.3, 0.3, 2.2);
            b.cylinder('woodDark', x, top + 0.42, zz + 1.9, 0.18, 0.18, 0.12, 10, { rz: Math.PI / 2 });
            b.box('rope', x, (top + 0.4 + yb + 1.2) / 2, zz + 1.95, 0.04, top + 0.4 - yb - 1.2, 0.04);
          }
          continue;
        }
        if (f === 0 && side === 1 && p.shop) {
          // 店先のショーウィンドウ
          const sw = Math.min(2.2, w / nCols - 0.6);
          glassQuad(b, lit() ? 'glassLit' : 'glass', x - sw / 2, x + sw / 2, floorY + 0.7, floorY + 2.7, zz + 0.02);
          b.box('woodDark', x, floorY + 0.4, zz + 0.12, sw + 0.3, 0.6, 0.24);
          b.box('woodDark', x - sw / 2 - 0.07, floorY + 1.7, zz + 0.08, 0.14, 2.2, 0.16);
          b.box('woodDark', x + sw / 2 + 0.07, floorY + 1.7, zz + 0.08, 0.14, 2.2, 0.16);
          b.box('woodDark', x, floorY + 1.7, zz + 0.05, 0.06, 2.0, 0.08);
          continue;
        }
        if (f === 0 && side === -1 && rng.chance(0.25)) {
          door(b, x, floorY, zz, 1.0, 2.2, doorCol, trimKey, false, false);
          continue;
        }
        let ww = p.kind === 'warehouse' ? 0.9 : 1.05;
        let wh = f === 0 ? 1.9 : f === 1 ? 2.05 : 1.8;
        if (isTop) wh = 1.25;
        if (p.kind === 'warehouse') wh = 1.3;
        let ySill = yb + (f === 0 ? 1.0 : 0.85);
        if (isTop) ySill = yb + 0.9;
        // 小屋・物置は軒が低いので、窓が壁からはみ出さないよう小さくする
        if (p.kind === 'shed' || p.kind === 'hut') {
          ySill = yb + 0.95;
          wh = Math.min(wh, fh - 1.55);
          ww = 0.8;
          if (wh < 0.5) continue;
        }
        const balc = hasBalcony && side === 1 && f === 1 && (i === doorCol_i || (nCols >= 4 && rng.chance(0.3)));
        if (balc) {
          ySill = yb + 0.05;
          wh = 2.55;
          ww = 1.15;
          balcony(b, x, yb + 0.05, ww + 0.9, zz);
        }
        windowUnit(b, x, ySill, ww, wh, zz, {
          lit: lit(),
          shutters: side === 1 || rng.chance(0.4) ? shutterCol : null,
          shuttersClosed: rng.chance(0.12),
          trimKey,
          keystone: keystone && f > 0,
          flower: !balc && side === 1 && f > 0 && rng.chance(flowerP),
          rng,
        });
      }
    }
    // 側面の窓（独立家屋）
    b.pop();
  }

  if (p.detached || rng.chance(0.15)) {
    for (const sx of [1, -1]) {
      b.push(0, 0, 0, sx * Math.PI / 2);
      const n = Math.max(1, Math.floor((d - 1) / 3));
      for (let f = 0; f < p.floors; f++) {
        const yb = f === 0 ? floorY : floorY + H0 + (f - 1) * Hf;
        for (let i = 0; i < n; i++) {
          const x = -d / 2 + (d * (i + 0.5)) / n;
          const sideH = Math.min(1.5, (f === 0 ? H0 : Hf) - 1.55);
          if (sideH < 0.5) continue;
          windowUnit(b, x, yb + 0.95, 0.9, sideH, w / 2, {
            lit: lit(), shutters: shutterCol, shuttersClosed: rng.chance(0.2), trimKey, keystone: false, flower: false, rng,
          });
        }
      }
      b.pop();
    }
  }

  // ---- 店の装飾 ----
  if (p.shop) {
    const fascia = rng.pick(FASCIA_COLORS);
    b.box('painted', 0, floorY + 3.05, frontZ + 0.1, w - 0.3, 0.55, 0.12, { color: fascia });
    b.box('gold', 0, floorY + 3.05, frontZ + 0.17, Math.min(w - 1.5, 4), 0.18, 0.02);
    if (rng.chance(0.55)) {
      const ac = rng.pick(AWNING_COLORS);
      const aw = w - 0.5;
      const y0 = floorY + 2.85, y1 = floorY + 2.25, out = 1.6;
      b.quad('cloth', _p(-aw / 2, y1, frontZ + out), _p(aw / 2, y1, frontZ + out), _p(aw / 2, y0, frontZ + 0.05), _p(-aw / 2, y0, frontZ + 0.05), ac,
        [[0, 0], [aw / 1.0, 0], [aw / 1.0, 1], [0, 1]]);
      b.quad('cloth', _p(-aw / 2, y1 - 0.3, frontZ + out), _p(aw / 2, y1 - 0.3, frontZ + out), _p(aw / 2, y1, frontZ + out), _p(-aw / 2, y1, frontZ + out), ac,
        [[0, 0], [aw / 1.0, 0], [aw / 1.0, 1], [0, 1]]);
      for (const sx of [-1, 1]) b.box('iron', sx * aw / 2, (y0 + y1) / 2, frontZ + out / 2, 0.03, 0.03, out + 0.1, { rx: Math.atan2(y0 - y1, out) });
      cRamp(0, frontZ + out / 2 + 0.03, aw, out, y0, y1, 0, 0.32);
    }
    // 吊り看板
    const sx = rng.chance(0.5) ? -1 : 1;
    const hx = sx * (w / 2 - 0.6);
    b.box('iron', hx, floorY + 3.7, frontZ + 0.55, 0.05, 0.05, 1.1);
    b.box('iron', hx, floorY + 3.45, frontZ + 0.2, 0.04, 0.5, 0.04, { rx: 0.7 });
    b.box('painted', hx, floorY + 3.25, frontZ + 0.85, 0.06, 0.6, 0.75, { color: rng.pick(FASCIA_COLORS) });
    b.box('gold', hx, floorY + 3.25, frontZ + 0.85, 0.08, 0.3, 0.4);
    cBox(hx, floorY + 2.95, frontZ + 0.85, 0.1, 0.6, 0.75);
  }

  // ---- 屋根 ----
  const roofKey = p.roofMat;
  const pitch = p.roof === 'shed' ? 0.25 : rng.range(0.42, 0.62);
  let ridgeY = top;
  const roofBase = top + (p.style === 'timber' || p.style === 'wood' ? 0 : 0.18);
  const chimKey = p.style === 'brick' ? 'brick' : p.style === 'stone' ? 'ashlar' : 'plaster';
  const chimCol = chimKey === 'plaster' ? (p.style === 'plaster' ? tint.getHex() : 0xe8e0d0) : undefined;
  const wantDormers = p.floors >= 2 && rng.chance(p.roof === 'mansard' ? 1 : 0.3);
  const effD = d + jetty;
  if (p.roof === 'gable') {
    b.push(0, 0, jetty / 2, 0);
    ridgeY = gableRoof(b, roofKey, wallKey === 'timber' ? 'timber' : wallKey, wallColor, w, effD, roofBase, pitch * effD / 2);
    b.pop();
    if (wantDormers) {
      const n = Math.max(1, Math.floor(w / 3.2));
      for (let i = 0; i < n; i++) dormer(b, roofKey, -w / 2 + (w * (i + 0.5)) / n, roofBase + 0.25, effD / 2 - 0.9 + jetty / 2, rng.chance(0.3));
    }
    const nc = rng.chance(0.6) ? 2 : 1;
    for (let i = 0; i < nc; i++) chimney(ctx, chimKey, chimCol, (i === 0 ? 1 : -1) * (w / 2 - 0.55), roofBase, rng.range(-0.6, 0.6), ridgeY + 0.9);
  } else if (p.roof === 'gableFront') {
    b.push(0, 0, jetty / 2, Math.PI / 2);
    ridgeY = gableRoof(b, roofKey, wallKey, wallColor, effD, w, roofBase, pitch * w / 2, 0.35, 0.5);
    b.pop();
    // 妻面の小窓（屋根裏）
    // 窓（枠込みで幅 約 1.2m）が三角の妻面に収まる高さだけ使う。収まらなければ付けない
    const ph = ridgeY - roofBase;
    const attic = Math.min(1.1, ph * (1 - 1.3 / w) - 0.85);
    if (attic >= 0.45) {
      windowUnit(b, 0, roofBase + 0.45, 0.8, attic, effD / 2 + jetty / 2, { lit: lit(), shutters: null, shuttersClosed: false, trimKey, keystone: false, flower: false, rng });
    }
    chimney(ctx, chimKey, chimCol, rng.range(-0.5, 0.5), roofBase, -effD / 2 + 1.0, ridgeY + 0.6);
  } else if (p.roof === 'hip') {
    ridgeY = hipRoof(b, roofKey, w, d, roofBase, pitch * d / 2);
    chimney(ctx, chimKey, chimCol, w / 4, roofBase, 0, ridgeY + 0.8);
    if (rng.chance(0.5)) chimney(ctx, chimKey, chimCol, -w / 4, roofBase, 0, ridgeY + 0.8);
  } else if (p.roof === 'mansard') {
    ridgeY = mansardRoof(b, w, d, roofBase);
    const n = Math.max(1, Math.floor(w / 2.8));
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + (w * (i + 0.5)) / n;
      dormer(b, 'slate', x, roofBase + 0.35, d / 2 + 0.2, rng.chance(0.35));
      b.push(0, 0, 0, Math.PI);
      dormer(b, 'slate', x, roofBase + 0.35, d / 2 + 0.2, false);
      b.pop();
    }
    chimney(ctx, chimKey, chimCol, w / 2 - 0.7, roofBase + 2, 0, ridgeY + 0.9);
    chimney(ctx, chimKey, chimCol, -w / 2 + 0.7, roofBase + 2, 0, ridgeY + 0.9);
  } else {
    // 片流れ（小屋・物置）
    const X = w / 2 + 0.25, D = d / 2 + 0.3;
    const yHi = roofBase + d * pitch, yLo = roofBase - 0.1;
    b.quad(roofKey, _p(-X, yLo, D), _p(X, yLo, D), _p(X, yHi, -D), _p(-X, yHi, -D));
    b.quad(roofKey, _p(X, yLo - 0.08, D), _p(-X, yLo - 0.08, D), _p(-X, yHi - 0.08, -D), _p(X, yHi - 0.08, -D));
    // 屋根の下に収まる高さにする（はみ出すと屋根の上に壁の端がのぞく）
    const rise = d * pitch - 0.22;
    b.box(wallKey, 0, roofBase + rise / 2, -d / 2 + 0.1, w, rise, 0.2, { color: wallColor });
    // 両側の三角の壁（左右で頂点の順番を逆にして、どちらも外向きにする）
    b.tri(wallKey, _p(w / 2, roofBase - 0.12, d / 2), _p(w / 2, roofBase - 0.12, -d / 2), _p(w / 2, roofBase + rise, -d / 2), wallColor);
    b.tri(wallKey, _p(-w / 2, roofBase - 0.12, -d / 2), _p(-w / 2, roofBase - 0.12, d / 2), _p(-w / 2, roofBase + rise, -d / 2), wallColor);
    ridgeY = yHi;
    cRamp(0, 0, 2 * X, 2 * D, yHi + 0.05, yLo + 0.05, 0, 0.3);
  }
  b.pop();

  const [ccx, ccz] = toW(0, jetty / 2);
  ctx.records.push({
    id: p.id,
    kind: p.kind,
    center: new THREE.Vector3(ccx, (gMin + ridgeY) / 2, ccz),
    ry: p.ry,
    size: new THREE.Vector3(w + 0.2, ridgeY - gMin, d + jetty + 0.2),
    floors: p.floors,
    style: p.style,
    roof: p.roof,
    y0: gMin,
    y1: ridgeY,
    chunks: { cols: nCols, floors: p.floors },
  });
}
