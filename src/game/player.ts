import * as THREE from 'three';
import type { CollisionWorld } from './collision';
import { Character } from './character';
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
}

export const PHYS = {
  radius: 0.28,
  height: 1.79,
  step: 0.45,
  gravity: 19,
  jump: 5.4,
  walk: 4.2,
  run: 7.6,
  swim: 2.3,
  /** 泳いでいるときの足元の高さ（水面 0 に対して） */
  swimFeet: -0.95,
};

/** 共通の移動処理（プレイヤーと町の人で使い回す） */
export function stepMover(m: Mover, wish: THREE.Vector3, speed: number, jump: boolean, dt: number, col: CollisionWorld) {
  const p = m.pos;
  const accel = m.grounded || m.swimming ? 14 : 3;
  const target = wish.clone().multiplyScalar(speed);
  m.vel.x += (target.x - m.vel.x) * Math.min(1, accel * dt);
  m.vel.z += (target.z - m.vel.z) * Math.min(1, accel * dt);

  // 速いときは細かく刻んで壁抜けを防ぐ
  // 泳いでいるときは岸の階段・浜へ上がれるよう段差の許容を大きくする
  const stepNow = m.grounded ? PHYS.step : m.swimming ? 0.95 : 0.2;
  const dist = Math.hypot(m.vel.x, m.vel.z) * dt;
  const n = Math.max(1, Math.ceil(dist / 0.2));
  // 地形の急な段差（岸壁・崖）は壁として扱う。軸ごとに試して壁沿いに滑らせる
  const tooHigh = (x: number, z: number) => terrainHeight(x, z) > p.y + stepNow;
  for (let i = 0; i < n; i++) {
    const ox = p.x, oz = p.z;
    p.x += (m.vel.x * dt) / n;
    if (tooHigh(p.x, p.z)) { p.x = ox; m.vel.x = 0; }
    p.z += (m.vel.z * dt) / n;
    if (tooHigh(p.x, p.z)) { p.z = oz; m.vel.z = 0; }
    col.resolve(p, PHYS.radius, PHYS.height, stepNow);
  }

  const ground = col.groundAt(p.x, p.z, p.y, stepNow);
  const deep = ground < PHYS.swimFeet - 0.15;
  if (deep && p.y <= PHYS.swimFeet + 0.05) {
    // 泳ぐ
    m.swimming = true;
    m.grounded = false;
    m.vel.y = 0;
    p.y += (PHYS.swimFeet - p.y) * Math.min(1, dt * 6);
    return;
  }
  m.swimming = false;
  if (jump && m.grounded) {
    m.vel.y = PHYS.jump;
    m.grounded = false;
  }
  m.vel.y -= PHYS.gravity * dt;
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
  // 水に落ちたら泳ぎへ
  if (deep && p.y < PHYS.swimFeet) p.y = PHYS.swimFeet;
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
  private jumpQueued = false;

  constructor(private camera: THREE.PerspectiveCamera, private dom: HTMLElement, private col: CollisionWorld, spawn: THREE.Vector3) {
    this.char = new Character();
    this.m = { pos: spawn.clone(), vel: new THREE.Vector3(), heading: Math.PI, grounded: false, swimming: false };
    this.m.pos.y = col.groundAt(spawn.x, spawn.z, terrainHeight(spawn.x, spawn.z) + 0.3);
    this.char.root.position.copy(this.m.pos);
    this.char.root.rotation.y = this.m.heading;

    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.code);
      if (e.code === 'Space' && this.active) { this.jumpQueued = true; e.preventDefault(); }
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

  update(dt: number) {
    const m = this.m;
    const wish = new THREE.Vector3();
    if (this.active) {
      const k = this.keys;
      const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      if (k.has('KeyW') || k.has('ArrowUp')) wish.add(fwd);
      if (k.has('KeyS') || k.has('ArrowDown')) wish.sub(fwd);
      if (k.has('KeyD') || k.has('ArrowRight')) wish.add(right);
      if (k.has('KeyA') || k.has('ArrowLeft')) wish.sub(right);
      if (wish.lengthSq() > 0) wish.normalize();
    }
    const fast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const speed = m.swimming ? PHYS.swim : fast ? PHYS.run : PHYS.walk;
    stepMover(m, wish, speed, this.jumpQueued, dt, this.col);
    this.jumpQueued = false;

    // 進行方向へ体を向ける
    const hv = Math.hypot(m.vel.x, m.vel.z);
    if (hv > 0.3) {
      const target = Math.atan2(m.vel.x, m.vel.z);
      let d = target - m.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      m.heading += d * Math.min(1, dt * 12);
    }
    this.char.root.position.copy(m.pos);
    this.char.root.rotation.y = m.heading;
    this.char.animate(dt, hv, m.grounded, m.swimming);

    if (this.active) this.updateCamera(dt);
  }

  private updateCamera(dt: number) {
    const pivot = this.m.pos.clone().add(new THREE.Vector3(0, this.m.swimming ? 0.9 : 1.55, 0));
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
