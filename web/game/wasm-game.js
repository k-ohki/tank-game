/**
 * @file WebAssembly 版ゲーム本体（crates/tank-core）の窓口。
 *
 * - `WasmGame`：Worker の中でゲームを動かすためのラッパー（メッセージ → tc_* 関数）
 * - `decodeSnapshot`：Worker から届いた f64 配列を、画面側が使う名前付きの形に戻す
 * - 並び順の表（LEVELS / MODELS / EQUIP / EVENTS など）は Rust 側の consts.rs・game.rs と一致させること
 *
 * @module game/wasm-game
 */

import { BOT_LEVEL_NAMES, TANK_MODELS, EQUIPMENT, COLS, ROWS } from '../shared/constants.js';
import { MAPS, COURSES, MISSIONS, ALL_STAGES } from '../shared/maps.js';
import { MSG } from '../shared/protocol.js';

export const LEVELS = [...BOT_LEVEL_NAMES, 'boss', 'walker', 'pilot'];
export const MODELS = Object.keys(TANK_MODELS);
export const EQUIP = Object.keys(EQUIPMENT);
export const TOWER_TYPES = ['missile', 'sentry', 'homing'];
export const PHASES = ['lobby', 'countdown', 'playing', 'roundEnd', 'gameOver'];
export const EVENTS = ['shot', 'bnc', 'pop', 'die', 'boom', 'mine', 'go', 'end', 'champ', 'msl', 'mboom', 'courseStart', 'laserCharge', 'laserFire', 'laserHit', 'cloak'];
const OUTCOMES = [null, 'cleared', 'lost'];

const ENEMY_NAMES = {
  easy: '軽戦車', normal: '中戦車', hard: '重戦車', guard: '迎撃戦車',
  photon: '光子戦車', sentinel: '哨戒戦車', oracle: '予測戦車',
  boss: '採掘要塞グラナイト', walker: '六脚機オルビス', pilot: '操縦士',
};

/**
 * wasm を読み込んでインスタンスを作ります（MIME に依存しない方法）。
 * @param {URL|string|BufferSource} [source] URL か、wasm のバイト列（テスト用）
 */
export async function loadCore(source = new URL('../wasm/tank_core.wasm', import.meta.url)) {
  let bytes = source;
  if (typeof source === 'string' || source instanceof URL) {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`tank_core.wasm を読み込めません（${res.status}）`);
    bytes = await res.arrayBuffer();
  }
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports;
}

/** マップの文字列（各行）を作業領域へ書き込みます。 */
function writeRows(core, rows) {
  const ptr = core.tc_scratch_u8(COLS * ROWS);
  const bytes = new Uint8Array(core.memory.buffer, ptr, COLS * ROWS);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) bytes[r * COLS + c] = rows[r].charCodeAt(c);
}

/** 自機予測用：同じ wasm の driveTank をメインスレッドから使います。 */
export class WasmPredictor {
  constructor(core) { this.core = core; }
  setRows(rows) { writeRows(this.core, rows); this.core.tc_pred_set_tiles(); }
  drive(body, mx, my, dt) {
    const ptr = this.core.tc_pred_drive(body.x, body.y, body.a, Math.max(0, MODELS.indexOf(body.model)), mx, my, dt);
    const out = new Float64Array(this.core.memory.buffer, ptr, 3);
    body.x = out[0]; body.y = out[1]; body.a = out[2];
  }
}

/**
 * Worker の中で動くゲーム本体。メッセージの形は LAN 版サーバーと同じです。
 */
export class WasmGame {
  /** @param {{source?: URL|BufferSource, seed?: number}} [opts] */
  static async create({ source, seed = (Math.random() * 2 ** 32) >>> 0 } = {}) {
    const core = await loadCore(source);
    core.tc_init(seed, 0x9e3779b9, MISSIONS.length);
    MAPS.forEach((rows, i) => { writeRows(core, rows); core.tc_define_map(i); });
    ALL_STAGES.forEach((stage, i) => {
      const data = [...stage.enemies.map((l) => LEVELS.indexOf(l)),
        ...stage.towers.flatMap(([c, r, dir, type]) => [c, r, dir, Math.max(0, TOWER_TYPES.indexOf(type ?? 'missile'))])];
      new Float64Array(core.memory.buffer, core.tc_scratch_f64(data.length), data.length).set(data);
      core.tc_define_stage(i, stage.course, stage.enemies.length, stage.towers.length);
    });
    return new WasmGame(core);
  }

  constructor(core) { this.core = core; }

  get phase() { return PHASES[this.core.tc_phase()]; }
  addPlayer() { return this.core.tc_add_player(); }
  removePlayer(id) { this.core.tc_remove_player(id); }
  addBot(ally = false) { this.core.tc_add_bot(ally ? 1 : 0); }
  removeBot() { this.core.tc_remove_bot(); }
  freeSlot() { return this.core.tc_free_slot(); }
  returnToLobby() { this.core.tc_return_to_lobby(); }
  update(dt) { this.core.tc_update(dt); }

  /** 保存してあった進行状況を戻します。 */
  setProgress(id, saved) {
    let mask = 0;
    EQUIP.forEach((key, i) => { if (saved[EQUIPMENT[key].field] === true) mask |= 1 << i; });
    const progress = Math.max(0, Math.min(ALL_STAGES.length, saved.progress | 0));
    const coins = Number.isSafeInteger(saved.coins) ? Math.max(0, saved.coins) : 0;
    this.core.tc_set_progress(id, progress, coins, mask, Math.max(0, MODELS.indexOf(saved.model)));
  }

  handleMessage(id, msg) {
    const c = this.core, num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    switch (msg?.t) {
      case MSG.INPUT:
        if (msg.reset) c.tc_input_reset(id);
        else c.tc_input(id, num(msg.seq), num(msg.mx), num(msg.my), num(msg.aim));
        break;
      case MSG.FIRE: c.tc_fire(id, num(msg.aim)); break;
      case MSG.MINE: c.tc_mine(id); break;
      case MSG.MISSILE: c.tc_missile(id, num(msg.aim)); break;
      case MSG.START: {
        const course = Number.isInteger(msg.course) && MAPS[msg.course] && !COURSES[msg.course].missionOnly ? msg.course : 0;
        c.tc_start(course, num(msg.minutes) || 5);
        break;
      }
      case MSG.MISSION:
        if (Number.isInteger(msg.stage) && msg.stage >= 0) c.tc_mission(id, msg.stage, msg.coop ? 1 : 0);
        break;
      case MSG.LOBBY: c.tc_lobby(); break;
      case MSG.BOT: c.tc_bot(msg.add ? 1 : 0, msg.ally ? 1 : 0); break;
      case MSG.DIFF: {
        const level = BOT_LEVEL_NAMES.indexOf(msg.level);
        if (level >= 0) c.tc_level(num(msg.botId), level);
        break;
      }
      case MSG.BUY: { const i = EQUIP.indexOf(msg.upgrade); if (i >= 0) c.tc_buy(id, i); break; }
      case MSG.SELECT_TANK: { const i = MODELS.indexOf(msg.model); if (i >= 0) c.tc_select(id, i); break; }
      case MSG.PAUSE: c.tc_pause(id); break;
      case MSG.RESUME: c.tc_resume(id); break;
      case MSG.QUIT: c.tc_quit(id); break;
    }
  }

  /** マップに変化があれば MAP メッセージを返します。 */
  takeMapUpdate() {
    const kind = this.core.tc_take_map_update();
    if (!kind) return null;
    const ptr = this.core.tc_map_ptr();
    const bytes = new Uint8Array(this.core.memory.buffer, ptr, COLS * ROWS);
    const rows = [];
    for (let r = 0; r < ROWS; r++) rows.push(String.fromCharCode(...bytes.subarray(r * COLS, (r + 1) * COLS)));
    return { t: MSG.MAP, fresh: kind === 2, rows, theme: COURSES[this.core.tc_course()].theme };
  }

  /** スナップショット（f64 配列のコピー）。Worker からそのまま転送できます。 */
  takeSnapshotBuffer() {
    const ptr = this.core.tc_snapshot();
    const len = this.core.tc_snapshot_len();
    return new Float64Array(this.core.memory.buffer, ptr, len).slice();
  }
}

// ───────── 画面側：f64 配列 → 名前付きのスナップショット ─────────

const bool = (v) => v !== 0;
const nil = (v) => (Number.isNaN(v) ? null : v);

/**
 * @param {Float64Array} f Worker から届いた配列
 * @param {Map<number,string>} names 人間のプレイヤー名（id → 名前）
 * @returns {module:shared/protocol~Snapshot}
 */
export function decodeSnapshot(f, names) {
  let o = 28;
  const [nP, nT, nB, nMi, nMs, nBe, nTw, nEv] = f.subarray(20, 28);
  const hasMission = bool(f[9]);
  const players = [];
  for (let i = 0; i < nP; i++, o += 21) {
    const bot = bool(f[o + 3]), slot = f[o + 1], level = f[o + 9] >= 0 ? LEVELS[f[o + 9]] : null, ally = bool(f[o + 17]);
    const name = !bot ? names.get(f[o]) ?? '2P' : hasMission ? ENEMY_NAMES[level] ?? '敵戦車' : (ally ? '味方CPU ' : 'CPU ') + (slot + 1);
    players.push({
      id: f[o], name, slot, score: f[o + 2], bot, coins: f[o + 4], missileUnlocked: bool(f[o + 5]) || bool(f[o + 20]), ownsMissile: bool(f[o + 5]), rapid: bool(f[o + 6]),
      model: MODELS[f[o + 7]], nextModel: MODELS[f[o + 8]], level, missionUnlocked: f[o + 10],
      magazine: bool(f[o + 11]), mineRack: bool(f[o + 12]), loader: bool(f[o + 13]), plates: bool(f[o + 14]),
      blast: bool(f[o + 15]), ricochet: bool(f[o + 16]), ally, twin: bool(f[o + 18]), plasma: bool(f[o + 19]),
    });
  }
  const tanks = [];
  for (let i = 0; i < nT; i++, o += 16) {
    const t = {
      id: f[o], x: f[o + 1], y: f[o + 2], a: f[o + 3], ta: f[o + 4], alive: bool(f[o + 5]), ackSeq: f[o + 6],
      missileCool: f[o + 7], blink: bool(f[o + 8]), model: MODELS[f[o + 9]], hp: nil(f[o + 10]), maxHp: nil(f[o + 14]),
      hit: bool(f[o + 15]), armor: f[o + 11], blastShield: bool(f[o + 12]),
    };
    if (bool(f[o + 13])) t.cloaked = true;
    tanks.push(t);
  }
  const bullets = [];
  for (let i = 0; i < nB; i++, o += 6) bullets.push({ id: f[o], x: f[o + 1], y: f[o + 2], vx: f[o + 3], vy: f[o + 4], owner: f[o + 5] });
  const mines = [];
  for (let i = 0; i < nMi; i++, o += 5) mines.push({ id: f[o], x: f[o + 1], y: f[o + 2], warning: bool(f[o + 3]), slot: f[o + 4] });
  const missiles = [];
  for (let i = 0; i < nMs; i++, o += 6) {
    const m = { id: f[o], x: f[o + 1], y: f[o + 2], a: f[o + 3], owner: f[o + 4] };
    if (bool(f[o + 5])) m.homing = true;
    missiles.push(m);
  }
  const beams = [];
  for (let i = 0; i < nBe; i++, o += 8) beams.push({ owner: f[o], x: f[o + 1], y: f[o + 2], ex: f[o + 3], ey: f[o + 4], time: f[o + 5], chargeTime: f[o + 6], fired: bool(f[o + 7]) });
  const towers = [];
  for (let i = 0; i < nTw; i++, o += 8) towers.push({ id: f[o], x: f[o + 1], y: f[o + 2], angle: f[o + 3], warning: bool(f[o + 4]), hp: f[o + 5], maxHp: f[o + 6], type: TOWER_TYPES[f[o + 7]] });
  const events = [];
  for (let i = 0; i < nEv; i++, o += 5) {
    const e = { k: EVENTS[f[o]] };
    if (!Number.isNaN(f[o + 1])) { e.x = f[o + 1]; e.y = f[o + 2]; }
    if (!Number.isNaN(f[o + 3])) e.s = f[o + 3];
    if (!Number.isNaN(f[o + 4])) e.a = f[o + 4];
    events.push(e);
  }
  const index = f[10];
  return {
    time: f[0], phase: PHASES[f[1]], timer: f[2], roundWinnerId: f[3], championId: f[4], pauseOwner: f[5],
    remaining: f[6] < 0 ? null : f[6], timedOut: bool(f[7]), level: BOT_LEVEL_NAMES[f[8]] ?? 'normal',
    mission: hasMission ? {
      index, name: COURSES[ALL_STAGES[index]?.course]?.name ?? '', coop: bool(f[11]), lives: f[12], space: bool(f[13]),
      outcome: OUTCOMES[f[14]], clearing: bool(f[15]), escape: bool(f[16]) ? { x: f[17], y: f[18] } : null,
    } : null,
    players, tanks, bullets, mines, missiles, beams, towers, events,
  };
}

/** 保存用の記録（progress / coins / model / 装備）。 */
export function progressRecord(player) {
  const record = { progress: player.missionUnlocked, coins: player.coins, model: player.nextModel };
  for (const { field } of Object.values(EQUIPMENT)) record[field] = player[field];
  record.missileUnlocked = player.ownsMissile; // 最終ステージの貸与ミサイルは保存しない
  return record;
}
