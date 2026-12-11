/**
 * @file ゲーム全体で使う「決まった数値（定数）」を1か所にまとめたファイルです。
 *
 * サーバー（Node.js）とブラウザの両方から読み込まれます。
 * 数値をあちこちに直接書かず、ここに名前をつけて集めておくと、
 * 「弾を速くしたい」と思ったときに、このファイルだけ直せば済みます。
 *
 * 【座標のルール】
 * - 左上が (0, 0)。右へ行くほど x が増え、下へ行くほど y が増えます。
 * - 角度はラジアン（1周 = 2π ≒ 6.28）。0 が右向き、π/2 が下向きです。
 *
 * @module shared/constants
 */

// ───────── 盤面（フィールド） ─────────

/** マス目1つの大きさ（ピクセル）。壁やブロックはこの大きさの正方形です。 */
export const TILE = 40;
/** 横のマス数。 */
export const COLS = 28;
/** 縦のマス数。 */
export const ROWS = 18;
/** フィールド全体の幅（ピクセル）= 24マス × 40 = 960。 */
export const WIDTH = COLS * TILE;
/** フィールド全体の高さ（ピクセル）= 16マス × 40 = 640。 */
export const HEIGHT = ROWS * TILE;

/** マップ文字：壊れない木の壁。 */
export const TILE_WALL = '#';
/** マップ文字：地雷で壊れるコルクのブロック。 */
export const TILE_CORK = 'o';
/** マップ文字：何もない床。 */
export const TILE_FLOOR = '.';

// ───────── 時間 ─────────

/**
 * 1秒間に何回ゲームを計算するか。
 * パラパラ漫画のコマ数のようなもので、多いほど動きが細かくなります。
 */
export const TICK_RATE = 60;
/** 1回の計算で進める時間（秒）= 1/60 秒。 */
export const TICK = 1 / TICK_RATE;

// ───────── 戦車 ─────────

/** 戦車の当たり判定の「半分の幅」。戦車は 28×28 の正方形として扱います。 */
export const TANK_HALF = 13;
/** 戦車が1秒間に進む距離（ピクセル）。 */
export const TANK_SPEED = 120;
/** 車体が1秒間に回転できる角度（ラジアン）。 */
export const TANK_TURN_SPEED = 6;
/**
 * 進みたい方向と車体の向きがこの角度以上ずれていると、前に進まず旋回だけします。
 * 本物の戦車のように「向きを変えてから進む」動きになります。
 */
export const TANK_TURN_LIMIT = 0.7;
/**
 * プレイヤーの砲塔が1秒間に回れる角度（ラジアン）。照準を動かしても砲塔は少しずつ回り、
 * 弾は「今の砲塔の向き」に飛びます（半回転に約0.7秒）。
 */
export const TURRET_TURN_SPEED = 4.5;
/** 車体の中心から砲口（弾が出る場所）までの距離。 */
export const MUZZLE_DISTANCE = 22;

// ───────── 弾 ─────────

/** 弾が1秒間に進む距離（ピクセル）。 */
export const BULLET_SPEED = 270;
/** 弾の半径。 */
export const BULLET_RADIUS = 4;
/** 弾が壁で跳ね返れる回数。これを超えると消えます。 */
export const MAX_BOUNCE = 1;
/** 人間のプレイヤーが同時に撃てる弾の数。 */
export const MAX_BULLETS = 5;
/** 人間が次の弾を撃てるまでの待ち時間（秒）。 */
export const FIRE_COOLDOWN = 0.2;
/** CPUが同時に撃てる弾の数（人間より少なくして手加減）。 */
export const BOT_MAX_BULLETS = 3;
/** CPUの発射待ち時間（秒）。 */
export const BOT_FIRE_COOLDOWN = 0.7;

// ───────── 地雷 ─────────

/** 1人が同時に置ける地雷の数。 */
export const MAX_MINES = 2;
/** 地雷が自然に爆発するまでの時間（秒）。 */
export const MINE_FUSE = 10;
/** 爆発に巻き込まれる範囲（半径・ピクセル）。 */
export const MINE_BLAST_RADIUS = 75;
/** 他の戦車がこの距離まで近づくと爆発します。 */
export const MINE_TRIGGER_DISTANCE = 38;
/** 置いてからこの秒数が経つまでは、近づいても爆発しません。 */
export const MINE_ARM_TIME = 0.6;
/** 爆発のこの秒数前から、ランプが速く点滅して警告します。 */
export const MINE_WARN_TIME = 2.5;

// ───────── ミサイル（長押しで発射） ─────────

/** 発射ボタンをこの秒数以上押し続けて離すと、ミサイルになります。 */
export const MISSILE_HOLD_TIME = 0.5;
/** ミサイルの速さ（ピクセル/秒）。弾（270）より速く、まっすぐ飛びます（追いかけません）。 */
export const MISSILE_SPEED = 360;
/** ミサイルの大きさ（半径）。 */
export const MISSILE_RADIUS = 5;
/** 爆発に巻き込まれる範囲（半径）。地雷（75）より小さめです。 */
export const MISSILE_BLAST_RADIUS = 52;
/** 次のミサイルを撃てるまでの時間（秒）。 */
export const MISSILE_RELOAD = 6;
export const FAST_MISSILE_RELOAD = 4;
/** ミサイルが飛び続ける最長の時間（秒）。過ぎると爆発します。 */
export const MISSILE_LIFE = 3;

// ───────── CPUの難易度 ─────────

/**
 * CPUの強さの設定。
 * @typedef {object} BotLevel
 * @property {string} label 画面に出す名前
 * @property {number} thinkMin 狙いを考え直す間隔の最短（秒）
 * @property {number} thinkMax 狙いを考え直す間隔の最長（秒）
 * @property {number} aimNoise 狙いのぶれ（ラジアン。大きいほど下手）
 * @property {number} aimSpeed 砲塔を回す速さ（ラジアン/秒）
 * @property {number} fireRate 撃てる状態のとき、1秒あたり撃つ確率に近い値
 * @property {number} maxBullets 同時に撃てる弾の数
 * @property {number} cooldown 発射の待ち時間（秒）
 * @property {boolean} dodge 飛んでくる弾をよけるか
 * @property {boolean} bounceShot 壁に跳ね返す狙いを使うか
 * @property {number} bounceDirs 跳ね返し狙いで試す方向の数
 * @property {boolean} missile ミサイルを使うか
 * @property {boolean} lead 動いている相手の少し先を狙う（偏差射撃）か
 * @property {number} move 動き方（0=ランダムに歩く / 1=距離をとって動く / 2=横に動いて照準線から外れる）
 * @property {boolean} predictDodge 跳ね返りまで読んで、飛んでくる弾をよけるか
 * @property {number} dodgeRange この距離より近い弾をよける（ピクセル）
 * @property {boolean} smartMine 追われたときなど、状況を見て地雷を置くか
 */

/** 難易度の名前の一覧（弱い順）。 */
export const BOT_LEVEL_NAMES = ['easy', 'normal', 'hard', 'guard', 'photon', 'sentinel', 'oracle'];
/** 難易度の初期値。 */
export const DEFAULT_BOT_LEVEL = 'normal';

/**
 * 難易度ごとのCPUの設定。`normal` は、この機能を足す前のCPUと同じ強さです。
 * @type {Object<string, BotLevel>}
 */
export const BOT_LEVELS = {
  easy:   { label: 'かんたん', thinkMin: 0.35, thinkMax: 0.6,  aimNoise: 0.4,  aimSpeed: 1.6, fireRate: 1.0, maxBullets: 2, cooldown: 1.3, dodge: false, bounceShot: false, bounceDirs: 0,  missile: false, lead: false, move: 0, predictDodge: false, dodgeRange: 0,   smartMine: false },
  normal: { label: 'ふつう',   thinkMin: 0.12, thinkMax: 0.24, aimNoise: 0.1,  aimSpeed: 3,   fireRate: 2.5, maxBullets: 3, cooldown: 0.7, dodge: true,  bounceShot: true,  bounceDirs: 24, missile: false, lead: false, move: 1, predictDodge: false, dodgeRange: 150, smartMine: false },
  hard:   { label: 'むずかしい', thinkMin: 0.03, thinkMax: 0.06, aimNoise: 0.015, aimSpeed: 9,  fireRate: 9,   maxBullets: 5, cooldown: 0.28, dodge: true, bounceShot: true,  bounceDirs: 72, missile: true,  lead: true,  move: 2, predictDodge: true,  dodgeRange: 260, smartMine: true },
};

BOT_LEVELS.guard = {...BOT_LEVELS.hard, label:'迎撃兵', dodgeRange:300};
BOT_LEVELS.photon = {...BOT_LEVELS.guard, fireRate:18, cooldown:0.9, missile:false, bounceShot:false, dodgeRange:340};
BOT_LEVELS.photon.label = '光子砲';
BOT_LEVELS.sentinel = {...BOT_LEVELS.photon, label:'距離制御型', aimSpeed:11};
BOT_LEVELS.oracle = {...BOT_LEVELS.sentinel, label:'予測型', thinkMin:0.016, thinkMax:0.03, aimSpeed:15};
BOT_LEVEL_NAMES.forEach((key,index) => { BOT_LEVELS[key].rank = index + 1; });
export const BOSS_LEVEL = {
  ...BOT_LEVELS.hard, thinkMin: 0.025, thinkMax: 0.045, aimSpeed: 11,
  fireRate: 15, maxBullets: 6, cooldown: 0.36, bounceDirs: 90, dodgeRange: 330,
};
export const ENDING_DURATION = 12;
export const PILOT_HP = 4;
export const WALKER_SIZE = 1.7;
export const BOSS_HP = 12;
export const BOSS_NAME = '採掘要塞グラナイト';
export const COOP_SLOT = 4;
export const TOWER_RADIUS = 14;

// ───────── 試合のルール ─────────

/** 最大の参加人数（CPUを含む）。 */
export const MAX_PLAYERS = 4;
/** この数だけラウンドに勝つと優勝です。 */
export const WIN_SCORE = 5;
/** ロビー（練習中）でやられてから復活するまでの秒数。 */
export const RESPAWN_TIME = 2;
/** ラウンド開始前のカウントダウンの秒数。 */
export const COUNTDOWN_TIME = 3;
/** ラウンド終了後、次のラウンドまでの秒数。 */
export const ROUND_END_TIME = 3.5;
/** 優勝表示からロビーへ戻るまでの秒数。 */
export const GAME_OVER_TIME = 6;

// ───────── 見た目（画面側で使う） ─────────

/**
 * プレイヤー1人分の色。
 * 文字列（Canvas 2D・CSS用）と数値（Three.js用）の両方を用意しています。
 * @typedef {object} PlayerColor
 * @property {string} main 本体の色（CSS）
 * @property {string} dark 影や縁取りの色（CSS）
 * @property {number} main3d 本体の色（Three.js）
 * @property {number} dark3d 影や縁取りの色（Three.js）
 */

/**
 * プレイヤーの色。色番号（slot）0〜3 に対応します。
 * 色番号はゲームのルール側（誰がどのスタート位置か）と同じものなので、ここに置いています。
 * @type {PlayerColor[]}
 */
export const PLAYER_COLORS = [
  { main: '#2f6fe0', dark: '#1d3f8a', main3d: 0x2f6fe0, dark3d: 0x1d3f8a }, // 0: 青
  { main: '#d83a3a', dark: '#7d1d1d', main3d: 0xd83a3a, dark3d: 0x7d1d1d }, // 1: 赤
  { main: '#35a845', dark: '#1d6328', main3d: 0x35a845, dark3d: 0x1d6328 }, // 2: 緑
  { main: '#e2b51e', dark: '#8a6c0c', main3d: 0xe2b51e, dark3d: 0x8a6c0c }, // 3: 黄
  { main: '#37bfb8', dark: '#16615c', main3d: 0x37bfb8, dark3d: 0x16615c },
];

/** 弾や砲口の高さ。3D表示と、画面座標⇔ゲーム座標の変換で使います。 */
export const SHOT_HEIGHT = 20;

/** 撃破で得たコインで解放できる装備。 */
export const UPGRADE_COST = Object.freeze({ missile: 2, rapid: 3, magazine: 3, mineRack: 3, loader: 4, plates: 3, blast: 3, ricochet: 3, plasma: 4, twin: 5 });

export const TANK_MODELS = Object.freeze({
  standard: { label: '木の戦車', unlock: 0, detail: '移動速度100%', speed: 1, armor: 0 },
  runner: { label: '軽量戦車', unlock: 0, detail: '移動速度112%', speed: 1.12, armor: 0 },
  guard: { label: '鋼板戦車', unlock: 2, detail: '移動速度94%・通常弾を1発防ぐ', speed: 0.94, armor: 1 },
  scout: { label: '鉄の戦車', unlock: 3, detail: '移動速度120%', speed: 1.2, armor: 0 },
  heavy: { label: '装甲付き戦車', unlock: 6, detail: '移動速度85%・通常弾を1発防ぐ', speed: 0.85, armor: 1 },
  vanguard: { label: '突撃戦車', unlock: 9, detail: '移動速度104%・通常弾を1発防ぐ', speed: 1.04, armor: 1 },
});

export const EQUIPMENT = {
  plasma: { label:'加速砲身 · 通常弾速＋40%', field:'plasma' },
  twin: { label:'連装砲 · 左右2門で発射', field:'twin' },
  missile: { label: 'ミサイル', field: 'missileUnlocked' },
  rapid: { label: '連射機構 · 発射間隔半減', field: 'rapid' },
  magazine: { label: '拡張弾倉 · 通常弾の同時発射枠＋2', field: 'magazine' },
  mineRack: { label: '地雷ラック · 設置上限＋1', field: 'mineRack' },
  loader: { label: '高速装填機 · ミサイル再装填4秒', field: 'loader' },
  plates: { label: '追加装甲 · 通常弾を追加で1発防ぐ', field: 'plates' },
  blast: { label: '防爆シールド · 地雷かミサイル直撃を1回防ぐ', field: 'blast' },
  ricochet: { label: '反射弾 · 通常弾が壁で2回反射', field: 'ricochet' },
};
