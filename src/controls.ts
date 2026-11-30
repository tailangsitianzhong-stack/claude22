import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { terrainHeight } from './world/terrain';
import type { PlayerController } from './game/player';
import { isTouch } from './touch';

/**
 * カメラ操作：
 *  - 俯瞰（オービット）: ドラッグで回転、右ドラッグで移動、ホイールでズーム
 *  - 飛行: WASD + マウス、Shift で加速、E/Q で上下
 *  - キャラ操作: 三人称でキャラを動かす（PlayerController に任せる）
 */
export type CamMode = 'orbit' | 'fly' | 'play';

export class CameraRig {
  mode: CamMode = 'orbit';
  orbit: OrbitControls;
  private keys = new Set<string>();
  private yaw = 0;
  private pitch = 0;
  private vel = new THREE.Vector3();
  private tween: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t: number } | null = null;
  onModeChange?: (m: CamMode) => void;

  constructor(private camera: THREE.PerspectiveCamera, dom: HTMLElement, private player: PlayerController) {
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.minDistance = 2;
    this.orbit.maxDistance = 1600;
    this.orbit.screenSpacePanning = false;

    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.code);
      // キャラ操作中は数字キーをスキルに使うので、視点の切替は俯瞰・飛行のときだけ
      if (this.mode !== 'play') {
        if (e.code === 'Digit1') this.setMode('orbit');
        if (e.code === 'Digit2') this.setMode('fly');
        if (e.code === 'Digit3') this.setMode('play');
      }
      if (e.code === 'Tab' && this.mode === 'play') { e.preventDefault(); this.setMode('orbit'); }
      if (e.code === 'Escape' && this.mode === 'play' && !document.pointerLockElement) this.setMode('orbit');
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    dom.addEventListener('click', () => {
      if (isTouch) return; // スマホはポインターロックを使わない
      if (this.mode !== 'orbit' && document.pointerLockElement !== dom) dom.requestPointerLock?.();
    });
    addEventListener('mousemove', (e) => {
      if (this.mode !== 'fly' || document.pointerLockElement !== dom) return;
      this.yaw -= e.movementX * 0.0022;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * 0.0022, -1.5, 1.5);
    });
  }

  setMode(m: CamMode) {
    if (m === this.mode) return;
    const prev = this.mode;
    this.mode = m;
    this.tween = null;
    this.orbit.enabled = m === 'orbit';
    if (prev === 'play') this.player.exit();
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    this.yaw = Math.atan2(-dir.x, -dir.z);
    this.pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    if (m === 'play') this.player.enter();
    if (m === 'orbit') {
      if (prev === 'play') {
        // キャラの周りを回れるように
        this.orbit.target.copy(this.player.m.pos).add(new THREE.Vector3(0, 1.2, 0));
      } else {
        this.orbit.target.copy(this.camera.position).addScaledVector(dir, 40);
      }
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
    if (this.mode === 'play') return out.copy(this.player.m.pos);
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    return out.copy(this.camera.position).addScaledVector(dir, 60);
  }

  update(dt: number) {
    if (this.tween) {
      this.tween.t = Math.min(1, this.tween.t + dt / 2.2);
      const k = this.tween.t < 0.5 ? 4 * this.tween.t ** 3 : 1 - (-2 * this.tween.t + 2) ** 3 / 2;
      this.camera.position.lerpVectors(this.tween.from, this.tween.to, k);
      this.camera.position.y += Math.sin(k * Math.PI) * this.tween.from.distanceTo(this.tween.to) * 0.15;
      this.orbit.target.lerpVectors(this.tween.tFrom, this.tween.tTo, k);
      if (this.tween.t >= 1) this.tween = null;
    }
    if (this.mode === 'play') return; // カメラは PlayerController が動かす
    if (this.mode === 'orbit') {
      this.orbit.update();
      const g = Math.max(terrainHeight(this.camera.position.x, this.camera.position.z), 0) + 1.0;
      if (this.camera.position.y < g) this.camera.position.y = g;
      return;
    }
    const k = this.keys;
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const look = new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    const mv = new THREE.Vector3();
    if (k.has('KeyW') || k.has('ArrowUp')) mv.add(look);
    if (k.has('KeyS') || k.has('ArrowDown')) mv.sub(look);
    if (k.has('KeyD') || k.has('ArrowRight')) mv.add(right);
    if (k.has('KeyA') || k.has('ArrowLeft')) mv.sub(right);
    if (k.has('KeyE')) mv.y += 1;
    if (k.has('KeyQ')) mv.y -= 1;
    const sp = k.has('ShiftLeft') || k.has('ShiftRight') ? 120 : 30;
    if (mv.lengthSq() > 0) mv.normalize().multiplyScalar(sp);
    this.vel.lerp(mv, 1 - Math.exp(-dt * 6));
    this.camera.position.addScaledVector(this.vel, dt);
    const g = Math.max(terrainHeight(this.camera.position.x, this.camera.position.z), 0) + 1.0;
    if (this.camera.position.y < g) this.camera.position.y = g;
    this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
  }
}
