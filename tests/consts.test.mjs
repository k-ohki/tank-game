// web/shared/constants.js と crates/tank-core/src/consts.rs の値が一致しているか確かめます。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../web/shared/constants.js';

const rust = readFileSync(new URL('../crates/tank-core/src/consts.rs', import.meta.url), 'utf8');
const value = (name) => {
  const m = rust.match(new RegExp(`pub const ${name}: \\w+ = ([^;]+);`));
  assert.ok(m, `consts.rs に ${name} がありません`);
  return Number(m[1].replace(/ as f64.*$/, ''));
};

test('数値の定数が一致する', () => {
  for (const name of ['TILE', 'COLS', 'ROWS', 'TANK_HALF', 'TANK_SPEED', 'TANK_TURN_SPEED', 'TANK_TURN_LIMIT', 'TURRET_TURN_SPEED', 'MUZZLE_DISTANCE',
    'BULLET_SPEED', 'BULLET_RADIUS', 'MAX_BOUNCE', 'MAX_BULLETS', 'FIRE_COOLDOWN', 'MAX_MINES', 'MINE_FUSE', 'MINE_BLAST_RADIUS',
    'MINE_TRIGGER_DISTANCE', 'MINE_ARM_TIME', 'MINE_WARN_TIME', 'MISSILE_SPEED', 'MISSILE_RADIUS', 'MISSILE_BLAST_RADIUS',
    'MISSILE_RELOAD', 'FAST_MISSILE_RELOAD', 'MISSILE_LIFE', 'ENDING_DURATION', 'PILOT_HP', 'WALKER_SIZE', 'BOSS_HP', 'COOP_SLOT',
    'TOWER_RADIUS', 'MAX_PLAYERS', 'WIN_SCORE', 'COUNTDOWN_TIME', 'ROUND_END_TIME']) {
    assert.equal(value(name), C[name], name);
  }
});

test('装備の順番と値段・戦車の性能が一致する', () => {
  const order = ['PLASMA', 'TWIN', 'MISSILE', 'RAPID', 'MAGAZINE', 'MINE_RACK', 'LOADER', 'PLATES', 'BLAST', 'RICOCHET'];
  assert.deepEqual(Object.keys(C.EQUIPMENT).map((k) => k.replace(/([A-Z])/g, '_$1').toUpperCase()), order);
  const costs = rust.match(/UPGRADE_COST: \[u32; EQUIP_COUNT\] = \[([^\]]+)\]/)[1].split(',').map(Number);
  assert.deepEqual(costs, Object.keys(C.EQUIPMENT).map((k) => C.UPGRADE_COST[k]));
  const models = [...rust.matchAll(/\((\d+), ([\d.]+), (\d+)\), +\/\/ (\w+)/g)].map((m) => [m[4], +m[1], +m[2], +m[3]]);
  assert.deepEqual(models, Object.entries(C.TANK_MODELS).map(([k, v]) => [k, v.unlock, v.speed, v.armor]));
});
