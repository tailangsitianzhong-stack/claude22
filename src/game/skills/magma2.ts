import * as THREE from 'three';
import { skillLight } from './lightutil';
import { Skill, type SkillCtx } from './skill';
import { makeMagmaMaterial, makeMagmaUniforms, type MagmaUniforms } from '../fx/magmaMaterial';
import { terrainHeight } from '../../world/terrain';
import type { Pose } from '../character';

/**
 * マグマ スキル 2「圧縮マグマ弾」
 * 指先にマグマを集めて小さな白熱の玉に圧縮し、人差し指を前に向けて 5 発を連射する。
 *
 *  0.00s 構え：腕を上げ、まわりから火の粉と溶岩が指先へ吸い込まれる。玉が大きなところから縮み、明るさを増す
 *  0.55s 連射：0.12 秒間隔で 5 発。撃つたびに腕が跳ね、指先から火花と衝撃、画面が小さく揺れる
 *  弾  ：細長いマグマの弾（秒速 52m）。火の粉の尾を引き、ほぼ一直線に飛ぶ
 *  着弾：1 発ずつ小さな爆発・溶岩だまり・焦げ跡（5 発の合計でスキル 1 に近い規模）
 */

const rand = (a: number, b: number) => a + Math.random() * (b - a);

const SHOTS = 5;
const COMPRESS = 0.55;
const INTERVAL = 0.12;
const SPEED = 52;
/** 弾の半径（m）。スキル 1 の頭（半径約 1m）の約 1/3 */
const R = 0.28;
const SPREAD = 0.022;

const AIM_POSE: Partial<Pose> = {
  chestY: -0.18, hipsY: -0.08, chestP: 0.05, headY: 0.12,
  shR: 1.3, shRo: 0.08, elR: 1.0,
  shL: 0.35, shLo: 0.22, elL: 0.7,
};
const FIRE_POSE: Partial<Pose> = {
  chestY: 0.12, hipsY: 0.06, chestP: 0.08, headY: -0.08,
  shR: 1.52, shRo: 0.04, elR: 0.06,
  shL: 0.15, shLo: 0.26, elL: 0.55,
};

class Slug {
  group = new THREE.Group();
  vel: THREE.Vector3;
  t = 0;
  alive = true;
  private trail = 0;
  constructor(public pos: THREE.Vector3, dir: THREE.Vector3, mat: THREE.Material, private scene: THREE.Scene) {
    const g = new THREE.IcosahedronGeometry(R, 2);
    const mesh = new THREE.Mesh(g, mat);
    mesh.scale.set(1, 1, 2.1);
    this.group.add(mesh);
    // 先端の白熱した芯
    const core = new THREE.Mesh(new THREE.SphereGeometry(R * 0.6, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.2, 1.2) }));
    core.position.z = R * 0.7;
    this.group.add(core);
    this.vel = dir.clone().multiplyScalar(SPEED);
    this.group.position.copy(pos);
    this.group.lookAt(pos.clone().add(dir));
    scene.add(this.group);
  }

  update(dt: number, ctx: SkillCtx): boolean {
    this.t += dt;
    this.vel.y -= 1.6 * dt;
    const step = this.vel.clone().multiplyScalar(dt);
    const n = Math.max(1, Math.ceil(step.length() / 0.4));
    const dir = this.vel.clone().normalize();
    for (let i = 0; i < n; i++) {
      this.pos.addScaledVector(step, 1 / n);
      const hit = this.hitTest(this.pos.clone().addScaledVector(dir, R * 1.2), ctx);
      if (hit) { this.explode(hit.p, hit.facing, hit.water, ctx); this.dispose(); return false; }
    }
    if (this.t > 2.5) { this.dispose(); return false; }
    this.group.position.copy(this.pos);
    this.group.lookAt(this.pos.clone().add(this.vel));
    this.group.rotateZ(this.t * 14);
    // 火の粉の尾
    this.trail += dt * 150;
    while (this.trail > 1) {
      this.trail -= 1;
      const p = this.pos.clone().addScaledVector(dir, -rand(0.2, 1.4)).add(new THREE.Vector3(rand(-0.12, 0.12), rand(-0.12, 0.12), rand(-0.12, 0.12)));
      ctx.fx.ember(p, dir.clone().multiplyScalar(-rand(1, 5)).add(new THREE.Vector3(rand(-0.6, 0.6), rand(-0.3, 1), rand(-0.6, 0.6))), rand(0.25, 0.6), rand(0.05, 0.12));
      if (Math.random() < 0.06) ctx.fx.smokePuff(p, new THREE.Vector3(rand(-0.2, 0.2), rand(0.3, 0.8), rand(-0.2, 0.2)), 0.35, 1.2, 0.14);
    }
    return true;
  }

  private hitTest(p: THREE.Vector3, ctx: SkillCtx): { p: THREE.Vector3; facing: 'up' | THREE.Vector3; water: boolean } | null {
    const tg = terrainHeight(p.x, p.z);
    if (p.y < 0 && tg < -0.3) return { p: new THREE.Vector3(p.x, 0, p.z), facing: 'up', water: true };
    if (p.y <= tg + 0.1) return { p: new THREE.Vector3(p.x, tg, p.z), facing: 'up', water: false };
    if (ctx.col.solidAt(p.x, p.y, p.z)) {
      const g = ctx.col.groundAt(p.x, p.z, p.y + 0.4, 0);
      if (this.vel.y < -12 || p.y - g < 0.5) return { p: new THREE.Vector3(p.x, g, p.z), facing: 'up', water: false };
      return { p: p.clone(), facing: this.vel.clone().setY(0).normalize().multiplyScalar(-1), water: false };
    }
    if (ctx.folk.hitTest(p, 0.8)) return { p: p.clone(), facing: this.vel.clone().setY(0).normalize().multiplyScalar(-1), water: false };
    return null;
  }

  private explode(p: THREE.Vector3, facing: 'up' | THREE.Vector3, water: boolean, ctx: SkillCtx) {
    const fx = ctx.fx;
    const n = facing === 'up' ? new THREE.Vector3(0, 1, 0) : facing.clone();
    fx.flash(p.clone().addScaledVector(n, 0.6), 60, 0.35);
    fx.ring(p, facing === 'up' ? (water ? 2.2 : 2.6) : 2.2, 0.35, facing);
    if (water) {
      fx.steam(p, 0.8, 14);
      fx.burst(p.clone().add(new THREE.Vector3(0, 0.2, 0)), 60, 5, 1.2, 0.07);
    } else {
      if (facing === 'up') fx.decal(p, 2.4, 'up', { hot: 1, cool: 4 });
      else fx.decal(p, 2.0, facing, { hot: 1, cool: 4 });
      fx.smolder(facing === 'up' ? p : p.clone().addScaledVector(n, 0.3), 4, 16, 0.7);
      fx.burst(p.clone().addScaledVector(n, 0.2), 100, 7, 1.3, 0.075);
      for (let i = 0; i < 8; i++) fx.smokePuff(p.clone().addScaledVector(n, rand(0.2, 0.8)), n.clone().multiplyScalar(rand(0.5, 1.4)).add(new THREE.Vector3(rand(-0.6, 0.6), rand(0.5, 1.4), rand(-0.6, 0.6))), rand(0.7, 1.1), rand(1.6, 2.6), rand(0.1, 0.2));
    }
    for (let i = 0; i < (water ? 8 : 18); i++) {
      const v = new THREE.Vector3(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).normalize();
      if (v.dot(n) < 0) v.addScaledVector(n, -2 * v.dot(n));
      v.multiplyScalar(rand(3, 9)).add(new THREE.Vector3(0, rand(1.5, 4), 0));
      fx.drop(p.clone().addScaledVector(n, 0.3), v, rand(0.04, 0.12));
    }
    ctx.folk.impulse(p, 3.2, 5);
    const d = ctx.camera.position.distanceTo(p);
    ctx.player.shake(Math.max(0, 0.55 - d / 50) * 0.8);
  }

  dispose() {
    this.alive = false;
    this.scene.remove(this.group);
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
  }
}

export class MagmaBarrage extends Skill {
  readonly name = '圧縮マグマ弾';
  readonly desc = '指先にマグマを圧縮し、5発を連射する';
  readonly icon = `<svg viewBox="0 0 64 64"><g fill="currentColor"><circle cx="12" cy="40" r="5"/><circle cx="24" cy="34" r="5"/><circle cx="36" cy="28" r="5"/><circle cx="48" cy="22" r="5"/><circle cx="58" cy="16" r="4"/></g><path d="M8 48l50-34" stroke="currentColor" stroke-width="2" opacity=".4"/></svg>`;
  cooldown = 3;
  private t = -1;
  private shots = 0;
  private aim = new THREE.Vector3();
  private slugs: Slug[] = [];
  private ball?: THREE.Mesh;
  private ballU: MagmaUniforms = makeMagmaUniforms({ heat: 1, disp: 0.02, scale: 5, flow: 1.2, glow: 3 });
  private slugU: MagmaUniforms = makeMagmaUniforms({ heat: 1, disp: 0.03, scale: 4.5, flow: 1.0, glow: 2.6 });
  private slugMat?: THREE.Material;
  private light?: THREE.PointLight;
  private recoil = 0;
  private time = 0;

  init(ctx: SkillCtx) {
    this.light = skillLight(0xff6a20, 14, 1.7);
    ctx.scene.add(this.light);
    this.slugMat = makeMagmaMaterial(this.slugU);
  }

  cast(ctx: SkillCtx): boolean {
    const pl = ctx.player;
    if (pl.m.swimming) return false;
    if (!this.ball) {
      this.ball = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), makeMagmaMaterial(this.ballU));
      this.ball.visible = false;
      ctx.scene.add(this.ball);
    }
    this.aim.copy(pl.aimDir());
    pl.castHeading = Math.atan2(this.aim.x, this.aim.z);
    const total = COMPRESS + INTERVAL * SHOTS + 0.35;
    pl.castLock = total;
    this.busy = total;
    this.t = 0;
    this.shots = 0;
    this.ball.visible = true;
    return true;
  }

  private fingertip(ctx: SkillCtx, out: THREE.Vector3) {
    const b = ctx.player.char.bone('elR');
    b.updateWorldMatrix(true, false);
    return b.localToWorld(out.set(0, -0.42, 0.03));
  }

  update(dt: number, ctx: SkillCtx) {
    this.time += dt;
    this.ballU.uTime.value = this.slugU.uTime.value = this.time;
    this.slugs = this.slugs.filter((s) => s.update(dt, ctx));
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t;
    const ch = ctx.player.char;
    const tip = this.fingertip(ctx, new THREE.Vector3());

    // ---- 体の動き：構え → 撃つ姿勢。撃つたびに腕が跳ねる
    const end = COMPRESS + INTERVAL * SHOTS;
    const w = t < 0.12 ? t / 0.12 : t < end + 0.1 ? 1 : Math.max(0, 1 - (t - end - 0.1) / 0.25);
    const k = THREE.MathUtils.smoothstep(t, 0.3, COMPRESS);
    const pose: Partial<Pose> = {};
    for (const key of Object.keys(AIM_POSE) as (keyof Pose)[]) pose[key] = (AIM_POSE[key] as number) + ((FIRE_POSE[key] as number) - (AIM_POSE[key] as number)) * k;
    this.recoil *= Math.exp(-dt * 16);
    pose.shR = (pose.shR ?? 0) + this.recoil * 0.28;
    pose.chestP = (pose.chestP ?? 0) - this.recoil * 0.08;
    ch.action = { pose, w };

    // ---- 圧縮：まわりのマグマが指先へ集まり、玉が縮んで明るくなる
    const c = Math.min(1, t / COMPRESS);
    const ballR = t < COMPRESS ? THREE.MathUtils.lerp(0.5, 0.17, c * c) : Math.max(0.001, 0.17 * (1 - THREE.MathUtils.smoothstep(t, end + 0.05, end + 0.3)));
    this.ball!.position.copy(tip);
    this.ball!.scale.setScalar(ballR * (1 + 0.06 * Math.sin(this.time * 40)));
    this.ballU.uGlow.value = 1.6 + 3.2 * c;
    this.light!.position.copy(tip);
    this.light!.intensity = t < end + 0.3 ? (3 + 12 * c) * (0.9 + 0.1 * Math.sin(this.time * 50)) : 0;
    if (t < COMPRESS) {
      // 吸い込まれる火の粉と溶岩のしずく
      for (let i = 0; i < 3; i++) {
        const dirv = new THREE.Vector3(rand(-1, 1), rand(-0.6, 1), rand(-1, 1)).normalize();
        const p = tip.clone().addScaledVector(dirv, rand(0.7, 1.5) * (1 - 0.5 * c));
        const life = rand(0.25, 0.4);
        ctx.fx.ember(p, tip.clone().sub(p).multiplyScalar(2.2 / life * 0.5), life, rand(0.05, 0.1));
      }
      if (Math.random() < 0.3) {
        const p = tip.clone().add(new THREE.Vector3(rand(-0.5, 0.5), rand(-0.3, 0.3), rand(-0.5, 0.5)));
        ctx.fx.drop(p, tip.clone().sub(p).multiplyScalar(3), rand(0.02, 0.04));
      }
    }

    // ---- 連射
    while (this.shots < SHOTS && t >= COMPRESS + this.shots * INTERVAL) {
      this.shots++;
      // 毎発、そのときのカメラの向きで狙い直す（撃っている間も照準を動かせる）
      const aim = ctx.player.aimDir();
      ctx.player.castHeading = Math.atan2(aim.x, aim.z);
      const side = new THREE.Vector3().crossVectors(aim, new THREE.Vector3(0, 1, 0)).normalize();
      const up = new THREE.Vector3().crossVectors(side, aim).normalize();
      const dir = aim.clone().addScaledVector(side, rand(-SPREAD, SPREAD) * 2).addScaledVector(up, rand(-SPREAD, SPREAD) * 2).normalize();
      const start = tip.clone().addScaledVector(dir, 0.5);
      this.slugs.push(new Slug(start, dir, this.slugMat!, ctx.scene));
      this.recoil = 1;
      ctx.fx.flash(start, 18, 0.15);
      ctx.fx.ring(start, 0.9, 0.18, dir.clone());
      ctx.fx.burst(start, 18, 4, 0.5, 0.06);
      ctx.player.shake(0.14);
      ctx.player.m.vel.addScaledVector(dir.clone().setY(0).normalize(), -0.7);
    }

    if (t > end + 0.4) {
      this.t = -1;
      ch.action = null;
      this.ball!.visible = false;
      this.light!.intensity = 0;
    }
  }
}
