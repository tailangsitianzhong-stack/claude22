import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { skillLight } from './lightutil';
import { Skill, type SkillCtx } from './skill';
import { makeHotMaterial, makeMagmaMaterial, makeMagmaUniforms, type MagmaUniforms } from '../fx/magmaMaterial';
import { terrainHeight } from '../../world/terrain';
import type { Pose } from '../character';

/**
 * マグマ スキル 1「熔獄の猟犬（マグマ・ハウンド）」
 * 右腕をマグマで巨大化させ、拳を突き出すと同時に犬の頭の形をしたマグマを前方へ撃ち出す。
 *
 *  0.00s 構え：腕にマグマが湧き上がり、ふくれ上がる（しずく・火の粉）
 *  0.36s 突き：体をひねって巨大な拳を突き出す
 *  0.42s 発射：拳の先から犬の頭が生まれ、口を開閉しながら飛んでいく
 *  着弾：溶岩が飛び散り、地面や壁に溶岩だまり・焦げ跡、火の粉と煙、衝撃波
 *  0.80s〜 腕のマグマが冷えて黒い岩になり、崩れ落ちる
 */

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** このスキルの大きさの倍率（腕・犬の頭・演出・当たり判定・爆風のすべてに掛かる） */
const SIZE = 2;
/** 頭の飛ぶ速さ（m/s）。大きくなった分、少し速くして迫力を保つ */
const SPEED = 30;

// ---------------------------------------------------------------- 形

function prep(g: THREE.BufferGeometry): THREE.BufferGeometry {
  let q = g.index ? g.toNonIndexed() : g;
  q.deleteAttribute('uv');
  q = q.index ? q : q;
  return q;
}
function part(g: THREE.BufferGeometry, x: number, y: number, z: number, o: { sx?: number; sy?: number; sz?: number; rx?: number; ry?: number; rz?: number } = {}) {
  g.scale(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
  if (o.rx) g.rotateX(o.rx);
  if (o.ry) g.rotateY(o.ry);
  if (o.rz) g.rotateZ(o.rz);
  g.translate(x, y, z);
  return prep(g);
}

/** 犬の頭（+Z が前）。長さ 約 2.6m（たてがみの炎を含む） */
function buildDogHead(u: MagmaUniforms) {
  const magma = makeMagmaMaterial(u);
  const hot = makeHotMaterial(0xffb050, 3.2);
  const eyeMat = makeHotMaterial(0xffe58a, 5);
  const mouthMat = makeHotMaterial(0xff5a10, 3.5);
  const crust = new THREE.MeshStandardMaterial({ color: 0x0d0908, roughness: 0.95 });

  const S = (r: number, w = 20, h = 14) => new THREE.SphereGeometry(r, w, h);
  const skull = [
    part(S(0.48, 28, 20), 0, 0.12, -0.05, { sx: 0.95, sy: 0.85, sz: 0.95 }), // 頭蓋
    part(S(0.38), 0, 0.05, -0.32), // 後頭部
    part(S(0.3), 0, 0.2, 0.2, { sx: 0.9, sy: 0.72 }), // 額（ストップ）
    part(S(0.19), 0.2, 0.33, 0.27, { sx: 1.3, sy: 0.55 }), // 眉
    part(S(0.19), -0.2, 0.33, 0.27, { sx: 1.3, sy: 0.55 }),
    part(new THREE.CylinderGeometry(0.19, 0.29, 0.78, 8, 4), 0, -0.03, 0.6, { rx: Math.PI / 2, sx: 0.95, sz: 0.8 }), // 鼻づら（角ばったオオカミ顔）
    part(S(0.25), 0.27, -0.1, 0.22, { sy: 0.85, sz: 1.1 }), // ほお
    part(S(0.25), -0.27, -0.1, 0.22, { sy: 0.85, sz: 1.1 }),
    part(new THREE.ConeGeometry(0.21, 0.66, 5, 3), 0.27, 0.66, -0.12, { rz: -0.28, rx: -0.22 }), // 立ち耳
    part(new THREE.ConeGeometry(0.21, 0.66, 5, 3), -0.27, 0.66, -0.12, { rz: 0.28, rx: -0.22 }),
    part(new THREE.CylinderGeometry(0.22, 0.36, 0.6, 14, 3), 0, -0.15, -0.55, { rx: Math.PI / 2 }), // 首
  ];
  // 炎のたてがみ：後頭部から後ろ・外へ放射するとげ
  for (let i = 0; i < 9; i++) {
    const a = -Math.PI * 0.95 + (i / 8) * Math.PI * 1.9; // 下以外の周囲
    const len = 0.55 + 0.35 * Math.cos(a - Math.PI / 2) ** 2;
    const g = new THREE.ConeGeometry(0.15, len, 6, 3);
    g.translate(0, len / 2, 0);
    g.rotateX(-Math.PI / 2 - 0.55); // 後ろ斜め上へ
    g.rotateZ(a - Math.PI / 2 + Math.PI / 2);
    g.translate(Math.cos(a) * 0.3, 0.08 + Math.sin(a) * 0.3, -0.45);
    skull.push(prep(g));
  }
  const head = new THREE.Group();
  const skullGeo = mergeGeometries(skull, false)!;
  skullGeo.computeVertexNormals();
  const skullMesh = new THREE.Mesh(skullGeo, magma);
  head.add(skullMesh);
  // 鼻（冷えた黒い岩）
  const nose = new THREE.Mesh(S(0.12, 12, 8), crust);
  nose.position.set(0, 0.05, 0.98);
  nose.scale.set(1.35, 0.9, 1);
  head.add(nose);
  // 目（白熱）
  for (const sx of [-1, 1]) {
    const e = new THREE.Mesh(S(0.075, 12, 8), eyeMat);
    e.position.set(sx * 0.19, 0.24, 0.4);
    e.scale.set(1.2, 0.7, 0.8);
    e.rotation.z = sx * 0.35;
    head.add(e);
  }
  // 口の中の炉
  const mouth = new THREE.Mesh(S(0.25, 14, 10), mouthMat);
  mouth.position.set(0, -0.17, 0.48);
  mouth.scale.set(0.75, 0.45, 1.5);
  head.add(mouth);
  // 上の歯（牙）
  const teeth: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const z = 0.38 + i * 0.11;
    const w = 0.21 - i * 0.016;
    const big = i === 4;
    for (const sx of [-1, 1]) teeth.push(part(new THREE.ConeGeometry(big ? 0.06 : 0.04, big ? 0.24 : 0.14, 6), sx * w, -0.24, z, { rx: Math.PI }));
  }
  const teethMesh = new THREE.Mesh(mergeGeometries(teeth, false)!, hot);
  head.add(teethMesh);
  // 下あご（開閉する）
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.2, 0.08);
  const jawParts = [
    part(new THREE.CylinderGeometry(0.17, 0.27, 0.82, 16, 3), 0, -0.07, 0.44, { rx: Math.PI / 2, sx: 1 }),
    part(S(0.2), 0, -0.07, 0.05, { sy: 0.7 }),
  ];
  const jawGeo = mergeGeometries(jawParts, false)!;
  jawGeo.scale(1, 0.62, 1);
  jawGeo.computeVertexNormals();
  jaw.add(new THREE.Mesh(jawGeo, magma));
  const lowT: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const z = 0.3 + i * 0.11;
    const w = 0.17 - i * 0.015;
    for (const sx of [-1, 1]) lowT.push(part(new THREE.ConeGeometry(i === 3 ? 0.05 : 0.035, i === 3 ? 0.2 : 0.12, 6), sx * w, 0.02, z));
  }
  jaw.add(new THREE.Mesh(mergeGeometries(lowT, false)!, hot));
  head.add(jaw);
  head.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
  return { head, jaw };
}

/** 巨大化した腕（右腕の 上腕 / 前腕+拳 のボーンに付ける） */
function buildGauntlet(u: MagmaUniforms) {
  const magma = makeMagmaMaterial(u);
  const S = (r: number) => new THREE.SphereGeometry(r, 18, 12);
  // 前腕（ボーン原点 = 肘、-Y が手の方向）
  const fore = [
    part(new THREE.CylinderGeometry(0.2, 0.27, 0.5, 16, 6), 0, -0.24, 0),
    part(S(0.3), 0, -0.56, 0.02, { sx: 1.05, sy: 0.92, sz: 1.1 }), // 拳
    part(S(0.11), 0.12, -0.66, 0.2), // 指の節
    part(S(0.11), -0.02, -0.7, 0.24),
    part(S(0.1), -0.15, -0.64, 0.2),
    part(S(0.12), 0.24, -0.5, 0.1), // 親指
    // 腕の外側の岩のとげ
    part(new THREE.ConeGeometry(0.07, 0.3, 6), -0.24, -0.12, -0.05, { rz: 1.2 }),
    part(new THREE.ConeGeometry(0.06, 0.26, 6), -0.26, -0.32, -0.02, { rz: 1.3 }),
    part(new THREE.ConeGeometry(0.06, 0.24, 6), -0.1, -0.2, -0.22, { rx: -1.3 }),
    part(S(0.22), 0, 0.02, 0), // 肘
  ];
  const upper = [
    part(new THREE.CylinderGeometry(0.17, 0.2, 0.36, 14, 4), 0, -0.16, 0),
    part(S(0.21), 0, 0.03, 0, { sx: 1.15 }), // 肩
    part(new THREE.ConeGeometry(0.06, 0.22, 6), -0.17, 0.12, 0, { rz: 0.9 }),
  ];
  const f = mergeGeometries(fore, false)!; f.computeVertexNormals();
  const up = mergeGeometries(upper, false)!; up.computeVertexNormals();
  const foreMesh = new THREE.Mesh(f, magma);
  const upperMesh = new THREE.Mesh(up, magma);
  for (const m of [foreMesh, upperMesh]) { m.castShadow = true; m.scale.setScalar(0.001); m.visible = false; }
  return { foreMesh, upperMesh };
}

// ---------------------------------------------------------------- 飛んでいく頭

class Hound {
  group = new THREE.Group();
  jaw: THREE.Group;
  vel: THREE.Vector3;
  t = 0;
  alive = true;
  dying = -1;
  private trailAcc = 0;
  private dropAcc = 0;
  constructor(public pos: THREE.Vector3, dir: THREE.Vector3, u: MagmaUniforms, private scene: THREE.Scene, private light: THREE.PointLight) {
    const { head, jaw } = buildDogHead(u);
    this.jaw = jaw;
    this.group.add(head);
    this.vel = dir.clone().multiplyScalar(SPEED);
    this.group.position.copy(pos);
    this.group.scale.setScalar(0.3 * SIZE);
    scene.add(this.group);
  }

  update(dt: number, ctx: SkillCtx): boolean {
    this.t += dt;
    if (this.dying >= 0) {
      // 着弾：一瞬ふくらんで消える
      this.dying += dt;
      this.group.scale.setScalar(SIZE * (1 + this.dying * 6));
      this.light.intensity = Math.max(0, 20 * (1 - this.dying * 8));
      this.light.position.copy(this.pos);
      if (this.dying > 0.09) { this.dispose(); return false; }
      return true;
    }
    // 生まれてすぐ大きくなる
    const grow = Math.min(1, this.t / 0.16);
    this.group.scale.setScalar(SIZE * (0.3 + 0.7 * (1 - (1 - grow) ** 3)));
    // 重い溶岩なので少しずつ落ちる
    this.vel.y -= 2.8 * dt;
    // 進行（細かく刻んで当たり判定）
    const step = this.vel.clone().multiplyScalar(dt);
    const n = Math.max(1, Math.ceil(step.length() / 0.3));
    const dir = this.vel.clone().normalize();
    for (let i = 0; i < n; i++) {
      this.pos.addScaledVector(step, 1 / n);
      // 頭が大きいので、先端だけでなく左右・上下の縁でも当たりを調べる
      const sc = this.group.scale.x;
      const front = this.pos.clone().addScaledVector(dir, 0.9 * sc);
      const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
      const probes = [
        front,
        front.clone().addScaledVector(side, 0.45 * sc).addScaledVector(dir, -0.3 * sc),
        front.clone().addScaledVector(side, -0.45 * sc).addScaledVector(dir, -0.3 * sc),
        front.clone().add(new THREE.Vector3(0, 0.35 * sc, 0)).addScaledVector(dir, -0.3 * sc),
        front.clone().add(new THREE.Vector3(0, -0.12 * sc, 0)).addScaledVector(dir, -0.3 * sc),
      ];
      let hit: ReturnType<Hound['hitTest']> = null;
      for (const q of probes) { hit = this.hitTest(q, ctx); if (hit) break; }
      if (hit) { this.explode(hit.p, hit.facing, hit.water, ctx); return true; }
    }
    if (this.t > 2.0) {
      // 射程の終わり：勢いを失って地面へ落ちる
      this.vel.y -= 30 * dt;
    }
    this.group.position.copy(this.pos);
    // 進む向きへ向け、少しうねらせる
    const look = this.pos.clone().add(this.vel);
    this.group.lookAt(look);
    this.group.rotateZ(Math.sin(this.t * 7) * 0.12);
    this.group.rotateY(Math.sin(this.t * 5.3) * 0.06);
    // 噛みつくように口を開閉
    this.jaw.rotation.x = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(this.t * 11));
    this.light.intensity = 18 + Math.sin(this.t * 31) * 3.5;
    this.light.position.copy(this.pos).addScaledVector(dir, 0.6 * SIZE);

    // 軌跡：火の粉・黒煙・溶岩のしずく
    const back = this.pos.clone().addScaledVector(dir, -1.4 * this.group.scale.x);
    this.trailAcc += dt * 130;
    while (this.trailAcc > 1) {
      this.trailAcc -= 1;
      const p = back.clone().add(new THREE.Vector3(rand(-0.4, 0.4) * SIZE, rand(-0.3, 0.4) * SIZE, rand(-0.4, 0.4) * SIZE));
      ctx.fx.ember(p, dir.clone().multiplyScalar(-rand(2, 6) * SIZE).add(new THREE.Vector3(rand(-1, 1), rand(0, 1.5), rand(-1, 1)).multiplyScalar(SIZE)), rand(0.3, 0.8), rand(0.07, 0.18) * SIZE);
      if (Math.random() < 0.22) ctx.fx.smokePuff(back.clone().add(new THREE.Vector3(rand(-0.3, 0.3) * SIZE, 0.2 * SIZE, rand(-0.3, 0.3) * SIZE)), new THREE.Vector3(rand(-0.3, 0.3), rand(0.6, 1.2), rand(-0.3, 0.3)), 0.7 * SIZE, 1.8, 0.12);
    }
    this.dropAcc += dt * 14;
    while (this.dropAcc > 1) {
      this.dropAcc -= 1;
      const p = this.pos.clone().add(new THREE.Vector3(rand(-0.3, 0.3) * SIZE, -0.35 * SIZE, rand(-0.3, 0.3) * SIZE));
      ctx.fx.drop(p, this.vel.clone().multiplyScalar(0.35).add(new THREE.Vector3(rand(-1, 1), rand(-1, 0.5), rand(-1, 1)).multiplyScalar(SIZE)), rand(0.05, 0.11) * SIZE);
    }
    return true;
  }

  private hitTest(p: THREE.Vector3, ctx: SkillCtx): { p: THREE.Vector3; facing: 'up' | THREE.Vector3; water: boolean } | null {
    const tg = terrainHeight(p.x, p.z);
    if (p.y < 0 && tg < -0.3) return { p: new THREE.Vector3(p.x, 0, p.z), facing: 'up', water: true };
    if (p.y <= tg + 0.15) return { p: new THREE.Vector3(p.x, tg, p.z), facing: 'up', water: false };
    if (ctx.col.solidAt(p.x, p.y, p.z)) {
      // 上から落ちてきた（床・屋根）か、横から当たった（壁）か
      // 当たった物の上面が頭より少し下（噴水の縁・木箱・屋台など低い物）なら、その上面に着弾
      const g = ctx.col.groundAt(p.x, p.z, p.y + 0.6, 0);
      if (this.vel.y < -6 || p.y - g < 1.7 * SIZE) return { p: new THREE.Vector3(p.x, g, p.z), facing: 'up', water: false };
      const back = this.vel.clone().setY(0).normalize().multiplyScalar(-1);
      return { p: p.clone(), facing: back, water: false };
    }
    if (ctx.folk.hitTest(p, 0.7 * SIZE)) return { p: p.clone(), facing: this.vel.clone().setY(0).normalize().multiplyScalar(-1), water: false };
    return null;
  }

  private explode(p: THREE.Vector3, facing: 'up' | THREE.Vector3, water: boolean, ctx: SkillCtx) {
    this.dying = 0;
    this.pos.copy(p);
    this.group.position.copy(p);
    const fx = ctx.fx;
    const n = facing === 'up' ? new THREE.Vector3(0, 1, 0) : facing.clone();
    fx.flash(p.clone().addScaledVector(n, 1.2 * SIZE), 220, 0.9);
    fx.ring(p, (facing === 'up' ? (water ? 4.5 : 5) : 4) * SIZE, 0.6, facing);
    if (water) {
      fx.steam(p, 1.6 * SIZE, 50);
      fx.burst(p.clone().add(new THREE.Vector3(0, 0.3, 0)), 200, 7 * SIZE, 1.2, 0.1 * SIZE);
    } else {
      if (facing === 'up') {
        // 低い物の上に当たったときは、大きな溶岩だまりは足元の地面に広げ、物の上には小さく残す
        const below = ctx.col.groundAt(p.x, p.z, p.y - 0.5, 0);
        if (p.y - below > 0.3 && p.y - below < 2 * SIZE) {
          fx.decal(new THREE.Vector3(p.x, below, p.z), 5.2 * SIZE, 'up', { hot: 1, cool: 6.5 });
          fx.decal(p, 1.6 * SIZE, 'up', { hot: 1, cool: 4.5 });
        } else fx.decal(p, 5.2 * SIZE, 'up', { hot: 1, cool: 6.5 });
      } else fx.decal(p, 4.2 * SIZE, facing, { hot: 1, cool: 6.5 });
      fx.smolder(facing === 'up' ? p : p.clone().addScaledVector(n, 0.5), 9, 34, 1.4 * SIZE);
      fx.burst(p.clone().addScaledVector(n, 0.4 * SIZE), 420, 10 * SIZE * 0.8, 1.3, 0.11 * SIZE);
      for (let i = 0; i < 40; i++) fx.smokePuff(p.clone().addScaledVector(n, rand(0.3, 1.5) * SIZE).add(new THREE.Vector3(rand(-1.2, 1.2), rand(0, 1), rand(-1.2, 1.2)).multiplyScalar(SIZE)), n.clone().multiplyScalar(rand(0.5, 2) * SIZE).add(new THREE.Vector3(rand(-1, 1), rand(0.6, 1.8), rand(-1, 1)).multiplyScalar(SIZE)), rand(1.0, 1.8) * SIZE, rand(2.4, 3.8), rand(0.1, 0.22));
    }
    // 飛び散る溶岩の塊（落ちた所に小さな溶岩だまり）
    for (let i = 0; i < (water ? 30 : 70); i++) {
      const v = new THREE.Vector3(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).normalize();
      if (v.dot(n) < 0) v.addScaledVector(n, -2 * v.dot(n));
      v.multiplyScalar(rand(4, 12) * 1.3).add(new THREE.Vector3(0, rand(2, 6) * 1.3, 0));
      fx.drop(p.clone().addScaledVector(n, 0.5 * SIZE), v, rand(0.07, 0.22) * SIZE);
    }
    // 近くの人は吹き飛ぶ。カメラも揺れる
    ctx.folk.impulse(p, 6 * SIZE, 10 + 4 * (SIZE - 1));
    const d = ctx.camera.position.distanceTo(p);
    ctx.player.shake(Math.max(0, 1.2 - d / (40 * SIZE)) * 1.2);
  }

  dispose() {
    this.alive = false;
    this.light.intensity = 0;
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
  }
}

// ---------------------------------------------------------------- スキル本体

const WINDUP: Partial<Pose> = {
  chestY: -0.6, hipsY: -0.22, chestP: -0.04, headY: 0.55,
  shR: -0.6, shRo: 0.5, elR: 1.95,
  shL: 0.6, shLo: 0.3, elL: 1.35,
};
const PUNCH: Partial<Pose> = {
  chestY: 0.45, hipsY: 0.2, chestP: 0.2, headY: -0.35,
  shR: 1.52, shRo: 0.08, elR: 0.04,
  shL: -0.3, shLo: 0.25, elL: 1.25,
};

export class MagmaHound extends Skill {
  readonly name = '熔獄の猟犬';
  readonly desc = '腕をマグマで巨大化させ、犬の頭の形をしたマグマを撃ち出す';
  readonly icon = `<svg viewBox="0 0 64 64"><path fill="currentColor" d="M10 40c0-12 9-22 21-22l4-9 5 9c8 1 14 6 16 13l-8 2-3 6h-9l-4 7c-6 0-11-2-14-6l-6 1z"/><circle cx="40" cy="27" r="3" fill="#2a0a00"/><path d="M46 38l-3 6-3-5z" fill="#2a0a00"/></svg>`;
  cooldown = 2.2;
  private t = -1;
  private aim = new THREE.Vector3();
  private fired = false;
  private armU = makeMagmaUniforms({ heat: 1, disp: 0.025, scale: 3.4, flow: 0.5, glow: 1.5 });
  private headU = makeMagmaUniforms({ heat: 1, disp: 0.035, scale: 2.6, flow: 0.8, glow: 1.7 });
  private fore?: THREE.Mesh;
  private upper?: THREE.Mesh;
  private hounds: Hound[] = [];
  private armDropAcc = 0;
  private time = 0;
  /** 飛んでいる頭を照らす光（ライトの数が変わるとシェーダーの作り直しで一瞬止まるので、最初から置いておく） */
  private lights: THREE.PointLight[] = [];

  init(ctx: SkillCtx) {
    for (let i = 0; i < 4; i++) {
      const l = skillLight(0xff6a20, 16 * SIZE, 1.7);
      ctx.scene.add(l);
      this.lights.push(l);
    }
  }

  cast(ctx: SkillCtx): boolean {
    const pl = ctx.player;
    if (pl.m.swimming) return false;
    if (!this.fore) {
      const g = buildGauntlet(this.armU);
      this.fore = g.foreMesh;
      this.upper = g.upperMesh;
      pl.char.bone('elR').add(this.fore);
      pl.char.bone('shR').add(this.upper);
    }
    this.aim.copy(pl.aimDir());
    pl.castHeading = Math.atan2(this.aim.x, this.aim.z);
    pl.castLock = 0.6;
    this.t = 0;
    this.fired = false;
    this.busy = 0.6;
    this.fore.visible = this.upper!.visible = true;
    return true;
  }

  update(dt: number, ctx: SkillCtx) {
    this.time += dt;
    for (const u of [this.armU, this.headU]) u.uTime.value = this.time;
    this.hounds = this.hounds.filter((h) => h.update(dt, ctx));
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t;
    const ch = ctx.player.char;

    // ---- 体の動き（構え → 突き → 戻し）
    const w = t < 0.12 ? t / 0.12 : t < 0.75 ? 1 : Math.max(0, 1 - (t - 0.75) / 0.45);
    const k = THREE.MathUtils.smoothstep(t, 0.33, 0.42);
    const pose: Partial<Pose> = {};
    for (const key of Object.keys(WINDUP) as (keyof Pose)[]) pose[key] = (WINDUP[key] as number) + ((PUNCH[key] as number) - (WINDUP[key] as number)) * k;
    // 突いた瞬間に少し前へのめる反動
    if (t > 0.42 && t < 0.6) pose.chestP = (pose.chestP ?? 0) + Math.sin(((t - 0.42) / 0.18) * Math.PI) * 0.12;
    ch.action = { pose, w };

    // ---- 腕のマグマ：湧き上がる → 白熱 → 冷えて固まる → 崩れる
    const grow = THREE.MathUtils.smoothstep(t, 0.0, 0.32);
    const shrink = THREE.MathUtils.smoothstep(t, 0.85, 1.25);
    const pulse = 1 + 0.06 * Math.sin(this.time * 18) * (1 - shrink);
    const sc = Math.max(0.001, (grow * (1 + 0.12 * Math.sin(grow * Math.PI)) * (1 - shrink)) * pulse);
    // 腕の太さ（SIZE 倍：前腕の太さ約 1m、拳は頭よりはるかに大きい）
    this.fore!.scale.set(sc * 0.98 * SIZE, sc * 0.98 * SIZE, sc * 0.98 * SIZE);
    this.upper!.scale.set(sc * 0.85 * SIZE, sc * 0.88 * SIZE, sc * 0.85 * SIZE);
    this.armU.uHeat.value = t < 0.5 ? 1 : Math.max(0.12, 1 - (t - 0.5) / 0.4);
    this.armU.uGlow.value = 1.5 + 1.2 * Math.max(0, 1 - Math.abs(t - 0.4) / 0.15);

    const fist = new THREE.Vector3(0, -0.62, 0.05);
    this.fore!.localToWorld(fist);
    // 腕から滴る溶岩・火の粉・崩れる岩
    this.armDropAcc += dt * (t < 0.5 ? 34 : t < 1.2 ? 16 : 0);
    while (this.armDropAcc > 1) {
      this.armDropAcc -= 1;
      const p = fist.clone().add(new THREE.Vector3(rand(-0.2, 0.2) * SIZE, rand(-0.1, 0.3) * SIZE, rand(-0.2, 0.2) * SIZE));
      if (t < 0.85) {
        ctx.fx.drop(p, new THREE.Vector3(rand(-0.6, 0.6), rand(-0.5, 0.8), rand(-0.6, 0.6)).multiplyScalar(SIZE), rand(0.035, 0.08) * SIZE);
        ctx.fx.ember(p, new THREE.Vector3(rand(-0.5, 0.5), rand(0.6, 1.6), rand(-0.5, 0.5)).multiplyScalar(SIZE), rand(0.4, 0.9), rand(0.05, 0.12) * SIZE);
      } else {
        ctx.fx.smokePuff(p, new THREE.Vector3(rand(-0.2, 0.2), rand(0.5, 1), rand(-0.2, 0.2)), 0.45 * SIZE, 1.4, 0.2);
        ctx.fx.drop(p, new THREE.Vector3(rand(-0.4, 0.4), rand(-0.5, 0.3), rand(-0.4, 0.4)).multiplyScalar(SIZE), rand(0.03, 0.07) * SIZE);
      }
    }
    // 拳の光（湧き上がるにつれて強く、冷えると消える）
    const glowL = this.lights[this.lights.length - 1];
    glowL.position.copy(fist);
    glowL.intensity = (t < 0.42 ? 4 + 12 * grow : 16 * Math.max(0, 1 - (t - 0.42) / 0.45)) * (0.9 + 0.1 * Math.sin(this.time * 40));

    // ---- 発射
    if (!this.fired && t >= 0.42) {
      this.fired = true;
      const start = fist.clone().addScaledVector(this.aim, 0.5 * SIZE);
      const used = new Set(this.hounds.map((h) => h['light']));
      const light = this.lights.slice(0, -1).find((l) => !used.has(l)) ?? this.lights[0];
      this.hounds.push(new Hound(start, this.aim.clone(), this.headU, ctx.scene, light));
      ctx.fx.flash(start, 55, 0.35);
      ctx.fx.ring(start, 1.3 * SIZE, 0.3, this.aim.clone());
      ctx.fx.burst(start, 70, 6 * SIZE * 0.8, 0.6, 0.09 * SIZE);
      ctx.player.shake(0.55);
      // 反動で少し下がる
      ctx.player.m.vel.addScaledVector(this.aim.clone().setY(0).normalize(), -4);
    }
    if (t > 1.3) {
      this.t = -1;
      glowL.intensity = 0;
      ch.action = null;
      this.fore!.visible = this.upper!.visible = false;
    }
  }
}

/** 点検用：犬の頭をその場に置く */
export function debugDogHead(scene: THREE.Scene, pos: THREE.Vector3, ry = 0, heat = 1) {
  const u = makeMagmaUniforms({ heat, disp: 0.035, scale: 2.6, flow: 0.8, glow: 1.7 });
  const { head, jaw } = buildDogHead(u);
  head.position.copy(pos);
  head.rotation.y = ry;
  jaw.rotation.x = 0.6;
  scene.add(head);
  return { head, u };
}
