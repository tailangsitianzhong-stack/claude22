import * as THREE from 'three';
import { quality } from '../../quality';

/**
 * スキル用の点光源を作る。光源の数が変わるとシェーダーが作り直されて一瞬止まるので、
 * 軽量画質でも光源そのもの（強さ 0）は置いておき、強さだけを 0 に固定する。
 */
export function skillLight(color: number, distance: number, decay = 1.7): THREE.PointLight {
  const l = new THREE.PointLight(color, 0, distance, decay);
  if (!quality.skillLights) {
    Object.defineProperty(l, 'intensity', { get: () => 0, set: () => {} });
  }
  return l;
}
