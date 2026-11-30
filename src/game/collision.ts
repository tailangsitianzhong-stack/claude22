import * as THREE from 'three';
import { terrainHeight } from '../world/terrain';

/**
 * 軽量な当たり判定ワールド（物理エンジンを入れる前の暫定版）。
 * - キャラは「足元の点 + 半径 r の円柱」で表す
 * - コライダーは XZ 平面上の形（回転矩形・円・多角形・スロープ）と高さの範囲を持つ
 * - 段差 step 以下の上面には乗れる（階段・岸壁・台座）。それより高いものは壁として押し戻す
 */

export interface BoxC { kind: 'box'; cx: number; cz: number; hx: number; hz: number; cs: number; sn: number; y0: number; y1: number; }
export interface CircleC { kind: 'circle'; cx: number; cz: number; r: number; y0: number; y1: number; }
export interface PolyC { kind: 'poly'; pts: THREE.Vector2[]; y0: number; y1: number; }
/** ローカル -Z 端で高さ h0、+Z 端で h1 になる傾斜面（乗るだけ。壁にはならない） */
export interface RampC { kind: 'ramp'; cx: number; cz: number; hx: number; hz: number; cs: number; sn: number; h0: number; h1: number; y0: number; y1: number; }
export type Collider = BoxC | CircleC | PolyC | RampC;

const CELL = 16;

export class CollisionWorld {
  private list: Collider[] = [];
  private grid = new Map<number, Collider[]>();
  /** 水面の高さ（これより深い所は泳ぐ） */
  waterLevel = 0;

  box(cx: number, cz: number, w: number, d: number, ry: number, y0: number, y1: number) {
    this.list.push({ kind: 'box', cx, cz, hx: w / 2, hz: d / 2, cs: Math.cos(ry), sn: Math.sin(ry), y0, y1 });
  }
  circle(cx: number, cz: number, r: number, y0: number, y1: number) {
    this.list.push({ kind: 'circle', cx, cz, r, y0, y1 });
  }
  poly(pts: THREE.Vector2[], y0: number, y1: number) {
    this.list.push({ kind: 'poly', pts, y0, y1 });
  }
  ramp(cx: number, cz: number, w: number, d: number, ry: number, h0: number, h1: number) {
    this.list.push({ kind: 'ramp', cx, cz, hx: w / 2, hz: d / 2, cs: Math.cos(ry), sn: Math.sin(ry), h0, h1, y0: Math.min(h0, h1) - 3, y1: Math.max(h0, h1) });
  }

  get count() { return this.list.length; }

  private key(i: number, j: number) { return (i + 4096) * 8192 + (j + 4096); }

  private bounds(c: Collider): [number, number, number, number] {
    if (c.kind === 'circle') return [c.cx - c.r, c.cz - c.r, c.cx + c.r, c.cz + c.r];
    if (c.kind === 'poly') {
      let a = Infinity, b = Infinity, e = -Infinity, f = -Infinity;
      for (const p of c.pts) { a = Math.min(a, p.x); b = Math.min(b, p.y); e = Math.max(e, p.x); f = Math.max(f, p.y); }
      return [a, b, e, f];
    }
    const ex = Math.abs(c.hx * c.cs) + Math.abs(c.hz * c.sn);
    const ez = Math.abs(c.hx * c.sn) + Math.abs(c.hz * c.cs);
    return [c.cx - ex, c.cz - ez, c.cx + ex, c.cz + ez];
  }

  /** 追加が終わったら呼ぶ（空間グリッドを構築） */
  finalize() {
    this.grid.clear();
    for (const c of this.list) {
      const [x0, z0, x1, z1] = this.bounds(c);
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
        for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
          const k = this.key(i, j);
          let a = this.grid.get(k);
          if (!a) this.grid.set(k, (a = []));
          a.push(c);
        }
      }
    }
  }

  private near(x: number, z: number, r: number, out: Set<Collider>) {
    out.clear();
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        const a = this.grid.get(this.key(i, j));
        if (a) for (const c of a) out.add(c);
      }
    }
    return out;
  }
  private tmp = new Set<Collider>();

  /** 点 (x,z) がコライダーの床面の内側か。内側なら上面の高さ、外なら null */
  private topAt(c: Collider, x: number, z: number): number | null {
    if (c.kind === 'circle') return (x - c.cx) ** 2 + (z - c.cz) ** 2 <= c.r * c.r ? c.y1 : null;
    if (c.kind === 'poly') return pointInPoly(c.pts, x, z) ? c.y1 : null;
    const dx = x - c.cx, dz = z - c.cz;
    const lx = dx * c.cs - dz * c.sn, lz = dx * c.sn + dz * c.cs;
    if (Math.abs(lx) > c.hx || Math.abs(lz) > c.hz) return null;
    if (c.kind === 'ramp') return c.h0 + ((lz + c.hz) / (2 * c.hz)) * (c.h1 - c.h0);
    return c.y1;
  }

  /** 足元の高さ：地形と、足の高さ + step 以下にある上面のうち最も高いもの */
  groundAt(x: number, z: number, feetY: number, step = 0.45): number {
    let g = terrainHeight(x, z);
    for (const c of this.near(x, z, 0, this.tmp)) {
      const t = this.topAt(c, x, z);
      if (t !== null && t <= feetY + step && t > g) g = t;
    }
    return g;
  }

  /** 円柱（足元 p, 半径 r, 高さ h）を壁から押し出す。押し出したら true */
  resolve(p: THREE.Vector3, r: number, h: number, step = 0.45): boolean {
    let hit = false;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (const c of this.near(p.x, p.z, r + 1, this.tmp)) {
        if (c.kind === 'ramp') continue;
        if (c.y1 <= p.y + step || c.y0 >= p.y + h) continue; // 乗れる高さ・頭上
        if (pushOut(c, p, r)) moved = hit = true;
      }
      if (!moved) break;
    }
    return hit;
  }

  /** 点が何かの中に埋まっているか（カメラのめり込み防止用） */
  solidAt(x: number, y: number, z: number): boolean {
    if (y < terrainHeight(x, z) + 0.2) return true;
    for (const c of this.near(x, z, 0, this.tmp)) {
      if (c.kind === 'ramp') continue;
      if (y < c.y0 || y > c.y1) continue;
      if (this.topAt(c, x, z) !== null) return true;
    }
    return false;
  }
}

function pointInPoly(pts: THREE.Vector2[], x: number, z: number) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > z) !== (b.y > z) && x < ((b.x - a.x) * (z - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function pushOut(c: Collider, p: THREE.Vector3, r: number): boolean {
  if (c.kind === 'circle') {
    const dx = p.x - c.cx, dz = p.z - c.cz;
    const d = Math.hypot(dx, dz), m = c.r + r;
    if (d >= m) return false;
    const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0;
    p.x = c.cx + nx * m; p.z = c.cz + nz * m;
    return true;
  }
  if (c.kind === 'poly') {
    const inside = pointInPoly(c.pts, p.x, p.z);
    let best = Infinity, bx = 0, bz = 0;
    for (let i = 0, j = c.pts.length - 1; i < c.pts.length; j = i++) {
      const a = c.pts[j], b = c.pts[i];
      const ex = b.x - a.x, ez = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.z - a.y) * ez) / (ex * ex + ez * ez)));
      const qx = a.x + ex * t, qz = a.y + ez * t;
      const d = (p.x - qx) ** 2 + (p.z - qz) ** 2;
      if (d < best) { best = d; bx = qx; bz = qz; }
    }
    const d = Math.sqrt(best);
    if (!inside && d >= r) return false;
    let nx = p.x - bx, nz = p.z - bz;
    const l = Math.hypot(nx, nz) || 1;
    nx /= l; nz /= l;
    if (inside) { nx = -nx; nz = -nz; }
    p.x = bx + nx * (r + 0.001); p.z = bz + nz * (r + 0.001);
    return true;
  }
  // 回転矩形
  const dx = p.x - c.cx, dz = p.z - c.cz;
  const lx = dx * c.cs - dz * c.sn, lz = dx * c.sn + dz * c.cs;
  const qx = Math.max(-c.hx, Math.min(c.hx, lx)), qz = Math.max(-c.hz, Math.min(c.hz, lz));
  let ox = lx - qx, oz = lz - qz;
  const d = Math.hypot(ox, oz);
  let nlx: number, nlz: number;
  if (d > 1e-6) {
    if (d >= r) return false;
    ox /= d; oz /= d;
    nlx = qx + ox * r; nlz = qz + oz * r;
  } else {
    // 中に入り込んでいる：一番浅い面から出す
    const px = c.hx - Math.abs(lx), pz = c.hz - Math.abs(lz);
    if (px < pz) { nlx = Math.sign(lx || 1) * (c.hx + r); nlz = lz; } else { nlx = lx; nlz = Math.sign(lz || 1) * (c.hz + r); }
  }
  p.x = c.cx + nlx * c.cs + nlz * c.sn;
  p.z = c.cz - nlx * c.sn + nlz * c.cs;
  return true;
}
