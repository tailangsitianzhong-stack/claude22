import * as THREE from 'three';
import { RNG, Simplex2, clamp } from './noise';

/**
 * 外部アセットを使わず、Canvas で 18 世紀の街の素材テクスチャを手続き生成する。
 * すべてシームレス（タイル可能）。色テクスチャと凹凸（bump）をペアで作る。
 */

const N = 512;

// タイル可能なノイズ場を 1 回だけ作り、各テクスチャで位置をずらして使い回す
let NF: Float32Array | null = null;
function noiseField(): Float32Array {
  if (NF) return NF;
  const s = new Simplex2(77);
  const f = new Float32Array(N * N);
  const freq = 8 / N;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      // 4 隅ブレンドでシームレス化
      const sx = x / N, sy = y / N;
      const a = s.fbm(x * freq, y * freq, 5);
      const b = s.fbm((x - N) * freq, y * freq, 5);
      const c = s.fbm(x * freq, (y - N) * freq, 5);
      const d = s.fbm((x - N) * freq, (y - N) * freq, 5);
      f[y * N + x] = (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
    }
  }
  // 正規化
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < f.length; i++) { mn = Math.min(mn, f[i]); mx = Math.max(mx, f[i]); }
  for (let i = 0; i < f.length; i++) f[i] = (f[i] - mn) / (mx - mn);
  NF = f;
  return f;
}

/** ノイズ参照（scale: 周波数倍率 1,2,4.. / ox,oy: ずらし） */
function nz(x: number, y: number, scale = 1, ox = 0, oy = 0): number {
  const f = noiseField();
  const xi = (Math.floor(x * scale + ox) % N + N) % N;
  const yi = (Math.floor(y * scale + oy) % N + N) % N;
  return f[yi * N + xi];
}

interface Img {
  w: number;
  h: number;
  col: Uint8ClampedArray;
  hgt: Uint8ClampedArray;
}

function img(w = N, h = N): Img {
  return { w, h, col: new Uint8ClampedArray(w * h * 4), hgt: new Uint8ClampedArray(w * h * 4) };
}

function setPx(im: Img, x: number, y: number, r: number, g: number, b: number, hgt: number) {
  const i = (y * im.w + x) * 4;
  im.col[i] = r; im.col[i + 1] = g; im.col[i + 2] = b; im.col[i + 3] = 255;
  const hh = clamp(hgt, 0, 1) * 255;
  im.hgt[i] = hh; im.hgt[i + 1] = hh; im.hgt[i + 2] = hh; im.hgt[i + 3] = 255;
}

function toCanvas(w: number, h: number, data: Uint8ClampedArray): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return c;
}

export interface TexPair {
  map: THREE.Texture;
  bump?: THREE.Texture;
}

function finish(im: Img, withBump = true, repeat = true): TexPair {
  const map = new THREE.CanvasTexture(toCanvas(im.w, im.h, im.col));
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  if (repeat) map.wrapS = map.wrapT = THREE.RepeatWrapping;
  let bump: THREE.Texture | undefined;
  if (withBump) {
    bump = new THREE.CanvasTexture(toCanvas(im.w, im.h, im.hgt));
    bump.colorSpace = THREE.NoColorSpace;
    bump.anisotropy = 8;
    if (repeat) bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  }
  return { map, bump };
}

// ---------- 各素材 ----------

/** 漆喰（スタッコ）。白に近い色で生成し、頂点カラーで家ごとに色付けする */
export function plaster(): TexPair {
  const im = img();
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const n1 = nz(x, y, 1);
    const n2 = nz(x, y, 4, 100, 50);
    const streak = nz(x * 0.15, y * 2.5, 1, 300, 0); // 縦方向の雨だれ
    let v = 0.86 + (n1 - 0.5) * 0.12 + (n2 - 0.5) * 0.06 - Math.max(0, streak - 0.62) * 0.35;
    // 剥がれ（下地のレンガ色がのぞく）
    const peel = nz(x, y, 2, 211, 97);
    let r = v, g = v * 0.985, b = v * 0.95;
    if (peel > 0.84) {
      const t = clamp((peel - 0.84) * 10, 0, 1);
      r = r * (1 - t) + 0.66 * t; g = g * (1 - t) + 0.55 * t; b = b * (1 - t) + 0.45 * t;
      v -= 0.1 * t;
    }
    setPx(im, x, y, r * 255, g * 255, b * 255, 0.5 + (n2 - 0.5) * 0.6 - (peel > 0.84 ? 0.2 : 0));
  }
  return finish(im);
}

/** レンガ（2m タイル）*/
export function brick(): TexPair {
  const im = img();
  const rng = new RNG(11);
  const rows = 28; // 2m / 0.071m
  const cols = 9;
  const bh = N / rows;
  const bw = N / cols;
  const shades: [number, number, number][] = [];
  for (let i = 0; i < rows * cols * 2; i++) {
    const t = rng.next();
    shades.push([0.55 + t * 0.2 + rng.range(-0.04, 0.04), 0.27 + t * 0.1, 0.2 + t * 0.06]);
  }
  for (let y = 0; y < N; y++) {
    const row = Math.floor(y / bh);
    const fy = (y % bh) / bh;
    for (let x = 0; x < N; x++) {
      const off = (row % 2) * bw * 0.5;
      const xx = (x + off) % N;
      const col = Math.floor(xx / bw);
      const fx = (xx % bw) / bw;
      const mortar = fy < 0.14 || fx < 0.045;
      const n = nz(x, y, 3, 40, 40);
      if (mortar) {
        const m = 0.62 + n * 0.12;
        setPx(im, x, y, m * 255, m * 0.96 * 255, m * 0.88 * 255, 0.2);
      } else {
        const s = shades[(row * cols + col) % shades.length];
        const k = 0.88 + n * 0.24;
        setPx(im, x, y, s[0] * k * 255, s[1] * k * 255, s[2] * k * 255, 0.75 + n * 0.2);
      }
    }
  }
  return finish(im);
}

/** 切石積み（3m タイル） */
export function ashlar(warm = true): TexPair {
  const im = img();
  const rng = new RNG(warm ? 21 : 22);
  const rows = 7;
  const bh = N / rows;
  const rowCols: number[] = [];
  const shade: number[] = [];
  for (let r = 0; r < rows; r++) rowCols.push(rng.int(3, 4));
  for (let i = 0; i < 64; i++) shade.push(rng.range(-0.06, 0.06));
  for (let y = 0; y < N; y++) {
    const row = Math.floor(y / bh);
    const fy = (y % bh) / bh;
    const cols = rowCols[row];
    const bw = N / cols;
    for (let x = 0; x < N; x++) {
      const off = (row % 2) * bw * 0.45;
      const xx = (x + off) % N;
      const c = Math.floor(xx / bw);
      const fx = (xx % bw) / bw;
      const edge = Math.min(fy, 1 - fy, fx * (bw / bh), (1 - fx) * (bw / bh));
      const joint = edge < 0.035;
      const n = nz(x, y, 2, 10, 70);
      const n2 = nz(x, y, 6, 90, 10);
      const base = warm ? [0.82, 0.76, 0.64] : [0.66, 0.66, 0.64];
      if (joint) {
        setPx(im, x, y, 120, 112, 100, 0.1);
      } else {
        const k = 0.9 + shade[(row * 5 + c) % 64] + (n - 0.5) * 0.18 + (n2 - 0.5) * 0.08;
        const bevel = clamp(edge / 0.08, 0, 1);
        setPx(im, x, y, base[0] * k * 255, base[1] * k * 255, base[2] * k * 255, 0.4 + bevel * 0.4 + n2 * 0.2);
      }
    }
  }
  return finish(im);
}

/** ウォーリー（ボロノイ）ベースの石: 乱石積み・石畳 */
function worleyStones(seed: number, cells: number, palette: [number, number, number][], gap: number, rough: number): TexPair {
  const im = img();
  const rng = new RNG(seed);
  const pts: [number, number][] = [];
  const cs: number[] = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    pts.push([(i + rng.range(0.15, 0.85)) / cells, (j + rng.range(0.15, 0.85)) / cells]);
    cs.push(rng.next());
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N;
    const ci = Math.floor(u * cells), cj = Math.floor(v * cells);
    let d1 = 9, d2 = 9, id = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = (ci + di + cells) % cells, jj = (cj + dj + cells) % cells;
      const p = pts[jj * cells + ii];
      // ラップ補正（隣のタイルの点として扱う）
      const dx = u - (p[0] + (ci + di - ii) / cells);
      const dy = v - (p[1] + (cj + dj - jj) / cells);
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < d1) { d2 = d1; d1 = d; id = jj * cells + ii; } else if (d < d2) d2 = d;
    }
    const edge = (d2 - d1) * cells;
    const n = nz(x, y, 3, seed, seed * 2);
    const pal = palette[Math.floor(cs[id] * palette.length)];
    const k = 0.85 + (cs[id] - 0.5) * 0.25 + (n - 0.5) * rough;
    if (edge < gap) {
      const g = 0.32 + n * 0.1;
      setPx(im, x, y, g * 255 * 0.95, g * 255 * 0.9, g * 255 * 0.8, 0.05);
    } else {
      const dome = clamp((edge - gap) / 0.35, 0, 1);
      const sh = 0.82 + dome * 0.18;
      setPx(im, x, y, pal[0] * k * sh * 255, pal[1] * k * sh * 255, pal[2] * k * sh * 255, 0.3 + dome * 0.6 + n * 0.1);
    }
  }
  return finish(im);
}

export const rubble = () =>
  worleyStones(31, 7, [[0.62, 0.58, 0.52], [0.55, 0.53, 0.5], [0.68, 0.63, 0.55], [0.5, 0.47, 0.43]], 0.07, 0.3);

export const cobble = () =>
  worleyStones(41, 12, [[0.5, 0.48, 0.45], [0.56, 0.53, 0.48], [0.44, 0.43, 0.42], [0.6, 0.55, 0.47]], 0.1, 0.25);

/** 大判の敷石（広場・岸壁） */
export function flagstone(): TexPair {
  const im = img();
  const rng = new RNG(51);
  const rows = 5;
  const bh = N / rows;
  const rc: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const cuts = [0];
    let acc = 0;
    while (acc < 0.999) {
      const w = rng.range(0.16, 0.3);
      acc = Math.min(1, acc + w);
      if (1 - acc < 0.1) acc = 1;
      cuts.push(acc);
    }
    rc.push(cuts);
  }
  for (let y = 0; y < N; y++) {
    const row = Math.floor(y / bh);
    const fy = (y % bh) / bh;
    const cuts = rc[row];
    for (let x = 0; x < N; x++) {
      const u = x / N;
      let ci = 0;
      while (ci < cuts.length - 2 && u > cuts[ci + 1]) ci++;
      const fx0 = (u - cuts[ci]) * N, fx1 = (cuts[ci + 1] - u) * N;
      const e = Math.min(fy * bh, (1 - fy) * bh, fx0, fx1);
      const n = nz(x, y, 2, 7, 3);
      const n2 = nz(x, y, 8, 3, 7);
      if (e < 2.2) setPx(im, x, y, 70, 66, 60, 0.05);
      else {
        const k = 0.66 + ((row * 7 + ci * 13) % 9) * 0.015 + (n - 0.5) * 0.12 + (n2 - 0.5) * 0.06;
        setPx(im, x, y, k * 255, k * 0.96 * 255, k * 0.9 * 255, 0.5 + n2 * 0.3);
      }
    }
  }
  return finish(im);
}

/** テラコッタの丸瓦（2m タイル）。u 方向に溝、v 方向に段 */
export function roofTile(): TexPair {
  const im = img();
  const rng = new RNG(61);
  const cols = 10, rows = 6;
  const tw = N / cols, th = N / rows;
  const shade: number[] = [];
  for (let i = 0; i < cols * rows; i++) shade.push(rng.range(-0.1, 0.1));
  for (let y = 0; y < N; y++) {
    const row = Math.floor(y / th);
    const fy = (y % th) / th;
    for (let x = 0; x < N; x++) {
      const off = (row % 2) * tw * 0.5;
      const xx = (x + off) % N;
      const c = Math.floor(xx / tw);
      const fx = (xx % tw) / tw;
      const barrel = Math.sin(fx * Math.PI); // 丸瓦の丸み
      const lap = fy < 0.12 ? fy / 0.12 : 1; // 重なり部分の影
      const n = nz(x, y, 2, 22, 11);
      const moss = clamp((nz(x, y, 1, 330, 140) - 0.66) * 4, 0, 1);
      const k = (0.55 + barrel * 0.45) * (0.55 + lap * 0.45) * (0.92 + shade[(row * cols + c) % shade.length] + (n - 0.5) * 0.2);
      let r = 0.72 * k, g = 0.36 * k, b = 0.22 * k;
      r = r * (1 - moss) + 0.32 * k * moss; g = g * (1 - moss) + 0.33 * k * moss; b = b * (1 - moss) + 0.2 * k * moss;
      setPx(im, x, y, r * 255, g * 255, b * 255, barrel * 0.8 * lap + 0.1);
    }
  }
  return finish(im);
}

/** スレート（2m タイル） */
export function slate(): TexPair {
  const im = img();
  const rng = new RNG(71);
  const cols = 8, rows = 10;
  const tw = N / cols, th = N / rows;
  const shade: number[] = [];
  for (let i = 0; i < cols * rows; i++) shade.push(rng.range(-0.08, 0.08));
  for (let y = 0; y < N; y++) {
    const row = Math.floor(y / th);
    const fy = (y % th) / th;
    for (let x = 0; x < N; x++) {
      const off = (row % 2) * tw * 0.5;
      const xx = (x + off) % N;
      const c = Math.floor(xx / tw);
      const fx = (xx % tw) / tw;
      const n = nz(x, y, 3, 55, 5);
      const gap = fx < 0.03 || fy < 0.06;
      const k = gap ? 0.45 : (0.85 + shade[(row * cols + c) % shade.length] + (n - 0.5) * 0.12) * (0.8 + fy * 0.2);
      setPx(im, x, y, 0.36 * k * 255, 0.39 * k * 255, 0.44 * k * 255, gap ? 0.1 : 0.4 + fy * 0.5);
    }
  }
  return finish(im);
}

/** 木の板（2m タイル）。u 方向に板の継ぎ目、木目は v 方向 */
export function planks(dark = false, painted = false): TexPair {
  const im = img();
  const rng = new RNG(dark ? 81 : 82);
  const cols = 10;
  const pw = N / cols;
  const sh: number[] = [];
  const cut: number[] = [];
  for (let i = 0; i < cols; i++) { sh.push(rng.range(-0.1, 0.1)); cut.push(rng.next()); }
  const base = dark ? [0.32, 0.22, 0.15] : painted ? [0.85, 0.85, 0.85] : [0.6, 0.45, 0.3];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const c = Math.floor(x / pw);
    const fx = (x % pw) / pw;
    const grain = nz(x * 6, y * 0.25, 1, c * 50, 0);
    const n = nz(x, y, 4, 17, 77);
    const fyc = ((y / N + cut[c]) % 0.5) / 0.5;
    const seam = fx < 0.04 || fyc < 0.006;
    const knot = nz(x, y, 2, c * 13, 900) > 0.9 ? 0.7 : 1;
    const k = seam ? 0.35 : (0.85 + sh[c] + (grain - 0.5) * 0.35 + (n - 0.5) * 0.1) * knot;
    setPx(im, x, y, base[0] * k * 255, base[1] * k * 255, base[2] * k * 255, seam ? 0.1 : 0.5 + (grain - 0.5) * 0.5);
  }
  return finish(im);
}

/** 木骨造（ハーフティンバー）。3.1m タイル = 1 階分。漆喰の白 + 焦げ茶の梁 */
export function timber(): TexPair {
  const im = img();
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = 1 - y / N; // v=0 が下
    const ub = (u * 3) % 1; // 3 区画
    const bay = Math.floor(u * 3);
    // 柱・梁
    let isBeam = ub < 0.035 || ub > 0.965 || v < 0.07 || v > 0.94 || Math.abs(v - 0.42) < 0.025;
    // 筋交い（斜材）
    if (bay !== 1) {
      const dir = bay === 0 ? 1 : -1;
      const lx = dir > 0 ? ub : 1 - ub;
      if (v < 0.42 && Math.abs(lx - v / 0.42) < 0.06) isBeam = true;
    } else {
      // 中央区画は窓が来るので斜材なし、代わりに X 型を上部に
      if (v > 0.42 && (Math.abs(ub - (v - 0.42) / 0.52) < 0.05 || Math.abs(1 - ub - (v - 0.42) / 0.52) < 0.05) && (ub < 0.2 || ub > 0.8)) isBeam = true;
    }
    const n = nz(x, y, 2, 600, 3);
    const g = nz(x * 4, y * 0.3, 1, 0, 200);
    if (isBeam) {
      const k = 0.8 + (g - 0.5) * 0.4;
      setPx(im, x, y, 0.27 * k * 255, 0.18 * k * 255, 0.12 * k * 255, 0.85);
    } else {
      const k = 0.9 + (n - 0.5) * 0.12;
      setPx(im, x, y, 0.93 * k * 255, 0.9 * k * 255, 0.83 * k * 255, 0.4 + n * 0.1);
    }
  }
  return finish(im);
}

/** 地形用ディテール（グレースケール、頂点カラーに乗算） */
export function terrainDetail(): TexPair {
  const im = img();
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const a = nz(x, y, 1), b = nz(x, y, 4, 9, 9), c = nz(x, y, 16, 3, 1);
    const blade = nz(x * 2, y * 8, 1, 50, 5);
    const k = 0.78 + (a - 0.5) * 0.2 + (b - 0.5) * 0.18 + (c - 0.5) * 0.14 + (blade - 0.5) * 0.08;
    setPx(im, x, y, k * 255, k * 255, k * 255, b * 0.6 + c * 0.4);
  }
  return finish(im);
}

/** 帆布（UV 0..1）*/
export function sailCloth(): TexPair {
  const im = img(256, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const seam = (x % 32) < 2;
    const n = nz(x * 2, y * 2, 1, 70, 20);
    const stain = clamp((nz(x, y, 1, 400, 400) - 0.6) * 2, 0, 0.3);
    const k = (seam ? 0.82 : 0.95) * (0.94 + (n - 0.5) * 0.1) - stain * 0.3;
    setPx(im, x, y, k * 245, k * 236, k * 214, seam ? 0.3 : 0.6);
  }
  return finish(im, true, true);
}

/** 窓（UV 0..1）。lit=true で夜の灯り版 */
export function windowTex(lit: boolean): THREE.Texture {
  const W = 128, H = 192;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  // 枠
  g.fillStyle = lit ? '#1a120a' : '#e8e2d6';
  g.fillRect(0, 0, W, H);
  const cols = 3, rows = 4;
  const m = 6, bar = 5;
  const pw = (W - m * 2 - bar * (cols - 1)) / cols;
  const ph = (H - m * 2 - bar * (rows - 1)) / rows;
  const rng = new RNG(lit ? 5 : 6);
  for (let r = 0; r < rows; r++) for (let cc = 0; cc < cols; cc++) {
    const x = m + cc * (pw + bar), y = m + r * (ph + bar);
    const grd = g.createLinearGradient(x, y, x + pw, y + ph);
    if (lit) {
      const k = rng.range(0.75, 1);
      grd.addColorStop(0, `rgba(${255 * k},${190 * k},${100 * k},1)`);
      grd.addColorStop(1, `rgba(${230 * k},${140 * k},${60 * k},1)`);
    } else {
      grd.addColorStop(0, '#5d7484');
      grd.addColorStop(0.5, '#22303b');
      grd.addColorStop(1, '#3a4a55');
    }
    g.fillStyle = grd;
    g.fillRect(x, y, pw, ph);
  }
  if (!lit) {
    // カーテンの影
    g.fillStyle = 'rgba(200,190,170,0.25)';
    g.fillRect(m, m, pw * 0.6, H - m * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** パネル扉（UV 0..1）*/
export function doorTex(): THREE.Texture {
  const W = 128, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#b8b8b8';
  g.fillRect(0, 0, W, H);
  // 木目
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(0,0,0,${Math.random() * 0.05})`;
    g.fillRect(Math.random() * W, Math.random() * H, 1, 20 + Math.random() * 40);
  }
  g.fillStyle = 'rgba(0,0,0,0.5)';
  g.fillRect(W / 2 - 1, 0, 2, H);
  const panel = (x: number, y: number, w: number, h: number) => {
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(255,255,255,0.15)';
    g.fillRect(x + 4, y + 4, w - 8, h - 8);
    g.fillStyle = '#a8a8a8';
    g.fillRect(x + 7, y + 7, w - 14, h - 14);
  };
  for (const side of [0, 1]) {
    const x = 10 + side * (W / 2);
    panel(x, 14, W / 2 - 20, 60);
    panel(x, 86, W / 2 - 20, 90);
    panel(x, 188, W / 2 - 20, 54);
  }
  // 取っ手
  g.fillStyle = '#2a2016';
  g.beginPath(); g.arc(W / 2 - 10, 140, 5, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** よろい戸（UV 0..1）*/
export function shutterTex(): THREE.Texture {
  const W = 64, H = 160;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d0d0d0';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#7a7a7a';
  g.fillRect(0, 0, W, 6); g.fillRect(0, H - 6, W, 6); g.fillRect(0, 0, 6, H); g.fillRect(W - 6, 0, 6, H);
  g.fillRect(0, H / 2 - 3, W, 6);
  for (let y = 10; y < H - 8; y += 7) {
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(6, y, W - 12, 2);
    g.fillStyle = 'rgba(255,255,255,0.3)';
    g.fillRect(6, y + 2, W - 12, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 縞の日よけ（白とグレーの縞 → 頂点カラーで色付け） */
export function awningTex(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 16;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 8; i++) {
    g.fillStyle = i % 2 ? '#f4efe4' : '#9a9a9a';
    g.fillRect(i * 16, 0, 16, 16);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** 時計の文字盤 */
export function clockTex(): THREE.Texture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1d2a3a';
  g.fillRect(0, 0, S, S);
  g.fillStyle = '#efe6cf';
  g.beginPath(); g.arc(S / 2, S / 2, S * 0.47, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#c8a040'; g.lineWidth = 8;
  g.beginPath(); g.arc(S / 2, S / 2, S * 0.45, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#222';
  g.font = 'bold 26px serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const roman = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    g.fillText(roman[i], S / 2 + Math.cos(a) * S * 0.36, S / 2 + Math.sin(a) * S * 0.36);
  }
  g.strokeStyle = '#111'; g.lineCap = 'round';
  g.lineWidth = 7; g.beginPath(); g.moveTo(S / 2, S / 2); g.lineTo(S / 2 + 40, S / 2 - 30); g.stroke();
  g.lineWidth = 4; g.beginPath(); g.moveTo(S / 2, S / 2); g.lineTo(S / 2 - 10, S / 2 - 85); g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 架空の王国旗：青地に白十字、中央に金の太陽（※実在の国旗ではない） */
export function flagTex(kind: 'kingdom' | 'merchant' | 'town'): THREE.Texture {
  const W = 256, H = 160;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  if (kind === 'kingdom') {
    g.fillStyle = '#1f3f7a'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#f1ecdf'; g.fillRect(0, H / 2 - 12, W, 24); g.fillRect(W * 0.36 - 12, 0, 24, H);
    g.fillStyle = '#e0b030';
    g.beginPath(); g.arc(W * 0.36, H / 2, 26, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.beginPath();
      g.moveTo(W * 0.36 + Math.cos(a - 0.12) * 26, H / 2 + Math.sin(a - 0.12) * 26);
      g.lineTo(W * 0.36 + Math.cos(a) * 40, H / 2 + Math.sin(a) * 40);
      g.lineTo(W * 0.36 + Math.cos(a + 0.12) * 26, H / 2 + Math.sin(a + 0.12) * 26);
      g.fill();
    }
  } else if (kind === 'merchant') {
    const cols = ['#a8322a', '#f0e8d8', '#a8322a', '#f0e8d8', '#a8322a'];
    cols.forEach((cl, i) => { g.fillStyle = cl; g.fillRect(0, (i * H) / 5, W, H / 5 + 1); });
  } else {
    g.fillStyle = '#2d6a4a'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#f2d37a';
    g.beginPath(); g.moveTo(0, 0); g.lineTo(W, H); g.lineTo(W, H - 30); g.lineTo(30, 0); g.fill();
    g.beginPath(); g.arc(W * 0.7, H * 0.32, 22, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** バラ窓（ステンドグラス）*/
export function roseWindowTex(): THREE.Texture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#2a2420'; g.fillRect(0, 0, S, S);
  const cx = S / 2, cy = S / 2;
  const colors = ['#2b4c9a', '#a8262c', '#d8a530', '#2f7a50', '#6a2f8a'];
  for (let ring = 3; ring >= 0; ring--) {
    const r = (ring + 1) * 28;
    const seg = 8 + ring * 4;
    for (let i = 0; i < seg; i++) {
      g.fillStyle = colors[(i + ring) % colors.length];
      g.beginPath();
      g.moveTo(cx, cy);
      g.arc(cx, cy, r, (i / seg) * Math.PI * 2, ((i + 0.85) / seg) * Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = '#2a2420'; g.lineWidth = 5;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 緑青の銅（ドーム屋根）*/
export function copper(): TexPair {
  const im = img(256, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const n = nz(x * 2, y * 2, 1, 444, 3);
    const n2 = nz(x * 2, y * 2, 4, 4, 444);
    const seam = (x % 32) < 2;
    const k = (0.85 + (n - 0.5) * 0.3) * (seam ? 0.8 : 1);
    const brown = clamp((n2 - 0.7) * 3, 0, 1);
    const r = 0.36 * (1 - brown) + 0.45 * brown, gg = 0.62 * (1 - brown) + 0.32 * brown, b = 0.52 * (1 - brown) + 0.2 * brown;
    setPx(im, x, y, r * k * 255, gg * k * 255, b * k * 255, seam ? 0.8 : 0.4);
  }
  return finish(im);
}
