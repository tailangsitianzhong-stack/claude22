import * as THREE from 'three';
import { RNG } from '../core/noise';
import type { CollisionWorld } from './collision';
import { terrainHeight } from '../world/terrain';
import { Character, drawFace, type Outfit } from './character';
import { stepMover, type Mover } from './player';

/** 町の人：同じキャラの仕組みで服の色だけ変え、決められた範囲をぶらぶら歩く */

interface Walker {
  char: Character;
  m: Mover;
  home: THREE.Vector2;
  radius: number;
  target: THREE.Vector2;
  wait: number;
  stuck: number;
  lastPos: THREE.Vector3;
  speed: number;
  /** 吹き飛ばされて動けない時間 */
  stun: number;
}

const SKINS = [0xf3d2b3, 0xe8b893, 0xc99572, 0xa8714f, 0x7a4e34, 0xf0c8a0];
const SHIRTS = [0xe9e4d8, 0x7a2e2a, 0x2e4a6e, 0x5a6a3a, 0x8a6a3a, 0xd8c8a8, 0x3a3a40, 0x9a4a6a, 0xc8a040];
const PANTS = [0x4a3a2a, 0x2a2a30, 0x6a5a40, 0x3a4a6a, 0x5a4a3a, 0x7a6a50];

export class Townsfolk {
  group = new THREE.Group();
  private walkers: Walker[] = [];

  constructor(private col: CollisionWorld, spots: { x: number; z: number; r: number; n: number }[], seed = 1777) {
    const rng = new RNG(seed);
    let k = 0;
    for (const sp of spots) {
      for (let i = 0; i < sp.n; i++) {
        const outfit: Outfit = {
          skin: rng.pick(SKINS), shirt: rng.pick(SHIRTS), pants: rng.pick(PANTS), shoes: 0x2a2420,
          belt: 0x2a1e14,
        };
        if (rng.chance(0.4)) outfit.sleeves = rng.pick(SHIRTS);
        const char = new Character(outfit, drawFace(++k * 3.7));
        // 噴水や屋台の上に湧かないよう、地面の高さで空いている場所を探す
        const pos = new THREE.Vector3(sp.x, 0, sp.z);
        for (let t = 0; t < 20; t++) {
          const a = rng.range(0, Math.PI * 2), r = rng.range(0, sp.r);
          pos.set(sp.x + Math.cos(a) * r, 0, sp.z + Math.sin(a) * r);
          pos.y = col.groundAt(pos.x, pos.z, terrainHeight(pos.x, pos.z) + 0.3);
          if (!col.solidAt(pos.x, pos.y + 1, pos.z)) break;
        }
        const w: Walker = {
          char, home: new THREE.Vector2(sp.x, sp.z), radius: sp.r,
          m: { pos, vel: new THREE.Vector3(), heading: rng.range(0, 6.28), grounded: true, swimming: false },
          target: new THREE.Vector2(pos.x, pos.z), wait: rng.range(0, 4), stuck: 0, lastPos: pos.clone(),
          speed: rng.range(1.15, 1.55), stun: 0,
        };
        this.walkers.push(w);
        this.group.add(char.root);
      }
    }
    this.rng = rng;
  }
  private rng: RNG;

  update(dt: number, camPos: THREE.Vector3) {
    for (const w of this.walkers) {
      // 遠くの人は動きを止めて負荷を下げる
      const far = w.m.pos.distanceToSquared(camPos) > 220 * 220;
      w.char.root.visible = !far;
      if (far) continue;
      const wish = new THREE.Vector3();
      if (w.stun > 0) {
        w.stun -= dt;
      } else if (w.wait > 0) {
        w.wait -= dt;
      } else {
        const dx = w.target.x - w.m.pos.x, dz = w.target.y - w.m.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.6) {
          w.wait = this.rng.range(1.5, 7);
          this.pickTarget(w);
        } else {
          wish.set(dx / d, 0, dz / d);
          w.stuck += dt;
          if (w.stuck > 1.2) {
            if (w.m.pos.distanceTo(w.lastPos) < 0.4) this.pickTarget(w);
            w.stuck = 0;
            w.lastPos.copy(w.m.pos);
          }
        }
      }
      stepMover(w.m, wish, w.speed, false, dt, this.col);
      const hv = Math.hypot(w.m.vel.x, w.m.vel.z);
      if (hv > 0.2) {
        const t = Math.atan2(w.m.vel.x, w.m.vel.z);
        let a = t - w.m.heading;
        a = Math.atan2(Math.sin(a), Math.cos(a));
        w.m.heading += a * Math.min(1, dt * 8);
      }
      w.char.root.position.copy(w.m.pos);
      w.char.root.rotation.y = w.m.heading;
      w.char.animate(dt, { speed: hv, vy: w.m.vel.y, grounded: w.m.grounded, swimming: w.m.swimming });
    }
  }

  private pickTarget(w: Walker) {
    for (let i = 0; i < 8; i++) {
      const a = this.rng.range(0, Math.PI * 2), r = this.rng.range(0, w.radius);
      const x = w.home.x + Math.cos(a) * r, z = w.home.y + Math.sin(a) * r;
      const g = this.col.groundAt(x, z, w.m.pos.y + 0.3);
      // 水辺や高い所には行かない
      if (g > 0.3 && Math.abs(g - w.m.pos.y) < 3 && !this.col.solidAt(x, g + 1, z)) {
        w.target.set(x, z);
        return;
      }
    }
    w.target.set(w.m.pos.x, w.m.pos.z);
  }

  get count() { return this.walkers.length; }

  /** 爆発などで吹き飛ばす */
  impulse(center: THREE.Vector3, radius: number, power: number) {
    for (const w of this.walkers) {
      const d = w.m.pos.distanceTo(center);
      if (d > radius) continue;
      const k = 1 - d / radius;
      const dir = w.m.pos.clone().sub(center).setY(0);
      if (dir.lengthSq() < 1e-4) dir.set(1, 0, 0);
      dir.normalize();
      w.m.vel.x += dir.x * power * k;
      w.m.vel.z += dir.z * power * k;
      w.m.vel.y = 3 + 4 * k;
      w.m.grounded = false;
      w.stun = 1.2 + k * 1.5;
      w.wait = 1.5;
    }
  }

  /** 点の近くにいる人（当たり判定用） */
  hitTest(p: THREE.Vector3, r: number): boolean {
    for (const w of this.walkers) {
      if (!w.char.root.visible) continue;
      const dx = p.x - w.m.pos.x, dz = p.z - w.m.pos.z;
      if (dx * dx + dz * dz < r * r && p.y > w.m.pos.y - 0.3 && p.y < w.m.pos.y + 2.1) return true;
    }
    return false;
  }
}
