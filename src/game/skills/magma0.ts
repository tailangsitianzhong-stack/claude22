import * as THREE from 'three';
import { skillLight } from './lightutil';
import { Skill, type SkillCtx } from './skill';
import { makeMagmaMaterial, makeMagmaUniforms } from '../fx/magmaMaterial';

/**
 * マグマ 移動スキル「マグマ滑り」（Q：押すたびに ON / OFF）
 * 手足にマグマをまとい、移動速度が 2 倍になる。壁へ向かって進むと貼り付き、よじ登れる。
 *
 *  ON   ：手足からマグマが湧き出して覆う（火の粉・閃光）
 *  移動 ：歩き・走りが 2 倍（走りで秒速 約 12m）。足元から火の粉、走ると溶けた足跡が残る
 *  壁   ：壁へ向かって進むと貼り付く。W/S で上下、A/D で横、Shift で速く。手形が焼き付く
 *         上端・軒・バルコニーまで来たら自動で上に乗り移る。ジャンプで壁を蹴って離れる
 *  OFF  ：マグマが冷えて黒くなり、煙を出して崩れ落ちる
 */

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class MagmaSlide extends Skill {
  readonly name = 'マグマ滑り';
  readonly desc = '手足にマグマをまとい移動速度2倍、壁に貼り付いてよじ登れる（もう一度押すと解除）';
  readonly icon = `<svg viewBox="0 0 64 64"><g fill="currentColor"><path d="M14 50c6-2 10-8 12-14l6 4c-3 8-8 13-16 16z"/><path d="M30 34l8-18c2-4 8-3 8 2l-6 18z"/><circle cx="44" cy="12" r="5"/><path d="M8 58h48" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></g></svg>`;
  cooldown = 0.6;
  on = false;
  /** 0（なし）→ 1（覆っている）。解除時は冷えながら 0 へ */
  private amount = 0;
  private u = makeMagmaUniforms({ heat: 1, disp: 0.09, scale: 2.4, flow: 1.4, glow: 2.2 });
  private parts: { mesh: THREE.Mesh; bone: string; foot: boolean }[] = [];
  private light?: THREE.PointLight;
  private time = 0;
  private stepAcc = 0;
  private stepSide = 1;
  private lastPos = new THREE.Vector3();

  init(ctx: SkillCtx) {
    const mat = makeMagmaMaterial(this.u);
    const geo = new THREE.IcosahedronGeometry(1, 3);
    const add = (bone: 'elL' | 'elR' | 'anL' | 'anR', x: number, y: number, z: number, sx: number, sy: number, sz: number, foot: boolean) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.userData.base = new THREE.Vector3(sx, sy, sz);
      mesh.scale.setScalar(0.0001);
      mesh.visible = false;
      mesh.castShadow = true;
      ctx.player.char.bone(bone).add(mesh);
      this.parts.push({ mesh, bone, foot });
    };
    // 手（肘のボーンから見た手の位置）：手首から手先までを覆う
    for (const b of ['elL', 'elR'] as const) {
      add(b, 0, -0.21, 0, 0.07, 0.16, 0.074, false);
      add(b, 0, -0.06, 0, 0.07, 0.06, 0.072, false); // 手首
    }
    // 足（足首のボーンから見た靴の位置）：靴とくるぶしを覆う
    for (const b of ['anL', 'anR'] as const) {
      add(b, 0, -0.03, 0.035, 0.1, 0.072, 0.155, true);
      add(b, 0, 0.07, 0, 0.088, 0.08, 0.09, true); // くるぶし
    }
    this.light = skillLight(0xff6a20, 7, 1.8);
    ctx.scene.add(this.light);
    // 壁に焼き付く手形
    ctx.player.climber.onHandPrint = (p, n) => ctx.fx.decal(p, 0.55, n, { hot: 0.9, cool: 2.2 });
  }

  status() {
    return this.on ? 'ON' : '';
  }

  cast(ctx: SkillCtx): boolean {
    this.on = !this.on;
    const pl = ctx.player;
    pl.speedMul = this.on ? 2 : 1;
    pl.climbEnabled = this.on;
    // ON / OFF の瞬間の演出
    for (const pt of this.parts) {
      const p = pt.mesh.getWorldPosition(new THREE.Vector3());
      if (this.on) {
        ctx.fx.burst(p, 14, 3, 1, 0.07);
      } else {
        for (let i = 0; i < 2; i++) ctx.fx.smokePuff(p, new THREE.Vector3(rand(-0.3, 0.3), rand(0.6, 1.2), rand(-0.3, 0.3)), 0.35, 1.6, 0.2);
      }
    }
    if (this.on) {
      ctx.fx.flash(pl.m.pos.clone().add(new THREE.Vector3(0, 1, 0)), 25, 0.35);
      ctx.fx.ring(pl.m.pos, 2.2, 0.35, 'up');
    }
    return true;
  }

  update(dt: number, ctx: SkillCtx) {
    this.time += dt;
    this.u.uTime.value = this.time;
    const pl = ctx.player;
    // 泳ぐと一時的に冷える（壁登りもできない）
    const want = this.on && !pl.m.swimming ? 1 : 0;
    this.amount += (want - this.amount) * Math.min(1, dt * (want ? 7 : 2.5));
    this.u.uHeat.value = this.on ? 1 : Math.max(0.05, this.amount * 1.6 - 0.6);
    const vis = this.amount > 0.02;
    const grow = Math.min(1, this.amount * 1.15);
    for (const pt of this.parts) {
      pt.mesh.visible = vis;
      const b = pt.mesh.userData.base as THREE.Vector3;
      const pulse = 1 + 0.07 * Math.sin(this.time * 11 + b.x * 50);
      pt.mesh.scale.set(b.x * grow * pulse, b.y * grow * pulse, b.z * grow * pulse);
    }
    if (!vis) {
      this.light!.intensity = 0;
      this.lastPos.copy(pl.m.pos);
      return;
    }

    // 解除中：冷えて崩れる（黒い煙と小さな岩くず）
    if (!this.on) {
      if (Math.random() < 0.5) {
        const pt = this.parts[Math.floor(Math.random() * this.parts.length)];
        const p = pt.mesh.getWorldPosition(new THREE.Vector3());
        ctx.fx.smokePuff(p, new THREE.Vector3(rand(-0.2, 0.2), rand(0.4, 0.9), rand(-0.2, 0.2)), 0.3, 1.2, 0.18);
        ctx.fx.drop(p, new THREE.Vector3(rand(-0.6, 0.6), rand(-0.5, 0.5), rand(-0.6, 0.6)), rand(0.02, 0.04));
      }
      this.light!.intensity = 0;
      this.lastPos.copy(pl.m.pos);
      return;
    }

    // 足元の光
    this.light!.position.copy(pl.m.pos).add(new THREE.Vector3(0, 0.5, 0));
    this.light!.intensity = 2.5 + 0.6 * Math.sin(this.time * 23);

    // 手足から立ちのぼる火の粉。動くほど多い
    const moved = pl.m.pos.distanceTo(this.lastPos);
    this.lastPos.copy(pl.m.pos);
    const speed = moved / Math.max(dt, 1e-4);
    const rate = 18 + speed * 9;
    let n = rate * dt;
    while (n > 0) {
      if (n < 1 && Math.random() > n) break;
      n -= 1;
      const pt = this.parts[Math.floor(Math.random() * this.parts.length)];
      const p = pt.mesh.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(rand(-0.06, 0.06), rand(-0.04, 0.06), rand(-0.06, 0.06)));
      ctx.fx.ember(p, new THREE.Vector3(rand(-0.4, 0.4), rand(0.4, 1.6), rand(-0.4, 0.4)), rand(0.3, 0.7), rand(0.035, 0.08));
      if (pt.foot && speed > 3 && Math.random() < 0.15) ctx.fx.drop(p, new THREE.Vector3(rand(-1, 1), rand(0, 1.5), rand(-1, 1)), rand(0.02, 0.045));
    }

    // 走ると、溶けた足跡が地面に残る（左右交互）
    if (pl.m.grounded && !pl.climber.active && speed > 3) {
      this.stepAcc += moved;
      if (this.stepAcc > 1.5) {
        this.stepAcc = 0;
        this.stepSide = -this.stepSide;
        const foot = this.parts.find((q) => q.bone === (this.stepSide > 0 ? 'anL' : 'anR'))!;
        const p = foot.mesh.getWorldPosition(new THREE.Vector3());
        p.y = pl.m.pos.y;
        ctx.fx.decal(p, 0.6, 'up', { hot: 0.8, cool: 1.3 });
      }
    }
  }
}
