import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { terrainHeight } from './world/terrain';
import type { BuildingRecord } from './world/house';

/**
 * カメラ操作：
 *  - 俯瞰（オービット）: ドラッグで回転、右ドラッグで移動、ホイールでズーム
 *  - 飛行: WASD + マウス、Shift で加速、E/Q で上下
 *  - 歩行: 地面を歩き、建物にぶつかる（ステージのスケール確認用）
 */
export type CamMode = 'orbit' | 'fly' | 'walk';

export class CameraRig {
  mode: CamMode = 'orbit';
  orbit: OrbitControls;
  private keys = new Set<string>();
  private yaw = 0;
  private pitch = 0;
  private vel = new THREE.Vector3();
  private vy = 0;
  private tween: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t: number } | null = null;
  onModeChange?: (m: CamMode) => void;

  constructor(private camera: THREE.PerspectiveCamera, dom: HTMLElement, private buildings: BuildingRecord[]) {
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.minDistance = 4;
    this.orbit.maxDistance = 1600;
    this.orbit.screenSpacePanning = false;

    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.code);
      if (e.code === 'Digit1') this.setMode('orbit');
      if (e.code === 'Digit2') this.setMode('fly');
      if (e.code === 'Digit3') this.setMode('walk');
      if (e.code === 'Space' && this.mode === 'walk' && this.grounded) this.vy = 5.5;
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    dom.addEventListener('click', () => {
      if (this.mode !== 'orbit' && document.pointerLockElement !== dom) dom.requestPointerLock?.();
    });
    addEventListener('mousemove', (e) => {
      if (this.mode === 'orbit' || document.pointerLockElement !== dom) return;
      this.yaw -= e.movementX * 0.0022;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * 0.0022, -1.5, 1.5);
    });
  }

  private grounded = false;

  setMode(m: CamMode) {
    if (m === this.mode) return;
    this.mode = m;
    this.tween = null;
    this.orbit.enabled = m === 'orbit';
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    this.yaw = Math.atan2(-dir.x, -dir.z);
    this.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    if (m === 'walk') {
      const p = this.camera.position;
      p.y = Math.max(terrainHeight(p.x, p.z), 0) + 1.7;
      this.pitch = 0;
    }
    if (m === 'orbit') {
      this.orbit.target.copy(this.camera.position).addScaledVector(dir, 40);
      if (document.pointerLockElement) document.exitPointerLock();
    }
    this.onModeChange?.(m);
  }

  flyTo(pos: THREE.Vector3, target: THREE.Vector3) {
    this.setMode('orbit');
    this.tween = { from: this.camera.position.clone(), to: pos.clone(), tFrom: this.orbit.target.clone(), tTo: target.clone(), t: 0 };
  }

  /** 影カメラなどが追従する注視点 */
  focus(out: THREE.Vector3) {
    if (this.mode === 'orbit') return out.copy(this.orbit.target);
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    return out.copy(this.camera.position).addScaledVector(dir, 60);
  }

  update(dt: number) {
    if (this.tween) {
      this.tween.t = Math.min(1, this.tween.t + dt / 2.2);
      const k = this.tween.t < 0.5 ? 4 * this.tween.t ** 3 : 1 - (-2 * this.tween.t + 2) ** 3 / 2;
      this.camera.position.lerpVectors(this.tween.from, this.tween.to, k);
      // 途中で少し上空を通る
      this.camera.position.y += Math.sin(k * Math.PI) * this.tween.from.distanceTo(this.tween.to) * 0.15;
      this.orbit.target.lerpVectors(this.tween.tFrom, this.tween.tTo, k);
      if (this.tween.t >= 1) this.tween = null;
    }
    if (this.mode === 'orbit') {
      this.orbit.update();
      // 地面より下に潜らない
      const g = Math.max(terrainHeight(this.camera.position.x, this.camera.position.z), 0) + 1.5;
      if (this.camera.position.y < g) this.camera.position.y = g;
      return;
    }
    const k = this.keys;
    const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const want = new THREE.Vector3();
    if (k.has('KeyW') || k.has('ArrowUp')) want.add(fwd);
    if (k.has('KeyS') || k.has('ArrowDown')) want.sub(fwd);
    if (k.has('KeyD') || k.has('ArrowRight')) want.add(right);
    if (k.has('KeyA') || k.has('ArrowLeft')) want.sub(right);
    const fast = k.has('ShiftLeft') || k.has('ShiftRight');
    if (this.mode === 'fly') {
      const sp = fast ? 120 : 30;
      if (want.lengthSq() > 0) want.normalize();
      // 飛行は視線方向に進む
      const look = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
      const mv = new THREE.Vector3();
      if (k.has('KeyW') || k.has('ArrowUp')) mv.add(look);
      if (k.has('KeyS') || k.has('ArrowDown')) mv.sub(look);
      if (k.has('KeyD') || k.has('ArrowRight')) mv.add(right);
      if (k.has('KeyA') || k.has('ArrowLeft')) mv.sub(right);
      if (k.has('KeyE')) mv.y += 1;
      if (k.has('KeyQ')) mv.y -= 1;
      if (mv.lengthSq() > 0) mv.normalize().multiplyScalar(sp);
      this.vel.lerp(mv, 1 - Math.exp(-dt * 6));
      this.camera.position.addScaledVector(this.vel, dt);
      const g = Math.max(terrainHeight(this.camera.position.x, this.camera.position.z), 0) + 1.0;
      if (this.camera.position.y < g) this.camera.position.y = g;
    } else {
      const sp = fast ? 9 : 4.2;
      if (want.lengthSq() > 0) want.normalize().multiplyScalar(sp);
      this.vel.lerp(want, 1 - Math.exp(-dt * 10));
      const p = this.camera.position;
      p.x += this.vel.x * dt;
      p.z += this.vel.z * dt;
      this.collide(p);
      this.vy -= 18 * dt;
      p.y += this.vy * dt;
      const g = Math.max(terrainHeight(p.x, p.z), -0.6) + 1.7;
      this.grounded = p.y <= g + 0.02;
      if (p.y < g) { p.y = g; this.vy = 0; }
    }
    const e = new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(e);
  }

  /** 建物の回転矩形から押し出す */
  private collide(p: THREE.Vector3) {
    const r = 0.4;
    for (const bd of this.buildings) {
      const dx = p.x - bd.center.x, dz = p.z - bd.center.z;
      if (dx * dx + dz * dz > 400) continue;
      const cs = Math.cos(bd.ry), sn = Math.sin(bd.ry);
      // ワールド→ローカル（ry の逆回転）
      const lx = dx * cs - dz * sn;
      const lz = dx * sn + dz * cs;
      const hw = bd.size.x / 2 + r, hd = bd.size.z / 2 + r;
      if (Math.abs(lx) < hw && Math.abs(lz) < hd) {
        const px = hw - Math.abs(lx), pz = hd - Math.abs(lz);
        let nx = lx, nz = lz;
        if (px < pz) nx = Math.sign(lx) * hw; else nz = Math.sign(lz) * hd;
        p.x = bd.center.x + nx * cs + nz * sn;
        p.z = bd.center.z - nx * sn + nz * cs;
      }
    }
  }
}
