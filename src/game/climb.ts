import * as THREE from 'three';
import type { CollisionWorld } from './collision';
import type { Mover } from './player';
import { PHYS } from './player';
import { terrainHeight } from '../world/terrain';

/**
 * 壁登り（マグマ滑り中だけ有効）。
 *
 * - 壁の検出：体のまわり 16 方向に点を置き、当たり判定の中に入った方向を平均して「壁の向き（法線）」を求める。
 *   箱・円柱・多角形・屋根・地形の崖のどれでも同じ方法で扱える
 * - 貼り付く：壁へ向かって進むと貼り付く（腰の高さに壁がある時だけ。低い木箱などには貼り付かない）
 * - 壁の上：W/S で上下、A/D で横。重力なし。壁から少し離れても吸い寄せて、曲面（塔・木）にも沿う
 * - 登り切り：手の高さに壁がなくなる／頭が軒やバルコニーに当たったら、上の面（屋根・屋上・縁・床）を探して乗り移る
 * - 離れる：ジャンプで壁を蹴って離れる。足が地面に着いたら普通の歩きに戻る
 */

const DIRS: THREE.Vector3[] = [];
for (let i = 0; i < 16; i++) {
  const a = (i / 16) * Math.PI * 2;
  DIRS.push(new THREE.Vector3(Math.sin(a), 0, Math.cos(a)));
}

export interface ClimbInput {
  up: number; // +1 上 / -1 下
  side: number; // +1 右 / -1 左（壁に向かって）
  jump: boolean;
  fast: boolean;
}

interface Mantle { t: number; from: THREE.Vector3; mid: THREE.Vector3; to: THREE.Vector3; dur: number; reattach?: THREE.Vector3 }

export class WallClimber {
  /** 壁に貼り付いている間だけ、壁の法線（壁から外向き・水平） */
  n: THREE.Vector3 | null = null;
  mantle: Mantle | null = null;
  /** 壁を離れてから再び貼り付けるまでの待ち時間 */
  cooldown = 0;
  /** 登った距離（手足の動きの位相に使う） */
  climbed = 0;
  /** 直前のフレームで上下左右に動いていたか */
  moving = false;
  /** 点検用：直前に通った分岐 */
  dbg = '';
  onHandPrint?: (p: THREE.Vector3, n: THREE.Vector3, side: number) => void;
  private printAcc = 0;
  /** 上にも乗り移れず止まっている時間 */
  private stuckT = 0;
  private printSide = 1;

  constructor(private col: CollisionWorld) {}

  get active() { return this.n !== null || this.mantle !== null; }

  /** 高さ y で、中心から reach の距離に壁があれば外向きの法線を返す */
  findWall(x: number, z: number, y: number, reach: number): THREE.Vector3 | null {
    const sum = new THREE.Vector3();
    let n = 0;
    for (const d of DIRS) {
      if (this.col.solidAt(x + d.x * reach, y, z + d.z * reach)) { sum.add(d); n++; }
    }
    if (n === 0 || n > 13) return null; // 何もない／四方を囲まれている
    if (sum.lengthSq() < 1e-4) return null;
    return sum.normalize().multiplyScalar(-1);
  }

  /** 壁へ向かって進んでいたら貼り付く */
  tryAttach(m: Mover, wish: THREE.Vector3): boolean {
    if (this.cooldown > 0 || m.swimming || wish.lengthSq() < 0.01) return false;
    const p = m.pos;
    const n = this.findWall(p.x, p.z, p.y + 0.9, PHYS.radius + 0.25);
    if (!n) {
      // 腰より低い障害物（木箱・浮いた石段・低い塀）：よじ登らずにそのまま乗り越える
      const low = this.findWall(p.x, p.z, p.y + 0.62, PHYS.radius + 0.18);
      if (low && wish.dot(low) < -0.55 && m.grounded && this.tryMantle(m, low)) return true;
      return false;
    }
    if (wish.dot(n) > -0.55) return false; // 壁の方へ押し込んでいない
    this.n = n;
    m.vel.set(0, 0, 0);
    m.grounded = false;
    this.printAcc = 0;
    return true;
  }

  /** 壁から離れる。kick = true なら壁を蹴ってジャンプ */
  detach(m: Mover, kick: boolean) {
    if (!this.n) return;
    if (kick) {
      m.vel.copy(this.n).multiplyScalar(5.5);
      m.vel.y = 5.6;
      this.cooldown = 0.45;
    } else {
      m.vel.set(0, 0, 0);
      this.cooldown = 0.25;
    }
    m.grounded = false;
    this.n = null;
  }

  /** 壁の上での 1 フレーム。戻り値：'wall' 壁にいる / 'mantle' 乗り移り開始 / 'off' 離れた */
  updateWall(m: Mover, input: ClimbInput, dt: number): 'wall' | 'mantle' | 'off' {
    const n = this.n!;
    const p = m.pos;
    const R = PHYS.radius, H = PHYS.height;
    if (input.jump) { this.detach(m, true); return 'off'; }

    const speed = input.fast ? 6.5 : 4.0;
    const vy = input.up * speed;
    const vx = input.side * speed * 0.8;
    const right = new THREE.Vector3(n.z, 0, -n.x);
    const target = p.clone().addScaledVector(right, vx * dt);
    target.y += vy * dt;
    this.moving = Math.abs(vy) + Math.abs(vx) > 0.01;

    // 頭上（軒・バルコニー・アーチ）：それ以上は上がれない。乗り移れるか試す
    if (vy > 0) {
      const ceil = this.col.ceilingAt(p.x, p.z, p.y + H - 0.05);
      if (target.y + H > ceil) {
        this.dbg = 'ceil ' + ceil.toFixed(2);
        target.y = Math.max(p.y, ceil - H);
        if (this.tryMantle(m, n)) return 'mantle';
        if (this.tryOverhang(m, n, ceil)) return 'mantle';
      }
    }

    // 移動先でも壁を探す。少し離れていたら吸い寄せる（塔や木の幹のような曲面にも沿う）
    let n2 = this.findWall(target.x, target.z, target.y + 0.9, R + 0.18);
    if (!n2) {
      // 段になって細くなる塔（灯台・風車）や奥まった壁にも届くよう、少し遠くまで探す
      const n3 = this.findWall(target.x, target.z, target.y + 0.9, R + 0.9);
      if (n3) {
        const pulled = target.clone().addScaledVector(n3, -0.3);
        if (terrainHeight(pulled.x, pulled.z) < pulled.y + 0.3) target.copy(pulled);
        n2 = n3;
      }
    }
    if (!n2) {
      // 腰の高さに壁がない：壁の上端を越えた（登り切り）か、横に壁が終わった
      if (vy >= 0 && this.tryMantle(m, n)) return 'mantle';
      this.detach(m, false);
      return 'off';
    }
    // 手の高さに壁がない＝上端に近い：乗り移る。できなければその高さで止まる
    // （少し奥まった壁＝マンサード屋根の急な下段・段のある外壁は、そのまま登り続ける）
    if (vy > 0 && !this.findWall(target.x, target.z, target.y + 1.55, R + 0.22) && !this.findWall(target.x, target.z, target.y + 1.55, R + 0.75)) {
      this.dbg = 'nohands';
      p.copy(target);
      if (this.tryMantle(m, n2)) return 'mantle';
      target.y = p.y - vy * dt;
      // 登れも乗り移れもしない状態が続いたら、手を離して降りる
      this.stuckT += dt;
      if (this.stuckT > 0.6) { this.stuckT = 0; this.detach(m, false); this.cooldown = 0.6; return 'off'; }
    } else {
      this.stuckT = 0;
    }

    n.lerp(n2, Math.min(1, dt * 12)).setY(0).normalize();
    const moved = target.distanceTo(p);
    p.copy(target);
    const before = p.clone();
    this.col.resolve(p, R, H, 0.05);
    if (before.distanceTo(p) > 0.01) this.dbg = 'pushed ' + p.clone().sub(before).toArray().map((v) => v.toFixed(2)).join(',');
    // 足が床・地面に着いたら壁から降りる
    const g = this.col.groundAt(p.x, p.z, p.y + 0.05, 0);
    if (p.y <= g) {
      p.y = g;
      if (vy < 0) {
        this.n = null;
        this.cooldown = 0.35;
        m.grounded = true;
        m.vel.set(0, 0, 0);
        return 'off';
      }
    }
    this.climbed += moved;
    // 手の跡（溶けた手形）
    this.printAcc += moved;
    if (this.printAcc > 0.55) {
      this.printAcc = 0;
      this.printSide = -this.printSide;
      const hp = p.clone().addScaledVector(n, -R).addScaledVector(right, this.printSide * 0.2);
      hp.y += 1.75;
      this.onHandPrint?.(hp, n.clone(), this.printSide);
    }
    return 'wall';
  }

  /**
   * 上の面へ乗り移れるか調べ、できるなら乗り移りを始める。
   * 候補：壁の向こう（屋根・屋上・塀の上）→ さらに奥 → 真上（バルコニーの床など）→ 少し手前
   */
  tryMantle(m: Mover, n: THREE.Vector3): boolean {
    const p = m.pos;
    const R = PHYS.radius, H = PHYS.height;
    // 候補：壁の向こう（屋根・屋上・塀の上）→ さらに奥 → 真上・手前（バルコニー・店の日よけ）
    const cands = [
      p.clone().addScaledVector(n, -(R + 0.55)),
      p.clone().addScaledVector(n, -(R + 0.95)),
      p.clone(),
      p.clone().addScaledVector(n, 0.25),
      p.clone().addScaledVector(n, 0.6),
      p.clone().addScaledVector(n, 1.0),
    ];
    for (const L of cands) {
      const top = this.col.groundAt(L.x, L.z, p.y + H + 1.2, 0);
      if (top <= p.y + 0.2 || top > p.y + H + 1.2) continue;
      // 立つ場所に体が入るか
      if (this.col.overlaps(L.x, L.z, R - 0.04, top + 0.47, top + H - 0.05)) continue;
      if (this.col.solidAt(L.x, top + 1.2, L.z)) continue;
      const rise = top - p.y;
      this.mantle = {
        t: 0,
        dur: 0.28 + rise * 0.07,
        from: p.clone(),
        mid: new THREE.Vector3(p.x, top + 0.08, p.z),
        to: new THREE.Vector3(L.x, top, L.z),
      };
      this.n = null;
      m.vel.set(0, 0, 0);
      return true;
    }
    return false;
  }

  /**
   * 頭上に出っ張り（木骨造のせり出した上階・ドーマー・バルコニー）がある：
   * 少し外へ出てから体を引き上げ、出っ張りの上の壁に貼り付き直す。
   */
  tryOverhang(m: Mover, n: THREE.Vector3, ceil: number): boolean {
    const p = m.pos;
    const R = PHYS.radius, H = PHYS.height;
    const newY = ceil - 0.9 + 0.25; // 腰が出っ張りの上に出る高さ
    for (const s of [0.15, 0.3, 0.45, 0.6, 0.8, 1.0]) {
      const q = p.clone().addScaledVector(n, s);
      if (this.col.overlaps(q.x, q.z, R - 0.02, p.y + 0.05, p.y + H)) continue; // 外へ出られるか
      if (this.col.overlaps(q.x, q.z, R - 0.02, newY + 0.05, newY + H)) continue; // 上がった先に体が入るか
      const wall = this.findWall(q.x, q.z, newY + 0.9, R + 0.3);
      if (!wall) continue;
      this.mantle = {
        t: 0,
        dur: 0.3 + (newY - p.y) * 0.06,
        from: p.clone(),
        mid: new THREE.Vector3(q.x, p.y, q.z),
        to: new THREE.Vector3(q.x, newY, q.z),
        reattach: wall,
      };
      this.n = null;
      m.vel.set(0, 0, 0);
      return true;
    }
    return false;
  }

  /** 乗り移りの最中：まず体を引き上げ、次に前へ移る。終わったら true */
  updateMantle(m: Mover, dt: number): boolean {
    const mt = this.mantle!;
    mt.t += dt / mt.dur;
    const t = Math.min(1, mt.t);
    if (t < 0.6) {
      const k = t / 0.6;
      m.pos.lerpVectors(mt.from, mt.mid, 1 - (1 - k) * (1 - k));
    } else {
      const k = (t - 0.6) / 0.4;
      m.pos.lerpVectors(mt.mid, mt.to, k * k * (3 - 2 * k));
    }
    if (t >= 1) {
      m.pos.copy(mt.to);
      m.vel.set(0, 0, 0);
      this.mantle = null;
      if (mt.reattach) {
        // 出っ張りを越えた：上の壁にそのまま貼り付く
        this.n = mt.reattach;
        m.grounded = false;
      } else {
        m.grounded = true;
        this.cooldown = 0.3;
      }
      return true;
    }
    return false;
  }

  /** 乗り移りの進み具合 0..1（姿勢に使う） */
  get mantleT() { return this.mantle ? Math.min(1, this.mantle.t) : 0; }

  tick(dt: number) {
    this.cooldown = Math.max(0, this.cooldown - dt);
  }
}
