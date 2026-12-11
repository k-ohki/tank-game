import { BULLET_SPEED, MISSILE_SPEED, MUZZLE_DISTANCE, TILE } from '../shared/constants.js';
import { isSolidAt } from '../shared/physics.js';

export function friendly(snap, player, ownerId) {
  if (ownerId === player.id) return true;
  const owner = snap.players.find((p) => p.id === ownerId);
  if (!owner) return false;
  if (snap.mission) return !owner.bot;
  return snap.players.some((p) => p.ally) && (!owner.bot || owner.ally);
}

function visible(rows, from, to) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const steps = Math.ceil(Math.hypot(dx, dy) / (TILE / 5));
  for (let i = 1; i <= steps; i++) {
    if (isSolidAt(rows, from.x + dx * i / steps, from.y + dy * i / steps)) return false;
  }
  return true;
}

export function findAssistTarget(snap, id, rows) {
  const me = snap.tanks.find((t) => t.id === id && t.alive);
  const player = snap.players.find((p) => p.id === id);
  if (!me || !player || !rows || snap.phase !== 'playing') return null;
  const missiles = snap.missiles.map((m) => ({ ...m, vx: MISSILE_SPEED * Math.cos(m.a), vy: MISSILE_SPEED * Math.sin(m.a) }));
  let target = null, urgency = 0.95;
  for (const shot of [...snap.bullets, ...missiles]) {
    if (friendly(snap, player, shot.owner) || !Number.isFinite(shot.vx)) continue;
    const dx = me.x - shot.x, dy = me.y - shot.y;
    const hitTime = (dx * shot.vx + dy * shot.vy) / (shot.vx ** 2 + shot.vy ** 2);
    if (!(hitTime > 0 && hitTime < urgency)) continue;
    if (Math.hypot(dx - shot.vx * hitTime, dy - shot.vy * hitTime) > 28) continue;
    if (!visible(rows, shot, me)) continue;
    for (let t = 0.02; t < hitTime; t += 0.02) {
      const at = { x: shot.x + shot.vx * t, y: shot.y + shot.vy * t };
      if (Math.hypot(at.x - me.x, at.y - me.y) > MUZZLE_DISTANCE + BULLET_SPEED * t) continue;
      if (visible(rows, me, at)) { urgency = hitTime; target = { ...at, defense: true }; }
      break;
    }
  }
  if (target) return target;
  let distance = Infinity;
  for (const enemy of [...snap.tanks.filter((t) => t.alive && !t.cloaked && !t.blink && !friendly(snap, player, t.id)), ...snap.towers]) {
    const d = Math.hypot(enemy.x - me.x, enemy.y - me.y);
    if (d < distance && visible(rows, me, enemy)) { distance = d; target = enemy; }
  }
  return target;
}
