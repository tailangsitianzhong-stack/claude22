/**
 * 画質プリセット（高 / 標準 / 軽量）。
 * - スマホは自動で「軽量」、PC は「高」。URL の ?quality=high|medium|low で指定できる
 * - 世界の作り方に関わる項目（木の数・影の大きさ・煙突の煙）は読み込み時に決まるので、切り替えたらページを読み込み直す
 * - 描画に関わる項目（解像度・影・ブルーム・アンチエイリアス・演出の数）は切り替えてすぐ反映
 */
import { isTouch } from './touch';

export type QualityName = 'high' | 'medium' | 'low';

export interface Quality {
  name: QualityName;
  label: string;
  /** 描画の解像度の上限（devicePixelRatio に対する） */
  maxPixelRatio: number;
  shadows: boolean;
  shadowMap: number;
  bloom: boolean;
  /** アンチエイリアスのサンプル数（0 = ポストエフェクトなしで直接描画） */
  msaa: number;
  /** 木・低木・ブドウなど植生の残す割合 */
  vegetation: number;
  /** 影を落とす距離（m）。小さいほど軽い */
  shadowRange: number;
  /** 煙突の煙の数 */
  smoke: number;
  gulls: number;
  /** 火の粉・煙・しずくなどスキル演出の数の倍率 */
  fx: number;
  /** 夜の街の点光源の数 */
  nightLights: number;
  /** 動的に光らせる点光源（スキル用）を使うか */
  skillLights: boolean;
  /** 水の波・泡などの細かい処理 */
  waveDetail: boolean;
}

export const QUALITY: Record<QualityName, Quality> = {
  high: {
    name: 'high', label: '高', maxPixelRatio: 1.5, shadows: true, shadowMap: 4096, bloom: true, msaa: 4, vegetation: 1,
    shadowRange: 170, smoke: 160, gulls: 46, fx: 1, nightLights: 8, skillLights: true, waveDetail: true,
  },
  medium: {
    name: 'medium', label: '標準', maxPixelRatio: 1.25, shadows: true, shadowMap: 2048, bloom: true, msaa: 2, vegetation: 0.7,
    shadowRange: 120, smoke: 80, gulls: 24, fx: 0.6, nightLights: 4, skillLights: true, waveDetail: true,
  },
  low: {
    name: 'low', label: '軽量', maxPixelRatio: 1.0, shadows: false, shadowMap: 1024, bloom: false, msaa: 0, vegetation: 0.45,
    shadowRange: 80, smoke: 24, gulls: 8, fx: 0.3, nightLights: 0, skillLights: false, waveDetail: false,
  },
};

const params = new URLSearchParams(location.search);
const asked = params.get('quality');
const SAVED = (() => { try { return localStorage.getItem('quality'); } catch { return null; } })();

export const quality: Quality = QUALITY[
  (asked && asked in QUALITY ? asked : SAVED && SAVED in QUALITY ? SAVED : isTouch ? 'low' : 'high') as QualityName
];

/** 画質を変えて読み込み直す */
export function setQuality(name: QualityName) {
  try { localStorage.setItem('quality', name); } catch { /* 保存できなくても動く */ }
  const u = new URL(location.href);
  u.searchParams.set('quality', name);
  location.href = u.toString();
}
