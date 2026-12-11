/**
 * @file 画面側とゲーム本体（Worker 内の WASM）がやり取りするメッセージの「形」を決めるファイルです。
 *
 * - 画面 → ゲーム本体：`MSG` の種類を `t` に入れたオブジェクト（例：`{ t: MSG.FIRE, aim }`）
 * - ゲーム本体 → 画面：スナップショット。Worker からは f64 の配列で届き、
 *   game/wasm-game.js の `decodeSnapshot()` が下の `Snapshot` の形に戻します。
 *
 * @module shared/protocol
 */

/**
 * メッセージの種類の名前。文字列を直接書かずにこれを使うと、打ち間違いに気づきやすくなります。
 * @enum {string}
 */
export const MSG = {
  /** ブラウザ → サーバー：参加したい `{ name }` */
  JOIN: 'join',
  /** ブラウザ → サーバー：移動と照準の入力 `{ seq, mx, my, aim }` */
  INPUT: 'in',
  /** ブラウザ → サーバー：発射 `{ aim }` */
  FIRE: 'fire',
  /** ブラウザ → サーバー：地雷を置く */
  MINE: 'mine',
  /** ブラウザ → サーバー：試合開始 */
  START: 'start',
  PAUSE: 'pause',
  RESUME: 'resume',
  QUIT: 'quit',
  MISSION: 'mission',
  LOBBY: 'lobby',
  /** ブラウザ → サーバー：CPUの追加/削除 `{ add }` */
  BOT: 'bot',
  /** ブラウザ → サーバー：ミサイル発射（長押しして離した） `{ aim }` */
  MISSILE: 'missile',
  /** ブラウザ → サーバー：CPUの難易度（ロビーのみ） `{ level }` */
  DIFF: 'diff',
  BUY: 'buy',
  SELECT_TANK: 'selectTank',
  /** サーバー → ブラウザ：参加できた `{ id }` */
  WELCOME: 'welcome',
  /** サーバー → ブラウザ：マップ `{ fresh, rows }` */
  MAP: 'map',
  /** サーバー → ブラウザ：ゲームの様子（スナップショット） */
  SNAPSHOT: 's',
};

// ───────── ゲームの様子（スナップショット）の形 ─────────

/**
 * プレイヤーの情報（スコア表やロビーに使う）。
 * @typedef {object} PlayerInfo
 * @property {number} id 番号
 * @property {string} name 名前
 * @property {number} slot 色番号（観戦中は -1）
 * @property {number} score 勝ったラウンド数
 * @property {boolean} bot CPUなら true
 */

/**
 * 戦車の状態。
 * @typedef {object} TankState
 * @property {number} id 持ち主のプレイヤー番号
 * @property {number} x 横位置
 * @property {number} y 縦位置
 * @property {number} a 車体の向き
 * @property {number} ta 砲塔の向き
 * @property {boolean} alive 生きているか
 * @property {number} ackSeq サーバーが処理し終えた入力の番号（予測の照合に使う）
 * @property {number} missileCool ミサイルを次に撃てるまでの残り秒数（0なら撃てる）
 */

/**
 * 弾の状態。
 * @typedef {object} BulletState
 * @property {number} id 番号
 * @property {number} x 横位置
 * @property {number} y 縦位置
 */

/**
 * ミサイルの状態。
 * @typedef {object} MissileState
 * @property {number} id 番号
 * @property {number} x 横位置
 * @property {number} y 縦位置
 * @property {number} a 進んでいる向き（ラジアン）
 */

/**
 * 地雷の状態。
 * @typedef {object} MineState
 * @property {number} id 番号
 * @property {number} x 横位置
 * @property {number} y 縦位置
 * @property {boolean} warning もうすぐ爆発するなら true（速く点滅させる）
 * @property {number} slot 置いた人の色番号
 */

/**
 * 画面側に知らせる出来事（効果音や爆発エフェクトを出すため）。
 * `k` の種類: `shot` 発射 / `bnc` 跳ね返り / `pop` 弾が消えた / `die` 戦車がやられた /
 * `boom` 地雷の爆発 / `mine` 地雷を置いた / `go` 開始 / `end` ラウンド終了 / `champ` 優勝 /
 * `msl` ミサイル発射 / `mboom` ミサイルの爆発
 * @typedef {object} GameEvent
 * @property {string} k 種類
 * @property {number} [x] 場所（横）
 * @property {number} [y] 場所（縦）
 * @property {number} [s] 色番号（die のとき）
 */

/**
 * ある瞬間のゲームの様子（スナップショット＝写真）。名前で読める形です。
 * @typedef {object} Snapshot
 * @property {number} time ゲーム内の時刻（秒）
 * @property {string} phase フェーズ（`lobby` / `countdown` / `playing` / `roundEnd` / `gameOver`）
 * @property {number} timer フェーズの残り時間（秒）
 * @property {number} roundWinnerId ラウンド勝者の id（いなければ 0）
 * @property {number} championId 優勝者の id（いなければ 0）
 * @property {PlayerInfo[]} players プレイヤー一覧
 * @property {TankState[]} tanks 戦車一覧
 * @property {BulletState[]} bullets 弾一覧
 * @property {MineState[]} mines 地雷一覧
 * @property {GameEvent[]} events 前回からの間に起きた出来事
 */
