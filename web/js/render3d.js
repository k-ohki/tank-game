/**
 * @file 斜め上から見下ろす3D表示です。Three.js というライブラリを使います。
 *
 * 【Three.js の基本の3点セット】
 * - **シーン（Scene）**：物を並べる舞台
 * - **カメラ（Camera）**：舞台をどこから見るか
 * - **レンダラー（Renderer）**：カメラから見た絵を画面に描く係
 *
 * 舞台に置く物（メッシュ Mesh）は「形（Geometry）」と「材質（Material）」の組み合わせです。
 * 例：箱の形 + 青い材質 = 青い箱
 *
 * 【座標の対応】
 * ゲームは平面（x, y）ですが、3Dでは y が「高さ」なので、
 * ゲームの x → 3Dの x、ゲームの y → 3Dの z に置き換えます。
 * また、フィールドの中心が原点(0,0,0)になるようにずらします。
 *
 * @module public/render3d
 */

import { TERRAIN, TANK_SKINS, ENEMY_SKINS, paintBlock, weatherFloor, paintTerrain } from './terrain.js';
import { GpuParticles, GpuFloorMarks, mergeByMaterial, fitShadowCamera } from './gpu-effects.js';
import { ENDING_DURATION, WALKER_SIZE, TILE, COLS, ROWS, WIDTH, HEIGHT, TILE_WALL, TILE_CORK, PLAYER_COLORS, SHOT_HEIGHT } from '../shared/constants.js';

/** Three.js 本体（index.html の `<script>` で読み込み済み）。 */
const THREE = window.THREE;

/** ゲームの横位置 → 3Dの x。 */
const toX = (x) => x - WIDTH / 2;
/** ゲームの縦位置 → 3Dの z。 */
const toZ = (y) => y - HEIGHT / 2;

/** ブロックの高さ（3D表示だけで使う）。 */
const BLOCK_HEIGHT = 36;

/** カメラの見下ろす角度（60度）。 */
const CAMERA_TILT = (60 * Math.PI) / 180;

/** 模様用の「でたらめな数」を毎回同じ順番で出す仕組み（毎回同じ模様にするため）。 @private */
let seed = 7;
/** @private */
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/**
 * キャンバスに絵を描いて、3Dの模様（テクスチャ）にします。
 * 画像ファイルを使わずにプログラムで模様を作る方法です。
 * @param {number} w 幅
 * @param {number} h 高さ
 * @param {function(CanvasRenderingContext2D, number, number): void} draw 描く関数
 * @param {THREE.WebGLRenderer} renderer レンダラー（模様をくっきりさせる設定に使います）
 * @returns {THREE.CanvasTexture} テクスチャ
 */
function makeTexture(w, h, draw, renderer) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy(); // 斜めから見てもぼやけにくく
  return tex;
}

/**
 * 木目の線を描きます。
 * @param {CanvasRenderingContext2D} g 描く場所
 * @param {number} w 幅
 * @param {number} h 高さ
 * @param {string} base 地の色
 * @param {number} lines 線の本数
 */
function drawWoodGrain(g, w, h, base, lines) {
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < lines; i++) {
    g.strokeStyle = `rgba(130,80,30,${(0.08 + random() * 0.14).toFixed(2)})`;
    g.lineWidth = 0.6 + random() * 1.8;
    g.beginPath();
    let y = random() * h;
    g.moveTo(0, y);
    for (let x = 0; x <= w; x += w / 8) { y += (random() - 0.5) * 3; g.lineTo(x, y); }
    g.stroke();
  }
}

/**
 * 3D表示を担当するクラスです。
 */
export class Renderer3D {
  /**
   * @param {HTMLCanvasElement} canvas 3Dを描くキャンバス
   * @param {module:public/floor-marks.FloorMarks} floorMarks 床の跡
   */
  constructor(canvas, floorMarks) {
    /** @private */
    this.canvas = canvas;
    /** @private */
    this.floorMarks = floorMarks;
    /** フィールドの左端の画面位置。 */
    this.arenaLeft = 0;
    /** 画面の揺れの強さ（爆発で大きくなり、だんだん収まる）。 @private */
    this.shake = 0;
    /** 戦車の3Dモデル（id → モデル）。 @type {Map<number, THREE.Group>} @private */
    this.tanks = new Map();
    /** ミサイルの3Dモデル。 @type {Map<number, THREE.Group>} @private */
    this.missiles = new Map();
    /** 地雷の3Dモデル。 @type {Map<number, THREE.Group>} @private */
    this.mines = new Map();
    this.towers = new Map();
    /** 弾ごとの「最後に煙を出した場所」。 @private */
    this.lastSmoke = new Map();
    /** ブロックのモデル。 @private */
    this.blockMeshes = [];
    /** 計算用の使い回しベクトル（毎回作るより速い）。 @private */
    this.tmp = new THREE.Vector3();

    this.setupScene();
    /** 煙・炎の粒（GPU で動かす）。 @private */
    this.fx = new GpuParticles(this.scene, this.renderer);
    /** 影を描き直す必要があるかを判定するための値。 @private */
    this.shadowKey = NaN;
    this.setupFloor();
    this.setupModels();
  }

  /**
   * レンダラー・シーン・カメラ・光を用意します。
   * @private
   */
  setupScene() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.shadowMap.enabled = true; // 影を描く（GPU のシャドウマップ）
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // 影は、影を落とす物が動いたフレームだけ描き直す（止まっている間は前の影を使う）
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1e1710);

    // 遠くのものほど小さく見えるカメラ（視野30度）
    this.camera = new THREE.PerspectiveCamera(30, 1, 50, 8000);
    this.cameraBase = new THREE.Vector3();
    this.cameraTarget = new THREE.Vector3(0, 0, 18);

    // 空からのやわらかい光（全体を明るく）
    this.scene.add(new THREE.HemisphereLight(0xf1f5ff, 0x766454, 0.66));
    // 太陽の光（影を作る）
    const sun = new THREE.DirectionalLight(0xfff1d9, 0.88);
    sun.position.set(-390, 660, 340);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.7;
    this.keyLight = sun;
    this.scene.add(sun, sun.target);
    fitShadowCamera(sun, 130); // 盤面ぴったりの範囲にして、同じ解像度でも影をくっきりさせる
    const rim = new THREE.DirectionalLight(0xb9dfff, 0.24);
    rim.position.set(280, 210, -430);
    this.scene.add(rim);
  }

  /**
   * 床（木の板）とテーブル、床の跡を貼る板を用意します。
   * @private
   */
  setupFloor() {
    const floorTexture = makeTexture(1920, 1280, (g, w, h) => {
      const plank = 64; // 板1枚の幅
      for (let y = 0; y < h; y += plank) {
        let x = -((y / plank) % 4) * 170; // 板の継ぎ目をずらす
        while (x < w) {
          const len = 260 + random() * 260, t = random();
          g.fillStyle = `hsl(35,${44 + t * 10}%,${67 + t * 6}%)`;
          g.fillRect(x, y, len, plank);
          g.fillStyle = 'rgba(110,70,30,.35)';
          g.fillRect(x, y, 2, plank);
          x += len;
        }
        g.fillStyle = 'rgba(110,70,30,.3)';
        g.fillRect(0, y, w, 2);
      }
    }, this.renderer);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), new THREE.MeshLambertMaterial({ map: floorTexture }));
    floor.rotation.x = -Math.PI / 2; // 立っている板を寝かせて床にする
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.floor = floor;
    this.defaultFloor = floorTexture;
    this.terrainMaterials = new Map();

    const table = new THREE.Mesh(new THREE.PlaneGeometry(4000, 3000), new THREE.MeshLambertMaterial({ color: 0x4a3320 }));
    table.rotation.x = -Math.PI / 2;
    table.position.y = -0.5;
    table.receiveShadow = true;
    this.scene.add(table);
    this.table = table;

    // 床の跡は、GPU 上の画像に描き足し、床の少し上の透明な板に貼ります
    this.marks = new GpuFloorMarks(this.renderer, this.floorMarks);
    this.scene.add(this.marks.mesh);
  }

  /**
   * 何度も使う形と材質を、最初にまとめて作っておきます（毎回作ると重いため）。
   * @private
   */
  setupModels() {
    const woodTexture = makeTexture(128, 128, (g, w, h) => {
      drawWoodGrain(g, w, h, '#dcb072', 22);
      g.strokeStyle = 'rgba(105,65,25,.55)'; g.lineWidth = 5; g.strokeRect(2.5, 2.5, w - 5, h - 5);
      g.strokeStyle = 'rgba(255,240,210,.35)'; g.lineWidth = 2; g.strokeRect(7, 7, w - 14, h - 14);
    }, this.renderer);
    const corkTexture = makeTexture(128, 128, (g, w, h) => {
      g.fillStyle = '#e6c48e'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 700; i++) {
        const s = random() * 2.6 + 0.6;
        g.fillStyle = `rgba(${(120 + random() * 60) | 0},${(70 + random() * 40) | 0},${(30 + random() * 20) | 0},${0.25 + random() * 0.5})`;
        g.fillRect(random() * w, random() * h, s, s);
      }
      g.strokeStyle = 'rgba(140,95,45,.6)'; g.lineWidth = 4; g.strokeRect(2, 2, w - 4, h - 4);
    }, this.renderer);

    this.blockGeometry = new THREE.BoxGeometry(TILE, BLOCK_HEIGHT, TILE);
    this.woodMaterial = new THREE.MeshLambertMaterial({ map: woodTexture });
    this.corkMaterial = new THREE.MeshLambertMaterial({ map: corkTexture });

    // 戦車の部品の形
    this.parts = {
      hull: new THREE.BoxGeometry(30, 10, 21),
      deck: new THREE.BoxGeometry(24, 3, 17),
      front: new THREE.BoxGeometry(6, 6, 19),
      tread: new THREE.BoxGeometry(34, 9, 7),
      treadLink: new THREE.BoxGeometry(2.75, 1.05, 8.1),
      hub: new THREE.CylinderGeometry(1.42, 1.42, 0.9, 8),
      bolt: new THREE.CylinderGeometry(0.85, 0.85, 0.75, 6),
      grate: new THREE.BoxGeometry(0.8, 0.4, 5),
      wheel: new THREE.CylinderGeometry(3.2, 3.2, 7.4, 10),
      turretBase: new THREE.CylinderGeometry(9.5, 10.5, 6, 20),
      dome: new THREE.SphereGeometry(9.5, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2),
      barrel: new THREE.CylinderGeometry(2.5, 2.7, 20, 12),
      muzzle: new THREE.CylinderGeometry(3.4, 3.4, 3.5, 12),
      hatch: new THREE.CylinderGeometry(3.5, 3.5, 1.5, 12),
    };
    this.treadMaterial = new THREE.MeshLambertMaterial({ color: 0x383532 });
    this.trackLinkMaterial = new THREE.MeshPhongMaterial({ color: 0x53504a, shininess: 19 });
    this.boltMaterial = new THREE.MeshPhongMaterial({ color: 0x9e9081, shininess: 55 });
    this.woodTankTexture = makeTexture(128, 128, (g, w, h) => drawWoodGrain(g, w, h, '#e8c394', 22), this.renderer);
    this.wheelMaterial = new THREE.MeshLambertMaterial({ color: 0x6b645c });

    this.bulletGeometry = new THREE.SphereGeometry(3, 12, 8);
    this.bulletGeometry.scale(1.9, 1, 1); // 少し細長くして弾らしく
    this.bulletMaterial = new THREE.MeshPhongMaterial({ color: 0xffdd91, emissive: 0x684211, shininess: 80 });
    this.bulletMesh = new THREE.InstancedMesh(this.bulletGeometry, this.bulletMaterial, 256);
    this.bulletMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bulletMesh.castShadow = true;
    this.bulletMesh.frustumCulled = false;
    this.bulletMesh.count = 0;
    this.scene.add(this.bulletMesh);
    this.bulletAngles = new Map();
    this.dummy = new THREE.Object3D();
    this.lensMaterial = new THREE.MeshPhongMaterial({ color: 0xa5dfdf, emissive: 0x154346, shininess: 100 });
    this.missileBodyGeometry = new THREE.CylinderGeometry(2.6, 2.6, 14, 10);
    this.missileNoseGeometry = new THREE.ConeGeometry(2.6, 6, 10);
    this.missileBodyMaterial = new THREE.MeshLambertMaterial({ color: 0xd83a3a });
    this.homingMaterial = new THREE.MeshPhongMaterial({ color: 0xeb8732, emissive: 0x743010 });
    this.missileNoseMaterial = new THREE.MeshLambertMaterial({ color: 0xeeeeee });
    this.mineGeometry = new THREE.SphereGeometry(9, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2);
    this.mineMaterial = new THREE.MeshLambertMaterial({ color: 0xf2c21b });
    this.lampGeometry = new THREE.CylinderGeometry(2.6, 2.6, 3, 10);

  }

  /**
   * 画面サイズが変わったときに、カメラの位置を決め直します。
   *
   * フィールドの四隅が画面に収まるまで、カメラを少しずつ遠ざけて探します。
   * （計算で一発で求めることもできますが、この方法なら分かりやすく確実です）
   *
   * @param {number} width 画面の幅
   * @param {number} height 画面の高さ
   * @param {number} pixelRatio 画面の細かさ（Retinaなどは2）
   */
  resize(width, height, pixelRatio) {
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.canvas.style.width = width + 'px';
    this.canvas.style.height = height + 'px';

    const cam = this.camera;
    cam.aspect = width / height;
    cam.updateProjectionMatrix();
    const corners = [[-WIDTH/2, BLOCK_HEIGHT, -HEIGHT/2], [WIDTH/2, BLOCK_HEIGHT, -HEIGHT/2], [-WIDTH/2, 0, HEIGHT/2], [WIDTH/2, 0, HEIGHT/2]]
      .map((p) => new THREE.Vector3(...p));
    let distance = 600;
    for (let i = 0; i < 300; i++) {
      cam.position.set(0, Math.sin(CAMERA_TILT) * distance, Math.cos(CAMERA_TILT) * distance + this.cameraTarget.z);
      cam.lookAt(this.cameraTarget);
      cam.updateMatrixWorld();
      // project() で画面上の位置（-1〜1）が分かる。上は少し空けてスコアの場所にする
      const fits = corners.every((p) => {
        const v = this.tmp.copy(p).project(cam);
        return Math.abs(v.x) <= 0.97 && v.y <= 0.86 && v.y >= -0.96;
      });
      if (fits) break;
      distance *= 1.02;
    }
    this.cameraBase.copy(cam.position);
    this.tmp.set(-WIDTH/2, 0, HEIGHT/2).project(cam);
    this.arenaLeft = Math.max(0, ((this.tmp.x + 1) / 2) * width);
  }

  /**
   * ゲーム座標（と高さ）を画面座標に変換します。
   * @param {number} x ゲーム内の横位置
   * @param {number} y ゲーム内の縦位置
   * @param {number} [height=0] 高さ
   * @returns {{x: number, y: number}} 画面座標
   */
  toScreen(x, y, height = 0) {
    const v = this.tmp.set(toX(x), height, toZ(y)).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height };
  }

  /**
   * 画面座標を、指定した高さの平面上のゲーム座標に変換します。
   * カメラから画面のその点に向かって光線を伸ばし、平面とぶつかる場所を求めます。
   * @param {number} sx 画面の横位置
   * @param {number} sy 画面の縦位置
   * @param {number} [height=0] 平面の高さ
   * @returns {{x: number, y: number}} ゲーム座標
   */
  toGame(sx, sy, height = 0) {
    const v = this.tmp.set((sx / this.width) * 2 - 1, -(sy / this.height) * 2 + 1, 0.5).unproject(this.camera);
    const o = this.camera.position;
    const t = (height - o.y) / (v.y - o.y);
    return { x: o.x + (v.x - o.x) * t + WIDTH / 2, y: o.z + (v.z - o.z) * t + HEIGHT / 2 };
  }

  /**
   * マップのブロックを並べ直します。
   *
   * 同じ形のブロックを何百個も別々に置くと重いので、
   * InstancedMesh（同じ物をまとめて大量に描く仕組み）を使います。
   *
   * @param {string[]} rows マップの各行
   */
  setMap(rows, theme = 'wood') {
    let style = this.terrainMaterials.get(theme);
    if (!style && theme !== 'wood' && TERRAIN[theme]) {
      style = {
        floor: makeTexture(1920, 1280, (g) => { g.scale(2,2); paintTerrain(g,960,640,theme); weatherFloor(g,960,640,theme); }, this.renderer),
        wall: new THREE.MeshLambertMaterial({ map: makeTexture(128, 128, (g, w, h) => paintBlock(g, w, h, theme, false), this.renderer) }),
        cover: new THREE.MeshLambertMaterial({ map: makeTexture(128, 128, (g, w, h) => paintBlock(g, w, h, theme, true), this.renderer) }),
      };
      for(const key of ['wall','cover']){
        const map=style[key].map;
        style[key].dispose();
        style[key]=new THREE.MeshPhongMaterial({map,bumpMap:map,bumpScale:theme==='snow'?1.7:0.85,
          specular:theme==='snow'?0x536874:0x322d2a,shininess:theme==='snow'?45:12});
      }
      if (theme === 'tatami') {
        // 障子の縦面と、上から見える木の笠木を別々に仕上げる。
        const paper = new THREE.MeshLambertMaterial({ map: makeTexture(128, 128, (g) => {
          g.fillStyle = '#ddcea2'; g.fillRect(0, 0, 128, 128);
          g.fillStyle = '#85644b'; 
          for (const x of [0, 32, 64, 96, 124]) g.fillRect(x, 0, 4, 128);
          for (const y of [0, 44, 88, 121]) g.fillRect(0, y, 128, 5);
          g.fillStyle = '#584435'; g.fillRect(0, 102, 128, 26);
        }, this.renderer) });
        style.wall = [paper, paper, style.wall, style.wall, paper, paper];
      }
      this.terrainMaterials.set(theme, style);
    }
    const outside = { wood: 0x4a3320, tatami: 0x483b2e, snow: 0x405667, brick: 0x503c37, cave: 0x383541, mars:0x160f28, neptune:0x091426, mercury:0x171423 };
    const space=['mars','neptune','mercury'].includes(theme);
    if(space && !this.stars){
      const points=[];
      for(let i=0;i<950;i++){
        const x=(i*701%2003)-1000,z=(i*419%1501)-750;
        if(Math.abs(x)>WIDTH/2+10 || Math.abs(z)>HEIGHT/2+10) points.push(x,2+i%24,z);
      }
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
      this.stars=new THREE.Points(geometry,new THREE.PointsMaterial({color:0xbee9ff,size:2.6}));
      this.scene.add(this.stars);
    }
    if(this.stars)this.stars.visible=space;
    this.table.material.color.set(outside[theme] ?? outside.wood);
    this.keyLight.color.set(theme === 'snow' || theme === 'cave' ? 0xe2edff : 0xfff1d9);
    this.floor.material.map = style?.floor ?? this.defaultFloor;
    this.floor.material.needsUpdate = true;
    this.renderer.shadowMap.needsUpdate = true;
    for (const m of this.blockMeshes) { this.scene.remove(m); m.dispose(); }
    this.blockMeshes = [];
    const matrix = new THREE.Matrix4();
    for (const [ch, material] of [[TILE_WALL, style?.wall ?? this.woodMaterial], [TILE_CORK, style?.cover ?? this.corkMaterial]]) {
      const cells = [];
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (rows[r][c] === ch) cells.push([c, r]);
      if (!cells.length) continue;
      const mesh = new THREE.InstancedMesh(this.blockGeometry, material, cells.length);
      cells.forEach(([c, r], i) => {
        matrix.makeTranslation(toX(c * TILE + TILE / 2), BLOCK_HEIGHT / 2, toZ(r * TILE + TILE / 2));
        mesh.setMatrixAt(i, matrix);
        const tone=0.90+((c*71+r*37)%13)*0.008;
        mesh.setColorAt(i,new THREE.Color(tone,tone,tone));
      });
      mesh.castShadow = mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.blockMeshes.push(mesh);
    }
  }

  /**
   * 部品を1つ作ってグループに付けます。
   * @param {THREE.BufferGeometry} geometry 形
   * @param {THREE.Material} material 材質
   * @param {number} x 位置
   * @param {number} y 位置（高さ）
   * @param {number} z 位置
   * @param {THREE.Object3D} parent 付け先
   * @returns {THREE.Mesh} 作った部品
   * @private
   */
  addPart(geometry, material, x, y, z, parent) {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /**
   * 戦車の3Dモデルを組み立てます。
   * 車体（hull）と砲塔（turret）を別のグループにして、別々に回せるようにします。
   * @param {number} slot 色番号
   * @returns {THREE.Group} 戦車のモデル
   * @private
   */
  buildTank(slot, variant, enemyLevel,twin=false,plasma=false) {
    if (enemyLevel === 'walker' || enemyLevel === 'pilot') return this.buildArenaModel(slot, variant, enemyLevel);
    const enemy = ENEMY_SKINS[enemyLevel];
    const skin = TANK_SKINS[variant] ?? TANK_SKINS.standard;
    const col = PLAYER_COLORS[slot] || PLAYER_COLORS[0];
    const main = new THREE.MeshPhongMaterial({ color: enemy?.main ?? col.main3d, shininess: 30, specular: 0x3b3a37 });
    const dark = new THREE.MeshPhongMaterial({ color: enemy?.dark ?? col.dark3d, shininess: 38, specular: 0x555552 });
    const P = this.parts;
    const owned = [main, dark];
    const tank = new THREE.Group(), hull = new THREE.Group(), turret = new THREE.Group();
    tank.add(hull, turret);

    const plating = !enemy && skin.plating
      ? new THREE.MeshPhongMaterial({ color: skin.plating, shininess: variant === 'standard' ? 8 : 26,
          map: variant === 'standard' ? this.woodTankTexture : null, specular: 0x3f3a36 })
      : main;
    if (plating !== main) owned.push(plating);
    const links = new THREE.InstancedMesh(P.treadLink, this.trackLinkMaterial, 22);
    const position = new THREE.Matrix4();
    let link = 0;
    for (const side of [-1, 1]) for (let x = -15; x <= 15; x += 3) {
      links.setMatrixAt(link++, position.makeTranslation(x, 9.7, side * 13));
    }
    links.receiveShadow = true;
    hull.add(links);
    this.addPart(P.hull, plating, 0, 10, 0, hull);
    if (['heavy', 'guard', 'vanguard'].includes(variant) || ['hard', 'boss'].includes(enemyLevel)) {
      for (const side of [-1, 1]) this.addPart(P.front, plating, 0, 12, 11 * side, hull).scale.set(4.2, 0.7, 0.24);
    }
    this.addPart(P.deck, main, -1, 16, 0, hull);
    this.addPart(P.front, dark, 14, 9, 0, hull);
    for (const side of [-1, 1]) {
      this.addPart(P.tread, this.treadMaterial, 0, 5, side * 13, hull);
      for (let i = -12; i <= 12; i += 6) {
        this.addPart(P.wheel, this.wheelMaterial, i, 4.5, side * 13.2, hull).rotation.x = Math.PI / 2;
        this.addPart(P.hub, this.boltMaterial, i, 4.5, side * 17, hull).rotation.x = Math.PI / 2;
      }
    }
    for (const x of [-11, 9]) for (const z of [-7, 7]) this.addPart(P.bolt, this.boltMaterial, x, 17.7, z, hull);
    for (let x = -11; x <= -6; x++) this.addPart(P.grate, this.treadMaterial, x, 17.7, 4, hull);
    turret.position.y = 17;
    this.addPart(P.turretBase, main, 0, 3, 0, turret);
    this.addPart(P.dome, main, 0, 6, 0, turret).scale.y = 0.55;
    this.addPart(P.hatch, dark, -3, 11.2, 0, turret);
    this.addPart(P.front,dark,3,9.4,-4.2,turret).scale.set(0.60,0.45,0.49);
    this.addPart(P.front,this.lensMaterial,4.86,9.6,-4.2,turret).scale.set(0.04,0.18,0.38);
    for (const side of [-1,1]) {
      this.addPart(P.hatch,this.boltMaterial,12.5,15,side*7.8,hull).scale.set(0.48,0.65,0.48);
      this.addPart(P.hatch,this.lensMaterial,12.5,15.8,side*7.8,hull).scale.set(0.32,0.32,0.32);
    }
    for(const z of (twin ? [-4,4] : [0])){
      this.addPart(P.barrel,dark,13,4.5,z,turret).rotation.z=Math.PI/2;
      this.addPart(P.muzzle,plasma ? this.lensMaterial : dark,23,4.5,z,turret).rotation.z=Math.PI/2;
    }

    tank.scale.set(1.2, 1.2 * (enemy?.height ?? skin.height), 1.2 * (enemy?.width ?? skin.width));
    if (variant !== 'standard' && !enemy) {
      const accent = new THREE.MeshLambertMaterial({ color: skin.accent });
      owned.push(accent);
      this.addPart(P.deck, accent, -1, 17, 0, hull).scale.set(0.82, 0.25, variant === 'heavy' ? 1 : 0.48);
    }
    if (enemy) {
      const stripe = new THREE.MeshLambertMaterial({ color: 0xf1db90 });
      owned.push(stripe);
      for (let i = 0; i < enemy.marks; i++) this.addPart(P.deck, stripe, -10 + i * 6, 17.8, 0, hull).scale.set(0.11, 0.25, 1.1);
      if (enemyLevel === 'hard' || enemyLevel === 'boss') this.addPart(P.barrel, dark, 13, 4.5, 5, turret).rotation.z = Math.PI / 2;
    }
    if (['photon','sentinel','oracle'].includes(enemyLevel)) {
      const coil=new THREE.MeshPhongMaterial({color:0x72ffff,emissive:0x168eae}); owned.push(coil);
      for(const side of [-1,1]){
        const rail=this.addPart(P.barrel,coil,15,5,side*4,turret);
        rail.scale.set(0.45,1.25,0.45);rail.rotation.z=Math.PI/2;
      }
    }
    if (enemyLevel === 'boss') {
      this.addPart(P.deck, dark, -9, 22, 0, hull).scale.set(0.7, 0.9, 0.95);
      this.addPart(P.deck, this.wheelMaterial, -11, 25, 0, hull).scale.set(0.35, 0.5, 0.52);
      this.addPart(P.barrel, dark, 13, 4.5, -5, turret).rotation.z = Math.PI / 2;
    }
    // 部品を材質ごとにまとめて、描画回数（影の描画も含む）を減らす
    const geometries = [...mergeByMaterial(hull), ...mergeByMaterial(turret)];
    tank.userData = { hull, turret, slot, variant, enemyLevel, twin,plasma, links, materials: owned, geometries };
    this.scene.add(tank);
    return tank;
  }

  /**
   * 地雷の3Dモデルを作ります。
   * @param {module:shared/protocol~MineState} m 地雷
   * @returns {THREE.Group} モデル
   * @private
   */
  buildMine(m) {
    const group = new THREE.Group();
    const dome = new THREE.Mesh(this.mineGeometry, this.mineMaterial);
    dome.scale.y = 0.6;
    dome.castShadow = true;
    const lamp = new THREE.Mesh(this.lampGeometry, new THREE.MeshLambertMaterial({ color: 0x991a10 }));
    lamp.position.y = 6;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(9, 1.3, 6, 20),
      new THREE.MeshLambertMaterial({ color: PLAYER_COLORS[m.slot]?.main3d ?? 0x333333 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.8;
    group.add(dome, lamp, ring);
    group.position.set(toX(m.x), 0, toZ(m.y));
    group.userData.lamp = lamp;
    this.scene.add(group);
    return group;
  }

  /**
   * 煙や炎の粒を1つ出します。使い終わった粒は捨てずに再利用します。
   * @param {number} x 3Dの x
   * @param {number} y 3Dの高さ
   * @param {number} z 3Dの z
   * @param {number} color 色
   * @param {number} size0 はじめの大きさ
   * @param {number} size1 おわりの大きさ
   * @param {number} life 寿命（秒）
   * @param {number} opacity はじめの濃さ
   * @param {number[]} [velocity=[0,0,0]] 速さ
   * @param {boolean} [glow=false] 自分で光るなら true（炎）
   * @private
   */
  spawnParticle(x, y, z, color, size0, size1, life, opacity, velocity = [0, 0, 0], glow = false) {
    this.fx.spawn(x, y, z, color, size0 * 2.8, size1 * 2.8, life, opacity, velocity, glow);
  }

  /**
   * 爆発（炎と煙）を出し、画面を揺らします。
   * @param {number} gx ゲームの横位置
   * @param {number} gy ゲームの縦位置
   * @param {boolean} big 大きい爆発（地雷）なら true
   * @private
   */
  explosion(gx, gy, big) {
    const X = toX(gx), Z = toZ(gy), count = big ? 26 : 16, speed = big ? 150 : 100;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random() * 0.7);
      this.spawnParticle(X, 10 + Math.random() * 10, Z, i % 3 ? 0xff8a1e : 0xffd23a, 4, big ? 20 : 13,
        0.45 + Math.random() * 0.3, 0.95, [Math.cos(a) * v, 40 + Math.random() * 80, Math.sin(a) * v], true);
    }
    for (let i = 0; i < count * 0.8; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * 0.4 * Math.random();
      this.spawnParticle(X, 12, Z, [0x555048, 0x77706a, 0x3a3632][i % 3], 6, big ? 28 : 20,
        1 + Math.random() * 0.7, 0.7, [Math.cos(a) * v, 30 + Math.random() * 40, Math.sin(a) * v]);
    }
    this.spawnParticle(X,14,Z,0xffc370,9,big?48:34,0.20,0.95,[0,0,0],true);
    this.shake = Math.max(this.shake, big ? 9 : 6);
  }

  /**
   * 出来事に合わせて煙や爆発を出します。
   * @param {module:shared/protocol~GameEvent} e 出来事
   */
  onEvent(e) {
    const spread = (n) => (Math.random() - 0.5) * n;
    switch (e.k) {
      case 'shot':
        for (let i = 0; i < 4; i++) this.spawnParticle(toX(e.x), SHOT_HEIGHT, toZ(e.y), 0xffffff, 2, 7, 0.4, 0.7, [spread(30), 10, spread(30)]);
        break;
      case 'pop':
        for (let i = 0; i < 5; i++) this.spawnParticle(toX(e.x), SHOT_HEIGHT, toZ(e.y), 0xdddddd, 2, 8, 0.35, 0.8, [spread(60), 20, spread(60)]);
        break;
      case 'die': this.explosion(e.x, e.y, false); break;
      case 'boom': this.explosion(e.x, e.y, true); break;
      case 'mboom': this.explosion(e.x, e.y, true); break;
      case 'msl':
        for (let i = 0; i < 5; i++) this.spawnParticle(toX(e.x), SHOT_HEIGHT, toZ(e.y), 0xffb347, 2.5, 8, 0.4, 0.8, [spread(40), 12, spread(40)]);
        break;
    }
  }

  /**
   * フレームのデータに合わせて、3Dモデルを作ったり動かしたり消したりします。
   * @param {module:public/snapshots~Frame} frame 描くデータ
   * @param {number} now 今の時刻（ミリ秒）
   * @private
   */
  buildArenaModel(slot, variant, enemyLevel) {
    const model = new THREE.Group(), hull = new THREE.Group(), turret = new THREE.Group();
    model.add(hull, turret);
    this.arenaShapes ??= { box: new THREE.BoxGeometry(1,1,1), joint: new THREE.SphereGeometry(1,12,8) };
    const materials = [0x334854, 0x19242b, 0xe89f41, 0x53fff0, 0xd7a477].map(color => new THREE.MeshPhongMaterial({color}));
    materials[3].emissive.setHex(0x19877e);
    const part = (x,y,z,w,h,d,color,round = false,parent = hull) => {
      const item = this.addPart(round ? this.arenaShapes.joint : this.arenaShapes.box, materials[color], x,y,z,parent);
      item.scale.set(w,h,d);
      return item;
    };
    const legs = [];
    if (enemyLevel === 'walker') {
      model.scale.setScalar(1.65 * WALKER_SIZE);
      part(0,14,0,18,9,12,0,true);
      part(5,18,0,11,5,10,1,true);
      part(-16,14,0,4,8,13,1);
      part(-18,14,0,2,5,10,3);
      for (const side of [-1,1]) {
        part(3,23,side*6,16,5,5,0,false,turret);
        part(11,23,side*6,1,3,3,2,false,turret);
        for (const x of [-12,0,12]) {
          const leg = new THREE.Group();
          leg.position.set(x,14,side*9);
          hull.add(leg);
          part(0,0,side*4,4,4,10,0,false,leg).rotation.x = -side*0.26;
          part(0,1,side*9,2.8,2.8,2.8,2,true,leg);
          part(0,-5,side*11,3,14,3,1,false,leg).rotation.x = -side*0.27;
          part(1,-12,side*13,6,2,4,0,false,leg);
          legs.push(leg);
        }
      }
    } else {
      part(0,13,0,7,9,9,0);
      part(0,21,0,4,4,4,4,true);
      part(-0.5,23,0,4.5,3,4.5,2,true);
      for (const side of [-1,1]) {
        part(0,13,side*5.5,3,8,3,2);
        part(0,5,side*2.6,4,8,3.5,1);
        part(1,1.5,side*2.6,6,3,4,1);
      }
    }
    model.userData = {hull,turret,slot,variant,enemyLevel,materials,legs};
    this.scene.add(model);
    return model;
  }

  removeTank(model) {
    this.scene.remove(model);
    model.userData.links?.dispose();
    for (const geometry of model.userData.geometries ?? []) geometry.dispose();
    for (const material of model.userData.materials) material.dispose();
  }

  buildTower(tower) {
    if (!this.towerParts) {
      this.towerParts = {
        pad: new THREE.BoxGeometry(32, 6, 31),
        base: new THREE.CylinderGeometry(10, 14, 13, 8),
        head: new THREE.BoxGeometry(22, 13, 16),
        tube: new THREE.CylinderGeometry(3.1, 4, 25, 10),
        launcher: new THREE.BoxGeometry(23, 11, 21),
        aperture: new THREE.CylinderGeometry(2.8, 2.8, 2, 8),
        lamp: new THREE.SphereGeometry(3.1, 10, 6),
        metal: new THREE.MeshLambertMaterial({ color: 0x485963 }),
        dark: new THREE.MeshLambertMaterial({ color: 0x252d36 }),
        brass: new THREE.MeshLambertMaterial({ color: 0xcb9b52 }),
        blue: new THREE.MeshLambertMaterial({ color: 0x84a6aa }),
      };
    }
    const p = this.towerParts;
    const group = new THREE.Group(), swivel = new THREE.Group();
    group.position.set(toX(tower.x), 0, toZ(tower.y));
    group.add(swivel);
    this.addPart(p.pad, p.dark, 0, 3, 0, group);
    this.addPart(p.base, p.metal, 0, 10, 0, group);
    this.addPart(p.head, tower.type === 'sentry' ? p.blue : p.brass, -2, 20, 0, swivel);
    if (tower.type === 'sentry') {
      this.addPart(p.tube, p.metal, 13, 20, 0, swivel).rotation.z = Math.PI / 2;
      this.addPart(p.aperture, p.dark, 26, 20, 0, swivel).rotation.z = Math.PI / 2;
    } else {
      this.addPart(p.launcher, p.metal, 9, 22, 0, swivel);
      if (tower.type==='homing') this.addPart(p.head,p.blue,-5,31,0,swivel).scale.set(.44,.5,.44);
      for (const y of [19, 25]) for (const z of [-5, 5]) {
        this.addPart(p.aperture, p.dark, 21, y, z, swivel).rotation.z = Math.PI / 2;
      }
    }
    const lamp = new THREE.MeshLambertMaterial({ color: 0x529877, emissive: 0x205a40 });
    this.addPart(p.lamp, lamp, -5, 29, 0, swivel);
    group.userData = { swivel, lamp, geometries: [...mergeByMaterial(swivel), ...mergeByMaterial(group)] };
    this.scene.add(group);
    return group;
  }

  syncModels(frame, now) {
    // 影を落とす物の位置・向きをまとめた値。前のフレームと同じなら影を描き直さない
    let key = 0;
    const seenTowers = new Set();
    for (const tower of frame.towers ?? []) {
      seenTowers.add(tower.id);
      key += tower.angle * 3.1 + tower.x;
      const model = this.towers.get(tower.id) ?? this.buildTower(tower);
      this.towers.set(tower.id, model);
      model.userData.swivel.rotation.y = -tower.angle;
      const flash = tower.warning && Math.floor(now / 120) % 2 === 0;
      model.userData.lamp.color.set(flash ? 0xff743a : 0x529877);
      model.userData.lamp.emissive.set(flash ? 0xff4320 : 0x205a40);
    }
    for (const [id, model] of this.towers) if (!seenTowers.has(id)) {
      this.scene.remove(model);
      model.userData.lamp.dispose();
      for (const geometry of model.userData.geometries) geometry.dispose();
      this.towers.delete(id);
    }
    // 戦車
    const seenTanks = new Set();
    for (const t of frame.tanks) {
      let model = this.tanks.get(t.id);
      if (model && (model.userData.slot !== t.slot || model.userData.variant !== t.model || model.userData.enemyLevel !== t.enemy || !!model.userData.twin !== t.twin || !!model.userData.plasma !== t.plasma)) { this.removeTank(model); model = null; }
      if (!model) { model = this.buildTank(t.slot, t.model, t.enemy,t.twin,t.plasma); model.scale.multiplyScalar(0.93); this.tanks.set(t.id, model); }
      seenTanks.add(t.id);
      model.visible = t.alive && !t.cloaked && (!t.blink || Math.floor(now / 110) % 2 === 0);
      if (!model.visible) continue;
      key += t.x * 1.7 + t.y * 2.3 + t.a * 5.9 + t.ta * 7.1 + t.id * 0.13;
      if (model.userData.legs) key += now;
      model.userData.legs?.forEach((leg, i) => { leg.rotation.z = Math.sin(now * 0.006 + i * Math.PI) * 0.09; });
      for (const mat of model.userData.materials ?? []) if (mat.emissive) {
        mat.userData.restGlow ??= mat.emissive.getHex();
        mat.emissive.setHex(t.hit ? 0xff1910 : mat.userData.restGlow);
      }
      model.position.set(toX(t.x), 0, toZ(t.y));
      model.userData.hull.rotation.y = -t.a;    // 3Dでは回転の向きが逆になるのでマイナス
      model.userData.turret.rotation.y = -t.ta;
    }
    for (const [id, model] of this.tanks) if (!seenTanks.has(id)) { this.removeTank(model); this.tanks.delete(id); }

    // 弾（白い煙の尾を引く）。全部の弾を1回の描画で描く（InstancedMesh）
    const seenBullets = new Set();
    const bullets = this.bulletMesh;
    let n = 0;
    for (const b of frame.bullets) {
      seenBullets.add(b.id);
      if (n >= bullets.instanceMatrix.count) break;
      const prev = this.bulletAngles.get(b.id);
      const angle = b.angle ?? prev ?? 0;
      this.bulletAngles.set(b.id, angle);
      this.dummy.position.set(toX(b.x), SHOT_HEIGHT, toZ(b.y));
      this.dummy.rotation.set(0, -angle, 0);
      this.dummy.updateMatrix();
      bullets.setMatrixAt(n++, this.dummy.matrix);
      key += b.x * 0.7 + b.y * 1.3;
      const last = this.lastSmoke.get(b.id);
      if (!last || Math.hypot(last.x - b.x, last.y - b.y) > 7) {
        this.spawnParticle(toX(b.x), SHOT_HEIGHT, toZ(b.y), 0xffffff, 2.2, 6, 0.5, 0.55, [0, 6, 0]);
        this.lastSmoke.set(b.id, { x: b.x, y: b.y });
      }
    }
    bullets.count = n;
    bullets.instanceMatrix.needsUpdate = true;
    for (const id of this.bulletAngles.keys()) {
      if (!seenBullets.has(id)) { this.bulletAngles.delete(id); this.lastSmoke.delete(id); }
    }

    // ミサイル（赤い胴体。炎と煙を引く）
    const seenMissiles = new Set();
    for (const m of frame.missiles) {
      seenMissiles.add(m.id);
      let group = this.missiles.get(m.id);
      if (!group) {
        group = new THREE.Group();
        const body = new THREE.Mesh(this.missileBodyGeometry, m.homing ? this.homingMaterial : this.missileBodyMaterial);
        const nose = new THREE.Mesh(this.missileNoseGeometry, this.missileNoseMaterial);
        body.rotation.z = Math.PI / 2;     // 円柱を横向き（+x方向）に寝かせる
        nose.rotation.z = -Math.PI / 2;
        nose.position.x = 10;
        body.castShadow = true;
        group.add(body, nose);
        this.scene.add(group);
        this.missiles.set(m.id, group);
      }
      group.rotation.y = -m.angle;
      group.position.set(toX(m.x), SHOT_HEIGHT, toZ(m.y));
      key += m.x * 1.1 + m.y * 0.9;
      const last = this.lastSmoke.get('m' + m.id);
      if (!last || Math.hypot(last.x - m.x, last.y - m.y) > 4) {
        const bx = toX(m.x - Math.cos(m.angle) * 9), bz = toZ(m.y - Math.sin(m.angle) * 9);
        this.spawnParticle(bx, SHOT_HEIGHT, bz, 0xffa030, 2.4, 6, 0.25, 0.9, [0, 4, 0], true);
        this.spawnParticle(bx, SHOT_HEIGHT, bz, 0xcccccc, 2.4, 8, 0.7, 0.55, [0, 8, 0]);
        this.lastSmoke.set('m' + m.id, { x: m.x, y: m.y });
      }
    }
    for (const [id, group] of this.missiles) {
      if (!seenMissiles.has(id)) { this.scene.remove(group); this.missiles.delete(id); this.lastSmoke.delete('m' + id); }
    }

    // 地雷（ランプが点滅。爆発が近いと速く点滅）
    const seenMines = new Set();
    for (const m of frame.mines) {
      seenMines.add(m.id);
      let model = this.mines.get(m.id);
      if (!model) { model = this.buildMine(m); this.mines.set(m.id, model); }
      key += m.x * 0.3 + m.y * 0.5 + 1;
      const on = m.warning ? Math.floor(now / 120) % 2 : Math.floor(now / 600) % 2;
      const lamp = model.userData.lamp.material;
      lamp.color.set(on ? 0xff2a1a : 0x991a10);
      lamp.emissive.set(on ? 0xaa1100 : 0x000000);
    }
    for (const [id, model] of this.mines) if (!seenMines.has(id)) { this.scene.remove(model); this.mines.delete(id); }
    if (key !== this.shadowKey) { this.shadowKey = key; this.renderer.shadowMap.needsUpdate = true; }
  }

  /**
   * 1フレーム分を描きます。
   * @param {module:public/snapshots~Frame|null} frame 描くデータ
   * @param {number} dt 前のフレームからの時間（秒）
   * @param {number} now 今の時刻（ミリ秒）
   */
  updateEscapeRocket(snap) {
    const origin=snap?.mission?.escape;
    const elapsed=ENDING_DURATION-(snap?.timer ?? 0);
    if(!origin || snap.phase!=='roundEnd' || elapsed>5.6){
      if(this.escapeRocket){this.escapeRocket.root.visible=false;this.escapeRocket.pilot.visible=false;}
      return;
    }
    if(!this.escapeRocket){
      const root=new THREE.Group();
      const hull=new THREE.MeshPhongMaterial({color:0xe9e5d4,shininess:65});
      const trim=new THREE.MeshPhongMaterial({color:0x235563});
      const engine=new THREE.MeshBasicMaterial({color:0xffb644});
      this.addPart(new THREE.CylinderGeometry(8,10,32,20),hull,0,24,0,root);
      this.addPart(new THREE.ConeGeometry(8,18,20),trim,0,49,0,root);
      const port=this.addPart(new THREE.SphereGeometry(4,12,8),this.lensMaterial,0,31,7.5,root);
      port.scale.z=0.5;
      for(let n=0;n<3;n++){
        const fin=new THREE.Group();root.add(fin);fin.rotation.y=n*Math.PI*2/3;
        this.addPart(new THREE.BoxGeometry(4,16,9),trim,0,11,10,fin).rotation.x=-0.36;
      }
      const plume=this.addPart(new THREE.ConeGeometry(6,22,14),engine,0,0,0,root);
      plume.rotation.z=Math.PI;this.scene.add(root);
      this.escapeRocket={root,plume,pilot:this.buildArenaModel(1,'standard','pilot')};
    }
    const {root,plume,pilot}=this.escapeRocket,side=origin.x>WIDTH/2?-1:1;
    const rise=Math.max(0,elapsed-2.5);
    root.visible=true;root.position.set(toX(origin.x)+26*side,Math.max(0,1.25-elapsed)**2*125+rise**2*76,toZ(origin.y));
    plume.visible=rise>0||elapsed<1.25;plume.scale.y=0.8+0.24*Math.sin(elapsed*47);
    pilot.visible=elapsed<2.25;pilot.position.set(toX(origin.x)+side*26*Math.min(1,Math.max(0,elapsed-1.25)),0,toZ(origin.y));
  }

  render(frame, dt, now, snap) {
    this.updateEscapeRocket(snap);
    if (this.escapeRocket?.root.visible) this.renderer.shadowMap.needsUpdate = true;
    if (frame) this.syncModels(frame, now);
    this.fx.update(dt, this.camera);
    this.marks.update();

    // 画面の揺れ：カメラを少しだけランダムにずらす
    const cam = this.camera, base = this.cameraBase;
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 30);
      const s = () => (Math.random() - 0.5) * this.shake;
      cam.position.set(base.x + s(), base.y + s(), base.z + s());
    } else {
      cam.position.copy(base);
    }
    this.renderer.render(this.scene, cam);
  }
}
