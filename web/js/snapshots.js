/**
 * @file サーバーから届いたスナップショット（ゲームの様子の写真）を貯めて、なめらかに再生します。
 *
 * 【なぜ必要？】
 * スナップショットは1秒に60枚届きますが、通信の都合で届く間隔はバラバラです。
 * 届いたものをそのまま表示すると、動きがガタガタになります。
 *
 * 【どうする？】
 * 1. 届いた写真を、サーバーの時刻つきで貯めておく（バッファ）
 * 2. 「今より少し過去（INTERP_DELAY 秒前）」の時刻を決める
 * 3. その時刻の前後の2枚を探し、間を割合で計算してつなぐ（補間）
 *
 * 動画の再生が少しだけ読み込んでから始まるのと同じ考え方です。
 *
 * @module public/snapshots
 */

import { lerpAngle } from '../shared/physics.js';

/**
 * 相手の戦車や弾を、どれだけ「過去」の様子で表示するか（秒）。
 *
 * 少し過去を表示すると、前後2枚のスナップショットの間をなめらかにつなげられます。
 * 小さすぎると通信のゆらぎでカクつき、大きすぎると反応が遅れて見えます。
 */
export const INTERP_DELAY = 0.06;

/**
 * 貯めておく1枚分。探しやすいように、戦車と弾は id で引ける Map にしておきます。
 * @typedef {object} StoredSnapshot
 * @property {number} time サーバーの時刻（秒）
 * @property {Map<number, module:shared/protocol~TankState>} tanks 戦車（id → 状態）
 * @property {Map<number, module:shared/protocol~BulletState>} bullets 弾（id → 状態）
 * @property {module:shared/protocol~MineState[]} mines 地雷
 * @property {Map<number, module:shared/protocol~MissileState>} missiles ミサイル（id → 状態）
 */

/**
 * 画面に描く1フレーム分の戦車。
 * @typedef {object} FrameTank
 * @property {number} id 番号
 * @property {number} slot 色番号
 * @property {boolean} alive 生きているか
 * @property {number} x 横位置
 * @property {number} y 縦位置
 * @property {number} a 車体の向き
 * @property {number} ta 砲塔の向き
 */

/**
 * 画面に描く1フレーム分の弾。
 * @typedef {object} FrameBullet
 * @property {number} id 番号
 * @property {number} x 横位置
 * @property {number} y 縦位置
 * @property {number|null} angle 進んでいる向き（分からなければ null）
 */

/**
 * 画面に描く1フレーム分のミサイル。
 * @typedef {object} FrameMissile
 * @property {number} id 番号
 * @property {number} x 横位置
 * @property {number} y 縦位置
 * @property {number} angle 進んでいる向き
 */

/**
 * 画面に描く1フレーム分のデータ。
 * @typedef {object} Frame
 * @property {FrameTank[]} tanks 戦車
 * @property {FrameBullet[]} bullets 弾
 * @property {FrameMissile[]} missiles ミサイル
 * @property {module:shared/protocol~MineState[]} mines 地雷
 */

/**
 * スナップショットを貯めて、好きな時刻の様子を取り出せるようにするクラスです。
 */
export class SnapshotBuffer {
  constructor() {
    /** 貯めているスナップショット（古い順）。 @type {StoredSnapshot[]} */
    this.list = [];
    /** まだ再生していない出来事。 @type {{time: number, event: module:shared/protocol~GameEvent}[]} @private */
    this.eventQueue = [];
    /**
     * 「サーバーの時刻 − 自分の時計」の差。これで自分の時計をサーバーの時刻に読み替えます。
     * @type {number|null}
     */
    this.clockOffset = null;
    /** 一番新しく届いたスナップショット（フェーズやスコアの表示に使います）。 @type {module:shared/protocol~Snapshot|null} */
    this.latest = null;
  }

  /**
   * 届いたスナップショットを追加します。
   * @param {module:shared/protocol~Snapshot} snap スナップショット
   */
  push(snap) {
    const now = performance.now() / 1000;
    // サーバーが再起動して時刻が戻ったら、貯めたものを捨てて最初から
    if (this.list.length && snap.time < this.list[this.list.length - 1].time) {
      this.list.length = 0;
      this.clockOffset = null;
    }
    this.syncClock(snap.time - now);
    this.latest = snap;
    this.list.push({
      time: snap.time,
      tanks: new Map(snap.tanks.map((t) => [t.id, t])),
      bullets: new Map(snap.bullets.map((b) => [b.id, b])),
      beams: snap.beams ?? snap.mission?.beams ?? [],
      mines: snap.mines,
      towers: snap.towers,
      missiles: new Map((snap.missiles || []).map((m) => [m.id, m])),
    });
    while (this.list.length > 60) this.list.shift(); // 1秒分あれば十分
    for (const event of snap.events) this.eventQueue.push({ time: snap.time, event });
  }

  /**
   * 時計のずれを少しずつ合わせます。
   *
   * 遅れて届いた写真ほど差が小さく見えるので、「一番早く届いたもの」に寄せていきます。
   * 大きい値にはすばやく、小さい値にはゆっくり合わせるのがコツです。
   * @param {number} sample 今回測った差
   * @private
   */
  syncClock(sample) {
    if (this.clockOffset === null) this.clockOffset = sample;
    else if (sample > this.clockOffset) this.clockOffset += (sample - this.clockOffset) * 0.5;
    else this.clockOffset += (sample - this.clockOffset) * 0.02;
  }

  /**
   * 今、画面に出すべきサーバー時刻（少し過去）を返します。
   * @returns {number} 時刻（秒）
   */
  renderTime() {
    return performance.now() / 1000 + (this.clockOffset || 0) - INTERP_DELAY;
  }

  /**
   * 時刻 time までに起きた出来事を取り出します（画面の動きと音をぴったり合わせるため）。
   * @param {number} time 時刻
   * @returns {module:shared/protocol~GameEvent[]} 出来事の一覧
   */
  takeEvents(time) {
    const out = [];
    while (this.eventQueue.length && this.eventQueue[0].time <= time) out.push(this.eventQueue.shift().event);
    return out;
  }

  /**
   * 時刻 time の前後にある2枚と、その間のどのあたりか（0〜1）を探します。
   * @param {number} time 時刻
   * @returns {{a: StoredSnapshot, b: StoredSnapshot, k: number}|null} 見つからなければ null
   */
  findPair(time) {
    const list = this.list;
    if (!list.length) return null;
    if (time <= list[0].time) return { a: list[0], b: list[0], k: 0 };
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].time > time) continue;
      const a = list[i], b = list[i + 1];
      if (!b) return { a, b: a, k: 0 }; // 未来の写真がまだない → 最新のまま
      return { a, b, k: (time - a.time) / Math.max(1e-4, b.time - a.time) };
    }
    return { a: list[0], b: list[0], k: 0 };
  }

  /**
   * 時刻 time の様子を、前後2枚の間を計算して作ります。
   *
   * 例：位置が 100 → 110 の間で k=0.3 なら 100 + (110−100)×0.3 = 103
   *
   * @param {number} time 時刻
   * @returns {Frame|null} 1フレーム分のデータ
   */
  frameAt(time) {
    const pair = this.findPair(time);
    if (!pair || !this.latest) return null;
    const { a, b, k } = pair;
    const players = new Map(this.latest.players.map((p) => [p.id, p]));
    const frame = { tanks: [], bullets: [], missiles: [], mines: a.mines, towers: a.towers, beams: a.beams };

    for (const [id, ta] of a.tanks) {
      const tb = b.tanks.get(id) || ta;
      const tank = { id, slot: players.get(id)?.slot ?? 0, enemy: players.get(id)?.ally ? null : players.get(id)?.level ?? null, alive: ta.alive, hit:ta.hit, hp:ta.hp, maxHp:ta.maxHp, model: ta.model, twin:!!players.get(id)?.twin, plasma:!!players.get(id)?.plasma, blink: ta.blink, cloaked: !!ta.cloaked, x: ta.x, y: ta.y, a: ta.a, ta: ta.ta };
      // 両方の写真で生きていて、ワープしていなければ間をつなぐ
      if (ta.alive && tb.alive && ta.blink === tb.blink && Math.hypot(tb.x - ta.x, tb.y - ta.y) < 60) {
        tank.x = ta.x + (tb.x - ta.x) * k;
        tank.y = ta.y + (tb.y - ta.y) * k;
        tank.a = lerpAngle(ta.a, tb.a, k);
        tank.ta = lerpAngle(ta.ta, tb.ta, k);
      }
      frame.tanks.push(tank);
    }

    for (const [id, ba] of a.bullets) {
      const bb = b.bullets.get(id);
      const bullet = { id, x: ba.x, y: ba.y, angle: null };
      if (bb) {
        bullet.x = ba.x + (bb.x - ba.x) * k;
        bullet.y = ba.y + (bb.y - ba.y) * k;
        if (bb.x !== ba.x || bb.y !== ba.y) bullet.angle = Math.atan2(bb.y - ba.y, bb.x - ba.x);
      }
      frame.bullets.push(bullet);
    }

    for (const [id, ma] of a.missiles) {
      const mb = b.missiles.get(id) || ma;
      frame.missiles.push({ id, homing: ma.homing, x: ma.x + (mb.x - ma.x) * k, y: ma.y + (mb.y - ma.y) * k, angle: lerpAngle(ma.a, mb.a, k) });
    }
    return frame;
  }
}
