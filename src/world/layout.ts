// ステージ「ヴェルメール港」（架空の 18 世紀の港町）の配置計画。
// 座標: 1 単位 = 1m, +X = 東, +Z = 南（海側）, Y = 上。海面 Y = 0。

export const QUAY_Y = 2.2;

/** 港の岸壁（直線）。この X 範囲では海岸線が z = HARBOR.zQuay の石の岸壁になる */
export const HARBOR = { x0: -178, x1: 98, zQuay: 50 };

/** 市街地の範囲（地形を均す範囲） */
export const TOWN = { x0: -192, x1: 118, z0: -200, z1: 50 };

export const PLAZA = { cx: -20, cz: -70, w: 46, d: 40 };
export const CHURCH = { x: -20, z: -117, ry: 0 };
export const TOWNHALL = { x: 22, z: -70, ry: -Math.PI / 2 };
export const FORT = { x: -262, z: 118, y: 11.5, a: 62, b: 72 };
export const HEADLAND = { x: 312, z: 128, a: 80, b: 108, y: 26 };
export const ISLET = { x: 95, z: 330, a: 28, b: 19, y: 7 };
export const LIGHTHOUSE = { x: 322, z: 176 };
export const WINDMILL = { x: 138, z: -238 };
export const SHIPYARD = { x: 170, z: 60 };

/** 防波堤（モール）の中心線。港の西側を囲う */
export const MOLE: [number, number][] = [
  [-196, 128], [-172, 158], [-130, 182], [-80, 196], [-38, 200],
];

export type StreetKind = 'street' | 'lane' | 'alley' | 'road';

export interface Street {
  name: string;
  pts: [number, number][];
  width: number;
  kind: StreetKind;
  /** 沿道に家を建てるか */
  houses: boolean;
  /** 商店が並ぶ通り */
  shops?: boolean;
}

export const STREETS: Street[] = [
  { name: 'グラン通り', kind: 'street', width: 9, houses: true, shops: true,
    pts: [[-20, 31], [-22, 5], [-21, -22], [-19, -50]] },
  { name: '港通り', kind: 'street', width: 8, houses: true, shops: true,
    pts: [[-186, -6], [-130, -10], [-70, -6], [-20, -8], [40, -4], [100, -10], [120, -14]] },
  { name: '丘の上通り', kind: 'street', width: 7, houses: true,
    pts: [[-182, -150], [-120, -146], [-60, -151], [-20, -148], [30, -151], [80, -146], [114, -150]] },
  { name: '西通り', kind: 'lane', width: 7, houses: true,
    pts: [[-110, 31], [-112, -6], [-108, -58], [-112, -104], [-110, -147]] },
  { name: '東通り', kind: 'lane', width: 7, houses: true,
    pts: [[62, 31], [60, -4], [64, -46], [58, -100], [62, -149]] },
  { name: '水夫小路', kind: 'lane', width: 6, houses: true,
    pts: [[-188, -58], [-150, -60], [-108, -58], [-75, -60], [-43, -62]] },
  { name: '鐘楼小路', kind: 'lane', width: 6, houses: true,
    pts: [[-188, -102], [-150, -100], [-112, -104], [-80, -104], [-58, -120], [-58, -149]] },
  { name: '市庁舎裏通り', kind: 'lane', width: 6, houses: true,
    pts: [[3, -46], [30, -44], [64, -46], [114, -50]] },
  { name: '修道院小路', kind: 'lane', width: 6, houses: true,
    pts: [[3, -90], [30, -100], [58, -100], [114, -96]] },
  { name: '網干し通り', kind: 'lane', width: 6, houses: true,
    pts: [[-152, 31], [-150, -6], [-152, -60], [-150, -100], [-152, -148]] },
  { name: '東端通り', kind: 'lane', width: 6, houses: true,
    pts: [[100, 31], [100, -10], [102, -50], [100, -96], [104, -148]] },
  { name: '樽屋横丁', kind: 'alley', width: 4, houses: true, pts: [[-75, 31], [-75, -6]] },
  { name: '帆布横丁', kind: 'alley', width: 4, houses: true, pts: [[25, 31], [25, -6]] },
  { name: '石段横丁', kind: 'alley', width: 4, houses: true, pts: [[-75, -60], [-78, -104]] },
  // 郊外の道（未舗装）
  { name: '要塞街道', kind: 'road', width: 5, houses: false,
    pts: [[-186, -6], [-210, 12], [-233, 33], [-242, 50], [-240, 64]] },
  { name: '灯台道', kind: 'road', width: 5, houses: false,
    pts: [[120, -14], [146, 6], [186, 20], [230, 29], [252, 34], [272, 44], [292, 70], [306, 110], [316, 160]] },
  { name: '造船所道', kind: 'road', width: 5, houses: false,
    pts: [[146, 6], [160, 34], [168, 54]] },
  { name: '風車道', kind: 'road', width: 4.5, houses: false,
    pts: [[62, -149], [70, -170], [92, -196], [118, -222], [134, -232]] },
  { name: '葡萄畑の道', kind: 'road', width: 4, houses: false,
    pts: [[114, -96], [150, -110], [196, -120], [240, -116]] },
  { name: '北の道', kind: 'road', width: 4.5, houses: false,
    pts: [[-20, -148], [-24, -180], [-30, -230], [-40, -300]] },
];

/** 地名ラベル（カメラのブックマークにも使う） */
export interface Spot {
  name: string;
  pos: [number, number, number];
  target: [number, number, number];
}

export const SPOTS: Spot[] = [
  { name: '全景', pos: [230, 160, 420], target: [-10, 0, 20] },
  { name: '港', pos: [-40, 16, 150], target: [-40, 4, 30] },
  { name: '中央広場', pos: [20, 18, -20], target: [-20, 6, -80] },
  { name: '大聖堂', pos: [-48, 14, -52], target: [-20, 18, -120] },
  { name: '灯台', pos: [270, 50, 230], target: [322, 30, 176] },
  { name: '星形要塞', pos: [-180, 50, 210], target: [-262, 12, 118] },
  { name: '風車の丘', pos: [104, 30, -200], target: [138, 26, -238] },
  { name: '海から', pos: [60, 8, 330], target: [-20, 10, 0] },
  { name: '路地', pos: [-111, 7.6, -14], target: [-109, 8, -58] },
];
