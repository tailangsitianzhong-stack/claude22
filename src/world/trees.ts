import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RNG, Simplex2 } from '../core/noise';
import { quality } from '../quality';

/**
 * 木々はインスタンス描画。樹種ごとに「幹」と「葉の塊」パーツを持つ。
 * 地中海の港町らしく、プラタナス・イトスギ・オリーブ・カサマツ・果樹・低木。
 */

export type Species = 'plane' | 'cypress' | 'olive' | 'pine' | 'fruit' | 'bush' | 'vine';

interface Part { geo: THREE.BufferGeometry; mat: THREE.Material; offset: THREE.Matrix4; color?: THREE.Color; }

const sim = new Simplex2(5);

function blob(detail: number, seed: number, rough = 0.28): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1, detail);
  base.deleteAttribute('normal');
  base.deleteAttribute('uv');
  const g = mergeVertices(base);
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = sim.noise(v.x * 1.7 + seed, v.y * 1.7 + v.z * 1.3) * rough + sim.noise(v.x * 4 + seed, v.z * 4) * rough * 0.4;
    v.multiplyScalar(1 + n);
    p.setXYZ(i, v.x, v.y, v.z);
    // 下側は暗く（簡易 AO）
    const ao = 0.55 + 0.45 * (v.y * 0.5 + 0.5);
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = ao;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export class Vegetation {
  private items = new Map<Species, { m: THREE.Matrix4; c: THREE.Color }[]>();
  private parts = new Map<Species, Part[]>();
  uniforms = { uTime: { value: 0 } };
  constructor() {
    const leaf = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    const bark = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 1 });
    const oliveBark = new THREE.MeshStandardMaterial({ color: 0x6e665a, roughness: 1 });
    // 葉を風で揺らす
    leaf.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.uniforms.uTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
vec3 ip = instanceMatrix[3].xyz;
float sw = sin(uTime * 1.3 + ip.x * 0.11 + ip.z * 0.07) * 0.04 + sin(uTime * 2.7 + ip.z * 0.3) * 0.015;
transformed.x += sw * (position.y + 1.0);
transformed.z += sw * 0.6 * (position.y + 1.0);
#endif`);
    };
    const M = (x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, rz = 0) =>
      new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)), new THREE.Vector3(sx, sy, sz));
    const trunk = new THREE.CylinderGeometry(0.6, 1, 1, 7, 1);
    trunk.translate(0, 0.5, 0);
    const b1 = blob(2, 1), b2 = blob(2, 7), b3 = blob(1, 13, 0.35);
    const cyp = blob(2, 3, 0.12);
    this.parts.set('plane', [
      { geo: trunk, mat: bark, offset: M(0, 0, 0, 0.38, 5.2, 0.38) },
      { geo: b1, mat: leaf, offset: M(0, 7.2, 0, 3.6, 2.8, 3.6) },
      { geo: b2, mat: leaf, offset: M(1.6, 6.0, 0.8, 2.6, 2.2, 2.6) },
      { geo: b3, mat: leaf, offset: M(-1.5, 6.3, -1.0, 2.5, 2.1, 2.4) },
    ]);
    this.parts.set('cypress', [
      { geo: trunk, mat: bark, offset: M(0, 0, 0, 0.2, 1.4, 0.2) },
      { geo: cyp, mat: leaf, offset: M(0, 5.0, 0, 1.15, 4.8, 1.15) },
    ]);
    this.parts.set('olive', [
      { geo: trunk, mat: oliveBark, offset: M(0, 0, 0, 0.3, 1.8, 0.3, 0.15, 0.2) },
      { geo: trunk, mat: oliveBark, offset: M(0.3, 1.3, 0, 0.18, 1.2, 0.18, 0, -0.6) },
      { geo: b1, mat: leaf, offset: M(0.2, 2.9, 0, 2.2, 1.3, 2.0) },
      { geo: b3, mat: leaf, offset: M(-0.9, 2.5, 0.6, 1.4, 0.9, 1.3) },
    ]);
    this.parts.set('pine', [
      { geo: trunk, mat: bark, offset: M(0, 0, 0, 0.3, 8.5, 0.3, 0, 0.08) },
      { geo: b2, mat: leaf, offset: M(0.6, 9.2, 0, 4.6, 1.3, 4.2) },
      { geo: b3, mat: leaf, offset: M(-1.2, 8.7, 0.8, 2.8, 0.9, 2.6) },
    ]);
    this.parts.set('fruit', [
      { geo: trunk, mat: bark, offset: M(0, 0, 0, 0.18, 1.6, 0.18) },
      { geo: b1, mat: leaf, offset: M(0, 2.6, 0, 1.6, 1.4, 1.6) },
    ]);
    this.parts.set('bush', [{ geo: b3, mat: leaf, offset: M(0, 0.4, 0, 0.9, 0.7, 0.9) }]);
    this.parts.set('vine', [
      { geo: new THREE.BoxGeometry(0.08, 1.4, 0.08).translate(0, 0.7, 0), mat: bark, offset: M(0, 0, 0, 1, 1, 1) },
      { geo: b2, mat: leaf, offset: M(0, 1.0, 0, 0.55, 0.5, 0.9) },
    ]);
  }

  /** 幹の位置（当たり判定用）: x, z, 半径, 根元の高さ */
  trunks: [number, number, number, number][] = [];

  /** ここに植えてはいけない場所（建物の中など）なら true を返す関数 */
  reject?: (x: number, z: number, y: number, r: number) => boolean;

  add(sp: Species, x: number, y: number, z: number, scale: number, rng: RNG, tint?: number) {
    if (this.reject?.(x, z, y, sp === 'bush' || sp === 'vine' ? 0.4 : 0.8)) return;
    // 画質に応じて間引く（場所から決まる固定の判定なので、毎回同じ木が残る）。街の中の大きな木は残す
    if (quality.vegetation < 1 && sp !== 'plane') {
      const h = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
      if (h > quality.vegetation) return;
    }
    const tr: Partial<Record<Species, number>> = { plane: 0.4, cypress: 0.35, olive: 0.35, pine: 0.35, fruit: 0.22 };
    if (tr[sp]) this.trunks.push([x, z, tr[sp]! * scale, y]);
    const base: Record<Species, number[]> = {
      plane: [0x5f7d3a, 0x6b8a40, 0x55722f],
      cypress: [0x2f4a2a, 0x34502c, 0x2a4326],
      olive: [0x7d8a62, 0x8a9670, 0x75845a],
      pine: [0x3f5a30, 0x48663a, 0x3a5230],
      fruit: [0x5a8a3a, 0x6a9a40, 0x4f7f34],
      bush: [0x4f6a32, 0x5d7a3a, 0x6b7f40, 0x7a7a48],
      vine: [0x5a7f34, 0x668a3a],
    };
    const c = new THREE.Color(tint ?? rng.pick(base[sp])).multiplyScalar(rng.range(0.85, 1.1));
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y - 0.1, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng.range(0, Math.PI * 2)),
      new THREE.Vector3(scale, scale * rng.range(0.9, 1.12), scale),
    );
    if (!this.items.has(sp)) this.items.set(sp, []);
    this.items.get(sp)!.push({ m, c });
  }

  build(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'vegetation';
    const tmp = new THREE.Matrix4();
    for (const [sp, list] of this.items) {
      const parts = this.parts.get(sp)!;
      for (const part of parts) {
        const im = new THREE.InstancedMesh(part.geo, part.mat, list.length);
        im.castShadow = true;
        im.receiveShadow = true;
        const isLeaf = (part.mat as THREE.MeshStandardMaterial).vertexColors;
        list.forEach((it, i) => {
          tmp.multiplyMatrices(it.m, part.offset);
          im.setMatrixAt(i, tmp);
          if (isLeaf) im.setColorAt(i, it.c);
        });
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        im.computeBoundingSphere();
        im.name = `veg:${sp}`;
        group.add(im);
      }
    }
    return group;
  }

  count() {
    let n = 0;
    for (const l of this.items.values()) n += l.length;
    return n;
  }
}
