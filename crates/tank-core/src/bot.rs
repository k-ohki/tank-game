//! CPU（ボット）の考え方。BotLevel の設定値に従って、狙い・移動・回避・地雷を決めます。

use crate::consts::*;
use crate::game::Game;
use crate::physics::*;

const NEIGHBORS: [(i64, i64); 8] = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)];

#[derive(Clone, Copy, PartialEq)]
pub enum Mode { Wander, Chase, Flee, Hold, Strafe }

#[derive(Clone, Copy)]
pub struct Target { pub id: u32, pub x: f64, pub y: f64, pub vx: f64, pub vy: f64, pub has_v: bool }

pub struct Brain {
    pub think: f64,
    seen: Vec<(u32, f64, f64, f64)>,
    pub solution: Option<f64>,
    intercept: bool,
    use_missile: bool,
    target: Option<Target>,
    mode: Mode,
    field: Option<Vec<i16>>,
    wander_field: Option<Vec<i16>>,
    strafe: f64,
    stuck: f64,
    unstick: f64,
    unstick_dir: f64,
    last: (f64, f64),
}

/// 目的地からの歩数マップ（幅優先探索）。
fn distance_field(g: &Game, col: i64, row: i64) -> Vec<i16> {
    let mut field = vec![-1i16; COLS * ROWS];
    if g.blocked(col, row) { return field; }
    let mut queue = Vec::with_capacity(COLS * ROWS);
    let start = (col + row * COLS as i64) as usize;
    queue.push(start);
    field[start] = 0;
    let mut i = 0;
    while i < queue.len() {
        let cur = queue[i];
        i += 1;
        let (c, r) = ((cur % COLS) as i64, (cur / COLS) as i64);
        for (dc, dr) in NEIGHBORS {
            let (nc, nr) = (c + dc, r + dr);
            if g.blocked(nc, nr) { continue; }
            if dc != 0 && dr != 0 && (g.blocked(c + dc, r) || g.blocked(c, r + dr)) { continue; }
            let k = (nc + nr * COLS as i64) as usize;
            if field[k] >= 0 { continue; }
            field[k] = field[cur] + 1;
            queue.push(k);
        }
    }
    field
}

/// 歩数マップをたどって次に向かうマスの中心（flee なら遠ざかる）。
fn next_waypoint(g: &Game, field: &[i16], b: &Body, flee: bool) -> Option<(f64, f64)> {
    let (c, r) = ((b.x / TILE).floor() as i64, (b.y / TILE).floor() as i64);
    if c < 0 || r < 0 || c >= COLS as i64 || r >= ROWS as i64 { return None; }
    let here = field[(c + r * COLS as i64) as usize] as i32;
    let mut best = None;
    let mut best_score = if flee { here } else if here < 0 { i32::MAX } else { here };
    for (dc, dr) in NEIGHBORS {
        let (nc, nr) = (c + dc, r + dr);
        if g.blocked(nc, nr) { continue; }
        if dc != 0 && dr != 0 && (g.blocked(c + dc, r) || g.blocked(c, r + dr)) { continue; }
        let d = field[(nc + nr * COLS as i64) as usize] as i32;
        if d < 0 { continue; }
        if if flee { d > best_score } else { d < best_score } { best_score = d; best = Some((nc, nr)); }
    }
    best.map(|(c, r)| (c as f64 * TILE + TILE / 2.0, r as f64 * TILE + TILE / 2.0))
}

fn random_floor(g: &mut Game) -> Option<(i64, i64)> {
    for _ in 0..40 {
        let c = 1 + (g.random() * (COLS - 2) as f64).floor() as i64;
        let r = 1 + (g.random() * (ROWS - 2) as f64).floor() as i64;
        if !g.blocked(c, r) { return Some((c, r)); }
    }
    None
}

/// 道すじが自分や味方を通らずに target 付近を通るなら、その距離を返す。
fn test_shot(g: &Game, t: &Body, angle: f64, target: (f64, f64), max_bounce: u32, friends: &[Body]) -> Option<f64> {
    let (sx, sy) = (t.x + angle.cos() * MUZZLE_DISTANCE, t.y + angle.sin() * MUZZLE_DISTANCE);
    if is_solid_at(&g.tiles, sx, sy) { return None; }
    let r = trace_bullet_path(&g.tiles, sx, sy, angle, max_bounce, 1000.0, 8.0, |x, y, len, _| {
        if hypot(x - target.0, y - target.1) < 16.0 { return Some(len); }
        if len > 40.0 && hypot(x - t.x, y - t.y) < t.half + 8.0 { return Some(-1.0); }
        for f in friends { if hypot(x - f.x, y - f.y) < f.half + 6.0 { return Some(-1.0); } }
        None
    });
    r.filter(|v| *v > 0.0)
}

fn aim_solution(g: &mut Game, i: usize, t: &Body, l: &BotLevel, target: &Target) -> Option<(f64, bool)> {
    let friends: Vec<Body> = (0..g.players.len())
        .filter(|&j| j != i && g.players[j].slot >= 0 && g.players[j].tank.as_ref().is_some_and(|t| t.alive) && g.friends(i, j))
        .map(|j| g.players[j].tank.as_ref().unwrap().body).collect();
    let mut aim_at = (target.x, target.y);
    if l.lead && target.has_v {
        let k = hypot(target.x - t.x, target.y - t.y) / BULLET_SPEED;
        aim_at = (target.x + target.vx * k, target.y + target.vy * k);
    }
    let direct = (aim_at.1 - t.y).atan2(aim_at.0 - t.x);
    if test_shot(g, t, direct, aim_at, 0, &friends).is_some() { return Some((direct, true)); }
    if uses_laser(g.players[i].level) || !l.bounce_shot { return None; }
    let tp = (target.x, target.y);
    let mut best = None;
    let mut best_len = f64::INFINITY;
    let start = g.random() * std::f64::consts::PI * 2.0;
    for k in 0..l.bounce_dirs {
        let a = start + k as f64 * std::f64::consts::PI * 2.0 / l.bounce_dirs as f64;
        if let Some(len) = test_shot(g, t, a, tp, 1, &friends) {
            if len < best_len { best_len = len; best = Some(a); }
        }
    }
    let best = best?;
    // 見つかった角度の近くを細かく探して精度を上げる
    let mut fine = best;
    let mut d = -0.06;
    while d <= 0.06 {
        if let Some(len) = test_shot(g, t, best + d, tp, 1, &friends) {
            if len < best_len { best_len = len; fine = best + d; }
        }
        d += 0.015;
    }
    Some((fine, false))
}

/// 飛んでくる弾・ミサイル・地雷をよける向き。
fn dodge_vector(g: &Game, i: usize, t: &Body, l: &BotLevel) -> Option<(f64, f64)> {
    if !l.dodge { return None; }
    let id = g.players[i].id;
    let (mut vx, mut vy) = (0.0, 0.0);
    let mut danger = false;
    for bl in &g.bullets {
        if hypot(bl.x - t.x, bl.y - t.y) > l.dodge_range { continue; }
        if bl.owner == id && bl.age < 0.3 { continue; }
        let (mut sx, mut sy, mut svx, mut svy) = (bl.x, bl.y, bl.vx, bl.vy);
        let mut bounces = bl.bounces;
        let steps = if l.predict_dodge { 50 } else { 30 };
        for s in 0..steps {
            let n = step_bullet(&g.tiles, &mut sx, &mut sy, &mut svx, &mut svy, 1.0 / 60.0);
            bounces += n;
            if bounces > bl.max_bounce || (n > 0 && !l.predict_dodge) { break; }
            let (dx, dy) = (t.x - sx, t.y - sy);
            if hypot(dx, dy) < t.half + 18.0 {
                let sp = hypot(svx, svy).max(1e-9);
                let (mut px, mut py) = (-svy / sp, svx / sp);
                if px * dx + py * dy < 0.0 { px = -px; py = -py; }
                let w = 1.0 - s as f64 / steps as f64;
                vx += px * w;
                vy += py * w;
                danger = true;
                break;
            }
        }
    }
    for m in &g.missiles {
        if let Some(o) = g.idx(m.owner) { if g.friends(o, i) { continue; } }
        let (dx, dy) = (t.x - m.x, t.y - m.y);
        let d = hypot(dx, dy);
        if d < 160.0 && d > 0.1 { vx += dx / d; vy += dy / d; danger = true; }
    }
    for m in &g.mines {
        let (dx, dy) = (t.x - m.x, t.y - m.y);
        let d = hypot(dx, dy);
        if d < 95.0 && d > 0.1 { vx += dx / d * 0.8; vy += dy / d * 0.8; danger = true; }
    }
    if danger { Some((vx, vy)) } else { None }
}

/// 飛んでくる弾を撃ち落とす狙い（迎撃型以上）。
fn intercept_aim(g: &Game, i: usize, t: &Body) -> Option<f64> {
    let id = g.players[i].id;
    for bl in &g.bullets {
        if bl.owner == id { continue; }
        if let Some(o) = g.idx(bl.owner) { if g.friends(o, i) { continue; } }
        let (dx, dy) = (t.x - bl.x, t.y - bl.y);
        let sp2 = bl.vx * bl.vx + bl.vy * bl.vy;
        if sp2 <= 0.0 { continue; }
        let th = (dx * bl.vx + dy * bl.vy) / sp2;
        if !(th > 0.0 && th < 0.8) { continue; }
        if hypot(dx - bl.vx * th, dy - bl.vy * th) > 30.0 { continue; }
        let at = (bl.x + bl.vx * th * 0.45, bl.y + bl.vy * th * 0.45);
        if !g.line_clear(t.x, t.y, at.0, at.1) { continue; }
        return Some((at.1 - t.y).atan2(at.0 - t.x));
    }
    None
}

fn plan(g: &mut Game, i: usize, b: &mut Brain, l: &BotLevel) {
    let t = g.players[i].tank.as_ref().unwrap().body;
    let level = g.players[i].level;
    let laser = uses_laser(level);
    // 敵（生存・可視）と速度の見積もり
    let mut hostile: Vec<Target> = Vec::new();
    for j in 0..g.players.len() {
        if g.players[j].slot < 0 || g.friends(i, j) { continue; }
        let Some(h) = g.players[j].tank.as_ref() else { continue };
        if !h.alive || h.cloaked { continue; }
        let mut tg = Target { id: h.id, x: h.body.x, y: h.body.y, vx: 0.0, vy: 0.0, has_v: false };
        if let Some(prev) = b.seen.iter().find(|s| s.0 == h.id) {
            let dtime = (g.time - prev.3).max(0.016);
            tg.vx = (h.body.x - prev.1) / dtime;
            tg.vy = (h.body.y - prev.2) / dtime;
            tg.has_v = true;
        }
        hostile.push(tg);
    }
    b.seen = hostile.iter().map(|h| (h.id, h.x, h.y, g.time)).collect();
    let mut target = None;
    let mut bd = f64::INFINITY;
    for h in &hostile {
        let d = hypot(h.x - t.x, h.y - t.y) * if g.line_clear(t.x, t.y, h.x, h.y) { 1.0 } else { 1.6 };
        if d < bd { bd = d; target = Some(*h); }
    }
    b.target = target;
    b.solution = None;
    b.use_missile = false;
    if l.rank >= 4 && !laser {
        if let Some(a) = intercept_aim(g, i, &t) { b.solution = Some(a); b.intercept = true; }
    }
    if let Some(tg) = target {
        if b.solution.is_none() && level != LV_PILOT {
            if let Some((angle, direct)) = aim_solution(g, i, &t, l, &tg) {
                b.solution = Some(angle + g.rand(-1.0, 1.0) * l.aim_noise);
                b.intercept = false;
                let dist = hypot(tg.x - t.x, tg.y - t.y);
                let cool = g.players[i].tank.as_ref().unwrap().missile_cool;
                b.use_missile = direct && g.can_missile(i) && cool <= 0.0 && dist > 140.0 && g.random() < 0.35;
            }
        } else if b.solution.is_none() && level == LV_PILOT && g.line_clear(t.x, t.y, tg.x, tg.y) {
            b.solution = Some((tg.y - t.y).atan2(tg.x - t.x) + g.rand(-0.3, 0.3));
            b.intercept = false;
        }
    }

    // 移動の目標
    let dist = target.map(|tg| hypot(tg.x - t.x, tg.y - t.y)).unwrap_or(f64::INFINITY);
    let mut mode = Mode::Wander;
    if level == LV_PILOT { if target.is_some() { mode = Mode::Flee; } }
    else if target.is_some() && l.mv >= 1 {
        let (near, far) = if level == LV_SENTINEL { (260.0, 380.0) } else { (170.0, 320.0) };
        mode = if dist < near { Mode::Flee }
            else if dist > far || b.solution.is_none() { Mode::Chase }
            else if l.mv == 2 { Mode::Strafe } else { Mode::Hold };
    } else if target.is_some() && g.random() < 0.4 { mode = Mode::Chase; }
    b.mode = mode;
    if let (Mode::Chase | Mode::Flee, Some(tg)) = (mode, target) {
        b.field = Some(distance_field(g, (tg.x / TILE).floor() as i64, (tg.y / TILE).floor() as i64));
    } else if mode == Mode::Wander && (b.wander_field.is_none() || g.random() < 0.08) {
        if let Some((c, r)) = random_floor(g) { b.wander_field = Some(distance_field(g, c, r)); }
    }
    if mode == Mode::Strafe && g.random() < 0.15 { b.strafe = -b.strafe; }

    // 地雷
    if l.smart_mine && target.is_some() && dist < 120.0 && g.random() < 0.5 { g.drop_mine(i); }
    else if l.mv == 0 && g.random() < 0.004 { g.drop_mine(i); }
}

/// CPU 1台を1フレーム分動かす（mx, my を決め、必要なら撃つ）。
pub fn update_bot(g: &mut Game, i: usize, dt: f64) {
    let l = g.level_of(i);
    let level = g.players[i].level;
    let mut b = match g.players[i].brain.take() {
        Some(b) => b,
        None => {
            let body = g.players[i].tank.as_ref().unwrap().body;
            let think = g.rand(0.2, 0.6);
            Box::new(Brain {
                think, seen: Vec::new(), solution: None, intercept: false, use_missile: false, target: None,
                mode: Mode::Wander, field: None, wander_field: None, strafe: 1.0, stuck: 0.0, unstick: 0.0,
                unstick_dir: 0.0, last: (body.x, body.y),
            })
        }
    };
    b.think -= dt;
    if b.think <= 0.0 {
        b.think = g.rand(l.think_min, l.think_max) * if level == LV_WALKER { 2.0 } else { 1.0 };
        plan(g, i, &mut b, &l);
    }
    let id = g.players[i].id;
    let beaming = g.beams.iter().any(|x| x.owner == id);
    let body = g.players[i].tank.as_ref().unwrap().body;

    // 砲塔
    {
        let t = g.players[i].tank.as_mut().unwrap();
        let want = b.solution.unwrap_or_else(|| b.target.map(|tg| (tg.y - body.y).atan2(tg.x - body.x)).unwrap_or(t.ta));
        if !beaming { t.ta += clamp(angle_diff(want, t.ta), -l.aim_speed * dt, l.aim_speed * dt); }
    }
    // 発射
    let ta = g.players[i].tank.as_ref().unwrap().ta;
    if let Some(sol) = b.solution {
        if !beaming && angle_diff(sol, ta).abs() < 0.07 && g.random() < l.fire_rate * dt {
            let fired = if uses_laser(level) && !b.intercept { g.start_laser(i, ta) }
                else if b.use_missile { g.fire_missile(i, ta, false) }
                else { g.fire_bullet(i, ta) };
            if fired && !b.intercept { b.think = b.think.min(0.05); }
            if fired { b.use_missile = false; }
        }
    }

    // 移動
    let (mut mx, mut my) = (0.0, 0.0);
    if b.unstick > 0.0 {
        b.unstick -= dt;
        mx = b.unstick_dir.cos();
        my = b.unstick_dir.sin();
    } else {
        let goal = match b.mode {
            Mode::Chase => b.field.as_ref().and_then(|f| next_waypoint(g, f, &body, false)),
            Mode::Flee => b.field.as_ref().and_then(|f| next_waypoint(g, f, &body, true)),
            Mode::Wander => b.wander_field.as_ref().and_then(|f| next_waypoint(g, f, &body, false)),
            _ => None,
        };
        if let Some((gx, gy)) = goal {
            let d = hypot(gx - body.x, gy - body.y).max(1e-9);
            mx = (gx - body.x) / d;
            my = (gy - body.y) / d;
        }
        if b.mode == Mode::Strafe {
            if let Some(tg) = b.target {
                let a = (tg.y - body.y).atan2(tg.x - body.x) + std::f64::consts::PI / 2.0 * b.strafe;
                mx = a.cos();
                my = a.sin();
            }
        }
        if b.mode == Mode::Hold { mx *= 0.2; my *= 0.2; }
    }
    if let Some((dx, dy)) = dodge_vector(g, i, &body, &l) {
        let d = hypot(dx, dy).max(1e-9);
        mx = mx * 0.3 + dx / d * 1.4;
        my = my * 0.3 + dy / d * 1.4;
    }
    let scale = match level { LV_WALKER => 0.6, LV_EASY => 0.75, _ => 1.0 };
    let len = hypot(mx, my);
    if len > 1.0 { mx /= len; my /= len; }
    g.players[i].mx = mx * scale;
    g.players[i].my = my * scale;

    // 引っかかり検出
    let moved = hypot(body.x - b.last.0, body.y - b.last.1);
    b.last = (body.x, body.y);
    if len > 0.5 && moved < 0.2 { b.stuck += dt; } else { b.stuck = (b.stuck - dt).max(0.0); }
    if b.stuck > 0.6 {
        b.stuck = 0.0;
        b.unstick = 0.5;
        b.unstick_dir = g.random() * std::f64::consts::PI * 2.0;
    }
    g.players[i].brain = Some(b);
}
