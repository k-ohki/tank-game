/**
 * @file 動きと当たり判定（物理）の関数をまとめたファイルです。
 *
 * ★ポイント：このファイルはサーバーとブラウザの「両方」で使います。
 * サーバーは正式な位置を計算し、ブラウザは「自分の戦車の動きの予測」に使います。
 * 同じ関数を使うので、両者の計算結果がぴったり一致します。
 *
 * ここにある関数は、ゲームの状態を外から受け取って計算するだけで、
 * 画面表示や通信のことは何も知りません。こうしておくとテストもしやすくなります。
 *
 * @module shared/physics
 */

import {
  TILE, COLS, ROWS, TILE_WALL, TILE_CORK,
  TANK_HALF, TANK_SPEED, TANK_TURN_SPEED, TANK_TURN_LIMIT, BULLET_RADIUS, TANK_MODELS,
} from './constants.js';

/**
 * マス目の情報。`tiles[行][列]` で1マスの文字（`'#'` `'o'` `'.'`）が取れるもの。
 * 文字の配列の配列でも、文字列の配列でも使えます。
 * @typedef {ArrayLike<ArrayLike<string>>} Tiles
 */

/**
 * 位置と向きを持つ戦車（物理計算に必要な部分だけ）。
 * @typedef {object} TankBody
 * @property {number} x 中心の横位置
 * @property {number} y 中心の縦位置
 * @property {number} a 車体の向き（ラジアン）
 */

// ───────── 小さな計算道具 ─────────

/**
 * 値を最小値〜最大値の範囲に収めます。
 * @param {number} value 元の値
 * @param {number} min 最小値
 * @param {number} max 最大値
 * @returns {number} 範囲内に収めた値
 * @example clamp(15, 0, 10); // 10
 */
export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

/**
 * 角度 a から角度 b を引いた差を、-π〜π の範囲で返します。
 *
 * 角度は1周すると元に戻るので、単純に引き算すると
 * 「350°と10°の差が340°」のようにおかしくなります。
 * この関数を使うと正しく「-20°」になります。
 *
 * @param {number} a 角度（ラジアン）
 * @param {number} b 角度（ラジアン）
 * @returns {number} 差（-π〜π）
 */
export function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * 2つの角度の間をなめらかにつなぎます（遠回りしない向きで）。
 * @param {number} a はじめの角度
 * @param {number} b おわりの角度
 * @param {number} t 0〜1 の割合（0ならa、1ならb）
 * @returns {number} 途中の角度
 */
export function lerpAngle(a, b, t) {
  return a + angleDiff(b, a) * t;
}

// ───────── 壁の判定 ─────────

/**
 * 指定したマスが「通れない」（壁かコルク）かどうか調べます。
 * フィールドの外側も通れない扱いにします。
 * @param {Tiles} tiles マス目
 * @param {number} col 列番号
 * @param {number} row 行番号
 * @returns {boolean} 通れなければ true
 */
export function isSolidTile(tiles, col, row) {
  if (!tiles || col < 0 || row < 0 || col >= COLS || row >= ROWS) return true;
  const t = tiles[row][col];
  return t === TILE_WALL || t === TILE_CORK;
}

/**
 * ピクセル座標 (x, y) の点が壁の中かどうか調べます。
 * ピクセル座標をマスの大きさで割ると、何番目のマスかが分かります。
 * @param {Tiles} tiles マス目
 * @param {number} x 横の位置
 * @param {number} y 縦の位置
 * @returns {boolean} 壁の中なら true
 */
export function isSolidAt(tiles, x, y) {
  return isSolidTile(tiles, Math.floor(x / TILE), Math.floor(y / TILE));
}

/**
 * 戦車（中心 x, y の正方形）が壁に重なっているか調べます。
 * 正方形がかかっているマスを全部チェックします。
 * @param {Tiles} tiles マス目
 * @param {number} x 戦車の中心の横位置
 * @param {number} y 戦車の中心の縦位置
 * @returns {boolean} 重なっていれば true
 */
export function tankHitsWall(tiles, x, y, h = TANK_HALF) {
  const c0 = Math.floor((x - h) / TILE), c1 = Math.floor((x + h - 1e-3) / TILE);
  const r0 = Math.floor((y - h) / TILE), r1 = Math.floor((y + h - 1e-3) / TILE);
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      if (isSolidTile(tiles, c, r)) return true;
    }
  }
  return false;
}

// ───────── 戦車の移動 ─────────

/**
 * 戦車を (dx, dy) だけ動かし、壁にめり込んだら押し戻します。
 *
 * 横と縦を別々に動かすのがコツです。
 * こうすると、壁に斜めにぶつかっても壁に沿って滑るように動けます。
 *
 * @param {Tiles} tiles マス目
 * @param {TankBody} tank 動かす戦車（x, y が書き換わります）
 * @param {number} dx 横に動かす量
 * @param {number} dy 縦に動かす量
 */
export function moveTank(tiles, tank, dx, dy) {
  const h = tank.halfSize ?? TANK_HALF;
  if (dx) {
    tank.x += dx;
    if (tankHitsWall(tiles, tank.x, tank.y, h)) {
      // ぶつかった壁の手前ぴったりの位置に戻します
      tank.x = dx > 0
        ? Math.floor((tank.x + h) / TILE) * TILE - h - 1e-3
        : (Math.floor((tank.x - h) / TILE) + 1) * TILE + h + 1e-3;
    }
  }
  if (dy) {
    tank.y += dy;
    if (tankHitsWall(tiles, tank.x, tank.y, h)) {
      tank.y = dy > 0
        ? Math.floor((tank.y + h) / TILE) * TILE - h - 1e-3
        : (Math.floor((tank.y - h) / TILE) + 1) * TILE + h + 1e-3;
    }
  }
}

/**
 * スティックやキーの入力 (mx, my) に従って、戦車を dt 秒ぶん運転します。
 *
 * 本物の戦車らしく、
 * 1. まず車体を進みたい方向へ回す（後ろ向きのほうが近ければバックする）
 * 2. 向きが合ってきたら前へ進む
 * という順で動きます。
 *
 * サーバーと、ブラウザの予測の両方がこの関数を使います。
 *
 * @param {Tiles} tiles マス目
 * @param {TankBody} tank 動かす戦車（x, y, a が書き換わります）
 * @param {number} mx 入力の横成分（-1〜1）
 * @param {number} my 入力の縦成分（-1〜1）
 * @param {number} dt 進める時間（秒）
 */
export function driveTank(tiles, tank, mx, my, dt) {
  // 入力の強さ（スティックをどれだけ倒したか）
  let power = Math.hypot(mx, my);
  if (power > 1) { mx /= power; my /= power; power = 1; }
  if (power <= 0.15) return; // 少しだけ倒した程度なら動かない（遊び）

  // 進みたい方向と、車体の向きとの差を求めます
  let target = Math.atan2(my, mx);
  let diff = angleDiff(target, tank.a);
  let reverse = false;
  if (Math.abs(diff) > Math.PI / 2) {
    // 後ろ向きのほうが近い → バックで進む
    target += Math.PI;
    diff = angleDiff(target, tank.a);
    reverse = true;
  }

  // 1. 車体を回す（1回に回せる量には上限があります）
  const maxTurn = TANK_TURN_SPEED * dt;
  tank.a += clamp(diff, -maxTurn, maxTurn);
  diff = angleDiff(target, tank.a);

  // 2. 向きのずれが小さいほど速く進む（ずれが大きいと止まって旋回だけ）
  const speed = TANK_SPEED * (TANK_MODELS[tank.model]?.speed ?? 1) * power * Math.max(0, 1 - Math.abs(diff) / TANK_TURN_LIMIT);
  const dir = tank.a + (reverse ? Math.PI : 0);
  moveTank(tiles, tank, Math.cos(dir) * speed * dt, 0);
  moveTank(tiles, tank, 0, Math.sin(dir) * speed * dt);
}

// ───────── 弾の移動 ─────────

/**
 * 弾（物理計算に必要な部分だけ）。
 * @typedef {object} BulletBody
 * @property {number} x 横位置
 * @property {number} y 縦位置
 * @property {number} vx 横の速度（ピクセル/秒）
 * @property {number} vy 縦の速度（ピクセル/秒）
 */

/**
 * 弾を dt 秒ぶん進め、壁に当たったら跳ね返します。
 *
 * 跳ね返りは「横の壁に当たったら横の速度を逆にする」
 * 「縦の壁に当たったら縦の速度を逆にする」だけで表現できます。
 * ビリヤードの球と同じ考え方です。
 *
 * @param {Tiles} tiles マス目
 * @param {BulletBody} b 弾（x, y, vx, vy が書き換わります）
 * @param {number} dt 進める時間（秒）
 * @returns {number} この間に跳ね返った回数（0〜2）
 */
export function stepBullet(tiles, b, dt) {
  let bounces = 0;
  const nx = b.x + b.vx * dt;
  if (isSolidAt(tiles, nx + Math.sign(b.vx) * BULLET_RADIUS, b.y)) { b.vx = -b.vx; bounces++; }
  else b.x = nx;
  const ny = b.y + b.vy * dt;
  if (isSolidAt(tiles, b.x, ny + Math.sign(b.vy) * BULLET_RADIUS)) { b.vy = -b.vy; bounces++; }
  else b.y = ny;
  return bounces;
}

/**
 * 弾が飛んでいく道すじを、実際には撃たずに計算します（シミュレーション）。
 *
 * - CPUが「この角度で撃てば当たるか？」を調べるのに使います。
 * - ブラウザでは、照準の点線を描くのに使います。
 *
 * 少しずつ進めながら、そのたびに `visit` 関数を呼びます。
 * `visit` が `undefined` 以外を返したら、そこで止めてその値を返します。
 *
 * @param {Tiles} tiles マス目
 * @param {number} x 開始位置（横）
 * @param {number} y 開始位置（縦）
 * @param {number} angle 撃つ角度（ラジアン）
 * @param {object} opts 設定
 * @param {number} opts.maxBounce 何回まで跳ね返りを追うか
 * @param {number} opts.maxLength 最大でどこまで追うか（ピクセル）
 * @param {number} [opts.step=6] 1回に進める距離（小さいほど正確・重い）
 * @param {function(number, number, number, number): *} visit
 *   進むたびに `(x, y, 進んだ距離, 跳ね返った回数)` で呼ばれる関数
 * @returns {*} `visit` が返した値。最後まで何もなければ `undefined`
 * @example
 * // 道すじの点を集める
 * const points = [];
 * traceBulletPath(tiles, 100, 100, 0, { maxBounce: 1, maxLength: 500 },
 *   (x, y) => { points.push([x, y]); });
 */
export function traceBulletPath(tiles, x, y, angle, opts, visit) {
  const step = opts.step || 6;
  const b = { x, y, vx: Math.cos(angle) * step, vy: Math.sin(angle) * step };
  let bounces = 0;
  for (let len = 0; len < opts.maxLength; len += step) {
    bounces += stepBullet(tiles, b, 1); // 速度 = 1回で進む距離 にしてあるので dt=1
    if (bounces > opts.maxBounce) return undefined;
    const result = visit(b.x, b.y, len + step, bounces);
    if (result !== undefined) return result;
  }
  return undefined;
}
