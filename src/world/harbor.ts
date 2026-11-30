import * as THREE from 'three';
import type { Batcher } from '../core/batcher';
import type { CityContext } from './house';
import { RNG } from '../core/noise';
import { HARBOR, QUAY_Y, SHIPYARD } from './layout';
import { terrainHeight } from './terrain';
import { barrel, cart, crate, lampPost, sack, rock } from './props';
import { cannon } from './landmarks';
import { cBox, cCircle } from './colliders';

/** 港：石の岸壁、木の桟橋、踏み車クレーン、荷物の山、造船所、浜の網干し */

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const PIERS: { x: number; len: number }[] = [
  { x: -134, len: 44 }, { x: -62, len: 54 }, { x: 12, len: 42 }, { x: 74, len: 34 },
];

export function buildHarbor(ctx: CityContext, lamps: THREE.Vector3[]) {
  const b = ctx.b;
  const col = ctx.col;
  const rng = new RNG(1720);
  const { x0, x1, zQuay } = HARBOR;
  const len = x1 - x0;
  const mx = (x0 + x1) / 2;
  b.push(0, 0, 0, 0, [0, 0]);
  // 岸壁の石積み
  b.box('ashlar', mx, (QUAY_Y - 8) / 2, zQuay - 0.6, len, QUAY_Y + 8, 1.6);
  // 笠石
  b.box('trim', mx, QUAY_Y + 0.08, zQuay - 0.45, len + 0.4, 0.36, 1.3);
  // 海藻で黒ずんだ潮位帯
  b.box('rubble', mx, 0.1, zQuay + 0.22, len, 1.4, 0.08, { color: 0x4a5040 });
  // 端の護岸（捨て石）
  for (const ex of [x0 - 3, x1 + 3]) {
    for (let i = 0; i < 14; i++) rock(b, ex + rng.range(-6, 6), rng.range(-1.5, 1.2), zQuay + rng.range(-4, 6), rng.range(1.2, 2.6), rng);
  }
  // 岸壁の敷石
  b.quad('flagstone', V(x0, QUAY_Y + 0.03, zQuay - 0.1), V(x1, QUAY_Y + 0.03, zQuay - 0.1), V(x1, QUAY_Y + 0.03, 29), V(x0, QUAY_Y + 0.03, 29));
  // 縁石の係船柱と鉄の環
  for (let x = x0 + 4; x < x1 - 2; x += 9) {
    if (PIERS.some((p) => Math.abs(p.x - x) < 5)) continue;
    b.cylinder('iron', x, QUAY_Y + 0.55, zQuay - 0.9, 0.24, 0.3, 0.7, 10);
    cCircle(x, QUAY_Y, zQuay - 0.9, 0.3, 0.95);
    b.geom('iron', b.cached('bcap', () => new THREE.SphereGeometry(0.3, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)), x, QUAY_Y + 0.9, zQuay - 0.9, {});
    b.geom('iron', b.cached('ringT', () => new THREE.TorusGeometry(0.22, 0.04, 6, 12)), x + 4.5, QUAY_Y - 0.6, zQuay + 0.22, {});
  }
  // 海へ降りる石段
  for (const sx of [-160, -96, -30, 42]) {
    for (let i = 0; i < 12; i++) {
      const y = QUAY_Y - i * 0.22;
      b.box('trim', sx + i * 0.32, y - 0.11, zQuay + 0.8, 0.34, 0.22 + i * 0.22 + 0.6, 1.6);
      col.box(sx + i * 0.32, zQuay + 0.8, 0.34, 1.6, 0, -8, y);
    }
    col.box(sx + 2, zQuay + 1.65, 4.6, 0.12, 0, -8, QUAY_Y + 0.4);
    b.box('ashlar', sx + 2, QUAY_Y - 2.4, zQuay + 1.65, 4.6, 5.4, 0.1);
  }
  // 街灯
  for (let x = x0 + 10; x < x1; x += 22) lamps.push(lampPost(b, x, 33.5, QUAY_Y));

  // ---- 桟橋 ----
  for (const p of PIERS) {
    const w = 6;
    const deckY = QUAY_Y - 0.15;
    b.box('wood', p.x, deckY, zQuay + p.len / 2, w, 0.25, p.len);
    col.box(p.x, zQuay + p.len / 2, w, p.len, 0, -8, deckY + 0.125);
    for (let z = zQuay + 3; z <= zQuay + p.len; z += 4) {
      for (const sx of [-1, 1]) {
        b.cylinder('woodDark', p.x + sx * (w / 2 - 0.25), (deckY - 8) / 2, z, 0.24, 0.28, deckY + 8, 8, { color: 0x8a7a68 });
      }
      b.box('woodDark', p.x, deckY - 0.45, z, w, 0.3, 0.3);
      if (rng.chance(0.4)) b.box('woodDark', p.x, deckY - 2, z - 2, 0.15, 3.6, 0.15, { rx: 1.0 });
    }
    // 端の係船杭と灯り
    for (const sx of [-1, 1]) {
      b.cylinder('woodDark', p.x + sx * (w / 2 - 0.25), deckY + 0.5, zQuay + p.len - 0.5, 0.26, 0.26, 1.2, 8);
      cCircle(p.x + sx * (w / 2 - 0.25), deckY, zQuay + p.len - 0.5, 0.26, 1.15);
      for (let z = zQuay + 10; z < zQuay + p.len; z += 12) {
        b.cylinder('woodDark', p.x + sx * (w / 2 - 0.3), deckY + 0.4, z, 0.2, 0.2, 0.8, 8);
        cCircle(p.x + sx * (w / 2 - 0.3), deckY, z, 0.2, 0.8);
      }
    }
    lamps.push(lampPost(b, p.x + 2.2, zQuay + p.len - 1.5, deckY + 0.12));
    // 梯子
    for (let k = 0; k < 8; k++) b.box('woodDark', p.x - w / 2 - 0.12, deckY - 0.4 - k * 0.38, zQuay + p.len - 6, 0.06, 0.06, 0.7);
    // 桟橋の上の荷
    for (let k = 0; k < 6; k++) {
      const z = zQuay + 6 + rng.range(0, p.len - 12);
      const x = p.x + rng.range(-2, 2);
      if (rng.chance(0.5)) barrel(b, x, deckY + 0.12, z, 0.9, rng.chance(0.3));
      else crate(b, x, deckY + 0.12, z, rng.range(0.6, 1.0), rng.range(0, 1));
    }
    // ロープの束
    b.geom('rope', b.cached('coil', () => new THREE.TorusGeometry(0.35, 0.1, 6, 14)), p.x + 1.8, deckY + 0.2, zQuay + p.len * 0.6, { rx: Math.PI / 2 });
  }

  // ---- 踏み車クレーン ----
  for (const cx of [-98, 40]) {
    col.tag = 'crane';
    treadwheelCrane(b, cx, zQuay - 4.5, rng);
  }
  col.tag = 'harbor';

  // ---- 荷物の山・荷車・展示の大砲 ----
  for (let k = 0; k < 26; k++) {
    const x = rng.range(x0 + 6, x1 - 6);
    const z = rng.range(35, zQuay - 3);
    if (Math.abs(x + 98) < 7 || Math.abs(x - 40) < 7) continue;
    const kind = rng.weighted([['barrels', 4], ['crates', 4], ['sacks', 3], ['cart', 1], ['anchor', 1]] as const);
    if (kind === 'barrels') {
      for (let i = 0; i < rng.int(3, 8); i++) barrel(b, x + (i % 3) * 0.78, QUAY_Y, z + Math.floor(i / 3) * 0.78, 1);
      if (rng.chance(0.5)) for (let i = 0; i < 2; i++) barrel(b, x + 0.4 + i * 0.78, QUAY_Y + 0.92, z + 0.4, 1);
    } else if (kind === 'crates') {
      for (let i = 0; i < rng.int(2, 6); i++) {
        const s = rng.range(0.7, 1.2);
        crate(b, x + (i % 2) * 1.25, QUAY_Y + (i >= 4 ? 1.1 : 0), z + (Math.floor(i / 2) % 2) * 1.25, s, rng.range(-0.2, 0.2));
      }
    } else if (kind === 'sacks') {
      for (let i = 0; i < rng.int(4, 9); i++) sack(b, x + rng.range(-1, 1), QUAY_Y + (i > 5 ? 0.4 : 0), z + rng.range(-1, 1), rng.range(0, 3));
    } else if (kind === 'cart') {
      cart(b, x, QUAY_Y, z, rng.range(0, Math.PI * 2));
    } else {
      anchor(b, x, QUAY_Y, z, rng.range(0, 3));
    }
  }
  cannon(b, -20 - 8, QUAY_Y, 40, Math.PI);
  cannon(b, -20 + 8, QUAY_Y, 40, Math.PI);
  b.pop();

  buildShipyard(b, rng);
  buildBeach(b, rng);
}

function anchor(b: Batcher, x: number, y: number, z: number, ry: number) {
  b.push(x, y, z, ry);
  b.box('iron', 0, 0.2, 0, 0.18, 0.18, 3.2);
  b.box('iron', 0, 0.2, -1.6, 2.0, 0.16, 0.16, { ry: 0 });
  b.box('iron', -0.9, 0.2, -1.2, 0.16, 0.16, 0.9, { ry: 0.6 });
  b.box('iron', 0.9, 0.2, -1.2, 0.16, 0.16, 0.9, { ry: -0.6 });
  b.box('woodDark', 0, 0.25, 1.3, 2.4, 0.3, 0.3);
  b.geom('iron', b.cached('aring', () => new THREE.TorusGeometry(0.25, 0.05, 6, 12)), 0, 0.2, 1.75, { rx: Math.PI / 2 });
  b.pop();
}

function treadwheelCrane(b: Batcher, x: number, z: number, rng: RNG) {
  const y = QUAY_Y;
  b.push(x, y, z, 0);
  // 小屋
  b.box('wood', 0, 3.2, 0, 6, 6.4, 5.5);
  cBox(0, 0, 0, 6.4, 6.7, 5.9);
  cBox(3.2, 0, 0, 1.6, 5.3, 5.0);
  b.box('woodDark', 0, 0.2, 0, 6.4, 0.4, 5.9);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box('woodDark', sx * 2.95, 3.2, sz * 2.7, 0.3, 6.4, 0.3);
  b.box('woodDark', 0, 6.5, 0, 6.4, 0.3, 5.9);
  b.push(0, 0, 0, Math.PI / 2);
  b.quad('roofTile', V(-3.3, 6.6, 3.5), V(3.3, 6.6, 3.5), V(3.3, 8.8, 0), V(-3.3, 8.8, 0));
  b.quad('roofTile', V(3.3, 6.6, -3.5), V(-3.3, 6.6, -3.5), V(-3.3, 8.8, 0), V(3.3, 8.8, 0));
  b.pop();
  // 踏み車
  const wheel = b.cached('twheel', () => new THREE.TorusGeometry(2.4, 0.14, 6, 28));
  for (const sx of [-0.6, 0.6]) b.geom('woodDark', wheel, sx + 3.2, 2.8, 0, { ry: Math.PI / 2 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI;
    for (const sx of [-0.6, 0.6]) b.box('woodDark', sx + 3.2, 2.8, 0, 0.1, 4.8, 0.12, { rx: a });
  }
  b.cylinder('woodDark', 3.2, 2.8, 0, 0.25, 0.25, 1.8, 8, { rz: Math.PI / 2 });
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    b.box('wood', 3.2, 2.8 + Math.sin(a) * 2.35, Math.cos(a) * 2.35, 1.3, 0.06, 0.25, { rx: a });
  }
  // ジブ（腕）
  b.box('woodDark', 1.0, 7.5, 3.8, 0.45, 0.45, 9.5, { rx: -0.5 });
  b.box('woodDark', -1.0, 7.5, 3.8, 0.45, 0.45, 9.5, { rx: -0.5 });
  const tipY = 7.5 + Math.sin(0.5) * 4.75, tipZ = 3.8 + Math.cos(0.5) * 4.75;
  b.box('woodDark', 0, tipY, tipZ, 2.4, 0.4, 0.4);
  b.cylinder('woodDark', 0, tipY - 0.3, tipZ + 0.1, 0.35, 0.35, 0.2, 10, { rz: Math.PI / 2 });
  const hang = rng.range(4, 7);
  b.box('rope', 0, tipY - hang / 2, tipZ + 0.3, 0.05, hang, 0.05);
  crate(b, 0, tipY - hang - 1.3, tipZ + 0.3, 1.2, 0.3);
  b.pop();
}

function buildShipyard(b: Batcher, rng: RNG) {
  const { x, z } = SHIPYARD;
  const ry = 0.15;
  const g = terrainHeight(x, z - 10);
  b.push(x, 0, z, ry);
  // 船台（斜路）
  const L = 40;
  for (let i = 0; i < 12; i++) {
    const t = i / 11;
    const zz = -L / 2 + t * L;
    const y = g + 0.5 - t * (g + 2.5);
    b.box('woodDark', 0, y, zz, 9, 0.3, 0.4);
  }
  for (const sx of [-2.5, 2.5]) b.box('wood', sx, g * 0.5 - 0.5, 0, 0.6, 0.4, L, { rx: Math.atan2(g + 2.5, L) });
  // 建造中の船：竜骨と肋材
  const keelY = g + 1.4;
  b.box('woodDark', 0, keelY, -6, 0.6, 0.8, 30, { rx: Math.atan2(g + 2.5, L) * 0.4 });
  for (let i = 0; i < 15; i++) {
    const t = i / 14;
    const zz = -20 + t * 28;
    const hw = 3.8 * Math.sin(Math.PI * (0.15 + t * 0.75));
    const rib = b.cached(`rib${i}`, () => new THREE.TorusGeometry(1, 0.06, 4, 16, Math.PI));
    b.geom('woodDark', rib, 0, keelY + 4, zz, { rz: Math.PI, sx: hw, sy: 3.8, sz: 1 });
  }
  b.box('woodDark', 0, keelY + 6.5, 9, 0.5, 6, 0.5, { rx: -0.3 }); // 船首材
  b.box('woodDark', 0, keelY + 5, -21, 0.5, 6, 0.5, { rx: 0.1 });
  // 足場
  for (const sx of [-1, 1]) {
    for (let k = 0; k < 6; k++) b.box('woodDark', sx * 5.8, keelY + 3.5, -18 + k * 5.5, 0.18, 9, 0.18);
    b.box('wood', sx * 5.6, keelY + 4.2, -4, 1.4, 0.12, 30);
    b.box('wood', sx * 5.6, keelY + 7.6, -4, 1.4, 0.12, 30);
  }
  b.pop();
  // 材木置き場と作業小屋
  const lx = x - 18, lz = z - 26;
  const lg = terrainHeight(lx, lz);
  for (let l = 0; l < 4; l++) for (let i = 0; i < 6 - l; i++) {
    b.cylinder('wood', lx - 1.5 + i * 0.6 + l * 0.3, lg + 0.3 + l * 0.52, lz, 0.28, 0.28, 9, 8, { rx: Math.PI / 2, ry: 0.3, color: 0xc8a880 });
  }
  cBox(lx, lg - 0.3, lz, 3.8, 2.5, 9.2, 0.3);
  for (let k = 0; k < 8; k++) {
    const px = x + 14 + rng.range(-3, 3), pz = z - 22 + rng.range(-6, 6);
    b.box('wood', px, terrainHeight(px, pz) + 0.15 + (k % 3) * 0.3, pz, 0.3, 0.3, 5, { ry: rng.range(-0.3, 0.3) });
  }
  // タールを煮る釜
  const kx = x + 10, kz = z - 30;
  const kg = terrainHeight(kx, kz);
  b.cylinder('iron', kx, kg + 0.6, kz, 0.9, 0.7, 1.2, 12);
  cCircle(kx, kg - 0.3, kz, 1.35, 1.5);
  for (let i = 0; i < 6; i++) b.box('rubble', kx + Math.cos(i) * 1.1, kg + 0.2, kz + Math.sin(i) * 1.1, 0.5, 0.4, 0.5);
}

function buildBeach(b: Batcher, rng: RNG) {
  // 網干し台
  for (let i = 0; i < 5; i++) {
    const x = 128 + i * 12 + rng.range(-2, 2), z = 64 + rng.range(-2, 3);
    const g = terrainHeight(x, z);
    b.push(x, g, z, rng.range(-0.3, 0.3));
    for (const sx of [-2.2, 2.2]) {
      b.box('woodDark', sx, 1.0, 0, 0.12, 2.0, 0.12);
      cCircle(sx, -0.3, 0, 0.1, 2.3);
    }
    b.box('woodDark', 0, 1.95, 0, 4.6, 0.08, 0.08);
    b.quad('canvas', V(-2.1, 0.4, 0.02), V(2.1, 0.4, 0.02), V(2.1, 1.95, 0.02), V(-2.1, 1.95, 0.02), 0x6a6248);
    b.pop();
  }
  // 浜の籠と樽
  for (let i = 0; i < 18; i++) {
    const x = rng.range(120, 205), z = rng.range(56, 70);
    const g = terrainHeight(x, z);
    if (g < 0.3) continue;
    if (rng.chance(0.5)) barrel(b, x, g, z, 0.8, rng.chance(0.4));
    else b.cylinder('straw', x, g + 0.25, z, 0.35, 0.28, 0.5, 10, {});
  }
}
