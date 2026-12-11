//! 動きと当たり判定。web/shared/physics.js と同じ計算（同じ順番・同じ式）です。
//! ブラウザ側の自機予測も、この関数を WASM 経由で呼びます。

use crate::consts::*;

pub type Tiles = [[u8; COLS]; ROWS];

pub const T_WALL: u8 = b'#';
pub const T_CORK: u8 = b'o';
pub const T_FLOOR: u8 = b'.';

#[inline]
pub fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo { lo } else if v > hi { hi } else { v }
}

/// a − b を −π〜π で返す（JS の `%` と同じく被除数の符号を保つ剰余）。
#[inline]
pub fn angle_diff(a: f64, b: f64) -> f64 {
    let tau = std::f64::consts::PI * 2.0;
    let mut d = (a - b) % tau;
    if d > std::f64::consts::PI { d -= tau; }
    if d < -std::f64::consts::PI { d += tau; }
    d
}

#[inline]
pub fn hypot(x: f64, y: f64) -> f64 {
    (x * x + y * y).sqrt()
}

#[inline]
pub fn is_solid_tile(t: &Tiles, col: i64, row: i64) -> bool {
    if col < 0 || row < 0 || col >= COLS as i64 || row >= ROWS as i64 { return true; }
    let c = t[row as usize][col as usize];
    c == T_WALL || c == T_CORK
}

#[inline]
pub fn is_solid_at(t: &Tiles, x: f64, y: f64) -> bool {
    is_solid_tile(t, (x / TILE).floor() as i64, (y / TILE).floor() as i64)
}

pub fn tank_hits_wall(t: &Tiles, x: f64, y: f64, h: f64) -> bool {
    let c0 = ((x - h) / TILE).floor() as i64;
    let c1 = ((x + h - 1e-3) / TILE).floor() as i64;
    let r0 = ((y - h) / TILE).floor() as i64;
    let r1 = ((y + h - 1e-3) / TILE).floor() as i64;
    for r in r0..=r1 {
        for c in c0..=c1 {
            if is_solid_tile(t, c, r) { return true; }
        }
    }
    false
}

/// 位置と向きを持つ物体（戦車）。
#[derive(Clone, Copy, Debug)]
pub struct Body {
    pub x: f64,
    pub y: f64,
    pub a: f64,
    pub half: f64,
    pub model: usize,
}

pub fn move_tank(t: &Tiles, b: &mut Body, dx: f64, dy: f64) {
    let h = b.half;
    if dx != 0.0 {
        b.x += dx;
        if tank_hits_wall(t, b.x, b.y, h) {
            b.x = if dx > 0.0 {
                ((b.x + h) / TILE).floor() * TILE - h - 1e-3
            } else {
                (((b.x - h) / TILE).floor() + 1.0) * TILE + h + 1e-3
            };
        }
    }
    if dy != 0.0 {
        b.y += dy;
        if tank_hits_wall(t, b.x, b.y, h) {
            b.y = if dy > 0.0 {
                ((b.y + h) / TILE).floor() * TILE - h - 1e-3
            } else {
                (((b.y - h) / TILE).floor() + 1.0) * TILE + h + 1e-3
            };
        }
    }
}

pub fn drive_tank(t: &Tiles, b: &mut Body, mut mx: f64, mut my: f64, dt: f64) {
    let mut power = hypot(mx, my);
    if power > 1.0 { mx /= power; my /= power; power = 1.0; }
    if power <= 0.15 { return; }
    let mut target = my.atan2(mx);
    let mut diff = angle_diff(target, b.a);
    let mut reverse = false;
    if diff.abs() > std::f64::consts::PI / 2.0 {
        target += std::f64::consts::PI;
        diff = angle_diff(target, b.a);
        reverse = true;
    }
    let max_turn = TANK_TURN_SPEED * dt;
    b.a += clamp(diff, -max_turn, max_turn);
    diff = angle_diff(target, b.a);
    let spd = TANK_MODELS.get(b.model).map(|m| m.1).unwrap_or(1.0);
    let speed = TANK_SPEED * spd * power * (1.0 - diff.abs() / TANK_TURN_LIMIT).max(0.0);
    let dir = b.a + if reverse { std::f64::consts::PI } else { 0.0 };
    move_tank(t, b, dir.cos() * speed * dt, 0.0);
    move_tank(t, b, 0.0, dir.sin() * speed * dt);
}

/// 弾を dt 秒進め、壁で跳ね返す。跳ね返った回数を返す。
pub fn step_bullet(t: &Tiles, x: &mut f64, y: &mut f64, vx: &mut f64, vy: &mut f64, dt: f64) -> u32 {
    let mut n = 0;
    let nx = *x + *vx * dt;
    if is_solid_at(t, nx + vx.signum0() * BULLET_RADIUS, *y) { *vx = -*vx; n += 1; } else { *x = nx; }
    let ny = *y + *vy * dt;
    if is_solid_at(t, *x, ny + vy.signum0() * BULLET_RADIUS) { *vy = -*vy; n += 1; } else { *y = ny; }
    n
}

/// JS の Math.sign（0 は 0）。
pub trait Sign0 { fn signum0(self) -> f64; }
impl Sign0 for f64 {
    #[inline]
    fn signum0(self) -> f64 { if self > 0.0 { 1.0 } else if self < 0.0 { -1.0 } else { 0.0 } }
}

/// 弾道を少しずつ追い、visit が Some を返したらその値を返す。
pub fn trace_bullet_path<F: FnMut(f64, f64, f64, u32) -> Option<f64>>(
    t: &Tiles, x: f64, y: f64, angle: f64, max_bounce: u32, max_length: f64, step: f64, mut visit: F,
) -> Option<f64> {
    let (mut bx, mut by) = (x, y);
    let (mut vx, mut vy) = (angle.cos() * step, angle.sin() * step);
    let mut bounces = 0;
    let mut len = 0.0;
    while len < max_length {
        bounces += step_bullet(t, &mut bx, &mut by, &mut vx, &mut vy, 1.0);
        if bounces > max_bounce { return None; }
        if let Some(r) = visit(bx, by, len + step, bounces) { return Some(r); }
        len += step;
    }
    None
}
