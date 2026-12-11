//! タンク！のゲーム本体（WebAssembly 版）。
//!
//! JS とのやり取りは、引数が数値だけの `extern "C"` 関数と、線形メモリ上の f64 配列だけで行います
//! （wasm-bindgen などの生成コードは使いません）。窓口の JS は web/game/wasm-game.js です。
//!
//! スナップショットの並びは `snapshot()` のコメントと web/game/wasm-game.js の `decode()` を参照。

pub mod bot;
pub mod consts;
pub mod game;
pub mod physics;

use std::cell::RefCell;

use consts::*;
use game::*;
use physics::*;

thread_local! {
    static GAME: RefCell<Option<Game>> = const { RefCell::new(None) };
    static SCRATCH_F: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
    static SCRATCH_B: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static SNAP: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
    static PRED_TILES: RefCell<Tiles> = const { RefCell::new([[b'.'; COLS]; ROWS]) };
    static PRED_OUT: RefCell<[f64; 3]> = const { RefCell::new([0.0; 3]) };
}

fn with<R>(f: impl FnOnce(&mut Game) -> R) -> Option<R> {
    GAME.with(|g| g.borrow_mut().as_mut().map(f))
}

fn fin(v: f64) -> f64 { if v.is_finite() { v } else { 0.0 } }

// ───────── 初期化とデータ定義 ─────────

#[unsafe(no_mangle)]
pub extern "C" fn tc_init(seed_lo: u32, seed_hi: u32, missions_len: u32) {
    let mut g = Game::new(((seed_hi as u64) << 32) | seed_lo as u64);
    g.missions_len = missions_len as usize;
    GAME.with(|cell| *cell.borrow_mut() = Some(g));
}

/// JS が数値を書き込むための作業領域（f64）。
#[unsafe(no_mangle)]
pub extern "C" fn tc_scratch_f64(len: u32) -> *mut f64 {
    SCRATCH_F.with(|s| { let mut s = s.borrow_mut(); s.clear(); s.resize(len as usize, 0.0); s.as_mut_ptr() })
}

/// JS が文字コードを書き込むための作業領域（u8）。
#[unsafe(no_mangle)]
pub extern "C" fn tc_scratch_u8(len: u32) -> *mut u8 {
    SCRATCH_B.with(|s| { let mut s = s.borrow_mut(); s.clear(); s.resize(len as usize, 0); s.as_mut_ptr() })
}

fn parse_tiles(bytes: &[u8]) -> (Tiles, [(f64, f64); 4]) {
    let mut tiles = [[T_FLOOR; COLS]; ROWS];
    let mut spawns = [(TILE * 1.5, TILE * 1.5); 4];
    for r in 0..ROWS {
        for c in 0..COLS {
            let ch = bytes.get(r * COLS + c).copied().unwrap_or(T_FLOOR);
            if (b'1'..=b'4').contains(&ch) {
                spawns[(ch - b'1') as usize] = (c as f64 * TILE + TILE / 2.0, r as f64 * TILE + TILE / 2.0);
                tiles[r][c] = T_FLOOR;
            } else {
                tiles[r][c] = ch;
            }
        }
    }
    (tiles, spawns)
}

/// マップ index を作業領域（u8, COLS×ROWS 文字）から登録。
#[unsafe(no_mangle)]
pub extern "C" fn tc_define_map(index: u32) {
    let (tiles, spawns) = SCRATCH_B.with(|s| parse_tiles(&s.borrow()));
    with(|g| {
        let i = index as usize;
        if g.maps.len() <= i { g.maps.resize(i + 1, MapDef { tiles, spawns }); }
        g.maps[i] = MapDef { tiles, spawns };
        if i == 0 { g.load_course(0); }
    });
}

/// ステージ index を作業領域（f64：敵レベル × n_enemies、続いて (列,行,向き,種類) × n_towers）から登録。
#[unsafe(no_mangle)]
pub extern "C" fn tc_define_stage(index: u32, course: u32, n_enemies: u32, n_towers: u32) {
    let data = SCRATCH_F.with(|s| s.borrow().clone());
    with(|g| {
        let ne = n_enemies as usize;
        let enemies = data.iter().take(ne).map(|v| *v as i32).collect();
        let towers = (0..n_towers as usize).filter_map(|k| {
            let o = ne + k * 4;
            data.get(o..o + 4).map(|q| (q[0], q[1], q[2], q[3] as u8))
        }).collect();
        let i = index as usize;
        let def = StageDef { course: course as usize, enemies, towers };
        if g.stages.len() <= i { g.stages.resize(i + 1, def.clone()); }
        g.stages[i] = def;
    });
}

// ───────── プレイヤー ─────────

#[unsafe(no_mangle)] pub extern "C" fn tc_add_player() -> u32 { with(|g| g.add_player()).unwrap_or(0) }
#[unsafe(no_mangle)] pub extern "C" fn tc_remove_player(id: u32) { with(|g| g.remove_player(id)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_add_bot(ally: u32) { with(|g| { let lv = g.level; g.add_bot(ally != 0, lv) }); }
#[unsafe(no_mangle)] pub extern "C" fn tc_remove_bot() { with(|g| g.remove_bot()); }
#[unsafe(no_mangle)] pub extern "C" fn tc_free_slot() -> i32 { with(|g| g.free_slot()).unwrap_or(-1) }
#[unsafe(no_mangle)] pub extern "C" fn tc_phase() -> u32 { with(|g| g.phase as u32).unwrap_or(0) }

/// 保存してあった進行状況を戻す。
#[unsafe(no_mangle)]
pub extern "C" fn tc_set_progress(id: u32, unlocked: u32, coins: u32, equip_mask: u32, model: u32) {
    with(|g| {
        let Some(i) = g.idx(id) else { return };
        let p = &mut g.players[i];
        p.mission_unlocked = unlocked;
        p.coins = coins;
        for k in 0..EQUIP_COUNT { p.equip[k] = equip_mask & (1 << k) != 0; }
        let m = model as usize;
        if m < TANK_MODELS.len() && TANK_MODELS[m].0 <= unlocked { p.next_model = m; }
        if p.slot >= 0 { g.spawn_tank(i); }
    });
}

// ───────── 操作 ─────────

#[unsafe(no_mangle)]
pub extern "C" fn tc_input(id: u32, seq: f64, mx: f64, my: f64, aim: f64) {
    with(|g| g.input(id, Input { seq: fin(seq), mx: clamp(fin(mx), -1.0, 1.0), my: clamp(fin(my), -1.0, 1.0), aim: fin(aim) }));
}
#[unsafe(no_mangle)] pub extern "C" fn tc_input_reset(id: u32) { with(|g| g.input_reset(id)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_fire(id: u32, aim: f64) { with(|g| g.cmd_fire(id, aim)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_mine(id: u32) { with(|g| g.cmd_mine(id)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_missile(id: u32, aim: f64) { with(|g| g.cmd_missile(id, aim)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_start(course: u32, minutes: f64) { with(|g| g.start_versus(course as usize, minutes)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_mission(id: u32, stage: u32, coop: u32) { with(|g| g.start_mission(id, stage as usize, coop != 0)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_lobby() { with(|g| g.lobby()); }
#[unsafe(no_mangle)] pub extern "C" fn tc_return_to_lobby() { with(|g| g.return_to_lobby()); }
#[unsafe(no_mangle)] pub extern "C" fn tc_bot(add: u32, ally: u32) { with(|g| g.cmd_bot(add != 0, ally != 0)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_level(bot_id: u32, level: i32) { with(|g| g.cmd_level(bot_id, level)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_buy(id: u32, item: u32) { with(|g| g.buy(id, item as usize)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_select(id: u32, model: u32) { with(|g| g.select_tank(id, model as usize)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_pause(id: u32) { with(|g| g.pause(id)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_resume(id: u32) { with(|g| g.resume(id)); }
#[unsafe(no_mangle)] pub extern "C" fn tc_quit(id: u32) { with(|g| g.quit(id)); }

// ───────── 進行と出力 ─────────

#[unsafe(no_mangle)] pub extern "C" fn tc_update(dt: f64) { with(|g| g.update(dt)); }

/// マップの変化（0 なし / 1 一部 / 2 新しいマップ）を返して、印を消す。
#[unsafe(no_mangle)]
pub extern "C" fn tc_take_map_update() -> u32 {
    with(|g| { let u = g.map_update; g.map_update = 0; u as u32 }).unwrap_or(0)
}
#[unsafe(no_mangle)] pub extern "C" fn tc_course() -> u32 { with(|g| g.course as u32).unwrap_or(0) }

/// 今のマップ（COLS×ROWS 文字）を作業領域に書き出してその位置を返す。
#[unsafe(no_mangle)]
pub extern "C" fn tc_map_ptr() -> *const u8 {
    let tiles = with(|g| g.tiles).unwrap_or([[T_FLOOR; COLS]; ROWS]);
    SCRATCH_B.with(|s| {
        let mut s = s.borrow_mut();
        s.clear();
        for row in tiles.iter() { s.extend_from_slice(row); }
        s.as_ptr()
    })
}

pub const HEADER: usize = 28;
pub const P_STRIDE: usize = 21;
pub const T_STRIDE: usize = 16;
pub const B_STRIDE: usize = 6;
pub const MI_STRIDE: usize = 5;
pub const MS_STRIDE: usize = 6;
pub const BE_STRIDE: usize = 8;
pub const TW_STRIDE: usize = 8;
pub const EV_STRIDE: usize = 5;

fn b(v: bool) -> f64 { if v { 1.0 } else { 0.0 } }
fn opt(v: Option<f64>) -> f64 { v.unwrap_or(f64::NAN) }

/// スナップショットを f64 配列に書き出し、出来事を消す。
/// 並び：ヘッダー 28 → プレイヤー 21 → 戦車 16 → 弾 6 → 地雷 5 → ミサイル 6 → レーザー 8 → 砲台 8 → 出来事 5
#[unsafe(no_mangle)]
pub extern "C" fn tc_snapshot() -> *const f64 {
    SNAP.with(|cell| {
        let mut s = cell.borrow_mut();
        s.clear();
        with(|g| write_snapshot(g, &mut s));
        s.as_ptr()
    })
}
#[unsafe(no_mangle)] pub extern "C" fn tc_snapshot_len() -> u32 { SNAP.with(|s| s.borrow().len() as u32) }

pub fn write_snapshot(g: &mut Game, s: &mut Vec<f64>) {
    let parts: Vec<&Player> = g.players.iter().filter(|p| p.slot >= 0 && p.tank.is_some()).collect();
    let m = g.mission.as_ref();
    s.extend_from_slice(&[
        g.time, g.phase as u32 as f64, g.timer, g.round_winner as f64, g.champion as f64, g.pause_owner as f64,
        match (&g.versus, g.phase) { (Some(v), p) if p != Phase::GameOver => v.remaining, _ => -1.0 },
        b(g.timed_out), g.level as f64,
        b(m.is_some()), m.map(|m| m.index as f64).unwrap_or(0.0), b(m.is_some_and(|m| m.coop)), m.map(|m| m.lives as f64).unwrap_or(0.0),
        b(m.is_some_and(|m| m.space)), m.map(|m| m.outcome as f64).unwrap_or(0.0), b(m.is_some_and(|m| m.clearing)),
        b(m.is_some_and(|m| m.escape.is_some())), m.and_then(|m| m.escape).map(|e| e.0).unwrap_or(0.0), m.and_then(|m| m.escape).map(|e| e.1).unwrap_or(0.0),
        g.course as f64,
        g.players.len() as f64, parts.len() as f64, g.bullets.len() as f64, g.mines.len() as f64, g.missiles.len() as f64,
        g.beams.len() as f64, g.towers.len() as f64, g.events.len() as f64,
    ]);
    for p in &g.players {
        let e = &p.equip;
        s.extend_from_slice(&[
            p.id as f64, p.slot as f64, p.score as f64, b(p.bot), p.coins as f64, b(e[EQ_MISSILE]), b(e[EQ_RAPID]),
            p.model as f64, p.next_model as f64, if p.bot { p.level as f64 } else { -1.0 }, p.mission_unlocked as f64,
            b(e[EQ_MAGAZINE]), b(e[EQ_MINE_RACK]), b(e[EQ_LOADER]), b(e[EQ_PLATES]), b(e[EQ_BLAST]), b(e[EQ_RICOCHET]),
            b(p.ally), b(e[EQ_TWIN]), b(e[EQ_PLASMA]), b(p.loan),
        ]);
    }
    for p in &parts {
        let t = p.tank.as_ref().unwrap();
        s.extend_from_slice(&[
            t.id as f64, t.body.x, t.body.y, t.body.a, t.ta, b(t.alive), t.ack_seq, t.missile_cool, b(t.blink > 0.0),
            t.body.model as f64, opt(t.hp), t.armor as f64, b(t.blast_shield), b(t.cloaked), opt(t.max_hp), b(t.hit_time > 0.0),
        ]);
    }
    for x in &g.bullets { s.extend_from_slice(&[x.id as f64, x.x, x.y, x.vx.round(), x.vy.round(), x.owner as f64]); }
    for x in &g.mines { s.extend_from_slice(&[x.id as f64, x.x, x.y, b(x.age > MINE_FUSE - MINE_WARN_TIME), x.slot as f64]); }
    for x in &g.missiles { s.extend_from_slice(&[x.id as f64, x.x, x.y, x.a, x.owner as f64, b(x.homing)]); }
    for x in &g.beams { s.extend_from_slice(&[x.owner as f64, x.x, x.y, x.ex, x.ey, x.time, x.charge, b(x.fired)]); }
    for x in &g.towers { s.extend_from_slice(&[x.id as f64, x.x, x.y, x.angle, b(x.warning), x.hp, x.max_hp, x.kind as f64]); }
    for e in &g.events { s.extend_from_slice(&[e.k as u8 as f64, e.x, e.y, e.s, e.a]); }
    g.events.clear();
}

// ───────── 自機予測（ブラウザのメインスレッドで使う） ─────────

/// 予測用のマップを作業領域（u8）から設定。
#[unsafe(no_mangle)]
pub extern "C" fn tc_pred_set_tiles() {
    let (tiles, _) = SCRATCH_B.with(|s| parse_tiles(&s.borrow()));
    PRED_TILES.with(|t| *t.borrow_mut() = tiles);
}

/// driveTank と同じ計算で1歩進め、結果 (x, y, a) の位置を返す。
#[unsafe(no_mangle)]
pub extern "C" fn tc_pred_drive(x: f64, y: f64, a: f64, model: u32, mx: f64, my: f64, dt: f64) -> *const f64 {
    let mut body = Body { x, y, a, half: TANK_HALF, model: model as usize };
    PRED_TILES.with(|t| drive_tank(&t.borrow(), &mut body, mx, my, dt));
    PRED_OUT.with(|o| { let mut o = o.borrow_mut(); *o = [body.x, body.y, body.a]; o.as_ptr() })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_game() -> Game {
        let mut g = Game::new(42);
        let mut rows = vec!["#".repeat(COLS)];
        for r in 1..ROWS - 1 {
            let mut row: Vec<u8> = std::iter::once(b'#').chain(std::iter::repeat_n(b'.', COLS - 2)).chain(std::iter::once(b'#')).collect();
            if r == 2 { row[2] = b'1'; row[COLS - 3] = b'2'; }
            if r == ROWS - 3 { row[2] = b'3'; row[COLS - 3] = b'4'; }
            if r == 8 { for c in 10..14 { row[c] = b'o'; } }
            rows.push(String::from_utf8(row).unwrap());
        }
        rows.push("#".repeat(COLS));
        let bytes: Vec<u8> = rows.concat().into_bytes();
        let (tiles, spawns) = parse_tiles(&bytes);
        g.maps.push(MapDef { tiles, spawns });
        g.stages.push(StageDef { course: 0, enemies: vec![LV_NORMAL, LV_HARD], towers: vec![(12.0, 1.0, 1.0, 1)] });
        g.missions_len = 1;
        g.load_course(0);
        g
    }

    #[test]
    fn versus_runs_to_completion() {
        let mut g = test_game();
        let me = g.add_player();
        for _ in 0..3 { g.cmd_bot(true, false); }
        g.start_versus(0, 2.0);
        assert_eq!(g.phase, Phase::Countdown);
        for _ in 0..60 * 130 {
            g.update(1.0 / 60.0);
            let mut s = Vec::new();
            write_snapshot(&mut g, &mut s);
            if g.phase == Phase::GameOver { break; }
        }
        assert_eq!(g.phase, Phase::GameOver);
        assert!(g.idx(me).is_some());
    }

    #[test]
    fn mission_clears_and_loses() {
        let mut g = test_game();
        let me = g.add_player();
        g.start_mission(me, 0, false);
        assert!(g.mission.is_some());
        for _ in 0..60 * 60 { g.update(1.0 / 60.0); if g.phase == Phase::GameOver { break; } }
        assert_eq!(g.phase, Phase::GameOver);
        assert_eq!(g.mission.as_ref().unwrap().outcome, 2);
        g.lobby();
        assert_eq!(g.phase, Phase::Lobby);
    }

    #[test]
    fn angle_diff_matches_js() {
        assert!((angle_diff(0.1, 6.2) - (0.1 - 6.2 + std::f64::consts::TAU)).abs() < 1e-12);
        assert!((angle_diff(-3.0, 3.0) - (-6.0 + std::f64::consts::TAU)).abs() < 1e-12);
    }
}
