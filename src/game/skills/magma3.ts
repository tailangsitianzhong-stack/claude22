import * as THREE from 'three';
import { skillLight } from './lightutil';
import { Skill, type SkillCtx } from './skill';
import { makeMagmaMaterial, makeMagmaUniforms } from '../fx/magmaMaterial';
import { terrainHeight } from '../../world/terrain';
import type { Pose } from '../character';

/**
 * マグマ スキル 3「大噴火」
 * 頭上に巨大なマグマの塊をつくって前方へ投げる。塊が何かに当たると大爆発し、
 * 着弾点から外へ向かって輪状に 4 回、連続して爆発が広がっていく（半径約 16m）。
 *
 *  0.00s 振りかぶり：腕を真上に上げ、頭上にマグマの塊がふくらむ（直径 約 3m）
 *  0.55s 投擲：体を前に倒して投げる。塊は放物線を描き、火の粉・煙・しずくの尾を引く
 *  着弾：中心で大爆発。0.25 秒ごとに半径 4m → 8m → 12m → 16m の輪で爆発が連鎖
 *        各爆発で溶岩の噴柱・衝撃波・溶岩だまり・焦げ跡・煙、町の人は外へ吹き飛ぶ
 */

const rand = (a: number, b: number) => a + Math.random() * (b - a);

const BALL_R = 1.5;
const WINDUP = 0.55;
const RINGS = [
  { r: 4, n: 6, at: 0.28 },
  { r: 8, n: 10, at: 0.55 },
  { r: 12, n: 14, at: 0.82 },
  { r: 16, n: 18, at: 1.1 },
];

const UP_POSE: Partial<Pose> = {
  chestP: -0.22, chestY: -0.15, hipsP: -0.05, headP: 0.25,
  shR: 3.0, shRo: 0.12, elR: 0.35,
  shL: 0.7, shLo: 0.3, elL: 0.9,
  thL: 0.15, thR: -0.1,
};
const THROW_POSE: Partial<Pose> = {
  chestP: 0.38, chestY: 0.3, hipsY: 0.2, hipsP: 0.1, headP: -0.2,
  shR: 1.0, shRo: 0.05, elR: 0.1,
  shL: -0.4, shLo: 0.3, elL: 0.5,
  thL: 0.35, thR: -0.2, knL: 0.3,
};

interface Hit { p: THREE.Vector3; facing: 'up' | THREE.Vector3; water: boolean }

export class MagmaEruption extends Skill {
  readonly name = '大噴火';
  readonly desc = '巨大なマグマの塊を投げ、着弾点から爆発が連鎖して広がる';
  readonly icon = `<svg viewBox="0 0 64 64"><path fill="currentColor" d="M8 52l16-24h6l-4-10 8 6 6-12 4 16 8 2 6 22z"/><circle cx="32" cy="12" r="4" fill="currentColor"/><circle cx="46" cy="8" r="3" fill="currentColor"/><circle cx="20" cy="10" r="3" fill="currentColor"/></svg>`;
  cooldown = 6;
  private t = -1;
  private aim = new THREE.Vector3();
  private thrown = false;
  private ball?: THREE.Mesh;
  private ballU = makeMagmaUniforms({ heat: 1, disp: 0.1, scale: 1.6, flow: 0.7, glow: 1.3 });
  private light?: THREE.PointLight;
  private vel = new THREE.Vector3();
  private flying = false;
  private trail = 0;
  private time = 0;
  private erupt: { c: THREE.Vector3; t: number; ring: number; pending: { at: number; p: THREE.Vector3; s: number }[] } | null = null;

  init(ctx: SkillCtx) {
    this.light = skillLight(0xff6a20, 40, 1.6);
    ctx.scene.add(this.light);
    this.ball = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), makeMagmaMaterial(this.ballU));
    this.ball.castShadow = true;
    this.ball.visible = false;
    ctx.scene.add(this.ball);
  }

  cast(ctx: SkillCtx): boolean {
    const pl = ctx.player;
    if (pl.m.swimming || this.flying) return false;
    this.aim.copy(pl.aimDir());
    pl.castHeading = Math.atan2(this.aim.x, this.aim.z);
    pl.castLock = 0.95;
    this.busy = 0.95;
    this.t = 0;
    this.thrown = false;
    this.ball!.visible = true;
    return true;
  }

  private hand(ctx: SkillCtx, out: THREE.Vector3) {
    const b = ctx.player.char.bone('elR');
    b.updateWorldMatrix(true, false);
    return b.localToWorld(out.set(0, -0.42, 0.03));
  }

  update(dt: number, ctx: SkillCtx) {
    this.time += dt;
    this.ballU.uTime.value = this.time;
    this.updateEruption(dt, ctx);
    if (this.flying) this.updateBall(dt, ctx);
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t;
    const ch = ctx.player.char;

    // 体：真上に構える → 前へ投げる → 戻す
    const k = THREE.MathUtils.smoothstep(t, WINDUP - 0.08, WINDUP + 0.12);
    const w = t < 0.15 ? t / 0.15 : t < 0.75 ? 1 : Math.max(0, 1 - (t - 0.75) / 0.25);
    const pose: Partial<Pose> = {};
    for (const key of Object.keys(UP_POSE) as (keyof Pose)[]) pose[key] = (UP_POSE[key] as number) + (((THROW_POSE[key] ?? 0) as number) - (UP_POSE[key] as number)) * k;
    ch.action = { pose, w };

    const hand = this.hand(ctx, new THREE.Vector3());
    if (!this.thrown) {
      // 頭上にふくらむマグマの塊
      const g = THREE.MathUtils.smoothstep(t, 0, WINDUP);
      const r = 0.25 + (BALL_R - 0.25) * g;
      const pos = hand.clone().add(new THREE.Vector3(0, r * 0.9 + 0.1, 0));
      this.ball!.position.copy(pos);
      this.ball!.scale.setScalar(r * (1 + 0.04 * Math.sin(this.time * 20)));
      this.ballU.uGlow.value = 0.9 + 0.9 * g;
      this.light!.position.copy(pos);
      this.light!.intensity = 6 + 40 * g;
      // 足元と空中から吸い寄せられる溶岩と火の粉
      for (let i = 0; i < 4; i++) {
        const v = new THREE.Vector3(rand(-1, 1), rand(-1, 0.4), rand(-1, 1)).normalize();
        const p = pos.clone().addScaledVector(v, rand(1.5, 3.2));
        ctx.fx.ember(p, pos.clone().sub(p).multiplyScalar(3), rand(0.25, 0.45), rand(0.08, 0.16));
      }
      if (Math.random() < 0.4) {
        ctx.fx.drop(pos.clone().add(new THREE.Vector3(rand(-r, r) * 0.6, -r * 0.8, rand(-r, r) * 0.6)), new THREE.Vector3(rand(-0.5, 0.5), -1, rand(-0.5, 0.5)), rand(0.05, 0.1));
      }
      ctx.player.shake(0.03 + 0.08 * g);
      if (t >= WINDUP) {
        // 投擲
        this.thrown = true;
        this.aim.copy(ctx.player.aimDir());
        ctx.player.castHeading = Math.atan2(this.aim.x, this.aim.z);
        this.vel.copy(this.aim).multiplyScalar(23).add(new THREE.Vector3(0, 6, 0));
        this.flying = true;
        ctx.fx.ring(pos, 3, 0.3, this.aim.clone());
        ctx.fx.burst(pos, 60, 8, 0.6, 0.12);
        ctx.fx.flash(pos, 40, 0.3);
        ctx.player.shake(0.4);
        ctx.player.m.vel.addScaledVector(this.aim.clone().setY(0).normalize(), -3);
      }
    }
    if (t > 1.0) {
      this.t = -1;
      ch.action = null;
    }
  }

  // ------------------------------------------------------------ 飛んでいく塊

  private updateBall(dt: number, ctx: SkillCtx) {
    const b = this.ball!;
    this.vel.y -= 15 * dt;
    const step = this.vel.clone().multiplyScalar(dt);
    const n = Math.max(1, Math.ceil(step.length() / 0.5));
    const dir = this.vel.clone().normalize();
    for (let i = 0; i < n; i++) {
      b.position.addScaledVector(step, 1 / n);
      const c = b.position;
      const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
      const probes = [
        c.clone().addScaledVector(dir, BALL_R * 0.9),
        c.clone().add(new THREE.Vector3(0, -BALL_R * 0.8, 0)),
        c.clone().addScaledVector(side, BALL_R * 0.7),
        c.clone().addScaledVector(side, -BALL_R * 0.7),
      ];
      let hit: Hit | null = null;
      for (const q of probes) { hit = this.hitTest(q, ctx); if (hit) break; }
      if (hit) { this.impact(hit, ctx); return; }
    }
    if (b.position.y < -30) { this.flying = false; b.visible = false; this.light!.intensity = 0; return; }
    b.rotation.x += dt * 3.2;
    b.rotation.z += dt * 2.1;
    this.light!.position.copy(b.position);
    this.light!.intensity = 40 + Math.sin(this.time * 30) * 6;
    // 尾：火の粉・黒煙・溶岩のしずく
    this.trail += dt * 160;
    while (this.trail > 1) {
      this.trail -= 1;
      const p = b.position.clone().addScaledVector(dir, -rand(0.5, 2.2)).add(new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(BALL_R * 0.7));
      ctx.fx.ember(p, dir.clone().multiplyScalar(-rand(2, 7)).add(new THREE.Vector3(rand(-1.5, 1.5), rand(-0.5, 2), rand(-1.5, 1.5))), rand(0.4, 1.0), rand(0.1, 0.24));
      if (Math.random() < 0.25) ctx.fx.smokePuff(p, new THREE.Vector3(rand(-0.4, 0.4), rand(0.4, 1.2), rand(-0.4, 0.4)), 1.0, 2.0, 0.12);
      if (Math.random() < 0.18) ctx.fx.drop(b.position.clone().add(new THREE.Vector3(rand(-1, 1), -1, rand(-1, 1))), this.vel.clone().multiplyScalar(0.3).add(new THREE.Vector3(rand(-2, 2), rand(-2, 1), rand(-2, 2))), rand(0.06, 0.16));
    }
  }

  private hitTest(p: THREE.Vector3, ctx: SkillCtx): Hit | null {
    const tg = terrainHeight(p.x, p.z);
    if (p.y < 0 && tg < -0.3) return { p: new THREE.Vector3(p.x, 0, p.z), facing: 'up', water: true };
    if (p.y <= tg + 0.1) return { p: new THREE.Vector3(p.x, tg, p.z), facing: 'up', water: false };
    if (ctx.col.solidAt(p.x, p.y, p.z)) {
      const g = ctx.col.groundAt(p.x, p.z, p.y + 0.6, 0);
      if (this.vel.y < -6 || p.y - g < 2.5) return { p: new THREE.Vector3(p.x, g, p.z), facing: 'up', water: false };
      return { p: p.clone(), facing: this.vel.clone().setY(0).normalize().multiplyScalar(-1), water: false };
    }
    if (ctx.folk.hitTest(p, 1.5)) return { p: p.clone(), facing: 'up', water: false };
    return null;
  }

  // ------------------------------------------------------------ 着弾 → 連鎖爆発

  private impact(hit: Hit, ctx: SkillCtx) {
    this.flying = false;
    this.ball!.visible = false;
    this.light!.intensity = 0;
    const c = hit.p.clone();
    if (hit.facing !== 'up') c.y = ctx.col.groundAt(c.x, c.z, c.y + 1, 4);
    const pending: { at: number; p: THREE.Vector3; s: number }[] = [];
    for (const ring of RINGS) {
      const a0 = rand(0, Math.PI * 2);
      for (let i = 0; i < ring.n; i++) {
        const a = a0 + (i / ring.n) * Math.PI * 2 + rand(-0.12, 0.12);
        const rr = ring.r + rand(-0.8, 0.8);
        const x = c.x + Math.cos(a) * rr, z = c.z + Math.sin(a) * rr;
        const g = Math.max(ctx.col.groundAt(x, z, c.y + 2.5, 3), terrainHeight(x, z));
        pending.push({ at: ring.at + rand(0, 0.12), p: new THREE.Vector3(x, g, z), s: 0.55 + ring.r / 40 });
      }
    }
    this.erupt = { c, t: 0, ring: 0, pending };
    this.boom(c, 1.0, hit.water, ctx, true);
    ctx.folk.impulse(c, 9, 16);
    ctx.player.shake(Math.max(0, 1.4 - ctx.camera.position.distanceTo(c) / 80));
    // 中心の大きな溶岩だまり
    if (!hit.water) { ctx.fx.decal(c, 11, 'up', { hot: 1, cool: 8 }); ctx.fx.smolder(c, 10, 40, 3); }
  }

  private updateEruption(dt: number, ctx: SkillCtx) {
    const e = this.erupt;
    if (!e) return;
    e.t += dt;
    for (let i = e.pending.length - 1; i >= 0; i--) {
      const q = e.pending[i];
      if (e.t < q.at) continue;
      e.pending.splice(i, 1);
      const water = q.p.y < -0.3 || terrainHeight(q.p.x, q.p.z) < -0.3 && q.p.y <= 0.1;
      this.boom(water ? new THREE.Vector3(q.p.x, 0, q.p.z) : q.p, q.s, water, ctx, false);
    }
    // 輪が広がるたびに、その外側までの人を吹き飛ばし、画面を揺らす
    while (e.ring < RINGS.length && e.t >= RINGS[e.ring].at) {
      const r = RINGS[e.ring];
      ctx.folk.impulse(e.c, r.r + 4, 12);
      ctx.player.shake(Math.max(0, 0.7 - ctx.camera.position.distanceTo(e.c) / 90));
      ctx.fx.ring(e.c, r.r * 2 + 2, 0.45, 'up');
      e.ring++;
    }
    if (e.pending.length === 0 && e.ring >= RINGS.length) this.erupt = null;
  }

  /** 1 回の爆発（s = 規模。中心は 1.0）：噴柱・衝撃波・溶岩だまり・煙 */
  private boom(p: THREE.Vector3, s: number, water: boolean, ctx: SkillCtx, center: boolean) {
    const fx = ctx.fx;
    fx.flash(p.clone().add(new THREE.Vector3(0, 1.5 * s, 0)), center ? 180 : 45 * s, center ? 1.0 : 0.4);
    fx.ring(p, (center ? 14 : 5) * s, center ? 0.7 : 0.45, 'up');
    if (water) {
      fx.steam(p, 2.2 * s, center ? 50 : 8);
      fx.burst(p.clone().add(new THREE.Vector3(0, 0.3, 0)), center ? 200 : 30, 8, 1.2, 0.1);
      return;
    }
    if (!center && Math.random() < 0.6) fx.decal(p, 4.2 * s, 'up', { hot: 1, cool: 5 });
    fx.burst(p.clone().add(new THREE.Vector3(0, 0.3, 0)), center ? 320 : 26, center ? 12 : 8, 1.4, center ? 0.14 : 0.1);
    // 噴柱：高く噴き上がる火の粉と溶岩の塊
    const cols = center ? 70 : 12;
    for (let i = 0; i < cols; i++) {
      const sp = rand(0.3, 1) * (center ? 1 : 0.6);
      const v = new THREE.Vector3(rand(-0.25, 0.25) * sp * 14, rand(12, 26) * sp + 4, rand(-0.25, 0.25) * sp * 14);
      fx.ember(p.clone().add(new THREE.Vector3(rand(-1, 1) * s, 0.2, rand(-1, 1) * s)), v, rand(0.9, 1.6), rand(0.12, 0.28) * (center ? 1.4 : 1));
    }
    for (let i = 0; i < (center ? 34 : 7); i++) {
      const v = new THREE.Vector3(rand(-1, 1), rand(0.4, 1.4), rand(-1, 1)).normalize().multiplyScalar(rand(6, 16) * (center ? 1.2 : 0.8));
      v.y += rand(6, 12) * (center ? 1.2 : 0.8);
      fx.drop(p.clone().add(new THREE.Vector3(0, 0.4, 0)), v, rand(0.1, 0.34) * (center ? 1.4 : 0.9));
    }
    for (let i = 0; i < (center ? 26 : 4); i++) {
      fx.smokePuff(p.clone().add(new THREE.Vector3(rand(-1.5, 1.5) * s, rand(0.2, 1.2), rand(-1.5, 1.5) * s)), new THREE.Vector3(rand(-1.5, 1.5), rand(2, 5), rand(-1.5, 1.5)), rand(1.4, 2.4) * s, rand(2.4, 3.6), rand(0.1, 0.22));
    }
  }
}
