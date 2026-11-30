import * as THREE from 'three';
import { terrainHeight } from '../world/terrain';

/**
 * 軽量な当たり判定ワールド。
 * - キャラは「足元の点 + 半径 r の円柱（高さ h）」で表す
 * - コライダーは XZ 平面の形（回転矩形・円・多角形）と高さの範囲を持つ
 * - 傾斜コライダー（坂道・切妻屋根・寄棟屋根）は上面の高さが場所で変わる
 * - 段差 step 以下の上面には乗れる。それより高いものは壁として押し戻す
 * - 頭上のコライダーの下面は天井になる（バルコニー・軒・アーチ）
 */

interface Base { tag: string; y0: number; y1: number; }
export interface BoxC extends Base { kind: 'box'; cx: number; cz: number; hx: number; hz: number; cs: number; sn: number; }
export interface CircleC extends Base { kind: 'circle'; cx: number; cz: number; r: number; }
export interface PolyC extends Base { kind: 'poly'; pts: THREE.Vector2[]; }
/**
 * 傾斜コライダー（回転矩形の足跡 + 上面の高さ関数）
 * - ramp : ローカル -Z 端で h0、+Z 端で h1
 * - gable: 棟がローカル X 方向。中央 (lz=0) で h1（棟）、±hz で h0（軒先）
 * - hip  : 寄棟。棟の長さは hx - hz。四方へ下がる
 */
export interface SlopeC extends Base { kind: 'slope'; shape: 'ramp' | 'gable' | 'hip'; cx: number; cz: number; hx: number; hz: number; cs: number; sn: number; h0: number; h1: number; }
export type Collider = BoxC | CircleC | PolyC | SlopeC;

const CELL = 12;

export class CollisionWorld {
  private list: Collider[] = [];
  private grid = new Map<number, Collider[]>();
  /** 次に追加するコライダーに付ける名前（点検・将来の破壊で使う） */
  tag = '';

  box(cx: number, cz: number, w: number, d: number, ry: number, y0: number, y1: number) {
    this.list.push({ kind: 'box', tag: this.tag, cx, cz, hx: w / 2, hz: d / 2, cs: Math.cos(ry), sn: Math.sin(ry), y0, y1 });
  }
  circle(cx: number, cz: number, r: number, y0: number, y1: number) {
    this.list.push({ kind: 'circle', tag: this.tag, cx, cz, r, y0, y1 });
  }
  poly(pts: THREE.Vector2[], y0: number, y1: number) {
    this.list.push({ kind: 'poly', tag: this.tag, pts, y0, y1 });
  }
  /** 坂道：-Z 端 h0 → +Z 端 h1。下面は低い方の端から depth 下 */
  ramp(cx: number, cz: number, w: number, d: number, ry: number, h0: number, h1: number, depth = 3) {
    this.slope('ramp', cx, cz, w, d, ry, h0, h1, Math.min(h0, h1) - depth);
  }
  /** 屋根：eave = 軒先の高さ、ridge = 棟の高さ */
  roof(shape: 'gable' | 'hip', cx: number, cz: number, w: number, d: number, ry: number, eave: number, ridge: number) {
    this.slope(shape, cx, cz, w, d, ry, eave, ridge, eave - 0.3);
  }
  private slope(shape: SlopeC['shape'], cx: number, cz: number, w: number, d: number, ry: number, h0: number, h1: number, y0: number) {
    this.list.push({ kind: 'slope', tag: this.tag, shape, cx, cz, hx: w / 2, hz: d / 2, cs: Math.cos(ry), sn: Math.sin(ry), h0, h1, y0, y1: Math.max(h0, h1) });
  }

  get count() { return this.list.length; }
  all(): readonly Collider[] { return this.list; }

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

  /** 点 (x,z) がコライダーの足跡の内側なら上面の高さ、外なら null */
  topAt(c: Collider, x: number, z: number): number | null {
    if (c.kind === 'circle') return (x - c.cx) ** 2 + (z - c.cz) ** 2 <= c.r * c.r ? c.y1 : null;
    if (c.kind === 'poly') return pointInPoly(c.pts, x, z) ? c.y1 : null;
    const dx = x - c.cx, dz = z - c.cz;
    const lx = dx * c.cs - dz * c.sn, lz = dx * c.sn + dz * c.cs;
    if (Math.abs(lx) > c.hx || Math.abs(lz) > c.hz) return null;
    if (c.kind === 'box') return c.y1;
    return slopeHeight(c, lx, lz);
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

  /** 頭上の天井（コライダーの下面）。なければ Infinity */
  ceilingAt(x: number, z: number, fromY: number): number {
    let ceil = Infinity;
    for (const c of this.near(x, z, 0, this.tmp)) {
      if (c.y0 < fromY - 0.05 || c.y0 >= ceil) continue;
      if (this.topAt(c, x, z) !== null) ceil = c.y0;
    }
    return ceil;
  }

  /**
   * 円柱（足元 p, 半径 r, 高さ h）を壁から押し出す。押し出したら true。
   * 上面が足元 + step 以下（乗れる）・下面が頭より上（くぐれる）のものは無視。
   */
  resolve(p: THREE.Vector3, r: number, h: number, step = 0.45): boolean {
    let hit = false;
    for (let iter = 0; iter < 4; iter++) {
      let moved = false;
      for (const c of this.near(p.x, p.z, r + 0.5, this.tmp)) {
        if (c.y0 >= p.y + h || c.y1 <= p.y + step) continue;
        if (pushOut(c, p, r, p.y + step)) moved = hit = true;
      }
      if (!moved) break;
    }
    return hit;
  }

  /** 点が何かの中に埋まっているか（カメラのめり込み防止・配置チェック用） */
  solidAt(x: number, y: number, z: number): boolean {
    if (y < terrainHeight(x, z) + 0.1) return true;
    for (const c of this.near(x, z, 0, this.tmp)) {
      if (y < c.y0 || y > c.y1) continue;
      const t = this.topAt(c, x, z);
      if (t !== null && y <= t) return true;
    }
    return false;
  }

  /** 中心から半径 r の円が、高さ [y0,y1] で何かと重なっているか */
  overlaps(x: number, z: number, r: number, y0: number, y1: number): Collider | null {
    const p = new THREE.Vector3(x, y0, z);
    for (const c of this.near(x, z, r + 0.5, this.tmp)) {
      if (c.y0 >= y1 || c.y1 <= y0) continue;
      const q = p.clone();
      if (pushOut(c, q, r, y0)) return c;
    }
    return null;
  }

  /** 当たり判定の形を線で描く（点検用） */
  debugLines(center: THREE.Vector3, radius: number): THREE.LineSegments {
    const pos: number[] = [];
    const col: number[] = [];
    const C: Record<string, THREE.Color> = {
      box: new THREE.Color(0x40ff70), circle: new THREE.Color(0x40c8ff), poly: new THREE.Color(0xffd040),
      ramp: new THREE.Color(0xff8040), gable: new THREE.Color(0xff50d0), hip: new THREE.Color(0xff50d0),
    };
    const seg = (a: number[], b: number[], c: THREE.Color) => { pos.push(...a, ...b); col.push(c.r, c.g, c.b, c.r, c.g, c.b); };
    for (const c of this.list) {
      const [x0, z0, x1, z1] = this.bounds(c);
      if (Math.hypot((x0 + x1) / 2 - center.x, (z0 + z1) / 2 - center.z) > radius) continue;
      if (c.kind === 'circle') {
        const n = 16;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
          for (const y of [c.y0, c.y1]) seg([c.cx + Math.cos(a) * c.r, y, c.cz + Math.sin(a) * c.r], [c.cx + Math.cos(b) * c.r, y, c.cz + Math.sin(b) * c.r], C.circle);
          if (i % 4 === 0) seg([c.cx + Math.cos(a) * c.r, c.y0, c.cz + Math.sin(a) * c.r], [c.cx + Math.cos(a) * c.r, c.y1, c.cz + Math.sin(a) * c.r], C.circle);
        }
      } else if (c.kind === 'poly') {
        for (let i = 0; i < c.pts.length; i++) {
          const a = c.pts[i], b = c.pts[(i + 1) % c.pts.length];
          seg([a.x, c.y1, a.y], [b.x, c.y1, b.y], C.poly);
        }
      } else {
        const W = (lx: number, lz: number, y: number) => [c.cx + lx * c.cs + lz * c.sn, y, c.cz - lx * c.sn + lz * c.cs];
        const corners: [number, number][] = [[-c.hx, -c.hz], [c.hx, -c.hz], [c.hx, c.hz], [-c.hx, c.hz]];
        const color = c.kind === 'box' ? C.box : C[c.shape];
        const topY = (lx: number, lz: number) => (c.kind === 'box' ? c.y1 : slopeHeight(c, lx, lz));
        for (let i = 0; i < 4; i++) {
          const [ax, az] = corners[i], [bx, bz] = corners[(i + 1) % 4];
          seg(W(ax, az, c.y0), W(bx, bz, c.y0), color);
          seg(W(ax, az, topY(ax, az)), W(bx, bz, topY(bx, bz)), color);
          seg(W(ax, az, c.y0), W(ax, az, topY(ax, az)), color);
        }
        if (c.kind === 'slope' && c.shape !== 'ramp') {
          const rx = c.shape === 'hip' ? Math.max(0, c.hx - c.hz) : c.hx;
          seg(W(-rx, 0, c.h1), W(rx, 0, c.h1), color);
          for (const [ax, az] of corners) seg(W(ax, az, c.h0), W(Math.sign(ax) * rx, 0, c.h1), color);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const m = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: true, transparent: true, opacity: 0.9, fog: false });
    const l = new THREE.LineSegments(g, m);
    l.renderOrder = 10;
    l.frustumCulled = false;
    return l;
  }
}

function slopeHeight(c: SlopeC, lx: number, lz: number): number {
  if (c.shape === 'ramp') return c.h0 + ((lz + c.hz) / (2 * c.hz)) * (c.h1 - c.h0);
  const dz = Math.abs(lz) / c.hz;
  if (c.shape === 'gable') return c.h1 - (c.h1 - c.h0) * dz;
  const rx = Math.max(0, c.hx - c.hz);
  const dx = Math.max(0, Math.abs(lx) - rx) / Math.max(1e-3, c.hx - rx);
  return c.h1 - (c.h1 - c.h0) * Math.min(1, Math.max(dz, dx));
}

function pointInPoly(pts: THREE.Vector2[], x: number, z: number) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > z) !== (b.y > z) && x < ((b.x - a.x) * (z - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * 円を足跡から押し出す。walkTop: これ以下の高さの上面は乗れる（傾斜コライダーで使用）。
 */
function pushOut(c: Collider, p: THREE.Vector3, r: number, walkTop: number): boolean {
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
  // 回転矩形（箱・傾斜）
  const dx = p.x - c.cx, dz = p.z - c.cz;
  const lx = dx * c.cs - dz * c.sn, lz = dx * c.sn + dz * c.cs;
  const qx = Math.max(-c.hx, Math.min(c.hx, lx)), qz = Math.max(-c.hz, Math.min(c.hz, lz));
  // 傾斜面：接している所の高さが乗れる範囲なら壁ではない
  if (c.kind === 'slope' && slopeHeight(c, qx, qz) <= walkTop) return false;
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
