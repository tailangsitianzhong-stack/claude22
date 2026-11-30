import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { skillLight } from './lightutil';
import { Skill, type SkillCtx } from './skill';
import { makeMagmaMaterial, makeMagmaUniforms } from '../fx/magmaMaterial';
import { terrainHeight } from '../../world/terrain';
import type { Pose } from '../character';

/**
 * マグマ スキル 4「流星火山」（長押し）
 * 押している間、マグマの拳を前方の扇状へ絶えず投げ続ける（最大 10 発）。離すと止まる。
 * 拳は放物線を描いて流星のように降り注ぎ、1 発ごとに爆発して溶岩だまりを残す。
 *
 *  押す     ：腕を振り上げて 1 発目（0.35 秒の溜め）
 *  押し続ける：0.2 秒ごとに 1 発。毎発そのときのカメラの向きを中心に扇状へ散らす
 *  10 発    ：自動で終了。離しても終了（再使用時間は撃った数に比例）
 */

const rand = (a: number, b: number) => a + Math.random() * (b - a);

const MAX = 10;
const INTERVAL = 0.2;
const FIRST = 0.35;
const FIST_SCALE = 1.0; // 拳の直径 約 1.5m
const FAN = 0.9; // 扇の広がり（左右合計 rad。約 ±26°）

const READY: Partial<Pose> = {
  chestP: -0.12, chestY: -0.2, hipsY: -0.1, headP: 0.15,
  shR: 2.3, shRo: 0.15, elR: 0.7,
  shL: 0.5, shLo: 0.3, elL: 0.8,
};

function buildFist(): THREE.BufferGeometry {
  // 球をいくつか束ねた拳：手のひら + 4 本の指 + 親指（+Z が前）
  const parts: THREE.BufferGeometry[] = [];
  const S = (r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => {
    const g = new THREE.IcosahedronGeometry(r, 2);
    g.scale(sx, sy, sz);
    g.translate(x, y, z);
    parts.push(g);
  };
  S(0.5, 0, 0, -0.1, 1.1, 0.95, 1.0); // 手のひら
  for (let i = 0; i < 4; i++) S(0.2, -0.33 + i * 0.22, 0.05, 0.42, 1, 1.05, 1); // 指の節
  S(0.22, 0.52, -0.1, 0.18, 1, 1, 1.2); // 親指
  S(0.3, 0, 0.0, -0.55, 1.1, 1, 1); // 手首側の岩のかたまり
  // 外側のとげ
  for (let i = 0; i < 4; i++) {
    const c = new THREE.ConeGeometry(0.1, 0.42, 6);
    c.rotateX(-Math.PI / 2 - 0.5);
    c.translate(-0.3 + i * 0.2, 0.52, -0.15);
    parts.push(c);
  }
  const g = mergeGeometries(parts.map((q) => (q.index ? q.toNonIndexed() : q)), false)!;
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  parts.forEach((q) => q.dispose());
  return g;
}

class Fist {
  mesh: THREE.Mesh;
  t = 0;
  alive = true;
  private trail = 0;
  private spin = new THREE.Vector3(rand(-6, 6), rand(-6, 6), rand(-6, 6));
  constructor(public pos: THREE.Vector3, public vel: THREE.Vector3, geo: THREE.BufferGeometry, mat: THREE.Material, private scene: THREE.Scene) {
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.scale.setScalar(FIST_SCALE);
    this.mesh.castShadow = true;
    this.mesh.position.copy(pos);
    this.mesh.quaternion.setFromEuler(new THREE.Euler(rand(0, 6), rand(0, 6), rand(0, 6)));
    scene.add(this.mesh);
  }

  update(dt: number, ctx: SkillCtx): boolean {
    this.t += dt;
    this.vel.y -= 14 * dt;
    const step = this.vel.clone().multiplyScalar(dt);
    const n = Math.max(1, Math.ceil(step.length() / 0.4));
    const dir = this.vel.clone().normalize();
    for (let i = 0; i < n; i++) {
      this.pos.addScaledVector(step, 1 / n);
      const c = this.pos;
      const probes = [c, c.clone().add(new THREE.Vector3(0, -0.55, 0)), c.clone().addScaledVector(dir, 0.7)];
      for (const q of probes) {
        const hit = this.hitTest(q, ctx);
        if (hit) { this.explode(hit.p, hit.facing, hit.water, ctx); this.dispose(); return false; }
      }
    }
    if (this.pos.y < -30 || this.t > 6) { this.dispose(); return false; }
    this.mesh.position.copy(this.pos);
    this.mesh.rotateX(this.spin.x * dt);
    this.mesh.rotateY(this.spin.y * dt);
    this.mesh.rotateZ(this.spin.z * dt);
    // 流星のような尾：火の粉・黒煙・溶岩のしずく
    this.trail += dt * 90;
    while (this.trail > 1) {
      this.trail -= 1;
      const p = this.pos.clone().addScaledVector(dir, -rand(0.2, 1.8)).add(new THREE.Vector3(rand(-0.4, 0.4), rand(-0.4, 0.4), rand(-0.4, 0.4)));
      ctx.fx.ember(p, dir.clone().multiplyScalar(-rand(2, 7)).add(new THREE.Vector3(rand(-1, 1), rand(-0.5, 1.5), rand(-1, 1))), rand(0.4, 0.9), rand(0.09, 0.2));
      if (Math.random() < 0.18) ctx.fx.smokePuff(p, new THREE.Vector3(rand(-0.3, 0.3), rand(0.3, 1), rand(-0.3, 0.3)), 0.8, 1.8, 0.12);
      if (Math.random() < 0.1) ctx.fx.drop(p, this.vel.clone().multiplyScalar(0.25).add(new THREE.Vector3(rand(-1.5, 1.5), rand(-1.5, 0.5), rand(-1.5, 1.5))), rand(0.05, 0.12));
    }
    return true;
  }

  private hitTest(p: THREE.Vector3, ctx: SkillCtx): { p: THREE.Vector3; facing: 'up' | THREE.Vector3; water: boolean } | null {
    const tg = terrainHeight(p.x, p.z);
    if (p.y < 0 && tg < -0.3) return { p: new THREE.Vector3(p.x, 0, p.z), facing: 'up', water: true };
    if (p.y <= tg + 0.1) return { p: new THREE.Vector3(p.x, tg, p.z), facing: 'up', water: false };
    if (ctx.col.solidAt(p.x, p.y, p.z)) {
      const g = ctx.col.groundAt(p.x, p.z, p.y + 0.6, 0);
      if (this.vel.y < -6 || p.y - g < 1.4) return { p: new THREE.Vector3(p.x, g, p.z), facing: 'up', water: false };
      return { p: p.clone(), facing: this.vel.clone().setY(0).normalize().multiplyScalar(-1), water: false };
    }
    if (ctx.folk.hitTest(p, 1.0)) return { p: p.clone(), facing: 'up', water: false };
    return null;
  }

  private explode(p: THREE.Vector3, facing: 'up' | THREE.Vector3, water: boolean, ctx: SkillCtx) {
    const fx = ctx.fx;
    const n = facing === 'up' ? new THREE.Vector3(0, 1, 0) : facing.clone();
    fx.flash(p.clone().addScaledVector(n, 1.0), 90, 0.5);
    fx.ring(p, facing === 'up' ? 4.5 : 3.5, 0.45, facing);
    if (water) {
      fx.steam(p, 1.3, 24);
      fx.burst(p.clone().add(new THREE.Vector3(0, 0.3, 0)), 90, 6, 1.2, 0.09);
    } else {
      if (facing === 'up') fx.decal(p, 5, 'up', { hot: 1, cool: 5.5 });
      else fx.decal(p, 4, facing, { hot: 1, cool: 5.5 });
      fx.smolder(facing === 'up' ? p : p.clone().addScaledVector(n, 0.4), 5, 20, 1.1);
      fx.burst(p.clone().addScaledVector(n, 0.3), 170, 9, 1.3, 0.1);
      for (let i = 0; i < 10; i++) fx.smokePuff(p.clone().addScaledVector(n, rand(0.2, 1.0)).add(new THREE.Vector3(rand(-1, 1), rand(0, 0.8), rand(-1, 1))), n.clone().multiplyScalar(rand(0.5, 1.6)).add(new THREE.Vector3(rand(-0.8, 0.8), rand(0.6, 1.6), rand(-0.8, 0.8))), rand(1.0, 1.6), rand(2.0, 3.0), rand(0.1, 0.22));
    }
    for (let i = 0; i < (water ? 10 : 22); i++) {
      const v = new THREE.Vector3(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).normalize();
      if (v.dot(n) < 0) v.addScaledVector(n, -2 * v.dot(n));
      v.multiplyScalar(rand(4, 11)).add(new THREE.Vector3(0, rand(2, 5), 0));
      fx.drop(p.clone().addScaledVector(n, 0.4), v, rand(0.06, 0.2));
    }
    ctx.folk.impulse(p, 5, 11);
    ctx.player.shake(Math.max(0, 0.7 - ctx.camera.position.distanceTo(p) / 60) * 0.8);
  }

  dispose() {
    this.alive = false;
    this.scene.remove(this.mesh);
  }
}

export class MagmaMeteor extends Skill {
  readonly name = '流星火山';
  readonly desc = '長押しで、マグマの拳を前方へ絶えず投げ続ける（最大10発）';
  readonly icon = `<svg viewBox="0 0 64 64"><g fill="currentColor"><circle cx="46" cy="18" r="8"/><path d="M40 24L8 56l6 2 34-30z" opacity=".55"/><circle cx="22" cy="12" r="4"/><circle cx="56" cy="40" r="4"/><circle cx="34" cy="46" r="3"/></g></svg>`;
  readonly holdable = true;
  cooldown = 0; // 終了時に撃った数に応じて設定
  private firing = false;
  private count = 0;
  private timer = 0;
  private held = 0;
  private recover = 0;
  private recoil = 0;
  private fists: Fist[] = [];
  private geo?: THREE.BufferGeometry;
  private mat?: THREE.Material;
  private light?: THREE.PointLight;
  private u = makeMagmaUniforms({ heat: 1, disp: 0.03, scale: 2.6, flow: 0.7, glow: 1.6 });
  private time = 0;
  private acting = false;

  init(ctx: SkillCtx) {
    this.geo = buildFist();
    this.mat = makeMagmaMaterial(this.u);
    this.light = skillLight(0xff6a20, 18, 1.7);
    ctx.scene.add(this.light);
  }

  status() {
    return this.firing ? `${this.count}/${MAX}` : '';
  }

  cast(ctx: SkillCtx): boolean {
    if (ctx.player.m.swimming || this.firing) return false;
    this.firing = true;
    this.count = 0;
    this.timer = FIRST;
    this.held = 0;
    this.recover = 0;
    return true;
  }

  release(_ctx: SkillCtx) {
    if (this.firing) this.finish();
  }

  /** 撃つのをやめる。撃った数が多いほど再使用までが長い */
  private finish() {
    this.firing = false;
    this.cd = this.count > 0 ? 2.5 + this.count * 0.6 : 0.4;
    this.cooldown = this.cd;
    this.recover = 0.3;
    this.busy = 0.3;
  }

  private hand(ctx: SkillCtx, out: THREE.Vector3) {
    const b = ctx.player.char.bone('elR');
    b.updateWorldMatrix(true, false);
    return b.localToWorld(out.set(0, -0.42, 0.03));
  }

  update(dt: number, ctx: SkillCtx) {
    this.time += dt;
    this.u.uTime.value = this.time;
    this.fists = this.fists.filter((f) => f.update(dt, ctx));
    const pl = ctx.player;
    const ch = pl.char;

    if (this.firing) {
      this.held += dt;
      // 泳ぎ始めた・操作をやめたら止める
      if (!pl.active || pl.m.swimming) { this.finish(); return; }
      pl.castLock = 0.1;
      this.busy = 0.1;
      const aim = pl.aimDir();
      pl.castHeading = Math.atan2(aim.x, aim.z);
      this.timer -= dt;
      while (this.timer <= 0 && this.firing) {
        this.fire(ctx, aim);
        this.timer += INTERVAL;
        if (this.count >= MAX) this.finish();
      }
    }

    // 体の動き：腕を振り上げ、撃つたびに振り下ろして跳ね返す
    this.recoil *= Math.exp(-dt * 11);
    if (this.firing || this.recover > 0) {
      this.recover = Math.max(0, this.recover - dt);
      const pose: Partial<Pose> = { ...READY };
      pose.shR = (pose.shR ?? 0) - this.recoil * 1.2;
      pose.elR = (pose.elR ?? 0) + this.recoil * 0.5;
      pose.chestP = (pose.chestP ?? 0) + this.recoil * 0.3;
      pose.chestY = (pose.chestY ?? 0) + this.recoil * 0.35;
      pose.hipsY = (pose.hipsY ?? 0) + this.recoil * 0.2;
      const w = this.firing ? Math.min(1, this.held / 0.12) : Math.min(1, this.recover / 0.3);
      ch.action = { pose, w };
      this.acting = true;
    } else if (this.acting) {
      // 自分が設定した動きだけを解除する（他のスキルの動きは触らない）
      ch.action = null;
      this.acting = false;
    }

    // 手の光
    const hand = this.hand(ctx, new THREE.Vector3());
    this.light!.position.copy(hand);
    this.light!.intensity = this.firing ? 8 + 8 * this.recoil + 3 * Math.sin(this.time * 40) : 0;
    if (this.firing && Math.random() < 0.7) {
      ctx.fx.ember(hand.clone().add(new THREE.Vector3(rand(-0.2, 0.2), rand(0, 0.4), rand(-0.2, 0.2))), new THREE.Vector3(rand(-1, 1), rand(0.5, 2.5), rand(-1, 1)), rand(0.4, 0.8), rand(0.06, 0.13));
    }
  }

  private fire(ctx: SkillCtx, aim: THREE.Vector3) {
    const i = this.count++;
    const hand = this.hand(ctx, new THREE.Vector3());
    // 毎発、カメラの向きを中心に扇状へ散らす（黄金比で偏りなく、少しだけ乱す）
    const frac = (i * 0.618034 + rand(-0.05, 0.05)) % 1;
    const yaw = (frac - 0.5) * FAN;
    const base = Math.atan2(aim.x, aim.z) + yaw;
    const elev = THREE.MathUtils.clamp(aim.y + 0.5 + rand(-0.1, 0.14), 0.2, 1.0);
    const speed = rand(17, 28);
    const h = Math.cos(elev);
    const vel = new THREE.Vector3(Math.sin(base) * h, Math.sin(elev), Math.cos(base) * h).multiplyScalar(speed);
    const start = hand.clone().add(new THREE.Vector3(0, 0.6, 0));
    this.fists.push(new Fist(start, vel, this.geo!, this.mat!, ctx.scene));
    this.recoil = 1;
    ctx.fx.flash(start, 25, 0.2);
    ctx.fx.ring(start, 1.4, 0.2, vel.clone().normalize());
    ctx.fx.burst(start, 24, 5, 0.8, 0.08);
    ctx.player.shake(0.12);
    ctx.player.m.vel.addScaledVector(aim.clone().setY(0).normalize(), -0.8);
  }
}
