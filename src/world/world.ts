import * as THREE from 'three';
import { Batcher } from '../core/batcher';
import { createMaterials } from '../core/materials';
import { RNG } from '../core/noise';
import {
  CHURCH, FORT, HEADLAND, ISLET, LIGHTHOUSE, MOLE, PLAZA, STREETS, TOWN, TOWNHALL, WINDMILL, QUAY_Y, HARBOR,
} from './layout';
import { coastDistance, createTerrain, fieldPattern, terrainHeight, terrainSlope } from './terrain';
import { createWater, waveHeight } from './water';
import { buildHouse, type BuildingRecord, type CityContext } from './house';
import { planCountryside, planTown } from './town';
import {
  buildChurch, buildFort, buildFountain, buildLighthouse, buildMole, buildTownHall, buildWindmill, type FlagSpot,
} from './landmarks';
import { buildHarbor, PIERS } from './harbor';
import { buildStreets } from './streets';
import { bench, garden, lampPost, laundry, marketStall, rock, stoneWall, well, woodpile, fence, barrel, crate } from './props';
import { Vegetation } from './trees';
import { buildShip, hullSpec, type ShipType } from './ships';
import { Gulls, LighthouseBeam, Smoke, makeFlag, makeFlagMaterial } from './life';
import { CollisionWorld } from '../game/collision';
import { setColliderTarget } from './colliders';
import { quality } from '../quality';

export interface ShipInstance {
  obj: THREE.Group;
  type: ShipType;
  base: THREE.Vector3;
  heading: number;
  beached: boolean;
  path?: { cx: number; cz: number; rx: number; rz: number; speed: number; phase: number };
}

export interface World {
  root: THREE.Group;
  buildings: BuildingRecord[];
  col: CollisionWorld;
  stats: { buildings: number; trees: number; ships: number; meshes: number };
  update(t: number, night: number, sunLight: THREE.Color): void;
}

type Progress = (label: string, frac: number) => Promise<void>;

export async function buildWorld(progress: Progress): Promise<World> {
  const root = new THREE.Group();
  root.name = 'Vermeil';
  await progress('素材テクスチャを生成中…', 0.02);
  const mats = createMaterials();
  const specs = mats.specs;

  await progress('地形と海岸線を造成中…', 0.12);
  const terrain = createTerrain();
  root.add(terrain.mesh);
  const water = createWater(terrain.heightTex, terrain.heightBounds);
  root.add(water.mesh);

  const b = new Batcher(specs, 72);
  const col = new CollisionWorld();
  const ctx: CityContext = { b, col, records: [], chimneys: [], wallLamps: [], laundry: [] };
  setColliderTarget(b, col);
  const lamps: THREE.Vector3[] = [];
  const flags: FlagSpot[] = [];
  const cannons: THREE.Vector3[] = [];
  const rng = new RNG(1766);
  const veg = new Vegetation();

  await progress('区画割り：通りに沿って町家を配置中…', 0.22);
  const plan = planTown();
  await progress(`町家 ${plan.houses.length} 棟を建設中…`, 0.28);
  for (let i = 0; i < plan.houses.length; i++) {
    buildHouse(ctx, plan.houses[i]);
    if (i % 60 === 59) await progress(`町家を建設中… ${i + 1}/${plan.houses.length}`, 0.28 + (i / plan.houses.length) * 0.25);
  }
  const country = planCountryside(rng, 5000);
  for (const h of country) buildHouse(ctx, h);

  await progress('大聖堂・市庁舎・噴水を建設中…', 0.55);
  col.tag = 'church';
  buildChurch(ctx);
  buildTownHall(ctx, flags);
  buildFountain(ctx);

  await progress('灯台・星形要塞・風車を建設中…', 0.6);
  const beamPos = buildLighthouse(ctx);
  col.tag = 'fort';
  buildFort(ctx, flags, cannons);
  col.tag = 'mole';
  col.tag = 'windmill';
  const mill = buildWindmill(ctx, specs);
  root.add(mill.pivot);
  buildMole(ctx, lamps);

  col.tag = 'harbor';
  await progress('岸壁・桟橋・造船所を整備中…', 0.66);
  buildHarbor(ctx, lamps);

  col.tag = 'street';
  await progress('石畳を敷設中…', 0.7);
  buildStreets(b);

  await progress('街灯・市場・庭・木々を配置中…', 0.74);
  // ここまでに建てた建物・名所の当たり判定で、木・石垣・柵・街灯が建物にめり込まないようにする
  col.finalize();
  const blocked = (x: number, z: number, y: number, r = 0.6) => {
    for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
      for (const h of [0.6, 2.2]) if (col.solidAt(x + dx, y + h, z + dz)) return true;
    }
    return false;
  };
  veg.reject = blocked;
  // 通りの街灯
  for (const s of STREETS) {
    if (s.kind === 'road') continue;
    let acc = 0, side = 1;
    for (let i = 0; i < s.pts.length - 1; i++) {
      const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      for (let t = 13 - acc; t < len; t += 28) {
        const off = s.width / 2 - 0.35;
        const x = ax + dx * t - dz * off * side, z = az + dz * t + dx * off * side;
        if (z < 31 && !blocked(x, z, terrainHeight(x, z), 0.45)) lamps.push(lampPost(b, x, z));
        side = -side;
      }
      acc = (acc + len) % 28;
    }
  }
  // 広場：市場の屋台・ベンチ・街灯・プラタナス
  for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
    const sx = PLAZA.cx - 16 + j * 6.5, sz = PLAZA.cz - 12 + i * 7, sry = Math.PI / 2 + (j ? Math.PI : 0);
    col.tag = 'stall';
    marketStall(b, sx, sz, sry, rng);
  }
  for (const [x, z] of [[-41, -88], [1, -88], [-41, -52], [1, -52]] as const) lamps.push(lampPost(b, x, z));
  for (let i = 0; i < 4; i++) {
    veg.add('plane', PLAZA.cx + 17, terrainHeight(PLAZA.cx + 17, PLAZA.cz - 15 + i * 10), PLAZA.cz - 15 + i * 10, rng.range(0.9, 1.1), rng);
    bench(b, PLAZA.cx + 13.5, PLAZA.cz - 10 + i * 10, -Math.PI / 2);
  }
  for (let i = 0; i < 3; i++) veg.add('plane', PLAZA.cx - 21, terrainHeight(PLAZA.cx - 21, PLAZA.cz - 12 + i * 12), PLAZA.cz - 12 + i * 12, 0.9, rng);
  // 広場の荷車と樽
  barrel(b, PLAZA.cx - 22, terrainHeight(PLAZA.cx - 22, PLAZA.cz + 16), PLAZA.cz + 16);
  crate(b, PLAZA.cx - 20.5, terrainHeight(PLAZA.cx - 20, PLAZA.cz + 16), PLAZA.cz + 16, 0.8);

  // 裏庭
  col.tag = 'yard';
  for (const y of plan.yards) {
    const g = terrainHeight(y.x, y.z);
    if (y.kind === 'tree') veg.add(rng.weighted([['fruit', 4], ['olive', 3], ['cypress', 2], ['plane', 1]] as const), y.x, g, y.z, rng.range(0.7, 1.05), rng);
    else if (y.kind === 'laundry') laundry(b, y.x, y.z, rng);
    else if (y.kind === 'well') well(b, y.x, y.z);
    else if (y.kind === 'woodpile') woodpile(b, y.x, y.z, rng);
    else if (y.kind === 'garden') garden(b, y.x, y.z, rng);
  }

  col.tag = 'country';
  await progress('郊外の丘：オリーブ畑・葡萄畑・石垣…', 0.8);
  scatterCountryside(veg, b, rng, (x, z) => blocked(x, z, terrainHeight(x, z), 0.5));

  col.tag = 'rock';
  await progress('磯の岩を配置中…', 0.84);
  coastRocks(b, rng);

  // 当たり判定：街灯・木の幹
  col.tag = 'tree';
  for (const [x, z, r, y] of veg.trunks) col.circle(x, z, r, y - 1, y + 6);
  col.finalize();
  setColliderTarget(null, null);

  await progress('メッシュを結合中…', 0.87);
  const city = b.build('city');
  root.add(city);
  root.add(veg.build());

  await progress('帆船を艤装中…', 0.9);
  const flagU = { uTime: { value: 0 } };
  const flagMat = (t: THREE.Texture) => makeFlagMaterial(t, flagU);
  const ships: ShipInstance[] = [];
  const addShip = (type: ShipType, x: number, z: number, heading: number, o: { sails?: boolean; flag?: 'kingdom' | 'merchant' | 'town'; beached?: boolean; path?: ShipInstance['path'] } = {}) => {
    const s = buildShip(specs, type, { seed: ships.length * 31 + 7, sailsSet: !!o.sails, flag: mats.flagTextures[o.flag ?? 'merchant'], flagMat });
    s.group.position.set(x, 0, z);
    s.group.rotation.y = heading;
    root.add(s.group);
    ships.push({ obj: s.group, type, base: new THREE.Vector3(x, 0, z), heading, beached: !!o.beached, path: o.path });
  };
  addShip('frigate', -96, 126, 2.3, { flag: 'kingdom' });
  addShip('brig', PIERS[2].x + 8.4, HARBOR.zQuay + 24, 0, { flag: 'merchant' });
  addShip('brig', -150, 104, -0.5 + Math.PI, { flag: 'merchant' });
  addShip('brig', 0, 0, 0, { sails: true, flag: 'kingdom', path: { cx: -40, cz: 440, rx: 300, rz: 120, speed: 0.012, phase: 0.4 } });
  addShip('sloop', 0, 0, 0, { sails: true, flag: 'town', path: { cx: 168, cz: 150, rx: 42, rz: 34, speed: 0.03, phase: 2 } });
  addShip('sloop', PIERS[1].x - 6, HARBOR.zQuay + 30, Math.PI * 0.98, { flag: 'town' });
  addShip('sloop', 132, 96, 2.6, { flag: 'town' });
  addShip('sloop', -40, 150, 1.2, { flag: 'merchant' });
  const rowboats: [number, number, number, boolean][] = [
    [-156, 54, 1.6, false], [-27, 54.5, 1.5, false], [46, 54, 1.7, false], [-82, 132, 0.4, false], [80, 92, 2.0, false],
    [143, 61, 0.3, true], [158, 63, -0.5, true], [189, 66, 0.9, true], [-70, 186, 2.4, false],
  ];
  for (const [x, z, h, beached] of rowboats) addShip('rowboat', x, z, h, { beached });

  await progress('旗・煙・カモメ・灯台の光…', 0.95);
  // 旗（要塞・市庁舎）＋ 税関の旗竿
  flags.push({ pos: new THREE.Vector3(-44, 0, 8), w: 3.0, h: 1.9, kind: 'merchant' });
  const customsTop = ctx.records.find((r) => r.kind === 'grand');
  const flagMeshes: THREE.Mesh[] = [];
  for (const f of flags) {
    if (f.kind === 'merchant' && customsTop) {
      f.pos.set(customsTop.center.x, customsTop.center.y + customsTop.size.y / 2 + 5, customsTop.center.z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 7), specs.woodDark.material);
      pole.position.copy(f.pos).add(new THREE.Vector3(0, -3, 0));
      root.add(pole);
    }
    const m = makeFlag(mats.flagTextures[f.kind], f.w, f.h, flagU);
    m.position.copy(f.pos);
    m.rotation.y = -0.6;
    root.add(m);
    flagMeshes.push(m);
  }
  const smoke = new Smoke(ctx.chimneys.filter((_, i) => i % 3 === 0).slice(0, quality.smoke));
  root.add(smoke.points);
  const gulls = new Gulls(quality.gulls, [
    new THREE.Vector3(-40, 0, 90), new THREE.Vector3(150, 0, 80), new THREE.Vector3(LIGHTHOUSE.x, 0, LIGHTHOUSE.z),
    new THREE.Vector3(FORT.x, 0, FORT.z), new THREE.Vector3(ISLET.x, 0, ISLET.z),
  ]);
  root.add(gulls.mesh);
  const beam = new LighthouseBeam(beamPos);
  root.add(beam.group);

  // 夜の街灯り（実際に光を落とすのは主要な数か所だけ）
  const nightLights: THREE.PointLight[] = [];
  const lightSpots = [
    new THREE.Vector3(PLAZA.cx - 10, 0, PLAZA.cz), new THREE.Vector3(PLAZA.cx + 8, 0, PLAZA.cz + 12),
    new THREE.Vector3(-60, 0, 36), new THREE.Vector3(20, 0, 36), new THREE.Vector3(-130, 0, 38),
    new THREE.Vector3(CHURCH.x, 0, CHURCH.z + 30), new THREE.Vector3(TOWNHALL.x - 12, 0, TOWNHALL.z),
    new THREE.Vector3(-20, 0, -8),
  ];
  for (const p of lightSpots.slice(0, quality.nightLights)) {
    const l = new THREE.PointLight(0xffb060, 0, 32, 1.8);
    l.position.set(p.x, terrainHeight(p.x, p.z) + 4.5, p.z);
    root.add(l);
    nightLights.push(l);
  }

  await progress('仕上げ中…', 0.99);
  let meshes = 0;
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++; });

  return {
    root,
    buildings: ctx.records,
    col,
    stats: { buildings: ctx.records.length, trees: veg.count(), ships: ships.length, meshes },
    update(t: number, night: number, sunLight: THREE.Color) {
      water.update(t, night);
      mats.setNight(night);
      flagU.uTime.value = t;
      veg.uniforms.uTime.value = t;
      smoke.update(t, sunLight);
      gulls.update(t);
      beam.update(t, night);
      mill.sails.rotation.z = -t * 0.45;
      for (const l of nightLights) l.intensity = night * 140;
      for (const s of ships) {
        if (s.beached) {
          const g = terrainHeight(s.base.x, s.base.z);
          s.obj.position.y = Math.max(g, 0) + hullSpec(s.type).D * 0.6;
          s.obj.rotation.set(0.04, s.heading, 0.18, 'YXZ');
          continue;
        }
        let x = s.base.x, z = s.base.z, heading = s.heading;
        if (s.path) {
          const a = s.path.phase + t * s.path.speed;
          x = s.path.cx + Math.cos(a) * s.path.rx;
          z = s.path.cz + Math.sin(a) * s.path.rz;
          // 進行方向（接線）へ船首を向ける：船首はローカル +Z
          heading = Math.atan2(-Math.sin(a) * s.path.rx, Math.cos(a) * s.path.rz);
        } else {
          // 錨泊中はゆっくり振れ回る
          heading += Math.sin(t * 0.05 + s.base.x) * 0.06;
        }
        const L = hullSpec(s.type).L * 0.4, B = hullSpec(s.type).B * 0.4;
        const fx = Math.sin(heading), fz = Math.cos(heading);
        const hb = waveHeight(x + fx * L, z + fz * L, t), hs = waveHeight(x - fx * L, z - fz * L, t);
        const hp = waveHeight(x - fz * B, z + fx * B, t), hst = waveHeight(x + fz * B, z - fx * B, t);
        const h0 = (hb + hs + hp + hst) / 4;
        s.obj.position.set(x, h0 - (s.type === 'rowboat' ? 0.1 : 0.2), z);
        s.obj.rotation.set(Math.atan2(hs - hb, 2 * L) * 0.8, heading, Math.atan2(hp - hst, 2 * B) * 0.8 + (s.path ? 0.06 : 0), 'YXZ');
      }
    },
  };
}

function nearRoad(x: number, z: number, margin: number): boolean {
  for (const s of STREETS) {
    for (let i = 0; i < s.pts.length - 1; i++) {
      const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1];
      const dx = bx - ax, dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      const px = ax + dx * t, pz = az + dz * t;
      if ((x - px) ** 2 + (z - pz) ** 2 < (s.width / 2 + margin) ** 2) return true;
    }
  }
  return false;
}

const FARMS: [number, number][] = [
  [-60, -215], [-110, -240], [30, -230], [200, -105], [230, -150], [-230, -60], [-260, -120], [170, -40], [-200, -190], [80, -260],
];

function scatterCountryside(veg: Vegetation, b: Batcher, rng: RNG, inBuilding: (x: number, z: number) => boolean) {
  const inTown = (x: number, z: number, m = 6) => x > TOWN.x0 - m && x < TOWN.x1 + m && z > TOWN.z0 - m && z < TOWN.z1 + 12;
  const nearFarm = (x: number, z: number, r: number) => FARMS.some(([fx, fz]) => (x - fx) ** 2 + (z - fz) ** 2 < r * r);
  const special = (x: number, z: number) =>
    Math.hypot(x - FORT.x, z - FORT.z) < 62 || Math.hypot(x - LIGHTHOUSE.x, z - LIGHTHOUSE.z) < 20 ||
    Math.hypot(x - WINDMILL.x, z - WINDMILL.z) < 14 || Math.hypot(x - 170, z - 45) < 32;
  // 葡萄畑（東の南向き斜面）
  const vx = 160, vz = -150, va = 0.25;
  for (let r = 0; r < 36; r++) for (let c = 0; c < 60; c++) {
    const lx = c * 1.6 - 48, lz = r * 2.6 - 46;
    const x = vx + lx * Math.cos(va) + lz * Math.sin(va), z = vz - lx * Math.sin(va) + lz * Math.cos(va);
    if (nearRoad(x, z, 2) || nearFarm(x, z, 16) || inTown(x, z)) continue;
    veg.add('vine', x, terrainHeight(x, z), z, rng.range(0.9, 1.1), rng);
  }
  // 林・木立（オリーブ、カサマツ、イトスギ、低木）
  for (let k = 0; k < 9000; k++) {
    const x = rng.range(-700, 700), z = rng.range(-700, 260);
    if (inTown(x, z) || special(x, z)) continue;
    const g = terrainHeight(x, z);
    if (g < 1.6 || coastDistance(x, z) < 12) continue;
    const slope = terrainSlope(x, z);
    if (slope > 0.75) continue;
    if (nearRoad(x, z, 2.5) || nearFarm(x, z, 12)) continue;
    const dvx = x - vx, dvz = z - vz;
    if (Math.abs(dvx) < 60 && Math.abs(dvz) < 60) continue;
    const f = fieldPattern(x, z);
    if (f >= 0 && f < 0.6 && slope < 0.3) continue; // 畑の中には木を植えない
    const sp = rng.weighted<'olive' | 'pine' | 'cypress' | 'bush'>([
      ['olive', z > -250 ? 5 : 2], ['pine', z < -200 || Math.abs(x) > 260 ? 5 : 2], ['cypress', 1.5], ['bush', 6],
    ]);
    veg.add(sp, x, g, z, rng.range(0.75, 1.25), rng);
  }
  // 街道沿いのイトスギ並木
  for (const name of ['風車道', '北の道', '要塞街道']) {
    const s = STREETS.find((q) => q.name === name)!;
    for (let i = 0; i < s.pts.length - 1; i++) {
      const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      for (let t = 4; t < len; t += 9) for (const sd of [-1, 1]) {
        const x = ax + dx * t - dz * 4.2 * sd, z = az + dz * t + dx * 4.2 * sd;
        if (inTown(x, z, 0)) continue;
        veg.add('cypress', x, terrainHeight(x, z), z, rng.range(0.85, 1.1), rng);
      }
    }
  }
  // 畑の石垣
  for (let k = 0; k < 14; k++) {
    const x = rng.range(-320, 300), z = rng.range(-380, -190);
    if (Math.abs(x) < 50) continue;
    const a = rng.range(0, Math.PI);
    const L = rng.range(40, 90);
    const pts: [number, number][] = [];
    for (let i = 0; i <= 4; i++) pts.push([x + Math.cos(a) * (i / 4) * L + rng.range(-2, 2), z + Math.sin(a) * (i / 4) * L + rng.range(-2, 2)]);
    stoneWall(b, pts, 1.1, (x, z) => nearRoad(x, z, 1.5) || inBuilding(x, z));
  }
  // 農家の柵
  for (const [fx, fz] of FARMS) {
    const r = 15;
    fence(b, [[fx - r, fz - r], [fx + r, fz - r], [fx + r, fz + r * 0.2]], (x, z) => nearRoad(x, z, 1.2) || inBuilding(x, z));
  }
  // 風車の周りの粉袋
  const wg = terrainHeight(WINDMILL.x + 6, WINDMILL.z + 4);
  for (let i = 0; i < 4; i++) crate(b, WINDMILL.x + 6 + i * 0.9, wg, WINDMILL.z + 4, 0.7);
}

function coastRocks(b: Batcher, rng: RNG) {
  const ellipses = [
    { x: HEADLAND.x, z: HEADLAND.z, a: HEADLAND.a, b: HEADLAND.b, n: 140 },
    { x: FORT.x, z: FORT.z, a: FORT.a, b: FORT.b, n: 90 },
    { x: ISLET.x, z: ISLET.z, a: ISLET.a, b: ISLET.b, n: 40 },
  ];
  for (const e of ellipses) {
    for (let i = 0; i < e.n; i++) {
      const th = rng.range(0, Math.PI * 2);
      const k = rng.range(0.95, 1.18);
      const x = e.x + Math.cos(th) * e.a * k, z = e.z + Math.sin(th) * e.b * k;
      const h = terrainHeight(x, z);
      if (h > 3 || h < -4) continue;
      if (z < 40) continue; // 陸側は除外
      rock(b, x, Math.max(h, -1.5), z, rng.range(1.2, 4.2), rng);
    }
  }
  // 防波堤の捨て石（外海側）
  for (let i = 0; i < MOLE.length - 1; i++) {
    const [ax, az] = MOLE[i], [bx, bz] = MOLE[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / len, dz = (bz - az) / len;
    for (let t = 0; t < len; t += 2.2) {
      const off = rng.range(5.5, 9);
      const x = ax + dx * t - dz * off, z = az + dz * t + dx * off;
      rock(b, x, rng.range(-1.8, 0.4), z, rng.range(1.0, 2.4), rng);
    }
  }
  void QUAY_Y;
}
