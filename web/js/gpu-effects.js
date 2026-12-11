/**
 * @file 3D表示の負荷を GPU 側へ移すための部品です。
 *
 * - `GpuParticles`：煙・炎の粒。発生時刻・初速・色を GPU に1度だけ送り、
 *   位置・大きさ・濃さは頂点シェーダーが時刻から計算します（毎フレームの CPU 計算・転送なし）。
 * - `GpuFloorMarks`：キャタピラ跡・焦げ跡。GPU 上の画像（レンダーターゲット）に直接描き足します
 *   （2D キャンバスを毎回 GPU へ送り直さない）。
 * - `mergeByMaterial`：戦車の部品を材質ごとに1つの形へまとめ、描画回数（影の描画も含む）を減らします。
 * - `fitShadowCamera`：影を作るカメラの範囲を盤面ぴったりにします（同じ解像度で影がくっきり）。
 *
 * @module public/gpu-effects
 */

import { WIDTH, HEIGHT } from '../shared/constants.js';

const THREE = window.THREE;

// ───────── 煙・炎の粒 ─────────

/** 1秒あたりの減速（元の「毎フレーム ×0.93 / ×0.96」を60fps換算で時間の式にしたもの）。 */
const DRAG_H = -60 * Math.log(0.93);
const DRAG_V = -60 * Math.log(0.96);

const PARTICLE_VERTEX = `
  uniform float uTime;
  uniform float uScale;
  uniform float uMaxSize;
  attribute vec3 aVel;
  attribute vec3 aColor;
  attribute vec2 aSize;
  attribute vec2 aLife;
  attribute float aOpacity;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float age = uTime - aLife.x;
    if (age < 0.0 || age >= aLife.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
    float k = age / aLife.y;
    vec3 drift = vec3(aVel.x * (1.0 - exp(-${DRAG_H.toFixed(5)} * age)) / ${DRAG_H.toFixed(5)},
                      aVel.y * (1.0 - exp(-${DRAG_V.toFixed(5)} * age)) / ${DRAG_V.toFixed(5)},
                      aVel.z * (1.0 - exp(-${DRAG_H.toFixed(5)} * age)) / ${DRAG_H.toFixed(5)});
    vec4 mv = modelViewMatrix * vec4(position + drift, 1.0);
    gl_Position = projectionMatrix * mv;
    float size = aSize.x + (aSize.y - aSize.x) * sqrt(k);
    gl_PointSize = min(uMaxSize, size * uScale / -mv.z);
    vColor = aColor;
    vAlpha = aOpacity * (1.0 - k);
  }`;

const PARTICLE_FRAGMENT = `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float r = length(gl_PointCoord * 2.0 - 1.0);
    if (r > 1.0) discard;
    // 元のスプライト画像（放射グラデーション）と同じ濃さの変化
    float a = r < 0.2 ? mix(1.0, 0.92, r / 0.2) : r < 0.63 ? mix(0.92, 0.24, (r - 0.2) / 0.43) : mix(0.24, 0.0, (r - 0.63) / 0.37);
    gl_FragColor = vec4(vColor, a * vAlpha);
  }`;

class ParticleBatch {
  constructor(scene, capacity, blending, maxPointSize) {
    this.capacity = capacity;
    this.next = 0;
    this.dirtyFrom = Infinity;
    this.dirtyTo = -1;
    const g = new THREE.BufferGeometry();
    const attr = (name, size, fill = 0) => {
      const a = new THREE.BufferAttribute(new Float32Array(capacity * size).fill(fill), size);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.position = attr('position', 3);
    this.vel = attr('aVel', 3);
    this.color = attr('aColor', 3);
    this.size = attr('aSize', 2);
    this.life = attr('aLife', 2, -1e6);
    this.opacity = attr('aOpacity', 1);
    this.attrs = [this.position, this.vel, this.color, this.size, this.life, this.opacity];
    this.material = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 1 }, uMaxSize: { value: maxPointSize } },
      vertexShader: PARTICLE_VERTEX, fragmentShader: PARTICLE_FRAGMENT,
      transparent: true, depthWrite: false, blending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    scene.add(this.points);
  }

  spawn(time, x, y, z, color, size0, size1, life, opacity, vx, vy, vz) {
    const i = this.next;
    this.next = (i + 1) % this.capacity;
    this.position.array.set([x, y, z], i * 3);
    this.vel.array.set([vx, vy, vz], i * 3);
    this.color.array.set([((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255], i * 3);
    this.size.array.set([size0, size1], i * 2);
    this.life.array.set([time, life], i * 2);
    this.opacity.array[i] = opacity;
    this.dirtyFrom = Math.min(this.dirtyFrom, i);
    this.dirtyTo = Math.max(this.dirtyTo, i);
  }

  /** この1フレームで書き換えた範囲だけ GPU へ送ります。 */
  flush(time, scale) {
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uScale.value = scale;
    if (this.dirtyTo < 0) return;
    for (const a of this.attrs) {
      a.updateRange.offset = this.dirtyFrom * a.itemSize;
      a.updateRange.count = (this.dirtyTo - this.dirtyFrom + 1) * a.itemSize;
      a.needsUpdate = true;
    }
    this.dirtyFrom = Infinity;
    this.dirtyTo = -1;
  }
}

export class GpuParticles {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.WebGLRenderer} renderer
   */
  constructor(scene, renderer) {
    const gl = renderer.getContext();
    const maxPoint = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)?.[1] ?? 256;
    this.time = 0;
    this.smoke = new ParticleBatch(scene, 3072, THREE.NormalBlending, maxPoint);
    this.glow = new ParticleBatch(scene, 2048, THREE.AdditiveBlending, maxPoint);
    this.renderer = renderer;
  }

  /** 元の spawnParticle と同じ引数（大きさはスプライトの幅＝ワールド単位）。 */
  spawn(x, y, z, color, size0, size1, life, opacity, velocity = [0, 0, 0], glow = false) {
    (glow ? this.glow : this.smoke).spawn(this.time, x, y, z, color, size0, size1, life, opacity, velocity[0], velocity[1], velocity[2]);
  }

  /** 時刻を進め、カメラに合わせて大きさの換算値を更新します。 */
  update(dt, camera) {
    this.time += dt;
    const size = this.renderer.getDrawingBufferSize(TMP_SIZE);
    const scale = camera.projectionMatrix.elements[5] * size.y / 2;
    this.smoke.flush(this.time, scale);
    this.glow.flush(this.time, scale);
  }
}
const TMP_SIZE = new THREE.Vector2();

// ───────── 床の跡 ─────────

const STAMP_VERTEX = `
  attribute vec2 aCenter;
  attribute vec2 aSize;
  attribute float aAngle;
  attribute float aKind;
  attribute float aRound;
  attribute vec4 aColor;
  varying vec2 vLocal;
  varying vec2 vSize;
  varying float vKind;
  varying float vRound;
  varying vec4 vColor;
  void main() {
    vec2 local = position.xy * aSize;
    float c = cos(aAngle), s = sin(aAngle);
    vec2 world = aCenter + vec2(local.x * c - local.y * s, local.x * s + local.y * c);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
    vLocal = local; vSize = aSize; vKind = aKind; vRound = aRound; vColor = aColor;
  }`;

const STAMP_FRAGMENT = `
  varying vec2 vLocal;
  varying vec2 vSize;
  varying float vKind;
  varying float vRound;
  varying vec4 vColor;
  void main() {
    float a;
    if (vKind < 0.5) {
      // 角の丸い四角（線もこれで描く）。画像は1マス=2画素なので距離を2倍して輪郭をなめらかに
      vec2 q = abs(vLocal) - (vSize * 0.5 - vRound);
      float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - vRound;
      a = clamp(0.5 - d * 2.0, 0.0, 1.0);
    } else {
      a = clamp(1.0 - length(vLocal) / (vSize.x * 0.5), 0.0, 1.0);
    }
    gl_FragColor = vec4(vColor.rgb, vColor.a * a);
  }`;

const MARKS_FRAGMENT = `
  uniform sampler2D uMarks;
  varying vec2 vUv;
  void main() {
    vec4 t = texture2D(uMarks, vUv);
    if (t.a < 0.002) discard;
    gl_FragColor = vec4(t.rgb / t.a, t.a); // 描き足すときに色へ濃さを掛けてあるので戻す
  }`;

const UV_VERTEX = `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const MAX_STAMPS = 512;

export class GpuFloorMarks {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {module:public/floor-marks.FloorMarks} source 跡の記録（2D表示と共通）
   */
  constructor(renderer, source) {
    this.renderer = renderer;
    this.source = source;
    this.target = new THREE.WebGLRenderTarget(WIDTH * 2, HEIGHT * 2, { depthBuffer: false, stencilBuffer: false });
    this.camera = new THREE.OrthographicCamera(0, WIDTH, 0, HEIGHT, -1, 1);
    this.scene = new THREE.Scene();

    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.setAttribute('position', base.getAttribute('position'));
    const inst = (name, size) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX_STAMPS * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.a = { center: inst('aCenter', 2), size: inst('aSize', 2), angle: inst('aAngle', 1), kind: inst('aKind', 1), round: inst('aRound', 1), color: inst('aColor', 4) };
    g.instanceCount = 0;
    this.geometry = g;
    const stamps = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: STAMP_VERTEX, fragmentShader: STAMP_FRAGMENT, transparent: true, depthTest: false, depthWrite: false,
      side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    }));
    stamps.frustumCulled = false;
    this.scene.add(stamps);

    // 2D表示中に溜まりすぎたときなどは、2Dのキャンバスから1度だけ写し直す
    this.canvasTexture = new THREE.CanvasTexture(source.canvas);
    this.copyScene = new THREE.Scene();
    const copy = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), new THREE.ShaderMaterial({
      uniforms: { uMap: { value: this.canvasTexture } },
      vertexShader: UV_VERTEX,
      fragmentShader: 'uniform sampler2D uMap; varying vec2 vUv; void main(){ vec4 t = texture2D(uMap, vec2(vUv.x, 1.0 - vUv.y)); gl_FragColor = vec4(t.rgb * t.a, t.a); }',
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NoBlending,
    }));
    copy.position.set(WIDTH / 2, HEIGHT / 2, 0);
    this.copyScene.add(copy);

    /** 床に貼る板（3D シーンに追加して使う）。 */
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), new THREE.ShaderMaterial({
      uniforms: { uMarks: { value: this.target.texture } },
      vertexShader: UV_VERTEX, fragmentShader: MARKS_FRAGMENT, transparent: true, depthWrite: false,
    }));
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = 0.4;
    this.needsCopy = true;
    source.gpuOps = [];
  }

  /** 溜まった跡を GPU 上の画像へ描き足します。毎フレーム、シーンを描く前に呼びます。 */
  update() {
    const ops = this.source.gpuOps;
    const r = this.renderer;
    if (this.source.gpuOverflow) { this.source.gpuOverflow = false; this.needsCopy = true; ops.length = 0; }
    if (!this.needsCopy && !ops.length) return;
    const prevTarget = r.getRenderTarget(), prevAuto = r.autoClear;
    const prevColor = r.getClearColor(new THREE.Color()), prevAlpha = r.getClearAlpha();
    r.setRenderTarget(this.target);
    r.autoClear = false;
    if (this.needsCopy) {
      this.needsCopy = false;
      this.canvasTexture.needsUpdate = true;
      r.render(this.copyScene, this.camera);
    }
    const start = ops.findLastIndex((op) => op.k === 'clear');
    if (start >= 0) { r.setClearColor(0x000000, 0); r.clear(true, false, false); }
    for (let i = start + 1; i < ops.length;) {
      const { n, next } = this.fill(ops, i);
      i = next;
      this.geometry.instanceCount = n;
      if (n) r.render(this.scene, this.camera);
    }
    ops.length = 0;
    r.setRenderTarget(prevTarget);
    r.autoClear = prevAuto;
    r.setClearColor(prevColor, prevAlpha);
  }

  /** ops[from] から詰められるだけ詰めて、{ 個数, 次の位置 } を返します。 */
  fill(ops, from) {
    const { center, size, angle, kind, round, color } = this.a;
    let n = 0;
    const put = (x, y, w, h, ang, k, rnd, rgba) => {
      center.array.set([x, y], n * 2); size.array.set([w, h], n * 2);
      angle.array[n] = ang; kind.array[n] = k; round.array[n] = rnd; color.array.set(rgba, n * 4);
      n++;
    };
    let i = from;
    for (; i < ops.length && n <= MAX_STAMPS - 2; i++) {
      const op = ops[i];
      if (op.k === 'tread') {
        const c = Math.cos(op.a), s = Math.sin(op.a);
        for (const side of [-13, 13]) put(op.x - s * side, op.y + c * side, 5, 7, op.a, 0, 0, TREAD);
      } else if (op.k === 'cross') {
        for (const ang of [Math.PI / 4, -Math.PI / 4]) put(op.x, op.y, 24 * Math.SQRT2 + 7, 7, ang, 0, 3.5, CROSS);
      } else if (op.k === 'scorch') {
        put(op.x, op.y, op.r * 2, op.r * 2, 0, 1, 0, SCORCH);
      }
    }
    for (const a of Object.values(this.a)) { a.needsUpdate = true; a.updateRange.offset = 0; a.updateRange.count = n * a.itemSize; }
    return { n, next: i };
  }
}
const TREAD = [90 / 255, 58 / 255, 25 / 255, 0.2];
const CROSS = [30 / 255, 22 / 255, 12 / 255, 0.75];
const SCORCH = [35 / 255, 22 / 255, 10 / 255, 0.45];

// ───────── 部品をまとめる ─────────

/**
 * グループの直下の Mesh を材質ごとに1つの形へまとめます（InstancedMesh はそのまま）。
 * 部品が多い戦車は、まとめると描画回数が数十分の一になります。
 * @param {THREE.Group} group
 * @returns {THREE.BufferGeometry[]} 作った形（捨てるときに dispose する）
 */
export function mergeByMaterial(group) {
  const buckets = new Map();
  for (const child of [...group.children]) {
    if (!child.isMesh || child.isInstancedMesh) continue;
    child.updateMatrix();
    const geo = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone();
    geo.applyMatrix4(child.matrix);
    if (!buckets.has(child.material)) buckets.set(child.material, []);
    buckets.get(child.material).push(geo);
    group.remove(child);
  }
  const made = [];
  for (const [material, geos] of buckets) {
    const merged = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) {
      if (!geos.every((g) => g.getAttribute(name))) continue;
      const size = geos[0].getAttribute(name).itemSize;
      const total = geos.reduce((n, g) => n + g.getAttribute(name).count, 0);
      const array = new Float32Array(total * size);
      let offset = 0;
      for (const g of geos) { array.set(g.getAttribute(name).array, offset); offset += g.getAttribute(name).array.length; }
      merged.setAttribute(name, new THREE.BufferAttribute(array, size));
    }
    for (const g of geos) g.dispose();
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    made.push(merged);
  }
  return made;
}

// ───────── 影の範囲 ─────────

/**
 * 平行光の影カメラの範囲を、盤面（と高さ maxHeight まで）がちょうど入る大きさにします。
 * @param {THREE.DirectionalLight} light
 * @param {number} maxHeight 影を落とす物の最も高い位置
 */
export function fitShadowCamera(light, maxHeight) {
  const cam = light.shadow.camera;
  cam.position.copy(light.position);
  cam.lookAt(light.target.position);
  cam.updateMatrixWorld();
  const inv = cam.matrixWorldInverse;
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const x of [-WIDTH / 2 - 8, WIDTH / 2 + 8]) for (const y of [0, maxHeight]) for (const z of [-HEIGHT / 2 - 8, HEIGHT / 2 + 8]) {
    box.expandByPoint(v.set(x, y, z).applyMatrix4(inv));
  }
  Object.assign(cam, { left: box.min.x, right: box.max.x, bottom: box.min.y, top: box.max.y, near: Math.max(1, -box.max.z - 10), far: -box.min.z + 10 });
  cam.updateProjectionMatrix();
}
