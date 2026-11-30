import * as THREE from 'three';

/**
 * 大量の小さな部品（窓枠、石材、梁…）を素材ごと・区画ごとに 1 つのメッシュへまとめる。
 * 18 世紀の街は数万パーツになるので、ドローコールを抑えるための要。
 *
 * - 部品は「現在のフレーム」（建物のローカル座標系）で追加する
 * - UV はフレーム内の位置から箱投影で自動計算（メートル単位 → 素材ごとのスケール）
 * - セル（既定 72m 四方）ごとに分割し、視錐台カリングが効くようにする
 */

class GrowF32 {
  data: Float32Array;
  length = 0;
  constructor(cap = 1024) {
    this.data = new Float32Array(cap);
  }
  reserve(n: number) {
    if (this.length + n <= this.data.length) return;
    let cap = this.data.length * 2;
    while (cap < this.length + n) cap *= 2;
    const d = new Float32Array(cap);
    d.set(this.data.subarray(0, this.length));
    this.data = d;
  }
  push3(a: number, b: number, c: number) {
    this.reserve(3);
    const d = this.data;
    const l = this.length;
    d[l] = a; d[l + 1] = b; d[l + 2] = c;
    this.length = l + 3;
  }
  push2(a: number, b: number) {
    this.reserve(2);
    this.data[this.length] = a;
    this.data[this.length + 1] = b;
    this.length += 2;
  }
  trimmed() {
    return this.data.slice(0, this.length);
  }
}

class GrowU32 {
  data: Uint32Array;
  length = 0;
  constructor(cap = 1024) {
    this.data = new Uint32Array(cap);
  }
  push(v: number) {
    if (this.length >= this.data.length) {
      const d = new Uint32Array(this.data.length * 2);
      d.set(this.data);
      this.data = d;
    }
    this.data[this.length++] = v;
  }
  trimmed() {
    return this.data.slice(0, this.length);
  }
}

class Bucket {
  pos = new GrowF32(4096);
  nrm = new GrowF32(4096);
  uv = new GrowF32(2048);
  col = new GrowF32(4096);
  idx = new GrowU32(4096);
  get vertexCount() {
    return this.pos.length / 3;
  }
}

export interface MaterialSpec {
  material: THREE.Material;
  /** 何メートルでテクスチャが 1 回繰り返すか */
  uvScale: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  renderOrder?: number;
}

export type ColorLike = THREE.Color | number | undefined;

export interface BoxOpts {
  rx?: number;
  ry?: number;
  rz?: number;
  color?: ColorLike;
  /** 面を省略するビットマスク: 1=+X 2=-X 4=+Y 8=-Y 16=+Z 32=-Z */
  skip?: number;
}

const WHITE = new THREE.Color(1, 1, 1);
const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _t = new THREE.Vector3();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();

function toColor(c: ColorLike): THREE.Color {
  if (c === undefined) return WHITE;
  if (typeof c === 'number') return _c.setHex(c);
  return c;
}

// 単位立方体の 6 面 (法線, 4 頂点)
const BOX_FACES: { n: [number, number, number]; v: [number, number, number][] }[] = [
  { n: [1, 0, 0], v: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]] },
  { n: [-1, 0, 0], v: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]] },
  { n: [0, 1, 0], v: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]] },
  { n: [0, -1, 0], v: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
  { n: [0, 0, 1], v: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
  { n: [0, 0, -1], v: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
];

export class Batcher {
  private buckets = new Map<string, Bucket>();
  private frame = new THREE.Matrix4();
  private frameNormal = new THREE.Matrix3();
  private stack: { m: THREE.Matrix4; uvo: [number, number]; cell: string }[] = [];
  private uvOffset: [number, number] = [0, 0];
  private cell = '0,0';
  private geoCache = new Map<string, THREE.BufferGeometry>();

  constructor(
    private specs: Record<string, MaterialSpec>,
    private cellSize = 72,
  ) {}

  /** 建物などのローカル座標系に入る。位置・回転 Y のみ */
  push(x: number, y: number, z: number, ry = 0, uvOffset?: [number, number]) {
    _m.makeRotationY(ry).setPosition(x, y, z);
    this.pushMatrix(_m, uvOffset);
  }

  pushMatrix(m: THREE.Matrix4, uvOffset?: [number, number]) {
    this.stack.push({ m: this.frame.clone(), uvo: this.uvOffset, cell: this.cell });
    this.frame.multiply(m);
    this.frameNormal.getNormalMatrix(this.frame);
    if (uvOffset) this.uvOffset = uvOffset;
    // セルは「最初に入ったフレーム」の原点で決める（建物を分割しない）
    if (this.stack.length === 1) {
      _v.setFromMatrixPosition(this.frame);
      this.cell = `${Math.floor(_v.x / this.cellSize)},${Math.floor(_v.z / this.cellSize)}`;
    }
  }

  pop() {
    const s = this.stack.pop();
    if (!s) throw new Error('Batcher.pop without push');
    this.frame.copy(s.m);
    this.frameNormal.getNormalMatrix(this.frame);
    this.uvOffset = s.uvo;
    this.cell = s.cell;
  }

  /** 現在のフレームのローカル座標 → ワールド座標 */
  toWorld(x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(x, y, z).applyMatrix4(this.frame);
  }

  /** 現在のフレームの Y 軸回転（ワールド） */
  frameYaw(): number {
    const e = this.frame.elements;
    return Math.atan2(e[8], e[10]);
  }

  private bucket(key: string): Bucket {
    if (!this.specs[key]) throw new Error(`unknown material key: ${key}`);
    const k = `${key}|${this.cell}`;
    let b = this.buckets.get(k);
    if (!b) {
      b = new Bucket();
      this.buckets.set(k, b);
    }
    return b;
  }

  /** フレーム内座標 (lx,ly,lz) と法線 (nx,ny,nz) を書き込む */
  private emit(
    b: Bucket,
    lx: number, ly: number, lz: number,
    nx: number, ny: number, nz: number,
    scale: number, col: THREE.Color,
    u?: number, v?: number,
  ) {
    if (u === undefined || v === undefined) {
      const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
      if (ax >= ay && ax >= az) {
        u = (nx > 0 ? -lz : lz) / scale;
        v = ly / scale;
      } else if (ay >= az) {
        u = lx / scale;
        v = lz / scale;
      } else {
        u = (nz > 0 ? lx : -lx) / scale;
        v = ly / scale;
      }
      u += this.uvOffset[0];
      v += this.uvOffset[1];
    }
    _v.set(lx, ly, lz).applyMatrix4(this.frame);
    _n.set(nx, ny, nz).applyMatrix3(this.frameNormal);
    // 退化した面（面積ゼロ）で法線が 0 になると、シェーダーで NaN → ブルームで白く滲むので防ぐ
    if (_n.lengthSq() < 1e-12 || !Number.isFinite(_n.x + _n.y + _n.z)) _n.set(0, 1, 0);
    else _n.normalize();
    b.pos.push3(_v.x, _v.y, _v.z);
    b.nrm.push3(_n.x, _n.y, _n.z);
    b.uv.push2(u, v);
    b.col.push3(col.r, col.g, col.b);
  }

  box(key: string, x: number, y: number, z: number, w: number, h: number, d: number, o: BoxOpts = {}) {
    const b = this.bucket(key);
    const scale = this.specs[key].uvScale;
    const col = toColor(o.color).clone();
    const rotated = !!(o.rx || o.ry || o.rz);
    if (rotated) {
      _e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
      _q.setFromEuler(_e);
    }
    const hw = w / 2, hh = h / 2, hd = d / 2;
    for (let f = 0; f < 6; f++) {
      if (o.skip && o.skip & (1 << f)) continue;
      const face = BOX_FACES[f];
      const base = b.vertexCount;
      _n.set(face.n[0], face.n[1], face.n[2]);
      if (rotated) _n.applyQuaternion(_q);
      const nx = _n.x, ny = _n.y, nz = _n.z;
      for (const p of face.v) {
        _t.set(p[0] * hw, p[1] * hh, p[2] * hd);
        if (rotated) _t.applyQuaternion(_q);
        this.emit(b, x + _t.x, y + _t.y, z + _t.z, nx, ny, nz, scale, col);
      }
      b.idx.push(base); b.idx.push(base + 1); b.idx.push(base + 2);
      b.idx.push(base); b.idx.push(base + 2); b.idx.push(base + 3);
    }
  }

  /** 反時計回りの 4 点（表面から見て）。nativeUV を渡すとその UV を使う */
  quad(
    key: string,
    a: THREE.Vector3Like, b2: THREE.Vector3Like, c: THREE.Vector3Like, d: THREE.Vector3Like,
    color?: ColorLike, nativeUV?: [number, number][],
  ) {
    const b = this.bucket(key);
    const scale = this.specs[key].uvScale;
    const col = toColor(color).clone();
    const e1 = new THREE.Vector3(b2.x - a.x, b2.y - a.y, b2.z - a.z);
    const e2 = new THREE.Vector3(d.x - a.x, d.y - a.y, d.z - a.z);
    const n = e1.cross(e2).normalize();
    const base = b.vertexCount;
    const pts = [a, b2, c, d];
    for (let i = 0; i < 4; i++) {
      const p = pts[i];
      const uv = nativeUV?.[i];
      this.emit(b, p.x, p.y, p.z, n.x, n.y, n.z, scale, col, uv?.[0], uv?.[1]);
    }
    b.idx.push(base); b.idx.push(base + 1); b.idx.push(base + 2);
    b.idx.push(base); b.idx.push(base + 2); b.idx.push(base + 3);
  }

  tri(key: string, a: THREE.Vector3Like, b2: THREE.Vector3Like, c: THREE.Vector3Like, color?: ColorLike) {
    const b = this.bucket(key);
    const scale = this.specs[key].uvScale;
    const col = toColor(color).clone();
    const e1 = new THREE.Vector3(b2.x - a.x, b2.y - a.y, b2.z - a.z);
    const e2 = new THREE.Vector3(c.x - a.x, c.y - a.y, c.z - a.z);
    const n = e1.cross(e2).normalize();
    const base = b.vertexCount;
    for (const p of [a, b2, c]) this.emit(b, p.x, p.y, p.z, n.x, n.y, n.z, scale, col);
    b.idx.push(base); b.idx.push(base + 1); b.idx.push(base + 2);
  }

  /** 任意ジオメトリを追加。native=true なら元の UV を使う */
  geom(
    key: string,
    geo: THREE.BufferGeometry,
    x = 0, y = 0, z = 0,
    o: { rx?: number; ry?: number; rz?: number; sx?: number; sy?: number; sz?: number; color?: ColorLike; native?: boolean } = {},
  ) {
    const b = this.bucket(key);
    const scale = this.specs[key].uvScale;
    const col = toColor(o.color).clone();
    _e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
    _q.setFromEuler(_e);
    _s.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
    _t.set(x, y, z);
    const local = new THREE.Matrix4().compose(_t, _q, _s);
    _nm.getNormalMatrix(local);
    const pos = geo.getAttribute('position');
    const nrm = geo.getAttribute('normal');
    const uv = geo.getAttribute('uv');
    const vc = o.color === undefined ? geo.getAttribute('color') : undefined;
    const base = b.vertexCount;
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    const vcol = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(local);
      n.fromBufferAttribute(nrm, i).applyMatrix3(_nm);
      const c = vc ? vcol.setRGB(vc.getX(i), vc.getY(i), vc.getZ(i)) : col;
      if (o.native && uv) this.emit(b, p.x, p.y, p.z, n.x, n.y, n.z, scale, c, uv.getX(i), uv.getY(i));
      else this.emit(b, p.x, p.y, p.z, n.x, n.y, n.z, scale, c);
    }
    if (geo.index) {
      const ix = geo.index;
      for (let i = 0; i < ix.count; i++) b.idx.push(base + ix.getX(i));
    } else {
      for (let i = 0; i < pos.count; i++) b.idx.push(base + i);
    }
  }

  /** 同じ形状のジオメトリを使い回すためのキャッシュ */
  cached(id: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let g = this.geoCache.get(id);
    if (!g) {
      g = make();
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      this.geoCache.set(id, g);
    }
    return g;
  }

  cylinder(key: string, x: number, y: number, z: number, rTop: number, rBot: number, h: number, seg = 10,
    o: { rx?: number; ry?: number; rz?: number; color?: ColorLike; open?: boolean } = {}) {
    const g = this.cached(`cyl:${rTop}:${rBot}:${h}:${seg}:${o.open ? 1 : 0}`,
      () => new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, !!o.open));
    this.geom(key, g, x, y, z, o);
  }

  build(name = 'batched'): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [k, b] of this.buckets) {
      if (b.vertexCount === 0) continue;
      const key = k.split('|')[0];
      const spec = this.specs[key];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(b.pos.trimmed(), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(b.nrm.trimmed(), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(b.uv.trimmed(), 2));
      g.setAttribute('color', new THREE.BufferAttribute(b.col.trimmed(), 3));
      g.setIndex(new THREE.BufferAttribute(b.idx.trimmed(), 1));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      const mesh = new THREE.Mesh(g, spec.material);
      mesh.name = k;
      mesh.castShadow = spec.castShadow ?? true;
      mesh.receiveShadow = spec.receiveShadow ?? true;
      if (spec.renderOrder) mesh.renderOrder = spec.renderOrder;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
    }
    this.buckets.clear();
    for (const g of this.geoCache.values()) g.dispose();
    this.geoCache.clear();
    return group;
  }

  stats() {
    let verts = 0;
    for (const b of this.buckets.values()) verts += b.vertexCount;
    return { buckets: this.buckets.size, verts };
  }
}
