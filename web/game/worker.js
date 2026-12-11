/**
 * @file ゲーム本体（WASM）を動かす Web Worker。画面の描画とは別のスレッドで 1/60 秒ずつ進めます。
 *
 * メインスレッド → Worker：
 *   { type: 'init', saved }            保存データ（なければ null）
 *   { type: 'msg', msg }               自分の操作（LAN 版と同じ形のメッセージ）
 *   { type: 'partner', msg }           協力プレイの 2P の操作
 * Worker → メインスレッド：
 *   { type: 'welcome', id }
 *   { type: 'batch', items: [{ map } | { snap: Float64Array }] }   （snap は転送）
 *   { type: 'error', message }
 */

import { WasmGame } from './wasm-game.js';
import { MSG } from '../shared/protocol.js';

const TICK = 1 / 60;
let game = null, myId = 0, partnerId = 0;
let tickTotal = 0, tickCount = 0;
const pending = [];

function handle(data) {
  if (data.type === 'partner') { if (partnerId) game.handleMessage(partnerId, data.msg); return; }
  if (data.type !== 'msg') return;
  const msg = data.msg;
  // 協力プレイの 2P は、出撃するときに加え、別のモードを始めるときに外す
  if ([MSG.MISSION, MSG.START].includes(msg.t) && ['gameOver', 'lobby'].includes(game.phase)) {
    if (msg.t === MSG.MISSION && msg.coop && !partnerId) {
      if (game.phase === 'gameOver') game.returnToLobby();
      if (game.freeSlot() < 0) game.removeBot();
      partnerId = game.addPlayer();
    } else if (partnerId && !(msg.t === MSG.MISSION && msg.coop)) {
      game.removePlayer(partnerId);
      partnerId = 0;
      if (game.phase === 'lobby' && game.freeSlot() >= 0) game.addBot();
    }
  }
  game.handleMessage(myId, msg);
}

function loop() {
  let last = performance.now(), accumulator = 0;
  const run = () => {
    const now = performance.now();
    accumulator = Math.min(accumulator + (now - last) / 1000, 0.25);
    last = now;
    const items = [], transfer = [];
    while (accumulator >= TICK) {
      accumulator -= TICK;
      const t0 = performance.now();
      game.update(TICK);
      tickTotal += performance.now() - t0;
      tickCount++;
      const map = game.takeMapUpdate();
      if (map) items.push({ map });
      const snap = game.takeSnapshotBuffer();
      items.push({ snap });
      transfer.push(snap.buffer);
    }
    if (items.length) {
      const msg = { type: 'batch', items };
      if (tickCount >= 30) { msg.tickMs = tickTotal / tickCount; tickTotal = tickCount = 0; }
      postMessage(msg, transfer);
    }
    setTimeout(run, Math.max(1, (TICK - accumulator) * 1000 - 1));
  };
  run();
}

onmessage = async ({ data }) => {
  if (data.type !== 'init') {
    if (game) handle(data); else pending.push(data);
    return;
  }
  try {
    game = await WasmGame.create();
    myId = game.addPlayer();
    if (data.saved) game.setProgress(myId, data.saved);
    for (let i = 0; i < 3; i++) game.handleMessage(myId, { t: MSG.BOT, add: true });
    postMessage({ type: 'welcome', id: myId });
    for (const d of pending.splice(0)) handle(d);
    loop();
  } catch (err) {
    postMessage({ type: 'error', message: String(err?.message ?? err) });
  }
};
