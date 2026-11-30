import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * 低コストのブロック系スリムキャラ（1 体 = スキンメッシュ 1 つ、描画 2 回）。
 * - 角の丸い箱を関節ごとのボーンに 100% で割り当てた「剛体スキン」
 * - 関節：腰・胸・頭・肩・肘・股・膝・足首（左右）
 * - 服は頂点カラー（初期服：黒いシャツ + 青いズボン）。色はあとから塗り替えられる
 * - 顔は頭の前面に貼った板に画像を表示するだけ
 * - 身長 約 1.79m
 * 動き（歩く・走る・ジャンプ・着地・泳ぐ・待機）は関節角度を手続き的に作って重ね合わせる。
 */

export interface Outfit {
  skin: number;
  shirt: number;
  sleeves?: number;
  pants: number;
  shoes: number;
  belt?: number;
}

export const DEFAULT_OUTFIT: Outfit = {
  skin: 0xf0c8a0,
  shirt: 0x17171a,
  pants: 0x2b4f94,
  shoes: 0x26211d,
  belt: 0x1a1410,
};

/** 寸法（メートル） */
export const BODY = {
  hipY: 0.86,
  thigh: 0.42, // 股 → 膝
  shin: 0.35, // 膝 → 足首
  ankle: 0.09, // 足首の高さ
  hipX: 0.095,
  waist: 0.1, // 腰 → 胸の付け根
  torsoH: 0.52,
  shoulderX: 0.255,
  upperArm: 0.3,
  headH: 0.27,
  height: 1.79,
};

type Slot = 'skin' | 'shirt' | 'sleeves' | 'pants' | 'shoes' | 'belt' | 'face';
const SLOTS: Slot[] = ['skin', 'shirt', 'sleeves', 'pants', 'shoes', 'belt', 'face'];

enum B { root, hips, chest, head, shL, elL, shR, elR, hipL, knL, anL, hipR, knR, anR }

/** 既定の顔（オリジナルの簡単な顔）。seed で目と口を少し変える */
export function drawFace(seed = 0): HTMLCanvasElement {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const rr = (k: number) => Math.abs((Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453) % 1);
  const eyeY = 112 + rr(1) * 10;
  const eyeDX = 46 + rr(2) * 8;
  g.strokeStyle = '#3a2a20';
  g.lineCap = 'round';
  g.lineWidth = 9;
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(S / 2 + s * (eyeDX - 22), eyeY - 34 + rr(3) * 6);
    g.quadraticCurveTo(S / 2 + s * eyeDX, eyeY - 46, S / 2 + s * (eyeDX + 22), eyeY - 36);
    g.stroke();
  }
  for (const s of [-1, 1]) {
    g.fillStyle = '#1d1a1c';
    g.beginPath();
    g.ellipse(S / 2 + s * eyeDX, eyeY, 13, 19, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.ellipse(S / 2 + s * eyeDX + 4, eyeY - 7, 4.5, 6, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = 'rgba(235,120,110,0.28)';
  for (const s of [-1, 1]) {
    g.beginPath();
    g.ellipse(S / 2 + s * (eyeDX + 14), eyeY + 40, 18, 10, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = '#3a2220';
  g.lineWidth = 8;
  const mood = seed === 0 ? 0.3 : rr(4);
  g.beginPath();
  if (mood < 0.75) {
    g.moveTo(S / 2 - 28, 178);
    g.quadraticCurveTo(S / 2, 200 + mood * 10, S / 2 + 28, 178);
  } else {
    g.moveTo(S / 2 - 18, 186);
    g.lineTo(S / 2 + 18, 186);
  }
  g.stroke();
  return c;
}

// ---------------------------------------------------------------- 体の形

interface PartDef { bone: B; slot: Slot; w: number; h: number; d: number; r: number; x: number; y: number; z: number; }

function partList(): PartDef[] {
  const P: PartDef[] = [];
  const add = (bone: B, slot: Slot, w: number, h: number, d: number, r: number, x: number, y: number, z = 0) => P.push({ bone, slot, w, h, d, r, x, y, z });
  // 腰（ズボン上部 + ベルト）
  add(B.hips, 'pants', 0.37, 0.19, 0.2, 0.03, 0, 0.885);
  add(B.hips, 'belt', 0.38, 0.045, 0.212, 0.015, 0, 0.965);
  // 胴（シャツ）と首
  add(B.chest, 'shirt', 0.4, BODY.torsoH, 0.21, 0.04, 0, 0.96 + BODY.torsoH / 2);
  add(B.chest, 'skin', 0.1, 0.1, 0.1, 0.02, 0, 1.5);
  // 頭
  add(B.head, 'skin', 0.25, BODY.headH, 0.25, 0.045, 0, 1.52 + BODY.headH / 2);
  for (const s of [1, -1]) {
    const x = s * BODY.shoulderX;
    const sh = s > 0 ? B.shL : B.shR, el = s > 0 ? B.elL : B.elR;
    // 上腕（袖）、前腕（袖口 + 手）
    add(sh, 'sleeves', 0.11, 0.33, 0.12, 0.03, x, 1.43 - 0.14);
    add(el, 'sleeves', 0.105, 0.13, 0.115, 0.03, x, 1.085);
    add(el, 'skin', 0.095, 0.25, 0.105, 0.03, x, 0.905);
    // 脚：腿・すね・靴
    const lx = s * BODY.hipX;
    const hp = s > 0 ? B.hipL : B.hipR, kn = s > 0 ? B.knL : B.knR, an = s > 0 ? B.anL : B.anR;
    add(hp, 'pants', 0.155, 0.47, 0.17, 0.03, lx, 0.655);
    add(kn, 'pants', 0.145, 0.4, 0.16, 0.03, lx, 0.27);
    add(an, 'shoes', 0.162, 0.095, 0.255, 0.03, lx, 0.0475, 0.035);
  }
  return P;
}

/** ボーンの位置（親からの相対） */
function boneOffsets(): [B, B | null, number, number, number][] {
  return [
    [B.root, null, 0, 0, 0],
    [B.hips, B.root, 0, BODY.hipY, 0],
    [B.chest, B.hips, 0, BODY.waist, 0],
    [B.head, B.chest, 0, 1.52 - 0.96, 0],
    [B.shL, B.chest, BODY.shoulderX, 1.43 - 0.96, 0],
    [B.elL, B.shL, 0, -BODY.upperArm, 0],
    [B.shR, B.chest, -BODY.shoulderX, 1.43 - 0.96, 0],
    [B.elR, B.shR, 0, -BODY.upperArm, 0],
    [B.hipL, B.hips, BODY.hipX, 0, 0],
    [B.knL, B.hipL, 0, -BODY.thigh, 0],
    [B.anL, B.knL, 0, -BODY.shin, 0],
    [B.hipR, B.hips, -BODY.hipX, 0, 0],
    [B.knR, B.hipR, 0, -BODY.thigh, 0],
    [B.anR, B.knR, 0, -BODY.shin, 0],
  ];
}

// ---------------------------------------------------------------- 姿勢（関節角度）

/** 角度はすべて「前へ = 正」。肩 out は外へ開く角度 */
export interface Pose {
  hipsH: number; hipsP: number; hipsY: number; hipsR: number; hipsS: number;
  chestP: number; chestY: number; chestR: number;
  headP: number; headY: number;
  shL: number; shLo: number; elL: number;
  shR: number; shRo: number; elR: number;
  thL: number; knL: number; anL: number; thLo: number;
  thR: number; knR: number; anR: number; thRo: number;
}
const KEYS = ['hipsH', 'hipsP', 'hipsY', 'hipsR', 'hipsS', 'chestP', 'chestY', 'chestR', 'headP', 'headY',
  'shL', 'shLo', 'elL', 'shR', 'shRo', 'elR', 'thL', 'knL', 'anL', 'thLo', 'thR', 'knR', 'anR', 'thRo'] as const;

function zero(): Pose {
  const p = {} as Pose;
  for (const k of KEYS) p[k] = 0;
  return p;
}
function mix(a: Pose, b: Pose, t: number, out = zero()): Pose {
  for (const k of KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
  return out;
}
const TAU = Math.PI * 2;
const pos = (v: number) => (v > 0 ? v : 0);
const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 待機：呼吸と重心の小さな移動 */
function idlePose(t: number): Pose {
  const p = zero();
  const br = Math.sin(t * 1.9);
  p.chestP = -0.015 + br * 0.012;
  p.headP = 0.02 + Math.sin(t * 0.7) * 0.02;
  p.headY = Math.sin(t * 0.37) * 0.12;
  p.hipsS = Math.sin(t * 0.45) * 0.012;
  p.hipsR = Math.sin(t * 0.45) * 0.025;
  p.shL = 0.02 + br * 0.015; p.shR = 0.02 - br * 0.015;
  p.shLo = 0.07; p.shRo = 0.07;
  p.elL = 0.12; p.elR = 0.12;
  p.knL = 0.05; p.knR = 0.08;
  p.thL = 0.02; p.thR = 0.04;
  p.anL = p.knL - p.thL; p.anR = p.knR - p.thR;
  return p;
}

/** 片脚の歩行（c = 位相の角度。sin c > 0 で前、cos c > 0 で振り出し中） */
function walkLeg(c: number) {
  const th = 0.44 * Math.sin(c);
  const kn = 0.06 + 1.0 * pos(Math.cos(c - 0.35)) ** 1.8 + 0.12 * pos(Math.sin(c - 2.0));
  const an = (kn - th) - 0.32 * pos(-Math.sin(c + 0.4)) ** 3 + 0.1 * pos(Math.cos(c));
  return { th, kn, an };
}
function runLeg(c: number) {
  const th = 0.22 + 0.78 * Math.sin(c);
  const kn = 0.3 + 1.55 * pos(Math.cos(c + 0.25)) ** 1.3;
  const an = (kn - th) * 0.85 - 0.3 * pos(-Math.sin(c + 0.3)) ** 2;
  return { th, kn, an };
}

function walkPose(phase: number): Pose {
  const p = zero();
  const cL = phase * TAU, cR = cL + Math.PI;
  const L = walkLeg(cL), R = walkLeg(cR);
  p.thL = L.th; p.knL = L.kn; p.anL = L.an;
  p.thR = R.th; p.knR = R.kn; p.anR = R.an;
  // 腕は反対の脚と一緒に振る
  p.shL = 0.32 * Math.sin(cR); p.shR = 0.32 * Math.sin(cL);
  p.elL = 0.22 + 0.2 * pos(Math.sin(cR)); p.elR = 0.22 + 0.2 * pos(Math.sin(cL));
  p.shLo = 0.08; p.shRo = 0.08;
  // 骨盤の回旋と胸の逆回旋、重心の左右移動
  p.hipsY = 0.1 * Math.sin(cL);
  p.chestY = -0.16 * Math.sin(cL);
  p.hipsR = 0.035 * Math.sin(cL - Math.PI / 2);
  p.hipsS = 0.018 * Math.sin(cL - Math.PI / 2);
  p.chestP = 0.04;
  p.headP = -0.03;
  p.headY = 0.06 * Math.sin(cL);
  return p;
}

function runPose(phase: number): Pose {
  const p = zero();
  const cL = phase * TAU, cR = cL + Math.PI;
  const L = runLeg(cL), R = runLeg(cR);
  p.thL = L.th; p.knL = L.kn; p.anL = L.an;
  p.thR = R.th; p.knR = R.kn; p.anR = R.an;
  p.shL = -0.05 + 0.75 * Math.sin(cR); p.shR = -0.05 + 0.75 * Math.sin(cL);
  p.elL = 1.45 + 0.25 * Math.sin(cR); p.elR = 1.45 + 0.25 * Math.sin(cL);
  p.shLo = 0.12; p.shRo = 0.12;
  p.hipsY = 0.14 * Math.sin(cL);
  p.chestY = -0.24 * Math.sin(cL);
  p.hipsR = 0.04 * Math.sin(cL - Math.PI / 2);
  p.chestP = 0.2;
  p.hipsP = 0.06;
  p.headP = -0.2;
  // 空中に浮く局面（両足が地面を離れる）
  p.hipsH = 0.055 * pos(Math.sin(2 * cL + 0.6));
  return p;
}

/** 空中：上昇中は脚をたたみ腕を上げる、下降中は脚を伸ばして着地に備える */
function airPose(vy: number, lead: number, running: number): Pose {
  const rise = zero(), fall = zero();
  const f = lead > 0 ? 1 : -1;
  // 上昇
  const front = { th: 0.85 + 0.25 * running, kn: 1.2 - 0.5 * running };
  const back = { th: -0.15 - 0.55 * running, kn: 0.55 + 0.6 * running };
  const a = f > 0 ? front : back, b = f > 0 ? back : front;
  rise.thL = a.th; rise.knL = a.kn; rise.anL = 0.15;
  rise.thR = b.th; rise.knR = b.kn; rise.anR = -0.25;
  rise.shL = 0.5 * -f + 0.3; rise.shR = 0.5 * f + 0.3;
  rise.shLo = 0.35; rise.shRo = 0.35;
  rise.elL = 0.6; rise.elR = 0.6;
  rise.chestP = 0.05 + 0.1 * running;
  rise.headP = -0.1;
  // 下降
  fall.thL = 0.35; fall.knL = 0.55; fall.anL = 0.1;
  fall.thR = 0.2; fall.knR = 0.45; fall.anR = 0.05;
  fall.shL = 0.25; fall.shR = 0.25;
  fall.shLo = 0.75; fall.shRo = 0.75;
  fall.elL = 0.35; fall.elR = 0.35;
  fall.chestP = 0.08;
  fall.headP = 0.08;
  return mix(rise, fall, smooth(2.5, -4, vy));
}

/** 泳ぎ（クロール） */
function swimPose(phase: number): Pose {
  const p = zero();
  const c = phase * TAU;
  p.hipsP = 1.3;
  p.chestP = 0.52;
  p.headP = -0.75;
  p.chestY = 0.25 * Math.sin(c);
  // 肩を一周させる
  p.shL = (c % TAU) + Math.PI * 0.5;
  p.shR = ((c + Math.PI) % TAU) + Math.PI * 0.5;
  p.shLo = 0.2; p.shRo = 0.2;
  p.elL = 0.4; p.elR = 0.4;
  p.thL = 0.25 * Math.sin(c * 2); p.thR = -p.thL;
  p.knL = 0.25 + 0.2 * pos(Math.sin(c * 2)); p.knR = 0.25 + 0.2 * pos(-Math.sin(c * 2));
  p.anL = -0.6; p.anR = -0.6;
  return p;
}

export interface MotionInput {
  /** 水平速度 (m/s) */
  speed: number;
  /** 上下速度 (m/s) */
  vy: number;
  grounded: boolean;
  swimming: boolean;
  /** 向きの変化 (rad/s)。走って曲がるとき体を内側へ傾ける */
  turnRate?: number;
}

// ---------------------------------------------------------------- キャラ本体

export class Character {
  root = new THREE.Group();
  mesh: THREE.SkinnedMesh;
  bones: THREE.Bone[] = [];
  outfit: Outfit;
  private faceMat: THREE.MeshStandardMaterial;
  private slotIndex: Uint8Array;

  // 動きの状態
  private t = Math.random() * 10;
  private phase = 0;
  private w = { move: 0, run: 0, air: 0, swim: 0, land: 0 };
  private landT = 1;
  private landAmp = 0;
  private wasGrounded = true;
  private lastVy = 0;
  private lead = 1;
  private pose = zero();
  /**
   * スキルなどの動作で上書きする姿勢。w = 0..1 で通常の動きと混ぜる。
   * 歩きながらでも使えるよう、指定したキーだけを上書きする。
   */
  action: { pose: Partial<Pose>; w: number } | null = null;
  private headVisible = true;

  constructor(outfit: Outfit = DEFAULT_OUTFIT, face: HTMLCanvasElement | HTMLImageElement = drawFace()) {
    this.outfit = { ...outfit };
    // ボーン
    const offs = boneOffsets();
    const bones: THREE.Bone[] = [];
    for (const [id, parent, x, y, z] of offs) {
      const b = new THREE.Bone();
      b.name = B[id];
      b.position.set(x, y, z);
      bones[id] = b;
      if (parent !== null) bones[parent].add(b);
    }
    this.bones = bones;
    // 体のジオメトリ（各パーツを 1 本のボーンに 100% 割り当て）
    const parts = partList();
    const geos: THREE.BufferGeometry[] = [];
    const slots: number[] = [];
    for (const pd of parts) {
      const g = new RoundedBoxGeometry(pd.w, pd.h, pd.d, 2, pd.r);
      g.translate(pd.x, pd.y, pd.z);
      const n = g.getAttribute('position').count;
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4).map((_, i) => (i % 4 === 0 ? pd.bone : 0)), 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
      g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
      for (let i = 0; i < n; i++) slots.push(SLOTS.indexOf(pd.slot));
      geos.push(g);
    }
    const body = mergeGeometries(geos, false)!;
    geos.forEach((g) => g.dispose());
    // 顔の板（頭のボーン）
    let fg: THREE.BufferGeometry = new THREE.PlaneGeometry(0.23, 0.248);
    fg.translate(0, 1.52 + BODY.headH * 0.47, 0.1265);
    // 体（角丸の箱）はインデックスなしなので合わせる
    if (body.index === null) fg = fg.toNonIndexed();
    const fn = fg.getAttribute('position').count;
    fg.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(fn * 4).map((_, i) => (i % 4 === 0 ? B.head : 0)), 4));
    fg.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(fn * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    fg.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(fn * 3).fill(1), 3));
    for (let i = 0; i < fn; i++) slots.push(SLOTS.indexOf('face'));
    const geo = mergeGeometries([body, fg], true)!;
    body.dispose(); fg.dispose();
    this.slotIndex = new Uint8Array(slots);

    const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
    const tex = new THREE.CanvasTexture(face as HTMLCanvasElement);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.faceMat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
    this.mesh = new THREE.SkinnedMesh(geo, [bodyMat, this.faceMat]);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.add(bones[B.root]);
    this.mesh.bind(new THREE.Skeleton(bones));
    this.mesh.frustumCulled = false;
    this.root.add(this.mesh);
    this.applyColors();
  }

  private applyColors() {
    const col = this.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const o = this.outfit;
    const map: Record<Slot, number> = {
      skin: o.skin, shirt: o.shirt, sleeves: o.sleeves ?? o.shirt, pants: o.pants, shoes: o.shoes, belt: o.belt ?? o.pants, face: 0xffffff,
    };
    const c = new THREE.Color();
    for (let i = 0; i < this.slotIndex.length; i++) {
      c.setHex(map[SLOTS[this.slotIndex[i]]]);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }

  setOutfit(o: Partial<Outfit>) {
    this.outfit = { ...this.outfit, ...o };
    this.applyColors();
  }

  /** 顔の絵を差し替える（画像 URL / 画像 / Canvas） */
  setFace(src: string | HTMLImageElement | HTMLCanvasElement) {
    const apply = (img: HTMLImageElement | HTMLCanvasElement) => {
      const t = new THREE.Texture(img);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      t.needsUpdate = true;
      this.faceMat.map?.dispose();
      this.faceMat.map = t;
      this.faceMat.needsUpdate = true;
    };
    if (typeof src === 'string') {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => apply(img);
      img.src = src;
    } else apply(src);
  }

  /** 一人称視点のときは頭を隠す（頭のボーンを縮める） */
  setHeadVisible(v: boolean) {
    this.headVisible = v;
  }

  /** 現在の歩行位相（0..1）。足音などに使える */
  get stridePhase() { return this.phase % 1; }

  /** 名前でボーンを取る（'shR' 'elR' など） */
  bone(name: 'root' | 'hips' | 'chest' | 'head' | 'shL' | 'elL' | 'shR' | 'elR' | 'hipL' | 'knL' | 'anL' | 'hipR' | 'knR' | 'anR'): THREE.Bone {
    return this.bones[B[name]];
  }

  animate(dt: number, m: MotionInput) {
    this.t += dt;
    const w = this.w;
    const k = (rate: number) => 1 - Math.exp(-dt * rate);
    const airborne = !m.grounded && !m.swimming;

    // 着地の検出
    if (m.grounded && !this.wasGrounded && !m.swimming) {
      this.landAmp = Math.min(1, Math.max(0.25, -this.lastVy / 9));
      this.landT = 0;
    }
    // 踏み切りの瞬間：どちらの脚が前か覚えておく
    if (!m.grounded && this.wasGrounded && m.vy > 0) this.lead = Math.sin(this.phase * TAU) > 0 ? 1 : -1;
    this.wasGrounded = m.grounded || m.swimming;
    if (airborne) this.lastVy = m.vy;
    this.landT = Math.min(1, this.landT + dt / 0.32);

    // ブレンド率
    const moveT = smooth(0.12, 0.9, m.speed);
    const runT = smooth(2.6, 5.2, m.speed);
    w.move += (moveT - w.move) * k(10);
    w.run += (runT - w.run) * k(6);
    w.air += ((airborne ? 1 : 0) - w.air) * k(airborne ? 14 : 22);
    w.swim += ((m.swimming ? 1 : 0) - w.swim) * k(6);
    const landCurve = this.landT < 1 ? Math.sin(this.landT * Math.PI) * (1 - this.landT * 0.35) : 0;
    w.land = landCurve * this.landAmp;

    // 歩幅に合わせて位相を進める（歩き 1.7m / 周期、走り 3.4m / 周期）
    const cycle = 1.7 + 1.7 * w.run;
    if (m.swimming) this.phase += dt * 0.75;
    else if (!airborne) this.phase += (m.speed * dt) / cycle;

    // 姿勢を合成：待機 → 歩き → 走り → 空中 → 着地 → 泳ぎ
    const idle = idlePose(this.t);
    let p = mix(idle, walkPose(this.phase), w.move);
    if (w.run > 0.001) p = mix(p, runPose(this.phase), w.run * w.move);
    if (w.air > 0.001) p = mix(p, airPose(m.vy, this.lead, w.run), w.air);
    if (w.land > 0.001) {
      const a = w.land;
      p.thL += 0.55 * a; p.thR += 0.5 * a;
      p.knL += 1.05 * a; p.knR += 1.0 * a;
      p.anL = p.knL - p.thL; p.anR = p.knR - p.thR;
      p.chestP += 0.3 * a; p.hipsP += 0.12 * a; p.headP -= 0.2 * a;
      p.shL += 0.3 * a; p.shR += 0.3 * a; p.shLo += 0.2 * a; p.shRo += 0.2 * a;
    }
    if (w.swim > 0.001) p = mix(p, swimPose(this.phase), w.swim);
    // 走って曲がると体を内側へ傾ける
    p.hipsR += THREE.MathUtils.clamp(-(m.turnRate ?? 0) * 0.05 * w.run, -0.28, 0.28) * (1 - w.air);

    // スキルの動作（上半身・腕など）を重ねる
    if (this.action && this.action.w > 0.001) {
      const a = this.action;
      for (const key of Object.keys(a.pose) as (keyof Pose)[]) p[key] += ((a.pose[key] as number) - p[key]) * a.w;
    }
    // 接地中は、伸びている方の脚が地面に届くよう腰の高さを下げる（足が浮かない・めり込まない）
    if (w.air < 0.99 && w.swim < 0.5) {
      const ext = (th: number, kn: number) => BODY.thigh * Math.cos(th) + BODY.shin * Math.cos(th - kn) + BODY.ankle;
      const reach = Math.max(ext(p.thL - p.hipsP, p.knL), ext(p.thR - p.hipsP, p.knR));
      p.hipsH += (reach - BODY.hipY) * (1 - w.air);
    }
    // ほんの少しだけなめらかに追従させる（急な切替のガタつき防止）
    this.pose = mix(this.pose, p, k(30));
    this.apply(this.pose);
  }

  private apply(p: Pose) {
    const b = this.bones;
    b[B.hips].position.set(p.hipsS, BODY.hipY + p.hipsH, 0);
    b[B.hips].rotation.set(p.hipsP, p.hipsY, p.hipsR, 'YXZ');
    b[B.chest].rotation.set(p.chestP - p.hipsP * 0.4, p.chestY, -p.hipsR * 0.6, 'YXZ');
    b[B.head].rotation.set(p.headP, p.headY - p.chestY * 0.4, 0, 'YXZ');
    b[B.head].scale.setScalar(this.headVisible ? 1 : 0.0001);
    // 腕：前へ = 負の X 回転。外へ開く = Z
    b[B.shL].rotation.set(-p.shL, 0, p.shLo, 'XZY');
    b[B.shR].rotation.set(-p.shR, 0, -p.shRo, 'XZY');
    b[B.elL].rotation.set(-p.elL, 0, 0);
    b[B.elR].rotation.set(-p.elR, 0, 0);
    // 脚：腿は前へ = 負、膝は曲げる = 正、足首はつま先を上げる = 負
    b[B.hipL].rotation.set(-p.thL, 0, p.thLo);
    b[B.hipR].rotation.set(-p.thR, 0, -p.thRo);
    b[B.knL].rotation.set(p.knL, 0, 0);
    b[B.knR].rotation.set(p.knR, 0, 0);
    b[B.anL].rotation.set(-p.anL, 0, 0);
    b[B.anR].rotation.set(-p.anR, 0, 0);
  }
}
