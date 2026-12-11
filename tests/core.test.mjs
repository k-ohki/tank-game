// ゲーム本体（WASM）のテスト：node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WasmGame, decodeSnapshot, loadCore, WasmPredictor } from '../web/game/wasm-game.js';
import { driveTank } from '../web/shared/physics.js';
import { MAPS, ALL_STAGES } from '../web/shared/maps.js';

const source = readFileSync(new URL('../web/wasm/tank_core.wasm', import.meta.url));
const TICK = 1 / 60;

function run(game, seconds, names = new Map()) {
  const kinds = {};
  let snap;
  for (let i = 0; i < seconds * 60; i++) {
    game.update(TICK);
    game.takeMapUpdate();
    snap = decodeSnapshot(game.takeSnapshotBuffer(), names);
    for (const e of snap.events) kinds[e.k] = (kinds[e.k] ?? 0) + 1;
    if (snap.phase === 'gameOver') break;
  }
  return { snap, kinds };
}

test('自機予測：WASM の driveTank は JS 版と一致する', async () => {
  const pred = new WasmPredictor(await loadCore(source));
  for (const [mi, rows] of MAPS.entries()) {
    pred.setRows(rows);
    const tiles = rows.map((r) => r.replace(/[1-4]/g, '.'));
    let seed = mi + 1;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const js = { x: 100, y: 100, a: 0, model: 'runner' }, wa = { ...js };
    for (let i = 0; i < 2000; i++) {
      const mx = rnd() * 2 - 1, my = rnd() * 2 - 1;
      driveTank(tiles, js, mx, my, TICK);
      pred.drive(wa, mx, my, TICK);
    }
    assert.ok(Math.abs(js.x - wa.x) < 1e-6 && Math.abs(js.y - wa.y) < 1e-6, `map ${mi}: ${js.x},${js.y} vs ${wa.x},${wa.y}`);
  }
});

test('対戦：CPU同士で最後まで進み、優勝か時間切れで終わる', async () => {
  const game = await WasmGame.create({ source, seed: 7 });
  const me = game.addPlayer();
  for (let i = 0; i < 3; i++) game.handleMessage(me, { t: 'bot', add: true });
  game.handleMessage(me, { t: 'start', course: 2, minutes: 3 });
  const { snap, kinds } = run(game, 400, new Map([[me, 'テスト']]));
  assert.equal(snap.phase, 'gameOver');
  assert.ok(kinds.shot > 10 && kinds.die > 0);
  assert.equal(snap.players.find((p) => p.id === me).name, 'テスト');
});

test('ミッション：全ステージを開始・進行でき、ロビーに戻れる', async () => {
  for (let stage = 0; stage < ALL_STAGES.length; stage++) {
    const game = await WasmGame.create({ source, seed: stage + 1 });
    const me = game.addPlayer();
    game.setProgress(me, { progress: 99, coins: 0 });
    game.handleMessage(me, { t: 'mission', stage, coop: false });
    const first = decodeSnapshot(game.takeSnapshotBuffer(), new Map());
    assert.equal(first.mission?.index, stage, `stage ${stage}`);
    assert.equal(first.towers.length, ALL_STAGES[stage].towers.length);
    const { snap } = run(game, 240);
    if (snap.phase === 'gameOver') {
      assert.equal(snap.mission.outcome, 'lost');
      game.handleMessage(me, { t: 'lobby' });
    } else {
      game.handleMessage(me, { t: 'pause' });
      game.handleMessage(me, { t: 'quit' });
    }
    assert.equal(game.phase, 'lobby');
  }
});

test('ショップ・戦車選択・保存データの復元', async () => {
  const game = await WasmGame.create({ source });
  const me = game.addPlayer();
  game.setProgress(me, { progress: 3, coins: 10, plates: true, model: 'scout' });
  game.handleMessage(me, { t: 'buy', upgrade: 'twin' });
  game.handleMessage(me, { t: 'selectTank', model: 'heavy' }); // 未開放なので変わらない
  const p = decodeSnapshot(game.takeSnapshotBuffer(), new Map()).players.find((x) => x.id === me);
  assert.equal(p.coins, 5);
  assert.ok(p.twin && p.plates);
  assert.equal(p.nextModel, 'scout');
});

test('協力プレイ：2P が加わり、中断でロビーに戻る', async () => {
  const game = await WasmGame.create({ source });
  const me = game.addPlayer();
  for (let i = 0; i < 3; i++) game.handleMessage(me, { t: 'bot', add: true });
  game.removeBot();
  const p2 = game.addPlayer();
  game.handleMessage(me, { t: 'mission', stage: 0, coop: true });
  let snap = decodeSnapshot(game.takeSnapshotBuffer(), new Map());
  assert.equal(snap.mission.lives, 6);
  assert.equal(snap.players.find((p) => p.id === p2).slot, 4);
  run(game, 5);
  game.handleMessage(me, { t: 'pause' });
  game.handleMessage(me, { t: 'quit' });
  snap = decodeSnapshot(game.takeSnapshotBuffer(), new Map());
  assert.equal(snap.phase, 'lobby');
  assert.equal(snap.players.filter((p) => p.bot).length, 2);
});
