import * as THREE from 'three';
import { Batcher } from '../core/batcher';
import type { MaterialSpec } from '../core/batcher';
import { RNG } from '../core/noise';

/**
 * 帆船ジェネレーター：フリゲート（3 本マスト・砲列甲板）、商船（ブリッグ）、漁船（スループ）、手漕ぎボート。
 * 船体は断面をロフトして作り、喫水線・塗装帯・砲門・船尾楼の窓・帆・索具まで付ける。
 */

export type ShipType = 'frigate' | 'brig' | 'sloop' | 'rowboat';

interface HullSpec { L: number; B: number; D: number; freeboard: number; decks: number; transom: number; }

const HULLS: Record<ShipType, HullSpec> = {
  frigate: { L: 46, B: 11.5, D: 4.6, freeboard: 5.4, decks: 2, transom: 0.72 },
  brig: { L: 31, B: 8.4, D: 3.4, freeboard: 3.4, decks: 1, transom: 0.66 },
  sloop: { L: 14, B: 4.6, D: 1.6, freeboard: 1.6, decks: 1, transom: 0.55 },
  rowboat: { L: 5.2, B: 1.7, D: 0.45, freeboard: 0.6, decks: 0, transom: 0.5 },
};

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** 船体の半幅（t: 0=船尾, 1=船首） */
function halfBeam(t: number, s: HullSpec) {
  let k: number;
  if (t < 0.3) k = s.transom + (1 - s.transom) * Math.sin((t / 0.3) * Math.PI / 2);
  else if (t < 0.62) k = 1;
  else k = Math.cos(((t - 0.62) / 0.38) * Math.PI / 2) ** 0.8;
  return Math.max(0.04, k) * (s.B / 2);
}

function sheer(t: number, s: HullSpec) {
  // 舷弧：船首と船尾が上がる + 船尾楼
  const u = (t - 0.5) * 2;
  let y = s.freeboard + u * u * s.freeboard * 0.18;
  if (t < 0.24 && s.decks > 0) y += s.freeboard * 0.28 * (1 - THREE.MathUtils.smoothstep(t, 0.18, 0.24));
  if (t > 0.86 && s.decks > 0) y += s.freeboard * 0.12;
  return y;
}

function keel(t: number, s: HullSpec) {
  // 船首では竜骨が上がる
  return -s.D * (t > 0.85 ? 1 - ((t - 0.85) / 0.15) * 0.55 : 1);
}

interface Paint { below: number; wale: number; band: number; upper: number; rail: number; }

function hullGeometry(s: HullSpec, paint: Paint): THREE.BufferGeometry {
  const NS = 36, NJ = 14;
  const pos: number[] = [], uv: number[] = [], col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  const colorAt = (y: number, top: number) => {
    if (y < 0.25) return c.setHex(paint.below);
    if (y < 0.9) return c.setHex(paint.wale);
    if (top - y < 0.35) return c.setHex(paint.rail);
    if (y < s.freeboard * 0.62) return c.setHex(paint.band);
    return c.setHex(paint.upper);
  };
  const ring = (t: number) => {
    const hb = halfBeam(t, s);
    const kz = keel(t, s);
    const top = sheer(t, s);
    const z = (t - 0.5) * s.L;
    const pts: [number, number][] = [];
    for (let j = 0; j <= NJ; j++) {
      const f = j / NJ;
      const y = kz + (top - kz) * f;
      let w: number;
      if (y < 0) {
        const q = y / kz; // 1 = 竜骨, 0 = 喫水線
        w = hb * Math.sqrt(Math.max(0, 1 - q ** 2.2));
      } else {
        w = hb * (1 - 0.1 * (y / s.freeboard)); // タンブルホーム
      }
      pts.push([w, y]);
    }
    return { z, pts, top };
  };
  const rows: ReturnType<typeof ring>[] = [];
  for (let i = 0; i <= NS; i++) rows.push(ring(i / NS));
  // 頂点：各ステーションで 左舷（上→竜骨）→ 右舷（竜骨→上）
  const per = (NJ + 1) * 2;
  for (const r of rows) {
    for (let side = -1; side <= 1; side += 2) {
      for (let j = 0; j <= NJ; j++) {
        const jj = side < 0 ? NJ - j : j;
        const [w, y] = r.pts[jj];
        pos.push(side * w, y, r.z);
        uv.push(y / 2.2, r.z / 2.5);
        const cc = colorAt(y, r.top);
        col.push(cc.r, cc.g, cc.b);
      }
    }
  }
  for (let i = 0; i < NS; i++) {
    for (let j = 0; j < per - 1; j++) {
      const a = i * per + j, b = a + 1, cc = a + per, d = cc + 1;
      idx.push(a, b, cc, b, d, cc);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface ShipBuild {
  group: THREE.Group;
  type: ShipType;
  length: number;
}

export function buildShip(specs: Record<string, MaterialSpec>, type: ShipType, opts: { seed: number; sailsSet: boolean; flag: THREE.Texture; flagMat?: (t: THREE.Texture) => THREE.Material }): ShipBuild {
  const s = HULLS[type];
  const rng = new RNG(opts.seed);
  const b = new Batcher(specs, 100000);
  b.push(0, 0, 0, 0);
  const paints: Paint[] = [
    { below: 0xb87a4a, wale: 0x1c1a18, band: 0xc89a3a, upper: 0x1f1d1b, rail: 0x8a2a22 },
    { below: 0xe8e4d8, wale: 0x1c1a18, band: 0x2a4a6a, upper: 0x3a2a1e, rail: 0xc89a3a },
    { below: 0xb87a4a, wale: 0x24201c, band: 0x5a3a24, upper: 0x24201c, rail: 0x2f5a3a },
    { below: 0xd8d0c0, wale: 0x3a2a1e, band: 0x7a2a22, upper: 0x6a4a30, rail: 0xe8e0d0 },
  ];
  const paint = type === 'frigate' ? paints[0] : type === 'rowboat' ? { below: 0xd8d0c0, wale: 0x6a4a30, band: rng.pick([0x2a5a7a, 0x7a2a22, 0x3a6a3a, 0xc8a040]), upper: 0x6a4a30, rail: 0x3a2a1e } : rng.pick(paints.slice(1));
  const hull = hullGeometry(s, paint);
  // 船体は 'painted'（板目 + 頂点カラー）。内側も見えるように両面
  b.geom('hull', hull, 0, 0, 0, { native: true });
  hull.dispose();

  const deckY = (t: number) => sheer(t, s) - (s.decks > 0 ? Math.min(1.1, s.freeboard * 0.25) : s.freeboard * 0.85);
  // 甲板
  const NS = 24;
  for (let i = 0; i < NS; i++) {
    const t0 = i / NS, t1 = (i + 1) / NS;
    const y0 = deckY(t0), y1 = deckY(t1);
    const w0 = halfBeam(t0, s) * 0.92, w1 = halfBeam(t1, s) * 0.92;
    const z0 = (t0 - 0.5) * s.L, z1 = (t1 - 0.5) * s.L;
    // 上向きの面になる順番（反時計回り・上から見て）
    b.quad('wood', V(-w0, y0, z0), V(-w1, y1, z1), V(w1, y1, z1), V(w0, y0, z0));
  }
  // 船尾の板（トランサム）
  const tz = -s.L / 2;
  const tw = halfBeam(0, s);
  b.quad('hull', V(tw, keel(0, s) * 0.3, tz), V(-tw, keel(0, s) * 0.3, tz), V(-tw * 0.9, sheer(0, s), tz), V(tw * 0.9, sheer(0, s), tz), paint.upper);

  if (type === 'rowboat') {
    for (const z of [-0.9, 0.4, 1.4]) b.box('wood', 0, 0.15, z, s.B * 0.8, 0.06, 0.32);
    for (const sx of [-1, 1]) b.box('wood', sx * 1.3, 0.5, 0.2, 0.06, 0.06, 3.2, { ry: sx * 0.35, rz: sx * 0.2 });
    b.pop();
    return finish(b, type, s.L);
  }

  // 船尾楼の窓（ギャラリー）
  const sy = sheer(0.02, s);
  const gallery = type === 'frigate' ? 2 : 1;
  for (let r = 0; r < gallery; r++) {
    const y = sy - 1.1 - r * 1.5;
    const n = type === 'frigate' ? 7 : type === 'brig' ? 5 : 2;
    for (let i = 0; i < n; i++) {
      const x = -tw * 0.75 + (i + 0.5) * ((tw * 1.5) / n);
      b.quad(rng.chance(0.6) ? 'glassLit' : 'glass', V(x + 0.35, y, tz - 0.06), V(x - 0.35, y, tz - 0.06), V(x - 0.35, y + 0.9, tz - 0.06), V(x + 0.35, y + 0.9, tz - 0.06), undefined, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
    b.box('gold', 0, y - 0.15, tz - 0.12, tw * 1.7, 0.16, 0.2);
    if (type === 'frigate') b.box('woodDark', 0, y - 0.45, tz - 0.8, tw * 1.75, 0.12, 1.6);
  }
  if (type !== 'sloop') {
    b.box('gold', 0, sy - 0.25, tz - 0.1, tw * 1.6, 0.25, 0.2);
    // 船尾の舵
    b.box('woodDark', 0, keel(0, s) * 0.5 + 0.5, tz - 0.25, 0.3, Math.abs(keel(0, s)) + 1.5, 1.2);
  }
  // 砲門
  if (type === 'frigate' || type === 'brig') {
    const rowsY = type === 'frigate' ? [s.freeboard * 0.42, s.freeboard * 0.78] : [s.freeboard * 0.62];
    const ports = type === 'frigate' ? 13 : 8;
    for (const [ri, py] of rowsY.entries()) {
      for (let i = 0; i < ports; i++) {
        const t = 0.2 + (i / (ports - 1)) * 0.58;
        const z = (t - 0.5) * s.L;
        const w = halfBeam(t, s) * (1 - 0.1 * (py / s.freeboard));
        for (const sx of [-1, 1]) {
          b.box('woodDark', sx * (w + 0.02), py, z, 0.08, 0.7, 0.8, { color: 0x1a1210 });
          if (ri === 0 && type === 'frigate') {
            // 開いた砲門の蓋（赤）と砲身
            b.box('painted', sx * (w + 0.35), py + 0.55, z, 0.05, 0.7, 0.8, { color: 0xa83228, rz: sx * 0.9 });
            b.cylinder('iron', sx * (w + 0.4), py, z, 0.12, 0.16, 1.0, 8, { rz: Math.PI / 2 });
          }
        }
      }
    }
  }
  // 船首：舳先の飾り（フィギュアヘッド）と斜檣（バウスプリット）
  const bz = s.L / 2;
  const bowY = sheer(1, s);
  b.box('woodDark', 0, bowY - 0.6, bz + 0.6, 0.35, 1.6, 1.6, { rx: 0.4 });
  if (type === 'frigate' || type === 'brig') {
    b.geom('gold', b.cached('fig', () => new THREE.SphereGeometry(0.45, 10, 8)), 0, bowY - 0.2, bz + 1.4, { sy: 1.3 });
  }
  const bsLen = s.L * 0.38;
  b.cylinder('woodDark', 0, bowY + 0.3 + bsLen * 0.2, bz + bsLen * 0.45, 0.12 * s.B / 8, 0.28 * s.B / 8, bsLen, 8, { rx: Math.PI / 2 - 0.42 });
  const bsTip = V(0, bowY + 0.3 + bsLen * 0.4, bz + bsLen * 0.9);

  // 甲板の構造物
  if (type !== 'sloop') {
    for (let i = 0; i < 2; i++) b.box('woodDark', 0, deckY(0.45 + i * 0.15) + 0.4, (0.45 + i * 0.15 - 0.5) * s.L, s.B * 0.3, 0.8, 2.4);
    b.cylinder('woodDark', 0, deckY(0.3) + 0.6, (0.3 - 0.5) * s.L, 0.6, 0.6, 1.2, 10);
    b.box('wood', 0, deckY(0.12) + 0.6, (0.12 - 0.5) * s.L, 0.2, 1.2, 0.2);
    b.cylinder('woodDark', 0, deckY(0.12) + 1.25, (0.12 - 0.5) * s.L + 0.2, 0.6, 0.6, 0.08, 12, { rx: Math.PI / 2 - 0.2 });
    // 錨
    for (const sx of [-1, 1]) {
      const az = (0.86 - 0.5) * s.L;
      const aw = halfBeam(0.86, s);
      b.box('iron', sx * (aw + 0.15), bowY - 1.3, az, 0.12, 2.2, 0.12);
      b.box('iron', sx * (aw + 0.15), bowY - 2.3, az, 0.12, 0.12, 1.4);
      // ボート（甲板上）
    }
    if (type === 'frigate') {
      for (const sx of [-1, 1]) b.box('hull', sx * 2.0, deckY(0.5) + 0.5, 0, 1.4, 0.7, 6, { color: 0x6a4a30 });
    }
  }

  // ---- マスト・帆桁・帆 ----
  const lines: number[] = [];
  const L = (a: THREE.Vector3, c: THREE.Vector3) => lines.push(a.x, a.y, a.z, c.x, c.y, c.z);
  const mastDefs: { t: number; h: number; yards: number }[] =
    type === 'frigate' ? [{ t: 0.76, h: 40, yards: 3 }, { t: 0.5, h: 46, yards: 3 }, { t: 0.24, h: 33, yards: 2 }]
      : type === 'brig' ? [{ t: 0.7, h: 28, yards: 3 }, { t: 0.4, h: 31, yards: 3 }]
        : [{ t: 0.62, h: 14, yards: 0 }];
  const mastTops: THREE.Vector3[] = [];
  for (const [mi, md] of mastDefs.entries()) {
    const z = (md.t - 0.5) * s.L;
    const y0 = deckY(md.t);
    const r = 0.38 * (s.B / 11);
    b.cylinder('woodDark', 0, y0 + md.h / 2, z, r * 0.45, r, md.h, 10);
    // 檣楼（トップ）
    for (const f of [0.45, 0.75]) {
      if (md.yards === 0) break;
      b.box('woodDark', 0, y0 + md.h * f, z, s.B * 0.35, 0.15, s.B * 0.28);
    }
    const top = V(0, y0 + md.h, z);
    mastTops.push(top);
    b.geom('gold', b.cached('truck', () => new THREE.SphereGeometry(0.22, 8, 6)), 0, top.y + 0.2, z, {});
    // 静索（シュラウド）
    const hb = halfBeam(md.t, s);
    for (const sx of [-1, 1]) {
      for (let k = -2; k <= 2; k++) {
        L(V(sx * hb, sheer(md.t, s) - 0.3, z + k * 0.6), V(sx * 0.3, y0 + md.h * (md.yards ? 0.45 : 0.9), z));
      }
      if (md.yards) for (let k = -1; k <= 1; k++) L(V(sx * s.B * 0.17, y0 + md.h * 0.45, z + k * 0.4), V(0, y0 + md.h * 0.75, z));
    }
    // 前方への支索
    if (mi === 0) L(top, bsTip);
    else L(top, mastTops[mi - 1].clone().setY(mastTops[mi - 1].y * 0.7));

    // 帆桁と横帆
    const fracs = [0.32, 0.56, 0.8];
    for (let k = 0; k < md.yards; k++) {
      const yy = y0 + md.h * fracs[k];
      const yl = s.B * (1.5 - k * 0.3) * (mi === mastDefs.length - 1 && type === 'frigate' ? 0.8 : 1);
      b.cylinder('woodDark', 0, yy, z + 0.4, 0.14, 0.14, yl, 8, { rz: Math.PI / 2 });
      L(V(-yl / 2, yy, z + 0.4), V(-hb, sheer(md.t, s), z - 2));
      L(V(yl / 2, yy, z + 0.4), V(hb, sheer(md.t, s), z - 2));
      if (opts.sailsSet && !(type === 'frigate' && mi === 2 && k === 0)) {
        const nextY = k === 0 ? y0 + md.h * 0.12 : y0 + md.h * fracs[k - 1] + 0.4;
        const sh = yy - nextY;
        const g = sailGeometry(yl * 0.96, yl * (k === 0 ? 1.05 : 1.12), sh, 1.3 + sh * 0.08);
        b.geom('sail', g, 0, yy - 0.15, z + 0.6, { native: true });
        g.dispose();
      } else {
        // 畳んだ帆（帆桁に巻き付けた束）
        b.cylinder('canvas', 0, yy + 0.25, z + 0.4, 0.3, 0.3, yl * 0.9, 8, { rz: Math.PI / 2, color: 0xe8e0d0 });
      }
    }
    // 縦帆（スパンカー／ガフセール）
    if (mi === mastDefs.length - 1 || type === 'sloop') {
      const gy = y0 + md.h * (type === 'sloop' ? 0.85 : 0.5);
      const boomLen = type === 'sloop' ? s.L * 0.55 : s.L * 0.3;
      b.cylinder('woodDark', 0, y0 + 2.0, z - boomLen / 2, 0.12, 0.12, boomLen, 8, { rx: Math.PI / 2 });
      b.cylinder('woodDark', 0, gy, z - boomLen * 0.35, 0.1, 0.1, boomLen * 0.75, 8, { rx: Math.PI / 2 - 0.6 });
      if (opts.sailsSet || type === 'sloop') {
        const p0 = V(0, y0 + 2.2, z - 0.3), p1 = V(0, y0 + 2.2, z - boomLen), p3 = V(0, gy, z - 0.3);
        const p2b = V(0, gy + Math.sin(0.6) * boomLen * 0.4, z - Math.cos(0.6) * boomLen * 0.72);
        const pts = [p0, p1, p2b, p3];
        const sail = new THREE.BufferGeometry().setFromPoints([pts[0], pts[1], pts[2], pts[0], pts[2], pts[3]]);
        sail.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
        sail.computeVertexNormals();
        b.geom('sail', sail, 0.15, 0, 0, { native: true });
        sail.dispose();
      }
    }
  }
  // 三角帆（ジブ）
  if (opts.sailsSet || type === 'sloop') {
    const top = mastTops[0];
    const p = [V(0, top.y * 0.62, top.z + 0.5), bsTip.clone().add(V(0, -0.3, -0.5)), V(0, deckY(0.98) + 1.2, s.L / 2 - 0.6)];
    const jib = new THREE.BufferGeometry().setFromPoints(p);
    jib.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 0, 0, 0], 2));
    jib.computeVertexNormals();
    b.geom('sail', jib, 0.1, 0, 0, { native: true });
    jib.dispose();
  }
  b.pop();
  const built = finish(b, type, s.L);
  // 索具
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  const rig = new THREE.LineSegments(lg, rigMat);
  rig.name = 'rigging';
  built.group.add(rig);
  // 旗（船尾の旗竿 + メインマスト頂部）
  const flagMat = opts.flagMat ? opts.flagMat(opts.flag) : new THREE.MeshStandardMaterial({ map: opts.flag, side: THREE.DoubleSide });
  const fw = type === 'frigate' ? 5.5 : type === 'brig' ? 3.6 : 1.6;
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(fw, fw * 0.62, 16, 6).translate(fw / 2, 0, 0), flagMat);
  flag.rotation.y = Math.PI / 2 + Math.PI;
  flag.position.set(0, sheer(0, s) + fw * 0.4 + 1.5, -s.L / 2 - 0.6);
  flag.userData.isFlag = true;
  built.group.add(flag);
  const staff = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, fw * 0.8 + 2), (specs.woodDark.material));
  staff.position.set(0, sheer(0, s) + fw * 0.4, -s.L / 2 - 0.6);
  built.group.add(staff);
  return built;
}

const rigMat = new THREE.LineBasicMaterial({ color: 0x2a2018, transparent: true, opacity: 0.85 });

/** 風をはらんだ横帆（上辺の幅 wTop, 下辺 wBot, 高さ h, ふくらみ bulge）。原点は上辺中央 */
function sailGeometry(wTop: number, wBot: number, h: number, bulge: number) {
  const nx = 10, ny = 8;
  const g = new THREE.PlaneGeometry(1, 1, nx, ny);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5; // 0..1
    const v = p.getY(i) + 0.5; // 0 = 下, 1 = 上
    const w = wBot + (wTop - wBot) * v;
    const x = (u - 0.5) * w;
    const y = -(1 - v) * h;
    const z = bulge * Math.sin(u * Math.PI) * Math.sin(Math.min(1, (1 - v) * 1.15 + 0.15) * Math.PI * 0.85);
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

function finish(b: Batcher, type: ShipType, length: number): ShipBuild {
  const group = b.build(`ship:${type}`);
  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).matrixAutoUpdate = false;
  });
  const outer = new THREE.Group();
  outer.add(group);
  return { group: outer, type, length };
}

export function hullSpec(type: ShipType) {
  return HULLS[type];
}
