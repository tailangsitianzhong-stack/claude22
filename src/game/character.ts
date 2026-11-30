import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * 低コストのブロック系スリムキャラ。
 * - 体は角の丸い箱だけで構成（パーツ 8 メッシュ・マテリアル 2 つ）
 * - 服は頂点カラーで塗り分け（初期服：黒いシャツ + 青いズボン）
 * - 顔は頭の前面に「絵を貼るだけ」の板。画像を差し替えれば顔が変わる
 * - 身長 約 1.79m（建物の 1 階 = 3.1〜3.7m に対して現実的な比率）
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
  legW: 0.15, legD: 0.17, legL: 0.78,
  shoeH: 0.09, shoeD: 0.25,
  pelvisH: 0.17,
  torsoW: 0.4, torsoH: 0.52, torsoD: 0.21,
  shoulderX: 0.255,
  sleeveL: 0.4, armW: 0.11,
  handL: 0.26,
  neckH: 0.06,
  headW: 0.25, headH: 0.27, headD: 0.25,
  height: 1.79,
};

type Part = { geo: THREE.BufferGeometry; color: number };

function rbox(w: number, h: number, d: number, r: number, x: number, y: number, z: number, color: number): Part {
  const g = new RoundedBoxGeometry(w, h, d, 2, r);
  g.translate(x, y, z);
  return { geo: g, color };
}

function merge(parts: Part[]): THREE.BufferGeometry {
  const c = new THREE.Color();
  const geos = parts.map(({ geo, color }) => {
    const g = geo.index ? geo : geo;
    const n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    c.setHex(color);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  });
  const m = mergeGeometries(geos, false)!;
  geos.forEach((g) => g.dispose());
  return m;
}

/** 既定の顔（オリジナルの簡単な顔）。seed で目と口を少し変える */
export function drawFace(seed = 0): HTMLCanvasElement {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const r = (k: number) => (Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453) % 1;
  const rr = (k: number) => Math.abs(r(k));
  const eyeY = 112 + rr(1) * 10;
  const eyeDX = 46 + rr(2) * 8;
  // 眉
  g.strokeStyle = '#3a2a20';
  g.lineCap = 'round';
  g.lineWidth = 9;
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(S / 2 + s * (eyeDX - 22), eyeY - 34 + rr(3) * 6);
    g.quadraticCurveTo(S / 2 + s * eyeDX, eyeY - 46, S / 2 + s * (eyeDX + 22), eyeY - 36);
    g.stroke();
  }
  // 目（黒い楕円 + ハイライト）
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
  // ほお
  g.fillStyle = 'rgba(235,120,110,0.28)';
  for (const s of [-1, 1]) {
    g.beginPath();
    g.ellipse(S / 2 + s * (eyeDX + 14), eyeY + 40, 18, 10, 0, 0, Math.PI * 2);
    g.fill();
  }
  // 口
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

export class Character {
  root = new THREE.Group();
  body = new THREE.Group();
  torso = new THREE.Group();
  head = new THREE.Group();
  armL = new THREE.Group();
  armR = new THREE.Group();
  legL = new THREE.Group();
  legR = new THREE.Group();
  private mat: THREE.MeshStandardMaterial;
  private faceMat: THREE.MeshStandardMaterial;
  private faceMesh: THREE.Mesh;
  private meshes: THREE.Mesh[] = [];
  outfit: Outfit;

  // アニメーション状態
  private phase = 0;
  private t = Math.random() * 10;
  private s = { legL: 0, legR: 0, armL: 0, armR: 0, armZ: 0.06, lean: 0, bob: 0, swim: 0, air: 0 };

  constructor(outfit: Outfit = DEFAULT_OUTFIT, face: HTMLCanvasElement | HTMLImageElement = drawFace()) {
    this.outfit = { ...outfit };
    this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0 });
    const tex = new THREE.CanvasTexture(face as HTMLCanvasElement);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.faceMat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
    this.faceMesh = new THREE.Mesh(new THREE.PlaneGeometry(BODY.headW * 0.92, BODY.headH * 0.92), this.faceMat);
    this.root.add(this.body);
    this.rebuild();
  }

  private rebuild() {
    for (const m of this.meshes) { m.geometry.dispose(); m.removeFromParent(); }
    this.meshes = [];
    const o = this.outfit;
    const B = BODY;
    const add = (parent: THREE.Object3D, parts: Part[]) => {
      const m = new THREE.Mesh(merge(parts), this.mat);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      this.meshes.push(m);
    };
    // 腰（ズボン上部 + ベルト）
    this.body.position.set(0, 0, 0);
    add(this.body, [
      rbox(B.torsoW * 0.92, B.pelvisH, B.torsoD * 0.96, 0.03, 0, B.hipY + 0.02, 0, o.pants),
      rbox(B.torsoW * 0.94, 0.045, B.torsoD + 0.006, 0.015, 0, B.hipY + 0.1, 0, o.belt ?? o.pants),
    ]);
    // 胴（シャツ + 首）
    this.torso.position.set(0, B.hipY + 0.1, 0);
    this.body.add(this.torso);
    add(this.torso, [
      rbox(B.torsoW, B.torsoH, B.torsoD, 0.04, 0, B.torsoH / 2, 0, o.shirt),
      rbox(0.1, B.neckH + 0.04, 0.1, 0.02, 0, B.torsoH + B.neckH / 2, 0, o.skin),
    ]);
    // 頭（顔の板は前面に貼るだけ）
    this.head.position.set(0, B.torsoH + B.neckH, 0);
    this.torso.add(this.head);
    add(this.head, [rbox(B.headW, B.headH, B.headD, 0.045, 0, B.headH / 2, 0, o.skin)]);
    this.faceMesh.position.set(0, B.headH * 0.47, B.headD / 2 + 0.002);
    this.head.add(this.faceMesh);
    // 腕（袖 + 手）
    for (const [arm, s] of [[this.armL, 1], [this.armR, -1]] as const) {
      arm.position.set(s * B.shoulderX, B.torsoH - 0.05, 0);
      this.torso.add(arm);
      add(arm, [
        rbox(B.armW, B.sleeveL, B.armW + 0.01, 0.03, 0, -B.sleeveL / 2 + 0.02, 0, o.sleeves ?? o.shirt),
        rbox(B.armW - 0.015, B.handL, B.armW - 0.005, 0.03, 0, -B.sleeveL - B.handL / 2 + 0.02, 0, o.skin),
      ]);
    }
    // 脚（ズボン + 靴）
    for (const [leg, s] of [[this.legL, 1], [this.legR, -1]] as const) {
      leg.position.set(s * 0.095, B.hipY, 0);
      this.body.add(leg);
      add(leg, [
        rbox(B.legW, B.legL, B.legD, 0.03, 0, -B.legL / 2, 0, o.pants),
        rbox(B.legW + 0.012, B.shoeH, B.shoeD, 0.03, 0, -B.legL - B.shoeH / 2 + 0.005, 0.035, o.shoes),
      ]);
    }
  }

  setOutfit(o: Partial<Outfit>) {
    this.outfit = { ...this.outfit, ...o };
    this.rebuild();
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

  /** 一人称視点のときは頭を隠す */
  setHeadVisible(v: boolean) {
    this.head.visible = v;
  }

  /**
   * 見た目のアニメーション。
   * speed: 水平速度 (m/s), grounded: 接地, swimming: 泳ぎ中
   */
  animate(dt: number, speed: number, grounded: boolean, swimming: boolean) {
    this.t += dt;
    const k = 1 - Math.exp(-dt * 12);
    const s = this.s;
    const run = Math.min(1, speed / 6.5);
    const moving = speed > 0.15;
    // 歩幅に合わせて位相を進める
    this.phase += dt * (speed / 0.72) * Math.PI * 0.5 + (swimming ? dt * 3.2 : 0);
    const sw = Math.sin(this.phase);
    let legL = 0, legR = 0, armL = 0, armR = 0, armZ = 0.06, lean = 0, bob = 0;
    if (swimming) {
      armL = this.phase % (Math.PI * 2) - Math.PI;
      armR = ((this.phase + Math.PI) % (Math.PI * 2)) - Math.PI;
      legL = Math.sin(this.phase * 2.2) * 0.35;
      legR = -legL;
      armZ = 0.25;
    } else if (!grounded) {
      legL = 0.45; legR = -0.25; armL = -0.55; armR = -0.35; armZ = 0.45;
      lean = 0.06;
    } else if (moving) {
      const amp = 0.35 + run * 0.55;
      legL = sw * amp; legR = -sw * amp;
      armL = -sw * amp * 0.85; armR = sw * amp * 0.85;
      armZ = 0.07 + run * 0.05;
      lean = 0.04 + run * 0.14;
      bob = Math.abs(Math.cos(this.phase)) * (0.025 + run * 0.035);
    } else {
      // 待機：呼吸と小さな揺れ
      armZ = 0.07 + Math.sin(this.t * 1.6) * 0.015;
      armL = Math.sin(this.t * 0.9) * 0.03;
      armR = -armL;
    }
    s.legL += (legL - s.legL) * k; s.legR += (legR - s.legR) * k;
    if (swimming) { s.armL = armL; s.armR = armR; } else { s.armL += (armL - s.armL) * k; s.armR += (armR - s.armR) * k; }
    s.armZ += (armZ - s.armZ) * k; s.lean += (lean - s.lean) * k; s.bob += (bob - s.bob) * k;
    s.swim += ((swimming ? 1 : 0) - s.swim) * k;

    this.legL.rotation.x = s.legL;
    this.legR.rotation.x = s.legR;
    this.armL.rotation.set(s.armL, 0, s.armZ);
    this.armR.rotation.set(s.armR, 0, -s.armZ);
    this.torso.rotation.x = s.lean;
    this.torso.scale.y = 1 + Math.sin(this.t * 2.2) * 0.006;
    this.head.rotation.x = -s.lean * 0.6;
    // 泳ぎ：体を前に倒す
    this.body.rotation.x = s.swim * 1.25;
    this.body.position.y = s.bob + s.swim * 0.55;
  }
}
