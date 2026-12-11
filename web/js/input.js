/**
 * @file キーボード・マウス・タッチの操作を受け取り、「どっちへ動く」「どこを狙う」に変換します。
 *
 * - **PC**：WASD/矢印キーで移動、マウスで狙ってクリックで発射、スペース/右クリックで地雷
 * - **スマホ**：画面の左半分をドラッグで移動、右半分をドラッグで狙って離すと発射、「地雷」ボタン
 * - **長押し**：発射ボタン（クリック／右側ドラッグ）を0.5秒以上押し続けて離すと、ミサイルを撃ちます
 *
 * スマホでは、指を置いた場所がスティックの中心になります（どこに置いても操作できる）。
 *
 * @module public/input
 */

/**
 * 画面とゲームの座標を変換できるもの（2D/3Dの描画クラス）。
 * @typedef {object} View
 * @property {function(number, number, number): {x: number, y: number}} toScreen ゲーム座標 → 画面座標
 * @property {function(number, number, number): {x: number, y: number}} toGame 画面座標 → ゲーム座標
 */

/**
 * タッチ操作の仮想スティック1本。
 * @typedef {object} Stick
 * @property {number} id 指の番号
 * @property {number} ox 指を置いた場所（横）＝スティックの中心
 * @property {number} oy 指を置いた場所（縦）
 * @property {number} x 今の指の場所（横）
 * @property {number} y 今の指の場所（縦）
 */

import { SHOT_HEIGHT, MISSILE_HOLD_TIME } from '../shared/constants.js';

/** スティックをいっぱいに倒したときの距離（ピクセル）。 */
export const STICK_RADIUS = 50;

/**
 * 操作をまとめて管理するクラスです。
 */
export class Input {
  /**
   * @param {HTMLCanvasElement} canvas 操作を受け付けるキャンバス
   * @param {object} actions 操作が起きたときに呼ぶ関数
   * @param {function(): void} actions.onFire 発射
   * @param {function(): void} actions.onMissile 長押しからのミサイル発射
   * @param {function(): void} actions.onMine 地雷
   */
  constructor(canvas, actions) {
    /** 押されているキー。 @type {Object<string, boolean>} */
    this.keys = {};
    /** マウスの位置（画面座標）。まだ動いていなければ null。 @type {{x: number, y: number}|null} */
    this.mouse = null;
    /** タッチ操作中なら true（スマホ用の表示に切り替わります）。 */
    this.touchMode = false;
    /** 砲塔の向き（ラジアン）。 */
    this.aim = 0;
    /** 移動用スティック（左側）。 @type {Stick|null} */
    this.moveStick = null;
    /** 照準用スティック（右側）。 @type {Stick|null} */
    this.aimStick = null;
    /** 発射ボタンを押し始めた時刻（ミリ秒）。押していなければ null。 */
    this.chargeStart = null;
    this.fireHeld = false;
    this.chargeEnabled = false;
    /** 地雷ボタンを押した直後の光る時間。 */
    this.mineFlash = 0;
    /** @private */
    this.canvas = canvas;
    /** @private */
    this.actions = actions;
    /** 座標変換に使う、今の描画クラスと自分の位置（main.js が毎フレーム設定します）。 */
    this.view = null;
    /** 自分の戦車の位置（ゲーム座標）。 @type {{x: number, y: number}|null} */
    this.myPos = null;
    this.listen();
  }

  /**
   * 地雷ボタンの場所（画面座標）。
   * @returns {{x: number, y: number, r: number}} 中心と半径
   */
  mineButton() {
    return { x: innerWidth - 62, y: Math.max(110, innerHeight * 0.36), r: 32 };
  }

  /**
   * 画面上の向き（ドラッグした方向）を、ゲーム内の角度に変換します。
   * 3D表示ではカメラが斜めなので、画面の「上」とゲームの「上」が少し違うためです。
   * @param {number} dx 画面上の横の動き
   * @param {number} dy 画面上の縦の動き
   * @returns {number} ゲーム内の角度
   */
  screenDirectionToGame(dx, dy) {
    if (!this.view || !this.myPos) return Math.atan2(dy, dx);
    const s = this.view.toScreen(this.myPos.x, this.myPos.y, SHOT_HEIGHT);
    const g = this.view.toGame(s.x + dx * 4, s.y + dy * 4, SHOT_HEIGHT);
    return Math.atan2(g.y - this.myPos.y, g.x - this.myPos.x);
  }

  setChargeEnabled(enabled) {
    if (this.chargeEnabled === enabled) return;
    this.chargeEnabled = enabled;
    this.chargeStart = enabled && this.fireHeld ? performance.now() : null;
  }

  pressFire() {
    this.fireHeld = true;
    this.chargeStart = this.chargeEnabled ? performance.now() : null;
  }

  cancelFire() {
    this.fireHeld = false;
    this.chargeStart = null;
  }

  /**
   * 長押しの進み具合（0〜1）。1になると、離したときにミサイルが出ます。押していなければ 0。
   * @returns {number}
   */
  chargeProgress() {
    if (this.chargeStart === null) return 0;
    return Math.min(1, (performance.now() - this.chargeStart) / (MISSILE_HOLD_TIME * 1000));
  }

  /**
   * 発射ボタンを離したときの処理。長く押していればミサイル、短ければ普通の弾です。
   * @private
   */
  release() {
    if (!this.fireHeld) return;
    const long = this.chargeProgress() >= 1;
    this.cancelFire();
    if (long) this.actions.onMissile(); else this.actions.onFire();
  }

  /** マウスの位置から砲塔の向きを計算します。 */
  updateMouseAim() {
    if (this.touchMode || !this.mouse || !this.myPos || !this.view) return;
    const g = this.view.toGame(this.mouse.x, this.mouse.y, SHOT_HEIGHT);
    this.aim = Math.atan2(g.y - this.myPos.y, g.x - this.myPos.x);
  }

  /**
   * 今の移動入力を読み取ります。
   * @returns {{mx: number, my: number}} 横と縦の成分（それぞれ -1〜1）
   */
  readMove() {
    let mx = 0, my = 0;
    if (this.moveStick) {
      const s = this.moveStick;
      const dx = s.x - s.ox, dy = s.y - s.oy, d = Math.hypot(dx, dy);
      if (d > 8) {
        const power = Math.min(d, STICK_RADIUS) / STICK_RADIUS; // 倒した量
        const angle = this.screenDirectionToGame(dx, dy);
        mx = Math.cos(angle) * power;
        my = Math.sin(angle) * power;
      }
    } else {
      const k = this.keys;
      if (k.KeyA || (!this.splitKeyboard && k.ArrowLeft)) mx -= 1;
      if (k.KeyD || (!this.splitKeyboard && k.ArrowRight)) mx += 1;
      if (k.KeyW || (!this.splitKeyboard && k.ArrowUp)) my -= 1;
      if (k.KeyS || (!this.splitKeyboard && k.ArrowDown)) my += 1;
    }
    return { mx, my };
  }

  resetControls() {
    this.keys = {};
    this.moveStick = null;
    this.aimStick = null;
    this.cancelFire();
    this.actions.onReset?.();
  }

  /**
   * キーボード・マウス・タッチの受け付けを始めます。
   * @private
   */
  listen() {
    const c = this.canvas;

    // ── キーボード ──
    addEventListener('keydown', (e) => {
      if (e.repeat || e.target.closest?.('input, select, textarea, dialog') || (e.code === 'Space' && e.target.closest?.('button'))) return; // 名前の入力中は無視
      this.keys[e.code] = true;
      if (e.code === 'Space' || e.code === 'KeyE') { this.actions.onMine(); e.preventDefault(); }
    });
    addEventListener('keyup', (e) => { this.keys[e.code] = false; });

    // ── マウス ──
    c.addEventListener('mousemove', (e) => { this.mouse = { x: e.clientX, y: e.clientY }; this.touchMode = false; });
    // 発射は「離したとき」。押している時間で、弾かミサイルかが決まります
    c.addEventListener('mousedown', (e) => {
      if (e.button === 0) { this.updateMouseAim(); this.pressFire(); }
      else if (e.button === 2) this.actions.onMine();
    });
    addEventListener('mouseup', (e) => {
      if (e.button !== 0) return;
      this.updateMouseAim();
      this.release();
    });
    addEventListener('blur', () => this.resetControls());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.resetControls(); });
    addEventListener('mouseup', (e) => { if (e.target !== c && e.button === 0) this.cancelFire(); }); // 別の画面に行ったら取り消し
    c.addEventListener('contextmenu', (e) => e.preventDefault()); // 右クリックメニューを出さない

    // ── タッチ ──（passive:false にして、画面のスクロールやズームを止めます）
    c.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this.touchMode = true;
      for (const t of e.changedTouches) {
        const x = t.clientX, y = t.clientY, btn = this.mineButton();
        if (Math.hypot(x - btn.x, y - btn.y) < btn.r + 10) { this.actions.onMine(); this.mineFlash = 0.25; continue; }
        const stick = { id: t.identifier, ox: x, oy: y, x, y };
        if (x < innerWidth / 2) { if (!this.moveStick) this.moveStick = stick; }
        else if (!this.aimStick) { this.aimStick = stick; this.pressFire(); }
      }
    }, { passive: false });

    c.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (this.moveStick?.id === t.identifier) { this.moveStick.x = t.clientX; this.moveStick.y = t.clientY; }
        if (this.aimStick?.id === t.identifier) {
          const s = this.aimStick;
          s.x = t.clientX; s.y = t.clientY;
          const dx = s.x - s.ox, dy = s.y - s.oy;
          if (Math.hypot(dx, dy) > 14) this.aim = this.screenDirectionToGame(dx, dy);
        }
      }
    }, { passive: false });

    const end = (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (this.moveStick?.id === t.identifier) this.moveStick = null;
        if (this.aimStick?.id === t.identifier) {
          this.aimStick = null;
          if (e.type === 'touchend') this.release(); // 指を離したら発射（長押しならミサイル）
          else this.cancelFire();
        }
      }
    };
    c.addEventListener('touchend', end, { passive: false });
    c.addEventListener('touchcancel', end, { passive: false });
  }
}
