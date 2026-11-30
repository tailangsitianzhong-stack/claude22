import * as THREE from 'three';
import type { MaterialSpec } from './batcher';
import * as T from './textures';

export interface MaterialLibrary {
  specs: Record<string, MaterialSpec>;
  /** 夜の度合い 0..1 を反映（窓の灯り・街灯）*/
  setNight(f: number): void;
  flagTextures: Record<'kingdom' | 'merchant' | 'town', THREE.Texture>;
  sail: THREE.MeshStandardMaterial;
}

function std(p: THREE.MeshStandardMaterialParameters & { bumpPair?: T.TexPair; bumpScale?: number }) {
  const { bumpPair, ...rest } = p;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, ...rest });
  if (bumpPair) {
    m.map = bumpPair.map;
    if (bumpPair.bump) {
      m.bumpMap = bumpPair.bump;
      m.bumpScale = p.bumpScale ?? 1.5;
    }
  }
  return m;
}

export function createMaterials(): MaterialLibrary {
  const plaster = T.plaster();
  const brick = T.brick();
  const ashlar = T.ashlar(true);
  const trim = T.ashlar(false);
  const rubble = T.rubble();
  const tile = T.roofTile();
  const slate = T.slate();
  const wood = T.planks(false);
  const woodDark = T.planks(true);
  const painted = T.planks(false, true);
  const cobble = T.cobble();
  const flag = T.flagstone();
  const timber = T.timber();
  const copper = T.copper();
  const sailTex = T.sailCloth();

  const glassDarkTex = T.windowTex(false);
  const glassLitTex = T.windowTex(true);

  const glassDark = std({ map: glassDarkTex, roughness: 0.18, metalness: 0.1, envMapIntensity: 1.4 });
  const glassLit = std({
    map: glassDarkTex, roughness: 0.2, metalness: 0.1,
    emissive: new THREE.Color(1, 0.72, 0.4), emissiveMap: glassLitTex, emissiveIntensity: 0,
  });
  const lamp = std({ color: 0xfff1c0, emissive: new THREE.Color(1, 0.75, 0.35), emissiveIntensity: 0.2, roughness: 0.3 });
  const rose = std({ map: T.roseWindowTex(), emissive: new THREE.Color(1, 1, 1), emissiveMap: T.roseWindowTex(), emissiveIntensity: 0, roughness: 0.3 });

  const sail = std({ bumpPair: sailTex, bumpScale: 0.5, roughness: 0.95, side: THREE.DoubleSide });

  const specs: Record<string, MaterialSpec> = {
    plaster: { material: std({ bumpPair: plaster, roughness: 0.92, bumpScale: 0.8 }), uvScale: 4 },
    brick: { material: std({ bumpPair: brick, roughness: 0.9, bumpScale: 1.6 }), uvScale: 2 },
    ashlar: { material: std({ bumpPair: ashlar, roughness: 0.85, bumpScale: 1.8 }), uvScale: 3 },
    trim: { material: std({ bumpPair: trim, roughness: 0.8, bumpScale: 0.8, color: 0xf2eee6 }), uvScale: 2 },
    rubble: { material: std({ bumpPair: rubble, roughness: 0.95, bumpScale: 3 }), uvScale: 3 },
    roofTile: { material: std({ bumpPair: tile, roughness: 0.8, bumpScale: 3, side: THREE.DoubleSide }), uvScale: 2 },
    slate: { material: std({ bumpPair: slate, roughness: 0.6, bumpScale: 1.5, side: THREE.DoubleSide }), uvScale: 2 },
    wood: { material: std({ bumpPair: wood, roughness: 0.85, bumpScale: 1.2 }), uvScale: 2.5 },
    woodDark: { material: std({ bumpPair: woodDark, roughness: 0.8, bumpScale: 1.2 }), uvScale: 2.5 },
    painted: { material: std({ bumpPair: painted, roughness: 0.6, bumpScale: 0.6 }), uvScale: 2.5 },
    cobble: { material: std({ bumpPair: cobble, roughness: 0.9, bumpScale: 3, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), uvScale: 2.5 },
    flagstone: { material: std({ bumpPair: flag, color: 0xc9c0b0, roughness: 0.85, bumpScale: 1.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), uvScale: 4 },
    timber: { material: std({ bumpPair: timber, roughness: 0.9, bumpScale: 1.2 }), uvScale: 3.1 },
    copper: { material: std({ bumpPair: copper, roughness: 0.45, metalness: 0.35, bumpScale: 0.8 }), uvScale: 3 },
    iron: { material: std({ color: 0x26262a, roughness: 0.5, metalness: 0.7 }), uvScale: 1 },
    gold: { material: std({ color: 0xd8a83a, roughness: 0.3, metalness: 1 }), uvScale: 1 },
    plain: { material: std({ roughness: 0.8 }), uvScale: 1 },
    cloth: { material: std({ map: T.awningTex(), roughness: 0.95, side: THREE.DoubleSide }), uvScale: 1 },
    canvas: { material: std({ bumpPair: sailTex, roughness: 0.95, side: THREE.DoubleSide }), uvScale: 3 },
    sail: { material: sail, uvScale: 1, castShadow: true },
    glass: { material: glassDark, uvScale: 1, castShadow: false },
    glassLit: { material: glassLit, uvScale: 1, castShadow: false },
    door: { material: std({ map: T.doorTex(), roughness: 0.7 }), uvScale: 1 },
    shutter: { material: std({ map: T.shutterTex(), roughness: 0.7 }), uvScale: 1 },
    clock: { material: std({ map: T.clockTex(), roughness: 0.5 }), uvScale: 1 },
    rose: { material: rose, uvScale: 1, castShadow: false },
    lamp: { material: lamp, uvScale: 1, castShadow: false },
    rope: { material: std({ color: 0x6b5236, roughness: 1 }), uvScale: 1, castShadow: false },
    foliage: { material: std({ roughness: 0.9, flatShading: false }), uvScale: 1 },
    hull: { material: std({ bumpPair: painted, roughness: 0.7, bumpScale: 1.0, side: THREE.DoubleSide }), uvScale: 2.5 },
    pool: { material: std({ color: 0x3f8f9a, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.8 }), uvScale: 1, castShadow: false },
    dirt: { material: std({ color: 0x8a7458, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), uvScale: 3 },
    straw: { material: std({ bumpPair: woodDark, color: 0xc9a860, roughness: 1, bumpScale: 2 }), uvScale: 1.5 },
  };

  return {
    specs,
    sail,
    flagTextures: { kingdom: T.flagTex('kingdom'), merchant: T.flagTex('merchant'), town: T.flagTex('town') },
    setNight(f: number) {
      glassLit.emissiveIntensity = f * 2.2;
      lamp.emissiveIntensity = 0.15 + f * 5;
      rose.emissiveIntensity = f * 0.9;
    },
  };
}
