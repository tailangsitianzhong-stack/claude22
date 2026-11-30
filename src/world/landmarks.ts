import * as THREE from 'three';
import { Batcher } from '../core/batcher';
import { RNG } from '../core/noise';
import { CHURCH, FORT, LIGHTHOUSE, PLAZA, TOWNHALL, WINDMILL, MOLE, QUAY_Y } from './layout';
import { terrainHeight } from './terrain';
import { buildHouse, windowUnit, type CityContext } from './house';

/**
 * 街のランドマーク：大聖堂、市庁舎、広場の噴水、灯台、星形要塞、風車、防波堤の灯標。
 */

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** アーチ開口のある壁（Shape + 押し出し）。原点は下端中央、厚みは +Z 方向 */
export function archWall(width: number, height: number, holes: { x: number; y: number; w: number; h: number }[], depth: number) {
  const s = new THREE.Shape();
  s.moveTo(-width / 2, 0);
  s.lineTo(width / 2, 0);
  s.lineTo(width / 2, height);
  s.lineTo(-width / 2, height);
  s.lineTo(-width / 2, 0);
  for (const h of holes) {
    const p = new THREE.Path();
    const r = h.w / 2;
    p.moveTo(h.x - r, h.y);
    p.lineTo(h.x - r, h.y + h.h - r);
    p.absarc(h.x, h.y + h.h - r, r, Math.PI, 0, true);
    p.lineTo(h.x + r, h.y);
    p.lineTo(h.x - r, h.y);
    s.holes.push(p);
  }
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 10 });
}

/** アーチ窓（ガラス + 半円）+Z 面 */
function archWindow(b: Batcher, x: number, y: number, w: number, h: number, z: number, lit: boolean, key = 'trim') {
  const r = w / 2;
  const gk = lit ? 'glassLit' : 'glass';
  b.quad(gk, V(x - r, y, z + 0.02), V(x + r, y, z + 0.02), V(x + r, y + h - r, z + 0.02), V(x - r, y + h - r, z + 0.02), undefined, [[0, 0], [1, 0], [1, 0.8], [0, 0.8]]);
  const g = b.cached(`semi:${r}`, () => new THREE.CircleGeometry(r, 16, 0, Math.PI));
  b.geom(gk, g, x, y + h - r, z + 0.02, { native: true });
  // 額縁
  b.box(key, x - r - 0.15, y + (h - r) / 2, z + 0.1, 0.3, h - r, 0.2, { skip: 32 });
  b.box(key, x + r + 0.15, y + (h - r) / 2, z + 0.1, 0.3, h - r, 0.2, { skip: 32 });
  const ring = b.cached(`ring:${r}`, () => new THREE.RingGeometry(r, r + 0.3, 16, 1, 0, Math.PI));
  b.geom(key, ring, x, y + h - r, z + 0.2, {});
  b.box(key, x, y + h + 0.15, z + 0.18, 0.4, 0.5, 0.25);
  b.box(key, x, y - 0.06, z + 0.15, w + 0.6, 0.14, 0.3);
}

function cross(b: Batcher, x: number, y: number, z: number, s = 1) {
  b.box('gold', x, y + 1.0 * s, z, 0.14 * s, 2.0 * s, 0.14 * s);
  b.box('gold', x, y + 1.35 * s, z, 1.0 * s, 0.14 * s, 0.14 * s);
  b.geom('gold', b.cached('ball', () => new THREE.SphereGeometry(0.35, 12, 8)), x, y, z, { sx: s, sy: s, sz: s });
}

function lathe(b: Batcher, id: string, pts: [number, number][], seg = 20) {
  return b.cached(`lathe:${id}`, () => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg));
}

// ----------------------------------------------------------------
export function buildChurch(b: Batcher) {
  const base = terrainHeight(CHURCH.x, CHURCH.z);
  const rng = new RNG(1700);
  b.push(CHURCH.x, base, CHURCH.z, CHURCH.ry, [0.3, 0.7]);
  const W = 15, L = 40, H = 15;
  // 基壇
  b.box('ashlar', 0, -0.8, 0, W + 18, 2.2, L + 6);
  // 正面の大階段（広場へ）
  const plazaY = terrainHeight(CHURCH.x, CHURCH.z + 30) - base;
  const steps = 7;
  for (let i = 0; i < steps; i++) {
    const top = 0.3 - (i * (0.3 - plazaY)) / steps;
    b.box('trim', 0, (top + plazaY - 0.5) / 2, L / 2 + 3 + 0.2 + i * 0.4, 22, top - plazaY + 0.5, 0.42);
  }
  // 身廊
  b.box('ashlar', 0, H / 2, 0, W, H, L);
  // 付け柱と側窓
  for (const sx of [-1, 1]) {
    for (let i = 0; i <= 8; i++) {
      const z = -L / 2 + (i * L) / 8;
      b.box('trim', sx * (W / 2 + 0.2), H / 2, z, 0.4, H, 0.9);
    }
    b.push(sx * W / 2, 0, 0, sx * Math.PI / 2);
    for (let i = 0; i < 8; i++) {
      const z = -L / 2 + ((i + 0.5) * L) / 8;
      if (z > -14 && z < -2) continue; // 翼廊
      archWindow(b, -z * sx * 1, 6, 2.0, 6.0, 0, rng.chance(0.5));
    }
    b.pop();
  }
  b.box('trim', 0, H + 0.25, 0, W + 1.0, 0.5, L + 0.6);
  // 翼廊
  const TW = 32, TH = 13.5, TL = 12;
  b.box('ashlar', 0, TH / 2, -8, TW, TH, TL);
  b.box('trim', 0, TH + 0.25, -8, TW + 0.8, 0.5, TL + 0.8);
  for (const sx of [-1, 1]) {
    b.push(sx * TW / 2, 0, -8, sx * Math.PI / 2);
    archWindow(b, 0, 5, 3.2, 7.5, 0, true);
    b.geom('rose', b.cached('roseS', () => new THREE.CircleGeometry(1.4, 24)), 0, 11.2, 0.05, { native: true });
    b.pop();
  }
  // 屋根
  b.push(0, 0, 0, Math.PI / 2);
  const ridge = H + 0.5 + 0.55 * (W / 2);
  gable(b, 'roofTile', L + 0.4, W + 1.2, H + 0.5, ridge - H - 0.5);
  b.pop();
  b.push(0, 0, -8, 0);
  gable(b, 'roofTile', TW + 0.4, TL + 1.2, TH + 0.5, 0.55 * (TL / 2 + 0.6));
  b.pop();
  // 後陣（半円）
  const ap = b.cached('apse', () => new THREE.CylinderGeometry(6.8, 6.8, 13, 24, 1, true, Math.PI / 2, Math.PI));
  b.geom('ashlar', ap, 0, 6.5, -L / 2, {});
  const apr = b.cached('apseRoof', () => new THREE.SphereGeometry(7.2, 24, 8, Math.PI, Math.PI, 0, Math.PI / 2));
  b.geom('roofTile', apr, 0, 13, -L / 2, { sy: 0.6 });
  b.box('trim', 0, 13.1, -L / 2 - 0.01, 14.2, 0.4, 0.6);
  // 交差部のドーム
  const domeY = ridge + 0.6;
  const drum = b.cached('drum', () => new THREE.CylinderGeometry(5.6, 5.8, 6, 8, 1));
  b.geom('ashlar', drum, 0, domeY + 3, -8, { ry: Math.PI / 8 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.push(Math.sin(a) * 5.25, 0, -8 + Math.cos(a) * 5.25, a);
    archWindow(b, 0, domeY + 1.2, 1.4, 3.6, 0, rng.chance(0.6));
    b.pop();
  }
  b.cylinder('trim', 0, domeY + 6.2, -8, 6.3, 6.3, 0.5, 16);
  const dome = b.cached('dome', () => new THREE.SphereGeometry(6, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2));
  b.geom('copper', dome, 0, domeY + 6.4, -8, { sy: 1.25 });
  // 頂塔（ランタン）
  b.cylinder('trim', 0, domeY + 14.6, -8, 1.3, 1.4, 2.6, 8);
  b.geom('copper', b.cached('ldome', () => new THREE.SphereGeometry(1.5, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)), 0, domeY + 15.9, -8, { sy: 1.3 });
  cross(b, 0, domeY + 18, -8, 1.1);

  // ---- バロック様式の正面 ----
  const FZ = L / 2;
  const FW = 20, FH = 16.5;
  b.box('ashlar', 0, FH / 2, FZ + 0.6, FW, FH, 1.2);
  b.push(0, 0, FZ + 1.2, 0);
  // 付け柱（2 層）
  for (const x of [-9.4, -6.2, -2.6, 2.6, 6.2, 9.4]) {
    b.box('trim', x, FH / 2, 0.25, 1.0, FH, 0.5);
    b.box('trim', x, 0.4, 0.3, 1.4, 0.8, 0.6);
    b.box('trim', x, FH - 0.6, 0.35, 1.3, 0.5, 0.7);
  }
  b.box('trim', 0, FH + 0.35, 0.3, FW + 1.2, 0.7, 1.4);
  b.box('trim', 0, FH + 0.85, 0.2, FW + 0.6, 0.35, 1.0);
  // 正面扉
  const dw = 3.6, dh = 6.8;
  b.quad('door', V(-dw / 2, 0, 0.02), V(dw / 2, 0, 0.02), V(dw / 2, dh - dw / 2, 0.02), V(-dw / 2, dh - dw / 2, 0.02), 0x4a2e1c, [[0, 0], [1, 0], [1, 0.78], [0, 0.78]]);
  b.geom('woodDark', b.cached('dhalf', () => new THREE.CircleGeometry(dw / 2, 16, 0, Math.PI)), 0, dh - dw / 2, 0.02, {});
  b.geom('trim', b.cached('dring', () => new THREE.RingGeometry(dw / 2, dw / 2 + 0.5, 16, 1, 0, Math.PI)), 0, dh - dw / 2, 0.35, {});
  for (const sx of [-1, 1]) {
    b.cylinder('trim', sx * (dw / 2 + 0.75), (dh - 0.4) / 2, 0.6, 0.32, 0.36, dh - 0.4, 14);
    b.box('trim', sx * (dw / 2 + 0.75), dh - 0.2, 0.6, 0.9, 0.4, 0.9);
  }
  // 扉上のペディメント（三角破風）
  b.box('trim', 0, dh + 0.35, 0.6, dw + 3, 0.5, 1.0);
  pediment(b, 0, dh + 0.6, 0.6, dw + 3.2, 1.4, 0.9);
  // 側扉と壁龕
  for (const sx of [-1, 1]) {
    b.quad('door', V(sx * 4.4 - 0.9, 0, 0.02), V(sx * 4.4 + 0.9, 0, 0.02), V(sx * 4.4 + 0.9, 3.8, 0.02), V(sx * 4.4 - 0.9, 3.8, 0.02), 0x4a2e1c, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    b.box('trim', sx * 4.4, 4.1, 0.3, 2.6, 0.5, 0.6);
    archWindow(b, sx * 4.4, 7.6, 1.6, 4.5, 0, false);
    // 壁龕の聖人像（簡略化した立像）
    b.box('trim', sx * 7.8, 9.5, 0.1, 1.6, 4.2, 0.2);
    b.cylinder('trim', sx * 7.8, 8.6, 0.55, 0.3, 0.42, 2.3, 10);
    b.geom('trim', b.cached('head', () => new THREE.SphereGeometry(0.28, 10, 8)), sx * 7.8, 10.0, 0.55, {});
    b.box('trim', sx * 7.8, 7.35, 0.55, 1.0, 0.3, 0.8);
  }
  archWindow(b, 0, 9.2, 2.6, 5.6, 0, true);
  b.pop();
  // 上層（小さめの正面 + 渦巻き）
  const UW = 11, UH = 7.5;
  b.box('ashlar', 0, FH + 1 + UH / 2, FZ + 0.6, UW, UH, 1.2);
  b.push(0, FH + 1, FZ + 1.2, 0);
  for (const x of [-5, -2.3, 2.3, 5]) b.box('trim', x, UH / 2, 0.22, 0.8, UH, 0.44);
  b.geom('rose', b.cached('rose', () => new THREE.CircleGeometry(2.1, 32)), 0, UH / 2 + 0.3, 0.06, { native: true });
  b.geom('trim', b.cached('roseRing', () => new THREE.RingGeometry(2.1, 2.6, 32)), 0, UH / 2 + 0.3, 0.3, {});
  // 渦巻き（ボリュート）
  for (const sx of [-1, 1]) {
    const v = b.cached('volute', () => new THREE.CylinderGeometry(3.6, 3.6, 0.9, 16, 1, false, 0, Math.PI / 2));
    b.geom('trim', v, sx * UW / 2, 0, -0.5, { rx: Math.PI / 2, rz: sx > 0 ? 0 : Math.PI / 2, ry: 0 });
    b.geom('trim', b.cached('scroll', () => new THREE.TorusGeometry(0.6, 0.22, 8, 16)), sx * (UW / 2 + 3.1), 0.7, -0.1, {});
    // 上の小尖塔（オベリスク）
    b.box('trim', sx * (FW / 2 - 0.4), 0.4, -0.3, 1.2, 0.8, 1.2);
    b.cylinder('trim', sx * (FW / 2 - 0.4), 1.6, -0.3, 0.12, 0.45, 1.8, 4, { ry: Math.PI / 4 });
    b.geom('gold', b.cached('ball', () => new THREE.SphereGeometry(0.35, 12, 8)), sx * (FW / 2 - 0.4), 2.7, -0.3, {});
  }
  b.box('trim', 0, UH + 0.3, 0.2, UW + 0.8, 0.6, 1.0);
  pediment(b, 0, UH + 0.6, 0.0, UW + 1.2, 2.8, 1.4);
  cross(b, 0, UH + 3.6, 0, 1.0);
  b.pop();

  // ---- 鐘楼 ----
  const TX = 13.2, TZ = 13;
  const TWd = 7, TH2 = 27;
  b.box('ashlar', TX, TH2 / 2, TZ, TWd, TH2, TWd);
  for (const y of [9, 18]) b.box('trim', TX, y, TZ, TWd + 0.4, 0.45, TWd + 0.4);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box('trim', TX + sx * (TWd / 2 - 0.3), TH2 / 2, TZ + sz * (TWd / 2 - 0.3), 0.75, TH2, 0.75);
  // 時計
  for (const a of [0, Math.PI / 2]) {
    b.push(TX, 0, TZ, a);
    b.geom('clock', b.cached('clock', () => new THREE.CircleGeometry(1.5, 28)), 0, 21.5, TWd / 2 + 0.06, { native: true });
    b.geom('trim', b.cached('clockRing', () => new THREE.RingGeometry(1.5, 1.85, 28)), 0, 21.5, TWd / 2 + 0.1, {});
    windowUnit(b, 0, 12, 1.0, 2.4, TWd / 2, { lit: false, shutters: null, shuttersClosed: false, trimKey: 'trim', keystone: true, flower: false, rng });
    b.pop();
  }
  // 鐘室（各面にアーチ開口）
  const BY = TH2, BH = 7;
  const bel = b.cached('belfry', () => archWall(TWd, BH, [{ x: 0, y: 0.9, w: 3.0, h: 5.2 }], 0.8));
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    b.push(TX + Math.sin(a) * (TWd / 2 - 0.8), BY, TZ + Math.cos(a) * (TWd / 2 - 0.8), a);
    b.geom('ashlar', bel, 0, 0, 0, {});
    b.box('iron', 0, 1.4, 0.7, 2.9, 0.06, 0.06);
    b.pop();
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box('trim', TX + sx * (TWd / 2 - 0.25), BY + BH / 2, TZ + sz * (TWd / 2 - 0.25), 0.9, BH, 0.9);
  b.box('ashlar', TX, BY + 0.2, TZ, TWd - 0.2, 0.4, TWd - 0.2);
  // 鐘
  const bell = lathe(b, 'bell', [[0.05, 1.6], [0.55, 1.5], [0.65, 1.0], [0.8, 0.3], [1.05, 0.0], [0.95, -0.05], [0.0, -0.05]]);
  b.geom('gold', bell, TX, BY + 2.3, TZ, { color: 0x9a7a4a });
  b.box('woodDark', TX, BY + 4.0, TZ, TWd - 1, 0.35, 0.35);
  b.box('trim', TX, BY + BH + 0.3, TZ, TWd + 0.8, 0.6, TWd + 0.8);
  // 八角形の上部 + 玉ねぎ屋根
  b.cylinder('ashlar', TX, BY + BH + 2.2, TZ, 2.6, 2.9, 3.4, 8, { ry: Math.PI / 8 });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    b.push(TX + Math.sin(a) * 2.5, 0, TZ + Math.cos(a) * 2.5, a);
    archWindow(b, 0, BY + BH + 1.0, 0.9, 2.2, 0, false);
    b.pop();
  }
  const onion = lathe(b, 'onion', [[0.0, 0], [2.9, 0], [3.3, 0.9], [3.0, 2.0], [2.0, 3.2], [0.9, 4.2], [0.45, 5.2], [0.3, 6.0], [0, 6.2]], 24);
  b.geom('copper', onion, TX, BY + BH + 3.9, TZ, {});
  b.cylinder('trim', TX, BY + BH + 10.6, TZ, 0.6, 0.7, 1.2, 8);
  b.geom('copper', lathe(b, 'onion2', [[0, 0], [0.8, 0], [0.9, 0.5], [0.5, 1.2], [0.15, 1.8], [0, 2.0]]), TX, BY + BH + 11.2, TZ, {});
  cross(b, TX, BY + BH + 13.3, TZ, 1.0);

  b.pop();
  return { base, bellTop: new THREE.Vector3(CHURCH.x + TX, base + BY + BH + 13, CHURCH.z + TZ) };
}

/** 切妻（棟は X 方向）*/
function gable(b: Batcher, key: string, w: number, d: number, yE: number, ph: number) {
  const X = w / 2, D = d / 2, yr = yE + ph;
  b.quad(key, V(-X, yE, D), V(X, yE, D), V(X, yr, 0), V(-X, yr, 0));
  b.quad(key, V(X, yE, -D), V(-X, yE, -D), V(-X, yr, 0), V(X, yr, 0));
  b.tri('ashlar', V(X - 0.3, yE, D - 0.6), V(X - 0.3, yE, -D + 0.6), V(X - 0.3, yr - 0.1, 0));
  b.tri('ashlar', V(-X + 0.3, yE, -D + 0.6), V(-X + 0.3, yE, D - 0.6), V(-X + 0.3, yr - 0.1, 0));
  b.box(key, 0, yr + 0.05, 0, w, 0.2, 0.4, { color: 0xd0d0d0 });
}

/** 三角破風（正面 +Z）。y: 底辺の高さ */
function pediment(b: Batcher, x: number, y: number, z: number, w: number, h: number, depth: number) {
  const hw = w / 2;
  b.tri('ashlar', V(x - hw, y, z + depth / 2), V(x + hw, y, z + depth / 2), V(x, y + h, z + depth / 2));
  b.tri('ashlar', V(x + hw, y, z - depth / 2), V(x - hw, y, z - depth / 2), V(x, y + h, z - depth / 2));
  const len = Math.hypot(hw, h);
  const a = Math.atan2(h, hw);
  b.box('trim', x - hw / 2, y + h / 2 + 0.1, z, len + 0.4, 0.3, depth + 0.3, { rz: a });
  b.box('trim', x + hw / 2, y + h / 2 + 0.1, z, len + 0.4, 0.3, depth + 0.3, { rz: -a });
  b.box('trim', x, y, z, w + 0.4, 0.3, depth + 0.3);
}

// ----------------------------------------------------------------
export function buildTownHall(b: Batcher, flags: FlagSpot[]) {
  const base = terrainHeight(TOWNHALL.x, TOWNHALL.z) + 0.25;
  const rng = new RNG(1750);
  b.push(TOWNHALL.x, base, TOWNHALL.z, TOWNHALL.ry, [0.1, 0.4]);
  const W = 30, D = 16, G = 5.2, F = 4.3;
  const top = G + 2 * F;
  b.box('ashlar', 0, -0.6, 0, W + 1, 1.4, D + 1);
  // 1 階（奥のホール）
  b.box('ashlar', 0, G / 2, -1.8, W, G, D - 3.6);
  // アーケード
  const holes: { x: number; y: number; w: number; h: number }[] = [];
  for (let i = 0; i < 7; i++) holes.push({ x: -W / 2 + (W * (i + 0.5)) / 7, y: 0, w: 2.9, h: 4.2 });
  b.geom('ashlar', b.cached('arcade', () => archWall(W, G, holes, 0.9)), 0, 0, D / 2 - 0.9, {});
  b.geom('ashlar', b.cached('arcadeSide', () => archWall(3.6, G, [{ x: 0, y: 0, w: 2.2, h: 4.0 }], 0.9)), W / 2 - 0.45, 0, D / 2 - 1.8, { ry: Math.PI / 2 });
  b.geom('ashlar', b.cached('arcadeSide', () => archWall(3.6, G, [{ x: 0, y: 0, w: 2.2, h: 4.0 }], 0.9)), -W / 2 + 0.45, 0, D / 2 - 1.8, { ry: -Math.PI / 2 });
  // アーケード奥の扉と窓
  b.push(0, 0, D / 2 - 3.6, 0);
  for (let i = 0; i < 7; i++) {
    const x = -W / 2 + (W * (i + 0.5)) / 7;
    if (i === 3) {
      b.quad('door', V(x - 1.0, 0, 0.02), V(x + 1.0, 0, 0.02), V(x + 1.0, 3.3, 0.02), V(x - 1.0, 3.3, 0.02), 0x3a2418, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    } else {
      windowUnit(b, x, 1.0, 1.2, 2.2, 0, { lit: rng.chance(0.5), shutters: null, shuttersClosed: false, trimKey: 'trim', keystone: true, flower: false, rng });
    }
  }
  b.pop();
  // 上階
  b.box('ashlar', 0, G + F, 0, W, 2 * F, D);
  b.box('trim', 0, G + 0.1, 0, W + 0.3, 0.35, D + 0.3);
  b.box('trim', 0, G + F, 0, W + 0.15, 0.2, D + 0.15);
  // 中央の張り出し（リザリット）
  b.box('ashlar', 0, G + F, D / 2 + 0.4, 9.6, 2 * F, 0.8);
  for (const x of [-4.6, -1.6, 1.6, 4.6]) b.box('trim', x, G + F, D / 2 + 0.9, 0.6, 2 * F, 0.3);
  for (const side of [1, -1]) {
    b.push(0, 0, 0, side === 1 ? 0 : Math.PI);
    for (let f = 0; f < 2; f++) {
      const yb = G + f * F;
      for (let i = 0; i < 7; i++) {
        const x = -W / 2 + (W * (i + 0.5)) / 7;
        const z = side === 1 && Math.abs(x) < 4.8 ? D / 2 + 0.8 : D / 2;
        const isBal = side === 1 && f === 0 && i === 3;
        windowUnit(b, x, yb + (isBal ? 0.1 : 0.9), 1.25, isBal ? 2.9 : f === 0 ? 2.4 : 2.0, z, {
          lit: rng.chance(0.55), shutters: null, shuttersClosed: false, trimKey: 'trim', keystone: f === 1, flower: false, rng,
        });
        if (f === 0) pediment(b, x, yb + (isBal ? 3.3 : 3.6), z + 0.15, 1.9, 0.6, 0.3);
      }
    }
    b.pop();
  }
  // 中央のバルコニー
  b.box('trim', 0, G + 0.05, D / 2 + 1.6, 4.2, 0.22, 1.6);
  for (let i = 0; i <= 26; i++) b.box('iron', -2.0 + (i / 26) * 4, G + 0.6, D / 2 + 2.35, 0.03, 1.0, 0.03);
  b.box('iron', 0, G + 1.1, D / 2 + 2.35, 4.1, 0.06, 0.06);
  // 軒と破風（時計）
  b.box('trim', 0, top + 0.2, 0, W + 0.8, 0.45, D + 0.8);
  pediment(b, 0, top + 0.4, D / 2 + 0.6, 10.4, 3.2, 1.2);
  b.geom('clock', b.cached('clock2', () => new THREE.CircleGeometry(1.0, 28)), 0, top + 1.6, D / 2 + 1.25, { native: true });
  // 寄棟屋根
  hipLocal(b, 'slate', W + 0.8, D + 0.8, top + 0.4, 4.4);
  // 屋上の小塔（クーポラ）
  b.box('trim', 0, top + 4.9, 0, 3.2, 1.0, 3.2);
  b.cylinder('painted', 0, top + 6.6, 0, 1.5, 1.5, 2.6, 8, { color: 0xf0ece4 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    b.box('trim', Math.sin(a) * 1.5, top + 6.6, Math.cos(a) * 1.5, 0.25, 2.6, 0.25);
  }
  b.geom('copper', b.cached('cdome', () => new THREE.SphereGeometry(1.75, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)), 0, top + 7.9, 0, { sy: 1.4 });
  b.cylinder('iron', 0, top + 12, 0, 0.06, 0.08, 6, 6);
  b.pop();
  flags.push({ pos: new THREE.Vector3(TOWNHALL.x, base + top + 14.6, TOWNHALL.z), w: 3.2, h: 2.0, kind: 'town' });
}

function hipLocal(b: Batcher, key: string, w: number, d: number, yE: number, ph: number) {
  const X = w / 2, D = d / 2, yr = yE + ph, rx = Math.max(0.1, X - D);
  b.quad(key, V(-X, yE, D), V(X, yE, D), V(rx, yr, 0), V(-rx, yr, 0));
  b.quad(key, V(X, yE, -D), V(-X, yE, -D), V(-rx, yr, 0), V(rx, yr, 0));
  b.tri(key, V(X, yE, D), V(X, yE, -D), V(rx, yr, 0));
  b.tri(key, V(-X, yE, -D), V(-X, yE, D), V(-rx, yr, 0));
}

// ----------------------------------------------------------------
export function buildFountain(b: Batcher) {
  const x = PLAZA.cx, z = PLAZA.cz;
  const base = terrainHeight(x, z);
  b.push(x, base, z, Math.PI / 8);
  // 八角の水盤
  const rim = new THREE.Shape();
  const hole = new THREE.Path();
  for (let i = 0; i <= 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const p = [Math.cos(a) * 5.2, Math.sin(a) * 5.2];
    const q = [Math.cos(a) * 4.6, Math.sin(a) * 4.6];
    if (i === 0) { rim.moveTo(p[0], p[1]); hole.moveTo(q[0], q[1]); } else { rim.lineTo(p[0], p[1]); hole.lineTo(q[0], q[1]); }
  }
  rim.holes.push(hole);
  const rg = b.cached('frim', () => new THREE.ExtrudeGeometry(rim, { depth: 0.85, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 1 }));
  b.geom('trim', rg, 0, 0, 0, { rx: -Math.PI / 2 });
  b.cylinder('pool', 0, 0.62, 0, 4.65, 4.65, 0.05, 8);
  b.cylinder('ashlar', 0, 0.1, 0, 4.7, 4.7, 0.2, 8);
  // 中央の台座と鉢
  b.cylinder('trim', 0, 1.0, 0, 1.0, 1.3, 2.0, 8);
  const bowl = lathe(b, 'fbowl', [[0.3, 0], [0.9, 0.1], [2.2, 0.55], [2.5, 0.85], [2.3, 0.9], [0.3, 0.6]], 24);
  b.geom('trim', bowl, 0, 2.0, 0, {});
  b.cylinder('pool', 0, 2.82, 0, 2.2, 2.2, 0.04, 24);
  b.cylinder('trim', 0, 3.9, 0, 0.35, 0.5, 2.0, 12);
  const bowl2 = lathe(b, 'fbowl2', [[0.2, 0], [0.5, 0.1], [1.1, 0.35], [1.25, 0.55], [1.1, 0.58], [0.2, 0.4]], 20);
  b.geom('trim', bowl2, 0, 4.8, 0, {});
  b.cylinder('trim', 0, 5.8, 0, 0.18, 0.28, 1.4, 10);
  // 頂上の金の太陽
  b.geom('gold', b.cached('sunball', () => new THREE.IcosahedronGeometry(0.55, 1)), 0, 6.9, 0, {});
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    b.box('gold', Math.cos(a) * 0.75, 6.9 + Math.sin(a) * 0.75, 0, 0.5, 0.1, 0.08, { rz: a });
  }
  // 水盤の縁から噴き出す獅子の口（簡略）
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    b.box('trim', Math.cos(a) * 1.15, 1.6, Math.sin(a) * 1.15, 0.4, 0.4, 0.4, { ry: -a });
  }
  b.pop();
  return new THREE.Vector3(x, base, z);
}

// ----------------------------------------------------------------
export interface FlagSpot { pos: THREE.Vector3; w: number; h: number; kind: 'kingdom' | 'merchant' | 'town'; }

export function buildLighthouse(ctx: CityContext) {
  const b = ctx.b;
  const x = LIGHTHOUSE.x, z = LIGHTHOUSE.z;
  const g = terrainHeight(x, z);
  b.push(x, g, z, 0.4);
  b.cylinder('rubble', 0, 0.2, 0, 5.0, 5.6, 3.0, 12);
  b.cylinder('trim', 0, 1.9, 0, 4.5, 4.9, 0.4, 16);
  const TH = 22;
  b.cylinder('plaster', 0, 2 + TH / 2, 0, 2.6, 3.7, TH, 24, { color: 0xf3efe6 });
  for (const y of [8, 15]) b.cylinder('trim', 0, 2 + y, 0, 3.7 - (y / TH) * 1.1 + 0.15, 3.7 - (y / TH) * 1.1 + 0.15, 0.4, 24);
  // 赤い帯
  b.cylinder('plaster', 0, 2 + 11.5, 0, 3.15, 3.2, 2.0, 24, { color: 0xb03a2a });
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7;
    const y = 2 + 4 + i * 4.5;
    const r = 3.7 - ((y - 2) / TH) * 1.1;
    b.push(Math.sin(a) * r, 0, Math.cos(a) * r, a);
    windowUnit(b, 0, y, 0.6, 1.1, 0.02, { lit: i % 2 === 0, shutters: null, shuttersClosed: false, trimKey: 'trim', keystone: false, flower: false, rng: new RNG(i) });
    b.pop();
  }
  b.box('door', 0, 2.0 + 1.2, 3.62, 1.2, 2.4, 0.1);
  // 回廊
  const gy = 2 + TH;
  b.cylinder('trim', 0, gy + 0.2, 0, 3.9, 3.6, 0.45, 24);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    b.box('trim', Math.sin(a) * 2.8, gy - 0.4, Math.cos(a) * 2.8, 0.4, 0.9, 1.4, { ry: a, rx: 0.3 });
  }
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    b.box('iron', Math.sin(a) * 3.75, gy + 0.95, Math.cos(a) * 3.75, 0.05, 1.1, 0.05);
  }
  const rail = b.cached('lhrail', () => new THREE.TorusGeometry(3.75, 0.05, 6, 48));
  b.geom('iron', rail, 0, gy + 1.5, 0, { rx: Math.PI / 2 });
  // 灯室
  b.cylinder('trim', 0, gy + 0.9, 0, 2.1, 2.1, 1.0, 16);
  b.cylinder('glassLit', 0, gy + 2.9, 0, 1.95, 1.95, 3.0, 16, { open: true });
  b.cylinder('lamp', 0, gy + 2.6, 0, 0.7, 0.7, 1.2, 12);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.box('iron', Math.sin(a) * 1.98, gy + 2.9, Math.cos(a) * 1.98, 0.09, 3.0, 0.09);
  }
  b.cylinder('copper', 0, gy + 5.4, 0, 0.25, 2.4, 2.0, 16);
  b.geom('copper', b.cached('ball', () => new THREE.SphereGeometry(0.35, 12, 8)), 0, gy + 6.6, 0, {});
  b.box('iron', 0, gy + 7.4, 0, 0.05, 1.4, 0.05);
  b.box('iron', 0.3, gy + 7.8, 0, 0.8, 0.3, 0.02);
  b.pop();
  // 灯台守の家
  buildHouse(ctx, { id: 9000, kind: 'house', x: x - 13, z: z - 6, ry: 0.4 + Math.PI, w: 9, d: 7, floors: 1, style: 'stone', roof: 'gable', roofMat: 'slate', shop: false, detached: true, seed: 42 });
  return new THREE.Vector3(x, g + gy + 2.8, z);
}

// ----------------------------------------------------------------
export function buildFort(ctx: CityContext, flags: FlagSpot[], cannons: THREE.Vector3[]) {
  const b = ctx.b;
  const cx = FORT.x, cz = FORT.z, y0 = FORT.y;
  // 町へ向いた門の方向（北東）
  const gateDir = Math.atan2(-242 - cx, 70 - cz);
  const N = 5;
  const off = gateDir + Math.PI / N; // 城壁の中央が門になるよう稜堡をずらす
  const outer: THREE.Vector2[] = [];
  const tips: { p: THREE.Vector2; a: number }[] = [];
  for (let i = 0; i < N; i++) {
    const a = off + (i / N) * Math.PI * 2;
    const pt = (ang: number, r: number) => new THREE.Vector2(Math.sin(ang) * r, Math.cos(ang) * r);
    outer.push(pt(a - 0.3, 31), pt(a - 0.2, 36), pt(a, 50), pt(a + 0.2, 36), pt(a + 0.3, 31));
    tips.push({ p: pt(a, 50), a });
  }
  const inner = outer.map((p) => p.clone().multiplyScalar((p.length() - 8) / p.length()));
  // 押し出し用の形状（shape の y = -z）
  const shp = new THREE.Shape(outer.map((p) => new THREE.Vector2(p.x, -p.y)));
  shp.holes.push(new THREE.Path(inner.map((p) => new THREE.Vector2(p.x, -p.y)).reverse()));
  const H = 13.5;
  const wallGeo = new THREE.ExtrudeGeometry(shp, { depth: H, bevelEnabled: false });
  wallGeo.rotateX(-Math.PI / 2);
  b.push(cx, 0, cz, 0, [0, 0]);
  b.geom('rubble', wallGeo, 0, y0 - 10, 0, {});
  wallGeo.dispose();
  // 塁壁の内側（稜堡の中）を土で埋めた台地
  const fill = new THREE.ExtrudeGeometry(new THREE.Shape(inner.map((p) => new THREE.Vector2(p.x, -p.y))), { depth: 10, bevelEnabled: false });
  fill.rotateX(-Math.PI / 2);
  b.geom('cobble', fill, 0, y0 - 10, 0, {});
  fill.dispose();
  // 胸壁（外周に沿って銃眼付きのパラペット）
  const topY = y0 + 3.5;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i], c = outer[(i + 1) % outer.length];
    const len = a.distanceTo(c);
    const dir = c.clone().sub(a).normalize();
    const nrm = new THREE.Vector2(dir.y, -dir.x); // 外向き
    const ang = Math.atan2(dir.x, dir.y);
    const n = Math.max(1, Math.floor(len / 4));
    for (let k = 0; k < n; k++) {
      const t0 = (k / n) * len, t1 = ((k + 1) / n) * len;
      const seg = t1 - t0 - 1.2;
      const m = a.clone().addScaledVector(dir, (t0 + t1) / 2).addScaledVector(nrm, -0.7);
      b.box('ashlar', m.x, topY + 0.75, m.y, 1.3, 1.5, seg, { ry: ang });
    }
    // 外周の帯石
    const mid = a.clone().add(c).multiplyScalar(0.5).addScaledVector(nrm, 0.15);
    b.box('trim', mid.x, topY - 1.6, mid.y, 0.6, 0.5, len + 0.3, { ry: ang });
  }
  // 稜堡の先端の見張り小塔（エショーゲット）と大砲
  for (const t of tips) {
    const p = t.p.clone().multiplyScalar(0.99);
    b.cylinder('ashlar', p.x, topY + 1.4, p.y, 1.0, 1.0, 2.6, 12);
    b.cylinder('slate', p.x, topY + 3.5, p.y, 0.05, 1.3, 1.8, 12);
    b.cylinder('ashlar', p.x, topY - 0.4, p.y, 0.3, 1.0, 1.2, 12);
    b.geom('gold', b.cached('ball', () => new THREE.SphereGeometry(0.35, 12, 8)), p.x, topY + 4.5, p.y, { sx: 0.5, sy: 0.5, sz: 0.5 });
    for (const da of [-0.12, 0.12]) {
      const cp = new THREE.Vector2(Math.sin(t.a + da) * 38, Math.cos(t.a + da) * 38);
      cannon(b, cp.x, y0 + 3.5, cp.y, t.a + da);
      cannons.push(new THREE.Vector3(cx + cp.x, y0 + 3.5, cz + cp.y));
    }
  }
  // 塁壁の上面（通路）を内側から上がるスロープ
  for (let i = 0; i < N; i++) {
    const a = off + ((i + 0.5) / N) * Math.PI * 2 + Math.PI;
    if (i === 0) continue;
    const r = 18;
    b.box('rubble', Math.sin(a) * r, y0 + 1.4, Math.cos(a) * r, 4, 0.6, 10, { ry: a, rx: 0.33 });
  }
  // 門
  const gx = Math.sin(gateDir) * 27.5, gz = Math.cos(gateDir) * 27.5;
  b.push(gx, y0, gz, gateDir);
  const gate = b.cached('fortGate', () => archWall(9, 6.5, [{ x: 0, y: -0.01, w: 3.6, h: 4.8 }], 2.0));
  b.geom('ashlar', gate, 0, -0.4, 2.2, {});
  b.quad('door', V(-1.8, -0.4, 2.15), V(1.8, -0.4, 2.15), V(1.8, 4.4, 2.15), V(-1.8, 4.4, 2.15), 0x5a3a22, [[0, 0], [2, 0], [2, 1], [0, 1]]);
  pediment(b, 0, 6.4, 3.2, 9.4, 2.0, 0.8);
  b.box('trim', -2.6, 3.0, 4.35, 0.7, 6.0, 0.4);
  b.box('trim', 2.6, 3.0, 4.35, 0.7, 6.0, 0.4);
  // 跳ね橋（木）
  b.box('wood', 0, -0.25, 9, 3.4, 0.3, 9);
  b.box('iron', -1.6, 2.5, 6.0, 0.06, 6.5, 0.06, { rx: 0.6 });
  b.box('iron', 1.6, 2.5, 6.0, 0.06, 6.5, 0.06, { rx: 0.6 });
  b.pop();
  // 中庭の敷石
  b.cylinder('flagstone', 0, y0 + 0.02, 0, 27, 27, 0.08, 20);
  b.pop();
  // 兵舎・火薬庫・司令官邸
  const toW = (lx: number, lz: number) => [cx + lx, cz + lz] as const;
  const [b1x, b1z] = toW(Math.sin(gateDir + Math.PI) * 12, Math.cos(gateDir + Math.PI) * 12);
  buildHouse(ctx, { id: 9100, kind: 'house', x: b1x, z: b1z, ry: gateDir, w: 22, d: 9, floors: 2, style: 'stone', roof: 'gable', roofMat: 'slate', shop: false, detached: true, seed: 901 });
  const [b2x, b2z] = toW(Math.sin(gateDir + 2.2) * 13, Math.cos(gateDir + 2.2) * 13);
  buildHouse(ctx, { id: 9101, kind: 'house', x: b2x, z: b2z, ry: gateDir + 2.2 + Math.PI, w: 16, d: 8, floors: 2, style: 'stone', roof: 'hip', roofMat: 'slate', shop: false, detached: true, seed: 902 });
  const [b3x, b3z] = toW(Math.sin(gateDir - 2.2) * 13, Math.cos(gateDir - 2.2) * 13);
  // 火薬庫：分厚い石造りの低い建物
  b.push(b3x, y0, b3z, gateDir - 2.2);
  b.box('ashlar', 0, 2.0, 0, 8, 4, 6);
  b.push(0, 0, 0, Math.PI / 2);
  b.quad('rubble', V(-4.2, 4, 3.4), V(4.2, 4, 3.4), V(4.2, 6.2, 0), V(-4.2, 6.2, 0));
  b.quad('rubble', V(4.2, 4, -3.4), V(-4.2, 4, -3.4), V(-4.2, 6.2, 0), V(4.2, 6.2, 0));
  b.pop();
  b.box('door', 0, 1.2, 3.02, 1.4, 2.4, 0.06);
  b.pop();
  // 旗竿
  b.cylinder('woodDark', cx, y0 + 9, cz, 0.12, 0.2, 18, 8);
  b.geom('gold', b.cached('ball', () => new THREE.SphereGeometry(0.35, 12, 8)), cx, y0 + 18.2, cz, {});
  flags.push({ pos: new THREE.Vector3(cx, y0 + 17.6, cz), w: 6.5, h: 4.2, kind: 'kingdom' });
  // 砲弾の山
  for (let k = 0; k < 4; k++) {
    const a = gateDir + 0.8 + k * 1.3;
    cannonballs(b, cx + Math.sin(a) * 20, y0, cz + Math.cos(a) * 20);
  }
  return { gateDir };
}

export function cannon(b: Batcher, x: number, y: number, z: number, ry: number) {
  b.push(x, y, z, ry);
  b.box('woodDark', -0.42, 0.42, 0, 0.16, 0.5, 1.8);
  b.box('woodDark', 0.42, 0.42, 0, 0.16, 0.5, 1.8);
  b.box('woodDark', 0, 0.3, 0, 0.7, 0.2, 1.6);
  for (const sx of [-1, 1]) for (const sz of [-0.6, 0.6]) b.cylinder('woodDark', sx * 0.55, 0.3, sz, 0.3, 0.3, 0.12, 12, { rz: Math.PI / 2 });
  b.cylinder('iron', 0, 0.75, 0.35, 0.18, 0.27, 2.6, 12, { rx: Math.PI / 2 - 0.06 });
  b.geom('iron', b.cached('cball', () => new THREE.SphereGeometry(0.29, 10, 8)), 0, 0.77, -0.95, {});
  b.pop();
}

function cannonballs(b: Batcher, x: number, y: number, z: number) {
  const g = b.cached('cball2', () => new THREE.SphereGeometry(0.15, 8, 6));
  for (let l = 0; l < 4; l++) {
    const n = 4 - l;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      b.geom('iron', g, x + (i - (n - 1) / 2) * 0.3, y + 0.15 + l * 0.22, z + (j - (n - 1) / 2) * 0.3, {});
    }
  }
}

// ----------------------------------------------------------------
/** 風車：塔は静的、羽根は回転する別グループ */
export function buildWindmill(b: Batcher, specs: ConstructorParameters<typeof Batcher>[0]) {
  const x = WINDMILL.x, z = WINDMILL.z;
  const g = terrainHeight(x, z);
  const face = -0.75; // 町と海の方へ向ける
  b.push(x, g, z, face);
  b.cylinder('rubble', 0, 0.3, 0, 4.6, 4.8, 1.6, 16);
  b.cylinder('plaster', 0, 6.0, 0, 3.0, 4.1, 11, 20, { color: 0xf0ebe0 });
  b.box('door', 0, 2.3, 3.95, 1.2, 2.3, 0.1, { rx: -0.05 });
  for (const [y, a] of [[5, 0.6], [8.5, -0.8], [6.5, 2.6]] as const) {
    const r = 4.1 - ((y - 0.5) / 11) * 1.1;
    b.push(Math.sin(a) * r, 0, Math.cos(a) * r, a);
    windowUnit(b, 0, y, 0.6, 0.9, 0.02, { lit: false, shutters: 0x3f5f3c, shuttersClosed: false, trimKey: 'trim', keystone: false, flower: false, rng: new RNG(3) });
    b.pop();
  }
  b.cylinder('woodDark', 0, 11.6, 0, 3.3, 3.3, 0.3, 20);
  const cap = lathe(b, 'mcap', [[0, 0], [3.4, 0], [3.3, 1.2], [2.6, 2.6], [1.4, 3.5], [0, 3.8]], 20);
  b.geom('straw', cap, 0, 11.7, 0, {});
  b.box('woodDark', 0, 12.6, 3.4, 0.5, 0.5, 2.4);
  b.pop();

  // 羽根
  const sb = new Batcher(specs, 100000);
  sb.push(0, 0, 0, 0);
  sb.cylinder('woodDark', 0, 0, 0, 0.5, 0.5, 0.9, 12, { rx: Math.PI / 2 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    sb.push(0, 0, 0.3, 0);
    const m = new THREE.Matrix4().makeRotationZ(a);
    sb.pushMatrix(m);
    sb.box('woodDark', 0, 6.2, 0, 0.32, 12.4, 0.26);
    for (let k = 0; k < 10; k++) sb.box('woodDark', 0.9, 2.2 + k * 1.05, 0.02, 1.9, 0.08, 0.08);
    sb.box('woodDark', 1.85, 7.0, 0.02, 0.1, 9.6, 0.1);
    sb.quad('sail', V(0.15, 2.2, 0.08), V(1.85, 2.2, 0.08), V(1.85, 11.8, 0.08), V(0.15, 11.8, 0.08), undefined, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    sb.pop();
    sb.pop();
  }
  sb.pop();
  const sails = sb.build('windmillSails');
  const pivot = new THREE.Group();
  pivot.add(sails);
  const hub = new THREE.Vector3(0, 12.6, 4.7).applyAxisAngle(new THREE.Vector3(0, 1, 0), face);
  pivot.position.set(x + hub.x, g + hub.y, z + hub.z);
  pivot.rotation.y = face;
  return { pivot, sails };
}

// ----------------------------------------------------------------
export function buildMole(b: Batcher, lamps: THREE.Vector3[]) {
  const top = 3.4;
  for (let i = 0; i < MOLE.length - 1; i++) {
    const [ax, az] = MOLE[i], [bx, bz] = MOLE[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const ry = Math.atan2(bx - ax, bz - az);
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    b.push(mx, 0, mz, ry, [i * 0.37, 0]);
    b.box('rubble', 0, (top - 9) / 2, 0, 10, top + 9, len + 5);
    b.box('flagstone', 0, top + 0.02, 0, 9.2, 0.05, len + 4.6);
    // 外海側の胸壁
    b.box('ashlar', -4.4, top + 0.7, 0, 1.2, 1.4, len + 5);
    b.box('trim', -4.4, top + 1.45, 0, 1.4, 0.16, len + 5);
    // 係船柱
    for (let k = 0; k < len / 9; k++) {
      b.cylinder('iron', 4.3, top + 0.35, -len / 2 + k * 9 + 2, 0.22, 0.28, 0.7, 10);
    }
    b.pop();
  }
  // 先端の灯標
  const [ex, ez] = MOLE[MOLE.length - 1];
  b.push(ex + 4, 0, ez + 1, 0);
  b.cylinder('rubble', 0, top - 3, 0, 6.2, 6.8, 12, 16);
  b.cylinder('ashlar', 0, top + 4.5, 0, 1.6, 2.1, 9, 16);
  b.cylinder('plaster', 0, top + 6.5, 0, 1.75, 1.8, 1.4, 16, { color: 0x2f6a4a });
  b.cylinder('trim', 0, top + 9.2, 0, 2.3, 2.1, 0.35, 16);
  b.cylinder('glassLit', 0, top + 10.4, 0, 1.0, 1.0, 1.8, 10, { open: true });
  b.cylinder('lamp', 0, top + 10.2, 0, 0.45, 0.45, 0.8, 8);
  b.cylinder('copper', 0, top + 11.8, 0, 0.1, 1.3, 1.1, 10);
  b.pop();
  lamps.push(new THREE.Vector3(ex + 4, top + 10.3, ez + 1));
  return new THREE.Vector3(ex + 4, top + 10.3, ez + 1);
}

export { QUAY_Y };
