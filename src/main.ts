import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import GUI from 'lil-gui';
import { buildWorld } from './world/world';
import { SkySystem } from './world/sky';
import { waterState } from './world/water';
import { SPOTS } from './world/layout';
import { CameraRig } from './controls';
import { PlayerController, stepMover, PHYS } from './game/player';
import { Townsfolk } from './game/npc';
import { FX } from './game/fx/fx';
import { SkillSet } from './game/skills/skill';
import { MagmaHound, debugDogHead } from './game/skills/magma';
import { MagmaBarrage } from './game/skills/magma2';
import { MagmaEruption } from './game/skills/magma3';
import { MagmaMeteor } from './game/skills/magma4';
import { MagmaSlide } from './game/skills/magma0';
import { FORT, STREETS } from './world/layout';
import { TouchUI, isTouch } from './touch';
import { quality, QUALITY, setQuality, type QualityName } from './quality';
import './style.css';

const params = new URLSearchParams(location.search);

const loader = document.getElementById('loading')!;
const bar = document.getElementById('bar')!;
const label = document.getElementById('label')!;
const progress = async (text: string, frac: number) => {
  label.textContent = text;
  bar.style.width = `${Math.round(frac * 100)}%`;
  await new Promise((r) => requestAnimationFrame(() => r(null)));
};

const renderer = new THREE.WebGLRenderer({ antialias: quality.msaa === 0, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, quality.maxPixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = quality.shadows;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.getElementById('app')!.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.3, 30000);
const start = SPOTS[0];
camera.position.set(...start.pos);

const sky = new SkySystem(scene, renderer);

const settings = {
  hours: Number(params.get('t') ?? 17.2),
  advance: false,
  speed: 0.25,
  clouds: 0.42,
  fog: 1,
  waves: waterState.scale,
  shadows: quality.shadows,
  bloom: quality.bloom,
  bloomStrength: 0.32,
  resolution: Math.min(devicePixelRatio, quality.maxPixelRatio),
  /** スローモーション（演出の確認用） */
  timeScale: Number(params.get('slow') ?? 1),
};

async function main() {
  const world = await buildWorld(progress);
  scene.add(world.root);

  // プレイヤーキャラ（グラン通りの広場側に立たせておく）
  const player = new PlayerController(camera, renderer.domElement, world.col, new THREE.Vector3(-20, 0, -44));
  scene.add(player.char.root);
  if (params.get('face')) player.char.setFace(params.get('face')!);
  // 町の人
  const folk = new Townsfolk(world.col, [
    { x: -20, z: -70, r: 17, n: 7 },
    { x: -45, z: 40, r: 14, n: 3 },
    { x: 35, z: 39, r: 10, n: 2 },
    { x: -21, z: -15, r: 4, n: 2 },
    { x: FORT.x, z: FORT.z, r: 9, n: 2 },
  ]);
  scene.add(folk.group);

  const rig = new CameraRig(camera, renderer.domElement, player);

  // 能力：エフェクトとスキル（右下に縦積み。下から 移動 → スキル 1 → … → スキル 4）
  const fx = new FX(world.col);
  scene.add(fx.group);
  const skills = new SkillSet(
    { name: 'マグマ', color: '#ff6a1a' },
    [
      new MagmaSlide(),
      new MagmaHound(),
      new MagmaBarrage(),
      new MagmaEruption(),
      new MagmaMeteor(),
    ],
    { player, camera, scene, col: world.col, fx, folk },
    document.getElementById('hud')!,
  );
  rig.orbit.target.set(...start.target);
  const spot = params.get('spot');
  if (spot) {
    const s = SPOTS.find((q) => q.name === spot) ?? SPOTS[Number(spot)] ?? start;
    camera.position.set(...s.pos);
    rig.orbit.target.set(...s.target);
  }
  // 点検モード：?inspect=建物番号 で、その建物の正面にカメラを置く
  if (params.get('inspect')) {
    const rec = world.buildings[Number(params.get('inspect'))];
    if (rec) {
      const fx = Math.sin(rec.ry), fz = Math.cos(rec.ry);
      const dist = Math.max(rec.size.x, rec.size.y) * 1.3 + 6;
      const side = Number(params.get('side') ?? 0.5);
      const dx = fx * Math.cos(side) - fz * Math.sin(side) * -1, dz = fz * Math.cos(side) + fx * Math.sin(side);
      camera.position.set(rec.center.x + dx * dist, rec.center.y + rec.size.y * 0.35 + 2, rec.center.z + dz * dist);
      rig.orbit.target.copy(rec.center);
    }
  }
  if (params.get('cam')) {
    const c = params.get('cam')!.split(',').map(Number);
    camera.position.set(c[0], c[1], c[2]);
    rig.orbit.target.set(c[3], c[4], c[5]);
  }

  // ポストエフェクト（MSAA 付きの HDR バッファ + ブルーム）
  const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: quality.msaa });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  // 念のため HDR 値を制限（NaN/極端な値が 1 画素でもあるとブルームが画面全体を白く滲ませる）
  composer.addPass(new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
      void main(){ vec4 c = texture2D(tDiffuse, vUv);
        if (any(isnan(c)) || any(isinf(c))) c = vec4(0.0, 0.0, 0.0, 1.0);
        gl_FragColor = vec4(clamp(c.rgb, 0.0, 40.0), c.a); }`,
  }));
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), settings.bloomStrength, 0.3, 1.6);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const resize = () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(settings.resolution);
    renderer.setSize(innerWidth, innerHeight);
    composer.setPixelRatio(settings.resolution);
    composer.setSize(innerWidth, innerHeight);
    fx.setViewport(innerHeight * settings.resolution, camera.fov);
  };
  addEventListener('resize', resize);
  resize();

  // ---- UI ----
  const gui = new GUI({ title: 'ステージ設定' });
  const fT = gui.addFolder('時刻と天候');
  const hoursCtl = fT.add(settings, 'hours', 0, 24, 0.05).name('時刻');
  fT.add(settings, 'advance').name('時間を進める');
  fT.add(settings, 'speed', 0.02, 2, 0.01).name('進む速さ (時/秒)');
  fT.add(settings, 'clouds', 0, 1, 0.01).name('雲の量').onChange((v: number) => { sky.sky.material.uniforms.cloudCoverage.value = v; });
  fT.add(settings, 'fog', 0, 3, 0.01).name('もや').onChange((v: number) => { sky.fogBase = 0.0011 * v; });
  fT.add(settings, 'waves', 0, 1.6, 0.01).name('波の高さ').onChange((v: number) => { waterState.scale = v; });
  const presets = { 夜明け: 5.9, 朝: 8.5, 正午: 12.5, 夕暮れ: 17.6, 夜: 22 };
  const pre = { preset: '' };
  fT.add(pre, 'preset', Object.keys(presets)).name('プリセット').onChange((k: keyof typeof presets) => { settings.hours = presets[k]; hoursCtl.updateDisplay(); });
  const fG = gui.addFolder('画質');
  const qObj = { quality: quality.name };
  fG.add(qObj, 'quality', { 高: 'high', 標準: 'medium', 軽量: 'low' }).name('画質プリセット（読み込み直し）').onChange((q: QualityName) => setQuality(q));
  void QUALITY;
  fG.add(settings, 'shadows').name('影').onChange((v: boolean) => { sky.sun.castShadow = v; renderer.shadowMap.enabled = v; scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.needsUpdate = true; }); });
  fG.add(settings, 'bloom').name('ブルーム（光のにじみ）');
  fG.add(settings, 'bloomStrength', 0, 2, 0.01).name('ブルーム強度').onChange((v: number) => { bloom.strength = v; });
  fG.add(settings, 'resolution', 0.5, 2, 0.25).name('解像度').onChange(resize);
  gui.add(settings, 'timeScale', 0.05, 1, 0.05).name('時間の速さ（スロー）');
  const modeObj = { mode: 'orbit' };
  const modeCtl = gui.add(modeObj, 'mode', { 俯瞰: 'orbit', 飛行: 'fly', キャラ操作: 'play' }).name('視点 [1/2/3]').onChange((m: 'orbit' | 'fly' | 'play') => rig.setMode(m));
  // キャラの見た目
  const fC = gui.addFolder('キャラ');
  const look = {
    shirt: '#' + player.char.outfit.shirt.toString(16).padStart(6, '0'),
    pants: '#' + player.char.outfit.pants.toString(16).padStart(6, '0'),
    skin: '#' + player.char.outfit.skin.toString(16).padStart(6, '0'),
    face: () => faceInput.click(),
    here: () => {
      const p = new THREE.Vector3();
      rig.focus(p);
      player.teleport(p);
    },
  };
  fC.addColor(look, 'shirt').name('シャツ').onChange((v: string) => player.char.setOutfit({ shirt: parseInt(v.slice(1), 16) }));
  fC.addColor(look, 'pants').name('ズボン').onChange((v: string) => player.char.setOutfit({ pants: parseInt(v.slice(1), 16) }));
  fC.addColor(look, 'skin').name('肌').onChange((v: string) => player.char.setOutfit({ skin: parseInt(v.slice(1), 16) }));
  fC.add(look, 'face').name('顔の画像を貼る…');
  fC.add(look, 'here').name('画面中央へキャラを移動');
  player.onRunToggle = () => updateHelp();
  // 当たり判定の表示（点検用）
  const dbg = { show: params.has('colliders') };
  let dbgLines: THREE.LineSegments | null = null;
  const dbgCenter = new THREE.Vector3(1e9, 0, 0);
  const refreshDebug = (force = false) => {
    const c = new THREE.Vector3();
    rig.focus(c);
    if (!dbg.show) {
      if (dbgLines) { scene.remove(dbgLines); dbgLines.geometry.dispose(); dbgLines = null; }
      return;
    }
    if (!force && dbgLines && c.distanceTo(dbgCenter) < 40) return;
    if (dbgLines) { scene.remove(dbgLines); dbgLines.geometry.dispose(); }
    dbgLines = world.col.debugLines(c, 110);
    dbgCenter.copy(c);
    scene.add(dbgLines);
  };
  gui.add(dbg, 'show').name('当たり判定を表示 [H]').onChange(() => refreshDebug(true)).listen();
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyH' && !e.repeat) { dbg.show = !dbg.show; refreshDebug(true); }
  });
  const faceInput = document.createElement('input');
  faceInput.type = 'file';
  faceInput.accept = 'image/*';
  const loadFace = (f?: File) => {
    if (!f || !f.type.startsWith('image/')) return;
    const url = URL.createObjectURL(f);
    player.char.setFace(url);
  };
  faceInput.onchange = () => loadFace(faceInput.files?.[0]);
  // 画像をドラッグ＆ドロップしても顔になる
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => { e.preventDefault(); loadFace(e.dataTransfer?.files?.[0]); });
  rig.onModeChange = (m) => { modeObj.mode = m; modeCtl.updateDisplay(); updateHelp(); };
  if (params.has('nogui')) gui.hide();
  if (isTouch) gui.close();

  // 名所ボタン
  const spots = document.getElementById('spots')!;
  const playBtn = document.createElement('button');
  playBtn.textContent = '▶ キャラ操作';
  playBtn.className = 'play';
  playBtn.onclick = () => rig.setMode('play');
  spots.appendChild(playBtn);
  for (const s of SPOTS) {
    const btn = document.createElement('button');
    btn.textContent = s.name;
    btn.onclick = () => rig.flyTo(new THREE.Vector3(...s.pos), new THREE.Vector3(...s.target));
    spots.appendChild(btn);
  }
  const help = document.getElementById('help')!;
  const updateHelp = () => {
    help.innerHTML = rig.mode === 'orbit'
      ? '<b>俯瞰</b> ドラッグ: 回転 / 右ドラッグ: 移動 / ホイール: ズーム　<kbd>2</kbd> 飛行 <kbd>3</kbd> キャラ操作'
      : rig.mode === 'fly'
        ? '<b>飛行</b> クリックで視点操作 / <kbd>W A S D</kbd> 移動 <kbd>E</kbd><kbd>Q</kbd> 上下 <kbd>Shift</kbd> 加速 / <kbd>1</kbd> 俯瞰'
        : `<b>キャラ操作</b> クリックで視点操作 / <kbd>W A S D</kbd> ${player.autoRun ? '走る' : '歩く'} <kbd>Shift</kbd> ${player.autoRun ? '歩く' : '走る'} <kbd>R</kbd> 走る/歩く切替 <kbd>Space</kbd> ジャンプ / <kbd>1</kbd>〜<kbd>4</kbd>・左クリック スキル <kbd>Q</kbd> マグマ滑り ON/OFF（壁へ進むと貼り付き、<kbd>Space</kbd> で離れる） / <kbd>Tab</kbd> 俯瞰へ`;
  };
  updateHelp();
  const info = document.getElementById('info')!;
  const st = world.stats;

  // スマホ：操作UIを出して、最初からキャラ操作で始める
  if (isTouch) {
    new TouchUI(player, document.getElementById('hud')!.parentElement!);
    rig.setMode('play');
  }
  loader.classList.add('done');
  setTimeout(() => loader.remove(), 900);

  const clock = new THREE.Timer();
  let t = 0;
  let fpsAcc = 0, fpsN = 0, fps = 0;
  const focus = new THREE.Vector3();
  const lightCol = new THREE.Color();
  renderer.info.autoReset = false;
  const loop = () => {
    renderer.info.reset();
    clock.update();
    const dt = Math.min(0.05, clock.getDelta()) * settings.timeScale;
    t += dt;
    if (settings.advance) {
      settings.hours = (settings.hours + dt * settings.speed) % 24;
      hoursCtl.updateDisplay();
    }
    player.update(dt);
    rig.update(dt);
    folk.update(dt, camera.position);
    skills.update(dt);
    fx.update(dt);
    rig.focus(focus);
    refreshDebug();
    sky.update(settings.hours, focus, camera, t);
    lightCol.copy(sky.sun.color).multiplyScalar(0.35 + sky.day * 0.65).lerp(new THREE.Color(0.25, 0.28, 0.35), sky.night * 0.8);
    world.update(t, sky.night, lightCol);
    if (settings.bloom && quality.msaa >= 0) composer.render(); else renderer.render(scene, camera);
    fpsAcc += dt; fpsN++;
    if (fpsAcc > 0.5) {
      fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0;
      const h = Math.floor(settings.hours), m = Math.floor((settings.hours % 1) * 60);
      info.textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}  ·  ${fps.toFixed(0)} fps  ·  建物 ${st.buildings} 棟  ·  木 ${st.trees} 本  ·  船 ${st.ships} 隻  ·  描画 ${renderer.info.render.calls} 回/フレーム`;
    }
    requestAnimationFrame(loop);
  };
  loop();
  if (params.get('mode') === 'play') rig.setMode('play');
  (window as unknown as { __stage: unknown }).__stage = { world, camera, rig, settings, renderer, scene, player, folk, fx, skills, sky, debug: { debugDogHead, STREETS, stepMover, PHYS, V3: THREE.Vector3, THREE } };
}

main().catch((e) => {
  label.textContent = `エラー: ${e?.message ?? e}`;
  console.error(e);
});
