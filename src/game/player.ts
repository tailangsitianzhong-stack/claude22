import * as THREE from 'three';
import type { CollisionWorld } from './collision';
import { Character, type Pose } from './character';
import { WallClimber } from './climb';
import { terrainHeight } from '../world/terrain';

/**
 * キャラ操作（三人称）。
 * WASD: 移動（カメラ基準） / Shift: ダッシュ / Space: ジャンプ / マウス: 視点 / ホイール: 距離
 * 地形・建物・岸壁・階段の段差・坂道に沿って動き、深い水に入ると泳ぐ。
 */

export interface Mover {
  pos: THREE.Vector3; // 足元
  vel: THREE.Vector3;
  heading: number;
  grounded: boolean;
  swimming: boolean;
  /** 地面を離れてからの時間（崖から一歩出た直後でもジャンプできる猶予） */
  airTime?: number;
}

export const PHYS = {
  radius: 0.27,
  height: 1.8,
  step: 0.45,
  gravity: 19,
  jump: 5.6,
  walk: 2.1,
  run: 6.2,
  swim: 2.0,
  /** 泳いでいるときの足元の高さ（水面 0 に対して） */
  swimFeet: -0.95,
  /** 崖から出た後でもジャンプを受け付ける時間 */
  coyote: 0.12,
};

/**
 * 共通の移動処理（プレイヤーと町の人で使い回す）。
 * 戻り値：このフレームで踏み切ったら true
 */
export function stepMover(m: Mover, wish: THREE.Vector3, speed: number, jump: boolean, dt: number, col: CollisionWorld): boolean {
  const p = m.pos;
  const R = PHYS.radius, H = PHYS.height;
  // 地上は素早く、空中は少しだけ方向を変えられる
  const accel = m.grounded || m.swimming ? (wish.lengthSq() > 0 ? 12 : 16) : 2.5;
  const target = wish.clone().multiplyScalar(speed);
  m.vel.x += (target.x - m.vel.x) * Math.min(1, accel * dt);
  m.vel.z += (target.z - m.vel.z) * Math.min(1, accel * dt);

  // 泳いでいるときは岸の階段・浜へ上がれるよう段差の許容を大きくする
  const stepNow = m.grounded ? PHYS.step : m.swimming ? 0.95 : 0.2;
  const dist = Math.hypot(m.vel.x, m.vel.z) * dt;
  const n = Math.max(1, Math.ceil(dist / 0.15));
  // 地形の急な段差（岸壁・崖）は壁として扱う。軸ごとに試して壁沿いに滑らせる
  const tooHigh = (x: number, z: number) => terrainHeight(x, z) > p.y + stepNow;
  for (let i = 0; i < n; i++) {
    const ox = p.x, oz = p.z;
    p.x += (m.vel.x * dt) / n;
    if (tooHigh(p.x, p.z)) { p.x = ox; m.vel.x = 0; }
    p.z += (m.vel.z * dt) / n;
    if (tooHigh(p.x, p.z)) { p.z = oz; m.vel.z = 0; }
    const bx = p.x, bz = p.z;
    if (col.resolve(p, R, H, stepNow)) {
      // 押し戻された分だけ壁に向かう速度を消す（壁沿いに滑る）
      const nx = p.x - bx, nz = p.z - bz;
      const l = Math.hypot(nx, nz);
      if (l > 1e-5) {
        const dot = (m.vel.x * nx + m.vel.z * nz) / l;
        if (dot < 0) { m.vel.x -= (dot * nx) / l; m.vel.z -= (dot * nz) / l; }
      }
    }
  }

  const ground = col.groundAt(p.x, p.z, p.y, stepNow);
  const deep = ground < PHYS.swimFeet - 0.15;
  if (deep && p.y <= PHYS.swimFeet + 0.05) {
    m.swimming = true;
    m.grounded = false;
    m.vel.y = 0;
    m.airTime = 0;
    p.y += (PHYS.swimFeet - p.y) * Math.min(1, dt * 6);
    return false;
  }
  m.swimming = false;
  let jumped = false;
  const canJump = m.grounded || (m.airTime ?? 0) < PHYS.coyote && m.vel.y <= 0;
  if (jump && canJump) {
    m.vel.y = PHYS.jump;
    m.grounded = false;
    m.airTime = PHYS.coyote; // 二段ジャンプ防止
    jumped = true;
  }
  m.vel.y -= PHYS.gravity * dt;
  // 頭上の天井（バルコニー・軒・アーチ）に頭をぶつけたら止まる
  if (m.vel.y > 0) {
    const ceil = col.ceilingAt(p.x, p.z, p.y + H - 0.05);
    if (p.y + H + m.vel.y * dt > ceil) {
      p.y = Math.max(p.y, ceil - H);
      m.vel.y = 0;
    }
  }
  p.y += m.vel.y * dt;
  if (p.y <= ground) {
    p.y = ground;
    m.vel.y = 0;
    m.grounded = true;
  } else if (m.grounded && m.vel.y <= 0 && p.y - ground < 0.5) {
    // 下り坂・下り階段では地面に吸い付く
    p.y = ground;
    m.vel.y = 0;
  } else {
    m.grounded = false;
  }
  m.airTime = m.grounded ? 0 : (m.airTime ?? 0) + dt;
  // 水に落ちたら泳ぎへ
  if (deep && p.y < PHYS.swimFeet) p.y = PHYS.swimFeet;
  return jumped;
}

export class PlayerController {
  char: Character;
  m: Mover;
  active = false;
  yaw = Math.PI;
  pitch = -0.18;
  dist = 4.2;
  private camDist = 4.2;
  private keys = new Set<string>();
  /** ジャンプ入力を少しだけ覚えておく（着地直前に押しても跳べる） */
  private jumpBuffer = 0;
  /** R キーで「走る」を既定にする */
  autoRun = false;
  private lastHeading = Math.PI;
  /** スキル発動中：移動を止め、狙う方向を向く */
  castLock = 0;
  castHeading = 0;
  /** 画面の揺れ */
  private shakeAmp = 0;
  private shakeT = 0;
  onRunToggle?: (v: boolean) => void;
  /** スマホのスティック入力（x: 右 +1 / y: 前 +1、不感帯処理済み） */
  touchMove = { x: 0, y: 0 };
  /** 移動速度の倍率（マグマ滑りで 2 倍） */
  speedMul = 1;
  /** 壁に貼り付けるか（マグマ滑り中だけ true） */
  climbEnabled = false;
  climber: WallClimber;
  private climbPose = false;

  constructor(private camera: THREE.PerspectiveCamera, private dom: HTMLElement, private col: CollisionWorld, spawn: THREE.Vector3) {
    this.char = new Character();
    this.climber = new WallClimber(col);
    this.m = { pos: spawn.clone(), vel: new THREE.Vector3(), heading: Math.PI, grounded: false, swimming: false };
    this.m.pos.y = col.groundAt(spawn.x, spawn.z, terrainHeight(spawn.x, spawn.z) + 0.3);
    this.char.root.position.copy(this.m.pos);
    this.char.root.rotation.y = this.m.heading;

    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.code);
      if (e.code === 'Space' && this.active) { this.jumpBuffer = 0.15; e.preventDefault(); }
      if (e.code === 'KeyR' && this.active && !e.repeat) { this.autoRun = !this.autoRun; this.onRunToggle?.(this.autoRun); }
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('mousemove', (e) => {
      if (!this.active) return;
      const locked = document.pointerLockElement === this.dom;
      if (!locked && !(e.buttons & 1)) return;
      this.yaw -= e.movementX * 0.0026;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * 0.0022, -1.2, 0.9);
    });
    dom.addEventListener('wheel', (e) => {
      if (!this.active) return;
      this.dist = THREE.MathUtils.clamp(this.dist * (e.deltaY > 0 ? 1.12 : 0.89), 0.3, 18);
    }, { passive: true });
  }

  /** カメラの向きから操作を始める */
  enter() {
    this.active = true;
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    this.yaw = Math.atan2(-dir.x, -dir.z);
    this.pitch = -0.18;
  }
  exit() {
    this.active = false;
  }

  /** キャラを指定位置へ移す */
  teleport(p: THREE.Vector3) {
    this.m.pos.copy(p);
    // まず地面に立たせ、そこが何かの中（桟橋の下など）なら上面に乗せる
    let g = this.col.groundAt(p.x, p.z, terrainHeight(p.x, p.z) + 0.3);
    if (this.col.solidAt(p.x, g + 1, p.z)) g = this.col.groundAt(p.x, p.z, 999);
    this.m.pos.y = g;
    this.m.vel.set(0, 0, 0);
  }

  /** ジャンプ（スマホのボタン用） */
  jumpPress() {
    if (this.active) this.jumpBuffer = 0.15;
  }

  /** 視点を回す（スマホのドラッグ用。dx/dy はラジアン） */
  look(dx: number, dy: number) {
    if (!this.active) return;
    this.yaw -= dx;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy, -1.2, 0.9);
  }

  /** 狙う方向（カメラの向き。上下は少し抑える） */
  aimDir(): THREE.Vector3 {
    const y = THREE.MathUtils.clamp(Math.sin(this.pitch) + 0.18, -0.35, 0.55);
    const h = Math.sqrt(1 - y * y);
    return new THREE.Vector3(-Math.sin(this.yaw) * h, y, -Math.cos(this.yaw) * h);
  }

  shake(amount: number) {
    this.shakeAmp = Math.min(1.2, Math.max(this.shakeAmp, amount));
  }

  update(dt: number) {
    const m = this.m;
    const wish = new THREE.Vector3();
    this.castLock = Math.max(0, this.castLock - dt);
    this.climber.tick(dt);
    if (this.updateClimb(dt)) return;
    if (this.active && this.castLock <= 0) {
      const k = this.keys;
      const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      if (k.has('KeyW') || k.has('ArrowUp')) wish.add(fwd);
      if (k.has('KeyS') || k.has('ArrowDown')) wish.sub(fwd);
      if (k.has('KeyD') || k.has('ArrowRight')) wish.add(right);
      if (k.has('KeyA') || k.has('ArrowLeft')) wish.sub(right);
      const t = this.touchMove;
      if (t.x !== 0 || t.y !== 0) wish.addScaledVector(fwd, t.y).addScaledVector(right, t.x);
      if (wish.lengthSq() > 0) wish.normalize();
    }
    // 既定は歩き。Shift を押している間（または R で切り替えた状態）は走る。スティックは大きく倒すと走る
    const shift = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const tmag = Math.hypot(this.touchMove.x, this.touchMove.y);
    const running = tmag > 0 ? tmag > 0.7 : this.autoRun !== shift;
    const speed = m.swimming ? PHYS.swim : (running ? PHYS.run : PHYS.walk) * this.speedMul;
    if (stepMover(m, wish, speed, this.jumpBuffer > 0, dt, this.col)) this.jumpBuffer = 0;
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    // マグマ滑り中：壁へ向かって進むと貼り付く
    if (this.climbEnabled && this.active && this.castLock <= 0 && this.climber.tryAttach(m, wish)) {
      this.jumpBuffer = 0;
    }

    // 進行方向へ体を向ける（走っているときほど素早く）。スキル中は狙う方向へ
    const hv = Math.hypot(m.vel.x, m.vel.z);
    if (this.castLock > 0) {
      let d = this.castHeading - m.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      m.heading += d * Math.min(1, dt * 18);
    } else if (hv > 0.3 && wish.lengthSq() > 0) {
      const target = Math.atan2(wish.x, wish.z);
      let d = target - m.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      m.heading += d * Math.min(1, dt * (m.grounded ? 10 : 4));
    }
    let turn = m.heading - this.lastHeading;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn)) / Math.max(dt, 1e-4);
    this.lastHeading = m.heading;
    this.char.root.position.copy(m.pos);
    this.char.root.rotation.y = m.heading;
    this.char.animate(dt, { speed: hv, vy: m.vel.y, grounded: m.grounded, swimming: m.swimming, turnRate: turn });

    if (this.active) this.updateCamera(dt);
  }

  /** 壁登り・乗り移りの最中なら処理して true を返す */
  private updateClimb(dt: number): boolean {
    const m = this.m;
    const cl = this.climber;
    if (cl.n && !this.climbEnabled) cl.detach(m, false);
    if (!cl.active) {
      if (this.climbPose) { this.char.action = null; this.climbPose = false; }
      return false;
    }
    const k = this.keys;
    if (cl.mantle) {
      cl.updateMantle(m, dt);
      this.setClimbPose(true);
    } else {
      const res = cl.updateWall(m, {
        up: this.active ? Math.max(-1, Math.min(1, (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) + (Math.abs(this.touchMove.y) > 0.3 ? Math.sign(this.touchMove.y) : 0))) : 0,
        side: this.active ? Math.max(-1, Math.min(1, (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + (Math.abs(this.touchMove.x) > 0.3 ? Math.sign(this.touchMove.x) : 0))) : 0,
        jump: this.jumpBuffer > 0,
        fast: k.has('ShiftLeft') || k.has('ShiftRight') || Math.hypot(this.touchMove.x, this.touchMove.y) > 0.9,
      }, dt);
      this.jumpBuffer = 0;
      if (res === 'off') {
        if (this.climbPose) { this.char.action = null; this.climbPose = false; }
        return false;
      }
      this.setClimbPose(res === 'mantle');
    }
    // 壁の方を向く（乗り移り中はそのまま）
    if (cl.n) m.heading = Math.atan2(-cl.n.x, -cl.n.z);
    this.lastHeading = m.heading;
    this.char.root.position.copy(m.pos);
    this.char.root.rotation.y = m.heading;
    this.char.animate(dt, { speed: 0, vy: 0, grounded: false, swimming: false });
    if (this.active) this.updateCamera(dt);
    return true;
  }

  /** 壁登りの姿勢（両手を上げて交互に伸ばし、膝を壁に当てる）と、乗り移りの姿勢 */
  private setClimbPose(mantling: boolean) {
    const cl = this.climber;
    let pose: Partial<Pose>;
    if (mantling) {
      const t = cl.mantleT;
      // 前半：腕で体を押し上げる。後半：片膝を上げて乗る
      const a = Math.min(1, t / 0.6);
      pose = {
        shL: 2.2 - 1.8 * a, shR: 2.2 - 1.8 * a, shLo: 0.3, shRo: 0.3, elL: 1.0 - 0.8 * a, elR: 1.0 - 0.8 * a,
        thL: 1.3 * a, knL: 1.8 * a, anL: 0.3, thR: 0.2, knR: 0.6, anR: 0.2,
        chestP: 0.35 * a + 0.1, headP: -0.2,
      };
    } else {
      const c = cl.climbed * 2.4;
      const s = Math.sin(c);
      pose = {
        shL: 2.55 + 0.45 * s, shR: 2.55 - 0.45 * s, shLo: 0.32, shRo: 0.32,
        elL: 0.75 - 0.45 * s, elR: 0.75 + 0.45 * s,
        thL: 0.75 - 0.5 * s, knL: 1.35 - 0.45 * s, anL: 0.25,
        thR: 0.75 + 0.5 * s, knR: 1.35 + 0.45 * s, anR: 0.25,
        thLo: 0.12, thRo: 0.12,
        chestP: 0.1, hipsP: 0.05, headP: -0.4, hipsR: 0.06 * s, chestY: 0.08 * s,
      };
    }
    this.char.action = { pose, w: 1 };
    this.climbPose = true;
  }

  private updateCamera(dt: number) {
    const pivot = this.m.pos.clone().add(new THREE.Vector3(0, this.m.swimming ? 0.9 : 1.55, 0));
    // 肩越し視点：キャラを少し左に寄せて、狙う先（画面中央）が体で隠れないようにする
    const sh = THREE.MathUtils.clamp((this.dist - 1.2) / 3, 0, 1) * 0.55;
    pivot.x += Math.cos(this.yaw) * sh;
    pivot.z += -Math.sin(this.yaw) * sh;
    const dir = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      -Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch),
    );
    // 建物・地形にめり込まない距離を探す
    let allowed = this.dist;
    for (let t = 0.3; t <= this.dist; t += 0.25) {
      const q = pivot.clone().addScaledVector(dir, t);
      if (this.col.solidAt(q.x, q.y, q.z)) { allowed = Math.max(0.3, t - 0.35); break; }
    }
    // 近づくときは即座に、離れるときはゆっくり
    this.camDist = allowed < this.camDist ? allowed : this.camDist + (allowed - this.camDist) * Math.min(1, dt * 3);
    const firstPerson = this.camDist < 0.7;
    this.char.setHeadVisible(!firstPerson);
    // 画面の揺れ
    this.shakeT += dt;
    this.shakeAmp *= Math.exp(-dt * 5);
    if (this.shakeAmp > 0.002) {
      const a = this.shakeAmp;
      pivot.add(new THREE.Vector3(Math.sin(this.shakeT * 47) * a * 0.12, Math.sin(this.shakeT * 59 + 1) * a * 0.1, Math.sin(this.shakeT * 53 + 2) * a * 0.12));
    }
    if (firstPerson) {
      const eye = this.m.pos.clone().add(new THREE.Vector3(0, 1.62, 0));
      this.camera.position.copy(eye);
      this.camera.lookAt(eye.clone().addScaledVector(dir, -1));
    } else {
      this.camera.position.copy(pivot).addScaledVector(dir, this.camDist);
      this.camera.lookAt(pivot);
    }
  }
}
