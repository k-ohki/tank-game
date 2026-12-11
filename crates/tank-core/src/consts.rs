//! web/shared/constants.js と同じ値。片方を変えたらもう片方も変えること
//! （`pnpm test` の整合テストで食い違いを検出します）。

pub const TILE: f64 = 40.0;
pub const COLS: usize = 28;
pub const ROWS: usize = 18;
pub const WIDTH: f64 = COLS as f64 * TILE;
pub const HEIGHT: f64 = ROWS as f64 * TILE;

pub const TANK_HALF: f64 = 13.0;
pub const TANK_SPEED: f64 = 120.0;
pub const TANK_TURN_SPEED: f64 = 6.0;
pub const TANK_TURN_LIMIT: f64 = 0.7;
pub const TURRET_TURN_SPEED: f64 = 4.5;
pub const MUZZLE_DISTANCE: f64 = 22.0;

pub const BULLET_SPEED: f64 = 270.0;
pub const BULLET_RADIUS: f64 = 4.0;
pub const MAX_BOUNCE: u32 = 1;
pub const MAX_BULLETS: usize = 5;
pub const FIRE_COOLDOWN: f64 = 0.2;

pub const MAX_MINES: usize = 2;
pub const MINE_FUSE: f64 = 10.0;
pub const MINE_BLAST_RADIUS: f64 = 75.0;
pub const MINE_TRIGGER_DISTANCE: f64 = 38.0;
pub const MINE_ARM_TIME: f64 = 0.6;
pub const MINE_WARN_TIME: f64 = 2.5;

pub const MISSILE_SPEED: f64 = 360.0;
pub const MISSILE_RADIUS: f64 = 5.0;
pub const MISSILE_BLAST_RADIUS: f64 = 52.0;
pub const MISSILE_RELOAD: f64 = 6.0;
pub const FAST_MISSILE_RELOAD: f64 = 4.0;
pub const MISSILE_LIFE: f64 = 3.0;

pub const ENDING_DURATION: f64 = 12.0;
pub const PILOT_HP: f64 = 4.0;
pub const WALKER_SIZE: f64 = 1.7;
pub const BOSS_HP: f64 = 12.0;
pub const COOP_SLOT: i32 = 4;
pub const TOWER_RADIUS: f64 = 14.0;

pub const MAX_PLAYERS: i32 = 4;
pub const WIN_SCORE: u32 = 5;
pub const COUNTDOWN_TIME: f64 = 3.0;
pub const ROUND_END_TIME: f64 = 3.5;

pub const RESPAWN_DELAY: f64 = 2.0;
pub const BLINK_TIME: f64 = 1.6;
pub const CLEAR_TIME: f64 = 3.0;

/// CPU の強さ。並びは BOT_LEVEL_NAMES の順 + boss / walker / pilot。
pub const LV_EASY: i32 = 0;
pub const LV_NORMAL: i32 = 1;
pub const LV_HARD: i32 = 2;
pub const LV_GUARD: i32 = 3;
pub const LV_PHOTON: i32 = 4;
pub const LV_SENTINEL: i32 = 5;
pub const LV_ORACLE: i32 = 6;
pub const LV_BOSS: i32 = 7;
pub const LV_WALKER: i32 = 8;
pub const LV_PILOT: i32 = 9;

#[derive(Clone, Copy)]
pub struct BotLevel {
    pub think_min: f64,
    pub think_max: f64,
    pub aim_noise: f64,
    pub aim_speed: f64,
    pub fire_rate: f64,
    pub max_bullets: usize,
    pub cooldown: f64,
    pub dodge: bool,
    pub bounce_shot: bool,
    pub bounce_dirs: u32,
    pub missile: bool,
    pub lead: bool,
    pub mv: u32,
    pub predict_dodge: bool,
    pub dodge_range: f64,
    pub smart_mine: bool,
    pub rank: u32,
}

const EASY: BotLevel = BotLevel { think_min: 0.35, think_max: 0.6, aim_noise: 0.4, aim_speed: 1.6, fire_rate: 1.0, max_bullets: 2, cooldown: 1.3, dodge: false, bounce_shot: false, bounce_dirs: 0, missile: false, lead: false, mv: 0, predict_dodge: false, dodge_range: 0.0, smart_mine: false, rank: 1 };
const NORMAL: BotLevel = BotLevel { think_min: 0.12, think_max: 0.24, aim_noise: 0.1, aim_speed: 3.0, fire_rate: 2.5, max_bullets: 3, cooldown: 0.7, dodge: true, bounce_shot: true, bounce_dirs: 24, missile: false, lead: false, mv: 1, predict_dodge: false, dodge_range: 150.0, smart_mine: false, rank: 2 };
const HARD: BotLevel = BotLevel { think_min: 0.03, think_max: 0.06, aim_noise: 0.015, aim_speed: 9.0, fire_rate: 9.0, max_bullets: 5, cooldown: 0.28, dodge: true, bounce_shot: true, bounce_dirs: 72, missile: true, lead: true, mv: 2, predict_dodge: true, dodge_range: 260.0, smart_mine: true, rank: 3 };
const GUARD: BotLevel = BotLevel { dodge_range: 300.0, rank: 4, ..HARD };
const PHOTON: BotLevel = BotLevel { fire_rate: 18.0, cooldown: 0.9, missile: false, bounce_shot: false, dodge_range: 340.0, rank: 5, ..GUARD };
const SENTINEL: BotLevel = BotLevel { aim_speed: 11.0, rank: 6, ..PHOTON };
const ORACLE: BotLevel = BotLevel { think_min: 0.016, think_max: 0.03, aim_speed: 15.0, rank: 7, ..SENTINEL };
const BOSS: BotLevel = BotLevel { think_min: 0.025, think_max: 0.045, aim_speed: 11.0, fire_rate: 15.0, max_bullets: 6, cooldown: 0.36, bounce_dirs: 90, dodge_range: 330.0, ..HARD };

pub fn bot_level(level: i32) -> BotLevel {
    match level {
        LV_EASY => EASY,
        LV_HARD => HARD,
        LV_GUARD => GUARD,
        LV_PHOTON => PHOTON,
        LV_SENTINEL => SENTINEL,
        LV_ORACLE => ORACLE,
        LV_BOSS | LV_WALKER => BOSS,
        _ => NORMAL,
    }
}

pub fn uses_laser(level: i32) -> bool {
    matches!(level, LV_PHOTON | LV_SENTINEL | LV_ORACLE)
}

/// 戦車の種類（TANK_MODELS の順）：(解放に必要な進行度, 速度倍率, 装甲)
pub const TANK_MODELS: [(u32, f64, u32); 6] = [
    (0, 1.0, 0),  // standard
    (0, 1.12, 0), // runner
    (2, 0.94, 1), // guard
    (3, 1.2, 0),  // scout
    (6, 0.85, 1), // heavy
    (9, 1.04, 1), // vanguard
];

/// 装備（EQUIPMENT の順）
pub const EQ_PLASMA: usize = 0;
pub const EQ_TWIN: usize = 1;
pub const EQ_MISSILE: usize = 2;
pub const EQ_RAPID: usize = 3;
pub const EQ_MAGAZINE: usize = 4;
pub const EQ_MINE_RACK: usize = 5;
pub const EQ_LOADER: usize = 6;
pub const EQ_PLATES: usize = 7;
pub const EQ_BLAST: usize = 8;
pub const EQ_RICOCHET: usize = 9;
pub const EQUIP_COUNT: usize = 10;
pub const UPGRADE_COST: [u32; EQUIP_COUNT] = [4, 5, 2, 3, 3, 3, 4, 3, 3, 3];
