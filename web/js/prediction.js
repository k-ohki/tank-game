/**
 * @file 自分の戦車の「予測」です。操作した瞬間に画面の戦車が動くようにします。
 *
 * 【なぜ必要？】
 * 正式な位置はサーバーが決めます。でも「ボタンを押す → サーバーに届く → 結果が返る」
 * を待っていると、通信の往復ぶんだけ操作が遅れて感じます。
 *
 * 【どうする？】（クライアント予測 + 照合）
 * 1. 入力するたびに、サーバーと同じ計算（driveTank）を自分でもして、すぐ動かす
 * 2. 入力には通し番号（seq）を付けて送り、自分の計算結果も番号つきで記録しておく
 * 3. サーバーから「◯番まで処理した、位置はここ」と返ってきたら、記録と比べる
 * 4. ずれていたら、その差だけ今の位置を直す（見た目は少しずつ直してガクッとさせない）
 *
 * 同じ関数で同じ計算をしているので、ふつうはずれは0になります。
 * ずれるのは、他の戦車に押されたときなどだけです。
 *
 * @module public/prediction
 */

import { TICK } from '../shared/constants.js';
import { driveTank, angleDiff, lerpAngle } from '../shared/physics.js';
import { loadCore, WasmPredictor } from '../game/wasm-game.js';

/** ゲーム本体と同じ WASM の driveTank（読み込み前と失敗時は JS 版を使う）。 */
let wasmDrive = null;
loadCore().then((core) => { wasmDrive = new WasmPredictor(core); }).catch((err) => console.warn('予測にJS版を使います:', err));

/**
 * 自分の戦車の位置を予測するクラスです。
 */
export class Predictor {
  constructor() {
    /** 予測中の位置。予測していないときは null。 @type {{x: number, y: number, a: number}|null} */
    this.current = null;
    /** 1ステップ前の位置（ステップの間をなめらかにつなぐため）。 @private */
    this.previous = null;
    /** 送った入力とその結果の記録。 @type {{seq: number, x: number, y: number, a: number}[]} @private */
    this.history = [];
    /** 見た目だけに足す補正量。少しずつ 0 に戻ります。 @private */
    this.smoothing = { x: 0, y: 0 };
  }

  /** 予測中かどうか。 @type {boolean} */
  get active() {
    return this.current !== null;
  }

  /**
   * サーバーの位置から予測をやり直します。
   * @param {module:shared/protocol~TankState} serverTank サーバーが送ってきた自分の戦車
   * @private
   */
  restart(serverTank, model) {
    this.current = { x: serverTank.x, y: serverTank.y, a: serverTank.a, model };
    this.previous = { ...this.current };
    this.history = [];
    this.smoothing.x = this.smoothing.y = 0;
  }

  /**
   * 入力1回分（1/60秒）だけ自分の戦車を動かし、記録します。
   * @param {module:shared/physics~Tiles} tiles マス目
   * @param {number} seq 入力の通し番号
   * @param {number} mx 移動入力の横成分
   * @param {number} my 移動入力の縦成分
   */
  step(tiles, seq, mx, my) {
    if (!this.current || !tiles) return;
    this.previous = { ...this.current };
    if (wasmDrive) {
      if (tiles !== this.wasmRows) { wasmDrive.setRows(tiles); this.wasmRows = tiles; }
      wasmDrive.drive(this.current, mx, my, TICK);
    } else driveTank(tiles, this.current, mx, my, TICK);
    this.history.push({ seq, x: this.current.x, y: this.current.y, a: this.current.a });
    if (this.history.length > 180) this.history.shift();
  }

  /**
   * サーバーの結果と記録を照らし合わせて、ずれを直します（スナップショットが届くたびに呼びます）。
   * @param {module:shared/protocol~Snapshot} snap スナップショット
   * @param {number} myId 自分の id
   */
  reconcile(snap, myId) {
    const me = snap.tanks.find((t) => t.id === myId);
    // 自分が動けない状況（やられている・カウントダウン中など）では予測しない
    if (!me || !me.alive || !(snap.phase === 'lobby' || snap.phase === 'playing')) {
      this.current = null;
      this.history = [];
      return;
    }
    const model = snap.players.find((p) => p.id === myId)?.model;
    if (!this.current || this.current.model !== model) { this.restart(me, model); return; }

    // サーバーが処理し終えた入力の番号（ackSeq）の記録を探して比べる
    const index = this.history.findIndex((h) => h.seq === me.ackSeq);
    if (index < 0) return;
    const record = this.history[index];
    const dx = me.x - record.x, dy = me.y - record.y, da = angleDiff(me.a, record.a);

    if (Math.hypot(dx, dy) > 48) { this.restart(me, model); return; } // 大きくずれたら素直にやり直す

    // 記録・現在位置をずれの分だけ直す。見た目は smoothing で打ち消して、急に飛ばないように
    this.current.x += dx; this.current.y += dy; this.current.a += da;
    this.previous.x += dx; this.previous.y += dy; this.previous.a += da;
    this.smoothing.x -= dx; this.smoothing.y -= dy;
    this.history = this.history.slice(index + 1);
    for (const h of this.history) { h.x += dx; h.y += dy; h.a += da; }
  }

  /**
   * 画面に描く位置を返します。
   * @param {number} alpha 次のステップまでの進み具合（0〜1）
   * @param {number} dt 前の画面から経った時間（秒）。補正を少しずつ減らすのに使います
   * @returns {{x: number, y: number, a: number}} 位置と車体の向き
   */
  displayPosition(alpha, dt) {
    const fade = Math.exp(-dt * 10); // 補正は1秒で約1/20000に。すぐ目立たなくなる
    this.smoothing.x *= fade;
    this.smoothing.y *= fade;
    const p = this.previous, c = this.current;
    return {
      x: p.x + (c.x - p.x) * alpha + this.smoothing.x,
      y: p.y + (c.y - p.y) * alpha + this.smoothing.y,
      a: lerpAngle(p.a, c.a, alpha),
    };
  }
}
