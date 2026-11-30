import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { smoothstep, clamp } from '../core/noise';
import { quality } from '../quality';

/**
 * 空・太陽・月・星・霧・環境光を時刻（0..24 時）から一括で決める。
 */
export class SkySystem {
  sky: Sky;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  sunDir = new THREE.Vector3();
  night = 0;
  day = 1;
  private stars: THREE.Points;
  private moon: THREE.Mesh;
  private envScene = new THREE.Scene();
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private lastEnvTime = -100;
  private lastEnvClouds = -1;
  fog: THREE.FogExp2;
  fogBase = 0.0011;
  private probeRT = new THREE.WebGLRenderTarget(8, 8, { type: THREE.FloatType });
  private probeCam = new THREE.PerspectiveCamera(20, 1, 1, 40000);
  private probeBuf = new Float32Array(8 * 8 * 4);
  private horizon = new THREE.Color(0.7, 0.78, 0.88);
  exposure = 1.0;

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer) {
    this.sky = new Sky();
    this.sky.scale.setScalar(20000);
    this.sky.name = 'sky';
    const u = this.sky.material.uniforms;
    u.turbidity.value = 5;
    u.rayleigh.value = 1.4;
    // 太陽のまわりのにじみ（Mie 散乱）：係数を下げ、指向性を下げて円盤の周りが広く白く光らないようにする
    u.mieCoefficient.value = 0.0018;
    u.mieDirectionalG.value = 0.7;
    u.cloudCoverage.value = 0.42;
    u.cloudDensity.value = 0.5;
    u.cloudScale.value = 0.00022;
    // 空の輝度を物理ライティングのスケールに合わせる（ブルームと環境反射が白飛びしないように）
    u.uSkyScale = { value: 0.08 };
    u.uFogColor = { value: new THREE.Color(0.7, 0.78, 0.88) };
    u.uFogMix = { value: 1 };
    u.uSunCap = { value: 1.1 }; // 太陽まわりの最大の明るさ（これ以上は白飛びするので頭打ちにする）
    const skyMat = this.sky.material;
    skyMat.fragmentShader = skyMat.fragmentShader
      .replace('uniform float time;', 'uniform float time;\nuniform float uSkyScale;\nuniform float uSunCap;\nuniform vec3 uFogColor;\nuniform float uFogMix;')
      .replace('gl_FragColor = vec4( texColor, 1.0 );', `vec3 fdir = normalize( vWorldPosition - cameraPosition );
      float hz = 1.0 - smoothstep( -0.02, 0.16, fdir.y );
      // 太陽の方向だけ明るさを抑える（まぶしさ対策）。環境反射用の描画（uFogMix = 0）には掛けない
      float sunCos = dot( fdir, normalize( vSunDirection ) );
      float nearSun = smoothstep( 0.9, 0.9995, sunCos ) * uFogMix;
      vec3 skyCol = texColor * uSkyScale;
      float lum = dot( skyCol, vec3( 0.3, 0.59, 0.11 ) );
      skyCol *= mix( 1.0, min( 1.0, uSunCap / max( lum, 1e-4 ) ), nearSun );
      gl_FragColor = vec4( mix( skyCol, uFogColor, hz * uFogMix ), 1.0 );`);
    // 遠クリップ面ぎりぎりで一部の三角形が欠ける問題を避ける：球にして z をわずかに手前へ
    skyMat.vertexShader = skyMat.vertexShader.replace('gl_Position.z = gl_Position.w;', 'gl_Position.z = gl_Position.w * 0.99995;');
    this.sky.geometry.dispose();
    (this.sky as THREE.Mesh).geometry = new THREE.SphereGeometry(0.5, 48, 24);
    skyMat.needsUpdate = true;
    scene.add(this.sky);

    const envSky = new THREE.Mesh(this.sky.geometry, this.sky.material);
    envSky.scale.setScalar(20000);
    this.envScene.add(envSky);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.shadow.mapSize.set(quality.shadowMap, quality.shadowMap);
    this.sun.castShadow = quality.shadows;
    const sc = this.sun.shadow.camera;
    const SR = quality.shadowRange;
    sc.left = -SR; sc.right = SR; sc.top = SR; sc.bottom = -SR;
    sc.near = 10; sc.far = 1400;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x6b5a40, 0.6);
    scene.add(this.hemi);

    // 星空
    const n = 2600;
    const sp = new Float32Array(n * 3);
    const ss = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const u1 = Math.random(), u2 = Math.random();
      const th = u1 * Math.PI * 2;
      const y = 0.05 + u2 * 0.95;
      const r = Math.sqrt(1 - y * y);
      sp[i * 3] = Math.cos(th) * r * 9000;
      sp[i * 3 + 1] = y * 9000;
      sp[i * 3 + 2] = Math.sin(th) * r * 9000;
      ss[i] = Math.random() ** 3 * 3 + 0.6;
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    sg.setAttribute('size', new THREE.BufferAttribute(ss, 1));
    const sm = new THREE.ShaderMaterial({
      uniforms: { uAlpha: { value: 0 }, uTime: { value: 0 } },
      vertexShader: `attribute float size; varying float vS; uniform float uTime;
        void main(){ vS = size; vec4 mv = modelViewMatrix * vec4(position,1.0);
        gl_PointSize = size * (1.0 + 0.25 * sin(uTime * 3.0 + position.x)); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uAlpha; varying float vS;
        void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d);
        gl_FragColor = vec4(vec3(0.85, 0.9, 1.0) * (0.6 + vS * 0.3), a * uAlpha); }`,
      transparent: true, depthWrite: false, fog: false,
    });
    this.stars = new THREE.Points(sg, sm);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -1;
    scene.add(this.stars);

    // 月
    const mc = document.createElement('canvas');
    mc.width = mc.height = 128;
    const g = mc.getContext('2d')!;
    const grd = g.createRadialGradient(64, 64, 20, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,250,235,1)');
    grd.addColorStop(0.45, 'rgba(240,235,220,1)');
    grd.addColorStop(0.5, 'rgba(200,210,255,0.35)');
    grd.addColorStop(1, 'rgba(160,180,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    g.fillStyle = 'rgba(150,150,140,0.35)';
    for (const [x, y, r] of [[52, 50, 9], [74, 70, 12], [60, 80, 6], [80, 48, 5]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
    const mt = new THREE.CanvasTexture(mc);
    mt.colorSpace = THREE.SRGBColorSpace;
    this.moon = new THREE.Mesh(
      new THREE.PlaneGeometry(420, 420),
      new THREE.MeshBasicMaterial({ map: mt, transparent: true, depthWrite: false, fog: false, color: 0xffffff }),
    );
    this.moon.renderOrder = -1;
    scene.add(this.moon);

    this.fog = new THREE.FogExp2(0xbfd0e0, this.fogBase);
    scene.fog = this.fog;
  }

  /** 空を東西南北の地平線方向に描いて平均色を取る（霧の色に使う） */
  private sampleHorizon() {
    const samples: THREE.Color[] = [];
    const prevTarget = this.renderer.getRenderTarget();
    const prevFog = this.envScene.fog;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      this.probeCam.position.set(0, 0, 0);
      this.probeCam.lookAt(Math.sin(a), 0.035, Math.cos(a));
      this.renderer.setRenderTarget(this.probeRT);
      this.renderer.render(this.envScene, this.probeCam);
      this.renderer.readRenderTargetPixels(this.probeRT, 0, 0, 8, 8, this.probeBuf);
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < 64; k++) { r += this.probeBuf[k * 4]; g += this.probeBuf[k * 4 + 1]; b += this.probeBuf[k * 4 + 2]; }
      samples.push(new THREE.Color(r / 64, g / 64, b / 64));
    }
    // 太陽の方向は明るすぎるので、最も明るい方向を除いて平均する
    samples.sort((a, c) => a.r + a.g + a.b - (c.r + c.g + c.b));
    const acc = new THREE.Color(0, 0, 0);
    for (let i = 0; i < 3; i++) acc.add(samples[i].clone().multiplyScalar(1 / 4));
    // 太陽方向は明るすぎるので、他の平均の 1.4 倍までに抑える
    const lum = (c: THREE.Color) => c.r * 0.3 + c.g * 0.59 + c.b * 0.11;
    const cap = (lum(acc) * 4 / 3) * 1.4;
    const br = samples[3].clone();
    if (lum(br) > cap) br.multiplyScalar(cap / lum(br));
    acc.add(br.multiplyScalar(1 / 4));
    this.renderer.setRenderTarget(prevTarget);
    this.envScene.fog = prevFog;
    // 夜でも真っ黒にならないよう下限を設ける
    this.horizon.setRGB(Math.max(acc.r, 0.012), Math.max(acc.g, 0.016), Math.max(acc.b, 0.03));
  }

  /** hours: 0..24 */
  update(hours: number, focus: THREE.Vector3, camera: THREE.Camera, time: number) {
    const a = ((hours - 6) / 12) * Math.PI;
    const tilt = THREE.MathUtils.degToRad(36);
    this.sunDir.set(Math.cos(a), Math.sin(a) * Math.cos(tilt), Math.sin(a) * Math.sin(tilt)).normalize();
    const sy = this.sunDir.y;
    this.day = smoothstep(-0.06, 0.18, sy);
    this.night = 1 - smoothstep(-0.16, 0.02, sy);
    const golden = (1 - smoothstep(0.02, 0.35, sy)) * smoothstep(-0.1, 0.02, sy);

    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir);
    u.rayleigh.value = 1.2 + golden * 1.8;
    u.turbidity.value = 4 + golden * 4;
    u.time.value = time;
    // 低い太陽では空全体が暗くなるので、夕焼け・朝焼けの空を少し持ち上げる
    u.uSkyScale.value = 0.08 * (1 + golden * 0.6);
    u.uSunCap.value = 1.1 - golden * 0.35;
    u.showSunDisc.value = sy > -0.05 ? 1 : 0;

    const moonDir = new THREE.Vector3(-this.sunDir.x, Math.max(0.25, -this.sunDir.y), -this.sunDir.z * 0.6 + 0.2).normalize();
    const lightDir = this.night > 0.5 ? moonDir : this.sunDir;

    // 主光源（昼は太陽・夜は月）
    const sunCol = new THREE.Color(1, 0.5, 0.28).lerp(new THREE.Color(1, 0.96, 0.9), smoothstep(0.0, 0.45, sy));
    if (this.night > 0.5) {
      this.sun.color.setRGB(0.55, 0.65, 1.0);
      this.sun.intensity = 0.38 * this.night;
    } else {
      this.sun.color.copy(sunCol);
      this.sun.intensity = 2.8 * this.day * (1 + golden * 0.25);
    }
    // 影カメラは注視点の周りに追従（テクセル単位でスナップしてチラつきを防ぐ）
    const snap = (2 * quality.shadowRange) / quality.shadowMap;
    const fx = Math.round(focus.x / snap) * snap, fz = Math.round(focus.z / snap) * snap;
    this.sun.target.position.set(fx, focus.y, fz);
    this.sun.position.set(fx, focus.y, fz).addScaledVector(lightDir, 600);
    this.sun.target.updateMatrixWorld();

    // 半球光
    const skyCol = new THREE.Color(0.62, 0.75, 1.0).lerp(new THREE.Color(1.0, 0.7, 0.55), golden * 0.6);
    skyCol.lerp(new THREE.Color(0.12, 0.16, 0.3), this.night);
    this.hemi.color.copy(skyCol);
    this.hemi.groundColor.setRGB(0.42, 0.36, 0.28).lerp(new THREE.Color(0.05, 0.05, 0.08), this.night);
    this.hemi.intensity = 0.35 + this.day * 0.55 + this.night * 0.25;

    // 霧（地平線のもや）：空の地平線の色を実測して合わせる
    this.fog.color.copy(this.horizon);
    u.uFogColor.value.copy(this.horizon);
    this.fog.density = this.fogBase * (1 + golden * 0.15 + this.night * 0.2);

    // 星と月
    (this.stars.material as THREE.ShaderMaterial).uniforms.uAlpha.value = this.night;
    (this.stars.material as THREE.ShaderMaterial).uniforms.uTime.value = time;
    this.stars.position.copy(camera.position);
    this.moon.position.copy(camera.position).addScaledVector(moonDir, 8000);
    this.moon.lookAt(camera.position);
    (this.moon.material as THREE.MeshBasicMaterial).opacity = clamp(this.night * 1.2, 0, 1);
    this.moon.visible = this.night > 0.01;
    this.sky.position.copy(camera.position);

    // 露出
    this.renderer.toneMappingExposure = this.exposure * (1 + this.night * 0.9 + golden * 0.3);

    // 環境マップ（反射）を時刻が変わったら更新
    const cc = u.cloudCoverage.value as number;
    if (Math.abs(hours - this.lastEnvTime) > 0.2 || Math.abs(cc - this.lastEnvClouds) > 0.02) {
      this.lastEnvTime = hours;
      this.lastEnvClouds = cc;
      const old = this.envRT;
      u.uFogMix.value = 0; // 反射と霧色の計測には生の空を使う
      this.envRT = this.pmrem.fromScene(this.envScene, 0, 1, 30000);
      this.scene.environment = this.envRT.texture;
      this.scene.environmentIntensity = 1.0;
      old?.dispose();
      this.sampleHorizon();
      u.uFogMix.value = 1;
    }
  }
}
