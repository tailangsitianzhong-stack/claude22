import * as THREE from 'three';
import { RNG } from '../core/noise';
import { CHURCH, HARBOR, PLAZA, STREETS, TOWN, TOWNHALL, type Street } from './layout';
import type { HousePlan, RoofType, WallStyle } from './house';
import { coastDistance, terrainSlope } from './terrain';

/**
 * 区画割り：通りに沿って家を「間口ごと」に並べていく。
 * 1m グリッドの占有マップで重なりを防ぎ、角地や路地が自然にできる。
 */

export class Occupancy {
  readonly x0 = TOWN.x0 - 15;
  readonly z0 = TOWN.z0 - 15;
  readonly nx = Math.ceil(TOWN.x1 - TOWN.x0 + 30);
  readonly nz = Math.ceil(TOWN.z1 - TOWN.z0 + 15);
  grid: Uint8Array;
  constructor() {
    this.grid = new Uint8Array(this.nx * this.nz);
  }
  private idx(x: number, z: number) {
    const i = Math.floor(x - this.x0), j = Math.floor(z - this.z0);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return -1;
    return j * this.nx + i;
  }
  get(x: number, z: number): number {
    const k = this.idx(x, z);
    return k < 0 ? 255 : this.grid[k];
  }
  set(x: number, z: number, v: number) {
    const k = this.idx(x, z);
    if (k >= 0) this.grid[k] = Math.max(this.grid[k], v);
  }
  /** 回転矩形が空いているか */
  rectFree(cx: number, cz: number, ry: number, w: number, d: number, margin = 0): boolean {
    const cs = Math.cos(ry), sn = Math.sin(ry);
    const hw = w / 2 + margin, hd = d / 2 + margin;
    for (let lz = -hd; lz <= hd + 0.01; lz += 0.7) for (let lx = -hw; lx <= hw + 0.01; lx += 0.7) {
      const x = cx + lx * cs + lz * sn;
      const z = cz - lx * sn + lz * cs;
      if (this.get(x, z) !== 0) return false;
    }
    return true;
  }
  fillRect(cx: number, cz: number, ry: number, w: number, d: number, v: number) {
    const cs = Math.cos(ry), sn = Math.sin(ry);
    for (let lz = -d / 2; lz <= d / 2 + 0.01; lz += 0.4) for (let lx = -w / 2; lx <= w / 2 + 0.01; lx += 0.4) {
      this.set(cx + lx * cs + lz * sn, cz - lx * sn + lz * cs, v);
    }
  }
  fillStreet(s: Street, extra: number) {
    const hw = s.width / 2 + extra;
    for (let i = 0; i < s.pts.length - 1; i++) {
      const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      for (let t = 0; t <= len; t += 0.4) {
        const x = ax + ((bx - ax) * t) / len, z = az + ((bz - az) * t) / len;
        for (let ox = -hw; ox <= hw; ox += 0.5) for (let oz = -hw; oz <= hw; oz += 0.5) {
          if (ox * ox + oz * oz <= hw * hw) this.set(x + ox, z + oz, 2);
        }
      }
    }
  }
}

const STYLE_W: [WallStyle, number][] = [['plaster', 48], ['brick', 14], ['stone', 18], ['timber', 14]];

function pickRoof(rng: RNG, style: WallStyle, w: number, floors: number): RoofType {
  if (style === 'timber') return rng.chance(0.55) ? 'gableFront' : 'gable';
  if (floors >= 3 && rng.chance(0.2)) return 'mansard';
  if (w < 7.5 && rng.chance(0.3)) return 'gableFront';
  return rng.weighted<RoofType>([['gable', 60], ['hip', 18], ['gableFront', 10]]);
}

export interface TownPlan {
  houses: HousePlan[];
  occ: Occupancy;
  yards: { x: number; z: number; kind: 'tree' | 'shed' | 'laundry' | 'well' | 'woodpile' | 'garden' }[];
}

export function planTown(seed = 1789): TownPlan {
  const rng = new RNG(seed);
  const occ = new Occupancy();
  const houses: HousePlan[] = [];
  let id = 0;

  // 予約地：通り・広場・岸壁・大聖堂・市庁舎
  for (const s of STREETS) occ.fillStreet(s, s.kind === 'road' ? 0.5 : 0.35);
  occ.fillRect(PLAZA.cx, PLAZA.cz, 0, PLAZA.w + 2, PLAZA.d + 2, 2);
  occ.fillRect(CHURCH.x, CHURCH.z, 0, 36, 56, 3);
  // 市庁舎と、広場側の前庭（アーケード前）
  occ.fillRect(TOWNHALL.x - 5, TOWNHALL.z, 0, 30, 34, 3);
  occ.fillRect((HARBOR.x0 + HARBOR.x1) / 2, (30 + 60) / 2, 0, HARBOR.x1 - HARBOR.x0 + 30, 30, 2);

  const push = (p: Omit<HousePlan, 'id' | 'seed'>) => {
    houses.push({ ...p, id: id++, seed: rng.int(1, 1e9) });
    occ.fillRect(p.x, p.z, p.ry, p.w, p.d, 1);
  };

  // --- 1. 岸壁沿い：税関・倉庫・商館（南向き）---
  const quayFront = 29.6;
  // 税関（グラン通りの西）
  push({ kind: 'grand', x: -44, z: quayFront - 9, ry: 0, w: 26, d: 17, floors: 3, style: 'stone', roof: 'mansard', roofMat: 'slate', shop: false, detached: true });
  for (let x = HARBOR.x0 + 2; x < HARBOR.x1 - 4;) {
    const warehouse = rng.chance(0.55);
    const w = warehouse ? rng.range(13, 20) : rng.range(7, 10);
    const d = warehouse ? rng.range(15, 19) : rng.range(10, 13);
    const cx = x + w / 2, cz = quayFront - d / 2;
    if (occ.rectFree(cx, cz, 0, w, d) && cx + w / 2 < HARBOR.x1) {
      if (warehouse) {
        push({ kind: 'warehouse', x: cx, z: cz, ry: 0, w, d, floors: rng.int(3, 4), style: rng.chance(0.6) ? 'stone' : 'brick', roof: rng.chance(0.6) ? 'gable' : 'hip', roofMat: rng.chance(0.5) ? 'roofTile' : 'slate', shop: false, detached: false });
      } else {
        const style = rng.weighted(STYLE_W);
        push({ kind: 'house', x: cx, z: cz, ry: 0, w, d, floors: rng.int(3, 4), style, roof: pickRoof(rng, style, w, 4), roofMat: rng.chance(0.55) ? 'roofTile' : 'slate', shop: rng.chance(0.7), detached: false });
      }
      x += w + (rng.chance(0.12) ? rng.range(1.5, 3) : 0);
    } else x += 1;
  }

  // --- 2. 通り沿いの町家 ---
  const order = [...STREETS].filter((s) => s.houses).sort((a, b) => (a.kind === 'street' ? -1 : 0) - (b.kind === 'street' ? -1 : 0));
  for (const s of order) {
    for (let i = 0; i < s.pts.length - 1; i++) {
      const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      for (const side of [1, -1]) {
        // 道の左右の法線
        const nx = -dz * side, nz = dx * side;
        // 家の正面は道を向く（-n 方向）
        const ry = Math.atan2(-nx, -nz);
        for (let t = 0; t < len;) {
          const shopStreet = !!s.shops;
          const w = shopStreet ? rng.range(6.5, 10.5) : rng.range(5.6, 9.5);
          const d = rng.range(9, 13);
          const off = s.width / 2 + 0.45 + d / 2;
          const cx = ax + dx * (t + w / 2) + nx * off;
          const cz = az + dz * (t + w / 2) + nz * off;
          const inTown = cx > TOWN.x0 && cx < TOWN.x1 && cz > TOWN.z0 && cz < TOWN.z1 - 18;
          if (inTown && coastDistance(cx, cz) > 8 && terrainSlope(cx, cz) < 0.35 && occ.rectFree(cx, cz, ry, w, d)) {
            const style = rng.weighted(STYLE_W);
            const centrality = 1 - Math.min(1, Math.hypot(cx - PLAZA.cx, cz - PLAZA.cz + 10) / 170);
            const floors = Math.max(2, Math.min(4, Math.round(1.8 + centrality * 2.2 + rng.range(-0.6, 0.6))));
            push({
              kind: 'house', x: cx, z: cz, ry, w, d, floors, style,
              roof: pickRoof(rng, style, w, floors),
              roofMat: rng.chance(0.58) ? 'roofTile' : 'slate',
              shop: shopStreet ? rng.chance(0.75) : rng.chance(0.15),
              detached: false,
            });
            t += w + (rng.chance(0.08) ? rng.range(1.2, 2.5) : 0);
          } else t += 1;
        }
      }
    }
  }

  // --- 3. 裏庭：木・物置・洗濯物・井戸 ---
  const yards: TownPlan['yards'] = [];
  for (let k = 0; k < 2600; k++) {
    const x = rng.range(TOWN.x0 + 2, TOWN.x1 - 2);
    const z = rng.range(TOWN.z0 + 2, TOWN.z1 - 22);
    if (!occ.rectFree(x, z, 0, 5, 5)) continue;
    const kind = rng.weighted<TownPlan['yards'][number]['kind']>([
      ['tree', 36], ['shed', 22], ['laundry', 14], ['well', 4], ['woodpile', 10], ['garden', 14],
    ]);
    if (kind === 'shed') {
      const w = rng.range(3, 4.6), d = rng.range(2.6, 3.6);
      const ry = rng.pick([0, Math.PI / 2, Math.PI, -Math.PI / 2]);
      push({ kind: 'shed', x, z, ry, w, d, floors: 1, style: rng.chance(0.5) ? 'wood' : 'plaster', roof: 'shed', roofMat: 'roofTile', shop: false, detached: true });
      // 物置は低いので 1 階の高さを抑える…は buildHouse 側で floors=1 なら十分
    } else {
      occ.fillRect(x, z, 0, kind === 'tree' ? 3 : 4, kind === 'tree' ? 3 : 4, 1);
      yards.push({ x, z, kind });
    }
  }

  return { houses, occ, yards };
}

/** 郊外の農家・漁師小屋 */
export function planCountryside(rng: RNG, startId: number): HousePlan[] {
  const out: HousePlan[] = [];
  // 道の上には建てない（建物の対角線の半分 + 道幅の半分より近ければ飛ばす）
  const onRoad = (x: number, z: number, w: number, d: number) => {
    const r = Math.hypot(w, d) / 2 + 0.8;
    for (const st of STREETS) for (let i = 0; i < st.pts.length - 1; i++) {
      const [ax, az] = st.pts[i], [bx, bz] = st.pts[i + 1];
      const dx = bx - ax, dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) < st.width / 2 + r) return true;
    }
    return false;
  };
  const add = (x: number, z: number, ry: number, kind: HousePlan['kind'], w: number, d: number, floors: number, style: WallStyle, roof: RoofType) => {
    if (onRoad(x, z, w, d)) return;
    out.push({ id: startId++, kind, x, z, ry, w, d, floors, style, roof, roofMat: rng.chance(0.7) ? 'roofTile' : 'slate', shop: false, detached: true, seed: rng.int(1, 1e9) });
  };
  // 東の浜の漁師小屋
  for (let i = 0; i < 7; i++) {
    const x = 125 + i * 9.5 + rng.range(-1.5, 1.5);
    const z = 52 + Math.sin(i) * 3 + rng.range(-1, 1);
    add(x, z, Math.PI + rng.range(-0.15, 0.15), 'hut', rng.range(4.5, 6), rng.range(4.5, 6), 1, 'wood', rng.chance(0.5) ? 'gable' : 'gableFront');
  }
  // 丘の農家
  const farms: [number, number, number][] = [
    [-60, -215, 0.3], [-110, -240, -0.2], [30, -230, 0.6], [200, -105, -1.2], [230, -150, 0.9],
    [-230, -60, 1.4], [-260, -120, 0.4], [170, -40, 2.6], [-200, -190, 0.8], [80, -260, 2.2],
  ];
  for (const [x, z, ry] of farms) {
    add(x, z, ry, 'house', rng.range(9, 13), rng.range(7, 9), rng.int(1, 2), rng.chance(0.6) ? 'stone' : 'plaster', 'gable');
    // 納屋
    const bx = x + Math.cos(ry) * 14, bz = z - Math.sin(ry) * 14;
    add(bx, bz, ry + Math.PI / 2, 'shed', rng.range(7, 10), rng.range(5, 7), 1, rng.chance(0.5) ? 'wood' : 'stone', 'gable');
  }
  return out;
}

export function streetSegments(): { a: THREE.Vector2; b: THREE.Vector2; width: number; kind: string }[] {
  const segs = [];
  for (const s of STREETS) for (let i = 0; i < s.pts.length - 1; i++) {
    segs.push({ a: new THREE.Vector2(...s.pts[i]), b: new THREE.Vector2(...s.pts[i + 1]), width: s.width, kind: s.kind });
  }
  return segs;
}
