import * as THREE from 'three';
import type { Batcher } from '../core/batcher';
import type { CollisionWorld } from '../game/collision';

/**
 * 建物を組み立てている「今のフレーム」（Batcher の push 中の座標系）で当たり判定を置くための補助。
 * 見た目の部品と同じ座標をそのまま渡せるので、形と判定がずれにくい。
 */

let COL: CollisionWorld | null = null;
let B: Batcher | null = null;

export function setColliderTarget(b: Batcher | null, col: CollisionWorld | null) {
  B = b;
  COL = col;
}
export function colliderWorld() { return COL; }

const _v = new THREE.Vector3();

/** ローカルの箱：中心 (lx, lz)、下端 ly0、高さ h、幅 w（ローカル X）、奥行 d（ローカル Z） */
export function cBox(lx: number, ly0: number, lz: number, w: number, h: number, d: number, ry = 0) {
  if (!COL || !B) return;
  const p = B.toWorld(lx, ly0, lz, _v);
  COL.box(p.x, p.z, w, d, B.frameYaw() + ry, p.y, p.y + h);
}

export function cCircle(lx: number, ly0: number, lz: number, r: number, h: number) {
  if (!COL || !B) return;
  const p = B.toWorld(lx, ly0, lz, _v);
  COL.circle(p.x, p.z, r, p.y, p.y + h);
}

/** 屋根：棟がローカル X 方向（ry で回せる）。eave/ridge はローカルの高さ */
export function cRoof(shape: 'gable' | 'hip', lx: number, lz: number, w: number, d: number, eave: number, ridge: number, ry = 0) {
  if (!COL || !B) return;
  const p = B.toWorld(lx, 0, lz, _v);
  const y = p.y;
  COL.roof(shape, p.x, p.z, w, d, B.frameYaw() + ry, y + eave, y + ridge);
}

/** 坂：ローカル -Z 端で h0、+Z 端で h1 */
export function cRamp(lx: number, lz: number, w: number, d: number, h0: number, h1: number, ry = 0, depth = 3) {
  if (!COL || !B) return;
  const p = B.toWorld(lx, 0, lz, _v);
  COL.ramp(p.x, p.z, w, d, B.frameYaw() + ry, p.y + h0, p.y + h1, depth);
}

export function cTag(tag: string) {
  if (COL) COL.tag = tag;
}
