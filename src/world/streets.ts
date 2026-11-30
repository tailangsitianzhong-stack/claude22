import * as THREE from 'three';
import { PLAZA, STREETS, CHURCH } from './layout';
import { terrainHeight } from './terrain';
import type { Batcher } from '../core/batcher';

/**
 * 石畳の通りと土の街道。地形に沿ったリボン状メッシュを生成する。
 */
export function buildStreets(b: Batcher) {
  b.push(0, 0, 0, 0, [0, 0]);
  STREETS.forEach((s, si) => {
    const key = s.kind === 'road' ? 'dirt' : 'cobble';
    const lift = 0.06 + (si % 5) * 0.004;
    // 2m 間隔に再サンプリング
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i < s.pts.length - 1; i++) {
      const a = new THREE.Vector2(...s.pts[i]), c = new THREE.Vector2(...s.pts[i + 1]);
      const n = Math.max(1, Math.ceil(a.distanceTo(c) / 2));
      for (let k = 0; k < n; k++) pts.push(a.clone().lerp(c, k / n));
    }
    pts.push(new THREE.Vector2(...s.pts[s.pts.length - 1]));
    const cols = s.kind === 'road' ? 3 : 4;
    let along = 0;
    let prevRow: THREE.Vector3[] | null = null;
    let prevV = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
      const dir = next.clone().sub(prev).normalize();
      const nrm = new THREE.Vector2(-dir.y, dir.x);
      if (i > 0) along += p.distanceTo(pts[i - 1]);
      const row: THREE.Vector3[] = [];
      for (let c = 0; c <= cols; c++) {
        const t = c / cols - 0.5;
        // 端は少し狭く・不規則に（土の道）
        const wv = s.kind === 'road' ? s.width * (1 + Math.sin(along * 0.37 + c) * 0.06) : s.width;
        const x = p.x + nrm.x * t * wv, z = p.y + nrm.y * t * wv;
        row.push(new THREE.Vector3(x, terrainHeight(x, z) + lift, z));
      }
      if (prevRow) {
        for (let c = 0; c < cols; c++) {
          const sc = s.kind === 'road' ? 3 : 2.5;
          const u0 = (c / cols) * s.width / sc, u1 = ((c + 1) / cols) * s.width / sc;
          const v0 = prevV / sc, v1 = along / sc;
          b.quad(key, prevRow[c], prevRow[c + 1], row[c + 1], row[c],
            s.kind === 'road' ? 0x8a7458 : undefined,
            [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
        }
        // 通りの中央の排水溝（石畳のみ）
      }
      prevRow = row;
      prevV = along;
    }
  });
  // 広場の敷石
  const n = 12;
  const x0 = PLAZA.cx - PLAZA.w / 2, z0 = PLAZA.cz - PLAZA.d / 2;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const xa = x0 + (i / n) * PLAZA.w, xb = x0 + ((i + 1) / n) * PLAZA.w;
    const za = z0 + (j / n) * PLAZA.d, zb = z0 + ((j + 1) / n) * PLAZA.d;
    const P = (x: number, z: number) => new THREE.Vector3(x, terrainHeight(x, z) + 0.07, z);
    b.quad('flagstone', P(xa, zb), P(xb, zb), P(xb, za), P(xa, za), undefined, [[xa / 4, zb / 4], [xb / 4, zb / 4], [xb / 4, za / 4], [xa / 4, za / 4]]);
  }
  // 広場を縁取る石の帯
  for (const [cx, cz, w, d] of [
    [PLAZA.cx, z0, PLAZA.w, 0.5], [PLAZA.cx, z0 + PLAZA.d, PLAZA.w, 0.5],
    [x0, PLAZA.cz, 0.5, PLAZA.d], [x0 + PLAZA.w, PLAZA.cz, 0.5, PLAZA.d],
  ]) b.box('trim', cx, terrainHeight(cx, cz) + 0.06, cz, w, 0.12, d);
  // 大聖堂前の前庭
  const fz = CHURCH.z + 27;
  for (let i = 0; i < 4; i++) {
    const xa = CHURCH.x - 14 + i * 7, xb = xa + 7;
    const P = (x: number, z: number) => new THREE.Vector3(x, terrainHeight(x, z) + 0.07, z);
    b.quad('flagstone', P(xa, fz + 4), P(xb, fz + 4), P(xb, fz - 1), P(xa, fz - 1));
  }
  b.pop();
}
