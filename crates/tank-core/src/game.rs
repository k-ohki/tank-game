//! ゲームのルール本体：プレイヤー・試合の流れ・弾・地雷・ミサイル・レーザー・砲台・ボス。

use std::collections::VecDeque;

use crate::bot::{update_bot, Brain};
use crate::consts::*;
use crate::physics::*;

// ───────── データ ─────────

#[derive(Clone)]
pub struct MapDef {
    pub tiles: Tiles,
    pub spawns: [(f64, f64); 4],
}

#[derive(Clone)]
pub struct StageDef {
    pub course: usize,
    pub enemies: Vec<i32>,
    /// (列, 行, 向き 0..3, 種類 0=ミサイル 1=見張り 2=追尾)
    pub towers: Vec<(f64, f64, f64, u8)>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase { Lobby = 0, Countdown = 1, Playing = 2, RoundEnd = 3, GameOver = 4 }

#[derive(Clone, Copy, Default)]
pub struct Input { pub seq: f64, pub mx: f64, pub my: f64, pub aim: f64 }

#[derive(Clone)]
pub struct Tank {
    pub id: u32,
    pub body: Body,
    pub ta: f64,
    pub alive: bool,
    pub ack_seq: f64,
    pub armor: u32,
    pub blast_shield: bool,
    pub fire_cool: f64,
    pub missile_cool: f64,
    pub blink: f64,
    pub hp: Option<f64>,
    pub max_hp: Option<f64>,
    pub cloaked: bool,
    pub hit_time: f64,
    pub cloak_timer: f64,
}

pub struct Player {
    pub id: u32,
    pub slot: i32,
    pub score: u32,
    pub bot: bool,
    pub ally: bool,
    pub level: i32,
    pub coins: u32,
    pub mission_unlocked: u32,
    pub model: usize,
    pub next_model: usize,
    pub equip: [bool; EQUIP_COUNT],
    pub inputs: VecDeque<Input>,
    pub mx: f64,
    pub my: f64,
    pub aim: f64,
    pub seq: f64,
    pub tank: Option<Tank>,
    pub brain: Option<Box<Brain>>,
    pub respawn: f64,
    pub spawn_point: Option<(f64, f64)>,
    pub loan: bool,
    pub lobby_slot: Option<i32>,
}

pub struct Bullet { pub id: u32, pub x: f64, pub y: f64, pub vx: f64, pub vy: f64, pub owner: u32, pub bounces: u32, pub max_bounce: u32, pub age: f64, pub dead: bool }
pub struct Mine { pub id: u32, pub x: f64, pub y: f64, pub owner: u32, pub slot: i32, pub age: f64, pub dead: bool, pub chain: bool }
pub struct Missile { pub id: u32, pub x: f64, pub y: f64, pub a: f64, pub owner: u32, pub life: f64, pub homing: bool, pub age: f64, pub dead: bool, pub chain: bool }
pub struct Beam { pub owner: u32, pub angle: f64, pub time: f64, pub charge: f64, pub fired: bool, pub x: f64, pub y: f64, pub ex: f64, pub ey: f64, pub dead: bool }
pub struct Tower { pub id: u32, pub kind: u8, pub base: f64, pub angle: f64, pub hp: f64, pub max_hp: f64, pub warning: bool, pub x: f64, pub y: f64, pub cool: f64 }

/// 画面に知らせる出来事の種類（web/game/wasm-game.js の EVENT_KINDS と同じ順）。
#[derive(Clone, Copy)]
#[repr(u8)]
pub enum Ev { Shot, Bnc, Pop, Die, Boom, Mine, Go, End, Champ, Msl, Mboom, CourseStart, LaserCharge, LaserFire, LaserHit, Cloak }

#[derive(Clone, Copy)]
pub struct Event { pub k: Ev, pub x: f64, pub y: f64, pub s: f64, pub a: f64 }

pub struct Mission { pub index: usize, pub coop: bool, pub lives: u32, pub space: bool, pub outcome: u8, pub clearing: bool, pub escape: Option<(f64, f64)> }

pub struct Versus { pub course: usize, pub remaining: f64 }

#[derive(Clone, Copy, PartialEq)]
pub enum Kind { Bullet, Laser, Blast }

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Hit { Pass, Block, Kill }

pub struct Game {
    pub maps: Vec<MapDef>,
    pub stages: Vec<StageDef>,
    pub missions_len: usize,
    pub rng: u64,

    pub players: Vec<Player>,
    pub next_id: u32,
    pub next_entity: u32,
    pub time: f64,
    pub phase: Phase,
    pub timer: f64,
    pub level: i32,
    pub mission: Option<Mission>,
    pub versus: Option<Versus>,
    pub stash: Vec<(bool, i32)>,
    pub pause_owner: u32,
    pub round_winner: u32,
    pub champion: u32,
    pub timed_out: bool,
    pub events: Vec<Event>,

    pub course: usize,
    pub tiles: Tiles,
    pub spawns: [(f64, f64); 4],
    /// 0 = 変化なし / 1 = 一部（コルクが壊れた） / 2 = 丸ごと新しいマップ
    pub map_update: u8,

    pub bullets: Vec<Bullet>,
    pub mines: Vec<Mine>,
    pub missiles: Vec<Missile>,
    pub beams: Vec<Beam>,
    pub towers: Vec<Tower>,
}

const NAN: f64 = f64::NAN;

impl Game {
    pub fn new(seed: u64) -> Self {
        Game {
            maps: Vec::new(), stages: Vec::new(), missions_len: 0, rng: seed | 1,
            players: Vec::new(), next_id: 1, next_entity: 1, time: 0.0, phase: Phase::Lobby, timer: 0.0,
            level: LV_NORMAL, mission: None, versus: None, stash: Vec::new(), pause_owner: 0,
            round_winner: 0, champion: 0, timed_out: false, events: Vec::new(),
            course: 0, tiles: [[T_FLOOR; COLS]; ROWS], spawns: [(0.0, 0.0); 4], map_update: 0,
            bullets: Vec::new(), mines: Vec::new(), missiles: Vec::new(), beams: Vec::new(), towers: Vec::new(),
        }
    }

    /// 0〜1 の乱数（xorshift64*）。
    pub fn random(&mut self) -> f64 {
        let mut x = self.rng;
        x ^= x >> 12; x ^= x << 25; x ^= x >> 27;
        self.rng = x;
        ((x.wrapping_mul(0x2545F4914F6CDD1D) >> 11) as f64) / ((1u64 << 53) as f64)
    }
    pub fn rand(&mut self, a: f64, b: f64) -> f64 { a + self.random() * (b - a) }

    fn eid(&mut self) -> u32 { let id = self.next_entity; self.next_entity += 1; id }
    pub fn event(&mut self, k: Ev, x: f64, y: f64) { self.events.push(Event { k, x, y, s: NAN, a: NAN }); }
    fn event0(&mut self, k: Ev) { self.event(k, NAN, NAN); }

    // ───────── マップ ─────────

    pub fn load_course(&mut self, course: usize) {
        let course = if course < self.maps.len() { course } else { 0 };
        self.course = course;
        if let Some(m) = self.maps.get(course) {
            self.tiles = m.tiles;
            self.spawns = m.spawns;
        }
        self.map_update = 2;
    }

    fn clear_entities(&mut self) {
        self.bullets.clear(); self.mines.clear(); self.missiles.clear(); self.beams.clear(); self.towers.clear();
    }

    /// マスが通れないか（壁・コルク・砲台）。CPU の経路探索用。
    pub fn blocked(&self, c: i64, r: i64) -> bool {
        if is_solid_tile(&self.tiles, c, r) { return true; }
        self.towers.iter().any(|t| (t.x / TILE).floor() as i64 == c && (t.y / TILE).floor() as i64 == r)
    }

    pub fn line_clear(&self, x1: f64, y1: f64, x2: f64, y2: f64) -> bool {
        let n = (hypot(x2 - x1, y2 - y1) / 8.0).ceil() as i64;
        for i in 1..n {
            let k = i as f64 / n as f64;
            if is_solid_at(&self.tiles, x1 + (x2 - x1) * k, y1 + (y2 - y1) * k) { return false; }
        }
        true
    }

    // ───────── プレイヤー ─────────

    fn new_player(&mut self, bot: bool) -> Player {
        let id = self.next_id;
        self.next_id += 1;
        Player {
            id, slot: -1, score: 0, bot, ally: false, level: -1, coins: 0, mission_unlocked: 0,
            model: 0, next_model: 0, equip: [false; EQUIP_COUNT], inputs: VecDeque::new(),
            mx: 0.0, my: 0.0, aim: 0.0, seq: 0.0, tank: None, brain: None, respawn: 0.0,
            spawn_point: None, loan: false, lobby_slot: None,
        }
    }

    pub fn idx(&self, id: u32) -> Option<usize> { self.players.iter().position(|p| p.id == id) }

    pub fn free_slot(&self) -> i32 {
        (0..MAX_PLAYERS).find(|s| !self.players.iter().any(|p| p.slot == *s)).unwrap_or(-1)
    }

    pub fn add_player(&mut self) -> u32 {
        let mut p = self.new_player(false);
        let mut slot = self.free_slot();
        if slot < 0 && self.phase == Phase::Lobby && self.players.iter().any(|q| q.bot) {
            self.remove_bot();
            slot = self.free_slot();
        }
        p.slot = slot;
        let id = p.id;
        self.players.push(p);
        if slot >= 0 { let i = self.players.len() - 1; self.spawn_tank(i); }
        id
    }

    pub fn remove_player(&mut self, id: u32) {
        self.players.retain(|p| p.id != id);
        if self.pause_owner == id { self.pause_owner = 0; }
    }

    pub fn add_bot(&mut self, ally: bool, level: i32) {
        let slot = self.free_slot();
        if slot < 0 { return; }
        let mut p = self.new_player(true);
        p.slot = slot; p.ally = ally; p.level = level;
        self.players.push(p);
        let i = self.players.len() - 1;
        self.spawn_tank(i);
    }

    pub fn remove_bot(&mut self) {
        if let Some(id) = self.players.iter().filter(|p| p.bot && p.slot >= 0).last().map(|p| p.id) {
            self.remove_player(id);
        }
    }

    pub fn spawn_tank(&mut self, i: usize) {
        let center = (WIDTH / 2.0, HEIGHT / 2.0);
        let p = &mut self.players[i];
        let at = p.spawn_point.unwrap_or_else(|| {
            if p.slot >= 0 && (p.slot as usize) < 4 { self.spawns[p.slot as usize] } else { self.spawns[0] }
        });
        if !p.bot { p.model = p.next_model; }
        let spec = TANK_MODELS[p.model.min(TANK_MODELS.len() - 1)];
        let face = (center.1 - at.1).atan2(center.0 - at.0);
        let quarter = std::f64::consts::PI / 2.0;
        let mut t = Tank {
            id: p.id,
            body: Body { x: at.0, y: at.1, a: (face / quarter).round() * quarter, half: TANK_HALF, model: if p.bot { 0 } else { p.model } },
            ta: face, alive: true, ack_seq: p.seq,
            armor: if p.bot { 0 } else { spec.2 + p.equip[EQ_PLATES] as u32 },
            blast_shield: !p.bot && p.equip[EQ_BLAST],
            fire_cool: 0.0, missile_cool: 0.0, blink: 0.0, hp: None, max_hp: None, cloaked: false, hit_time: 0.0, cloak_timer: 0.0,
        };
        if p.level == LV_BOSS { t.hp = Some(BOSS_HP); t.max_hp = Some(BOSS_HP); }
        if p.level == LV_WALKER {
            t.hp = Some(BOSS_HP); t.max_hp = Some(BOSS_HP);
            t.body.half = (TANK_HALF * WALKER_SIZE * 0.9).round();
        }
        p.aim = face;
        p.tank = Some(t);
        p.inputs.clear();
        p.mx = 0.0; p.my = 0.0;
        p.brain = None;
        p.respawn = 0.0;
    }

    pub fn is_participant(p: &Player) -> bool { p.slot >= 0 }

    /// 2人が味方同士か。
    pub fn friends(&self, a: usize, b: usize) -> bool {
        if a == b { return true; }
        let (pa, pb) = (&self.players[a], &self.players[b]);
        if self.mission.is_some() { return pa.bot == pb.bot; }
        if self.players.iter().any(|p| p.ally && p.slot >= 0) {
            return (!pa.bot || pa.ally) == (!pb.bot || pb.ally);
        }
        false
    }

    pub fn level_of(&self, i: usize) -> BotLevel { bot_level(self.players[i].level) }

    // ───────── 操作 ─────────

    pub fn input(&mut self, id: u32, inp: Input) {
        if let Some(i) = self.idx(id) {
            let q = &mut self.players[i].inputs;
            q.push_back(inp);
            if q.len() > 30 { q.pop_front(); }
        }
    }

    pub fn input_reset(&mut self, id: u32) {
        if let Some(i) = self.idx(id) {
            let p = &mut self.players[i];
            p.inputs.clear(); p.mx = 0.0; p.my = 0.0;
        }
    }

    fn playing(&self) -> bool { self.phase == Phase::Playing && self.pause_owner == 0 }

    /// 人間の発射は「今の砲塔の向き」に撃つ（照準へ向かって回っている途中でも）。
    fn turret_aim(&self, i: usize, aim: f64) -> f64 {
        if self.players[i].bot { aim } else { self.players[i].tank.as_ref().map(|t| t.ta).unwrap_or(aim) }
    }
    pub fn cmd_fire(&mut self, id: u32, aim: f64) { if self.playing() { if let Some(i) = self.idx(id) { let a = self.turret_aim(i, aim); self.fire_bullet(i, a); } } }
    pub fn cmd_mine(&mut self, id: u32) { if self.playing() { if let Some(i) = self.idx(id) { self.drop_mine(i); } } }
    pub fn cmd_missile(&mut self, id: u32, aim: f64) { if self.playing() { if let Some(i) = self.idx(id) { let a = self.turret_aim(i, aim); self.fire_missile(i, a, false); } } }

    fn idle(&self) -> bool { matches!(self.phase, Phase::Lobby | Phase::GameOver) }

    pub fn cmd_bot(&mut self, add: bool, ally: bool) {
        if self.phase != Phase::Lobby { return; }
        if add { let lv = self.level; self.add_bot(ally, lv); } else { self.remove_bot(); }
    }

    pub fn cmd_level(&mut self, bot_id: u32, level: i32) {
        if self.phase != Phase::Lobby || !(LV_EASY..=LV_ORACLE).contains(&level) { return; }
        match self.idx(bot_id) {
            Some(i) if self.players[i].bot => self.players[i].level = level,
            _ => self.level = level,
        }
    }

    pub fn buy(&mut self, id: u32, item: usize) {
        let Some(i) = self.idx(id) else { return };
        if item >= EQUIP_COUNT { return; }
        let cost = UPGRADE_COST[item];
        let p = &mut self.players[i];
        if p.equip[item] || p.coins < cost { return; }
        p.coins -= cost;
        p.equip[item] = true;
        if let Some(t) = p.tank.as_mut().filter(|t| t.alive) {
            if item == EQ_PLATES { t.armor += 1; }
            if item == EQ_BLAST { t.blast_shield = true; }
        }
    }

    pub fn select_tank(&mut self, id: u32, model: usize) {
        let Some(i) = self.idx(id) else { return };
        let Some(spec) = TANK_MODELS.get(model) else { return };
        if spec.0 > self.players[i].mission_unlocked { return; }
        self.players[i].next_model = model;
        if self.idle() && self.players[i].slot >= 0 { self.spawn_tank(i); }
    }

    pub fn pause(&mut self, id: u32) {
        let Some(i) = self.idx(id) else { return };
        if self.pause_owner == 0 && self.players[i].slot >= 0 && matches!(self.phase, Phase::Countdown | Phase::Playing | Phase::RoundEnd) {
            self.pause_owner = id;
        }
    }
    pub fn resume(&mut self, id: u32) { if self.pause_owner == id { self.pause_owner = 0; } }
    pub fn quit(&mut self, id: u32) { if self.pause_owner == id { self.pause_owner = 0; self.return_to_lobby(); } }
    pub fn lobby(&mut self) { if self.phase == Phase::GameOver { self.return_to_lobby(); } }

    // ───────── 試合の流れ ─────────

    pub fn return_to_lobby(&mut self) {
        if self.mission.is_some() { self.end_mission(); }
        self.versus = None;
        self.phase = Phase::Lobby;
        self.timer = 0.0;
        self.pause_owner = 0;
        self.round_winner = 0;
        self.champion = 0;
        self.timed_out = false;
        self.clear_entities();
        self.load_course(0);
        for i in 0..self.players.len() {
            if self.players[i].slot < 0 && !self.players[i].bot { let s = self.free_slot(); self.players[i].slot = s; }
            self.players[i].spawn_point = None;
            self.players[i].score = 0;
            if self.players[i].slot >= 0 { self.spawn_tank(i); }
        }
    }

    pub fn start_versus(&mut self, course: usize, minutes: f64) {
        if !self.idle() { return; }
        if self.mission.is_some() { self.end_mission(); }
        let parts: Vec<&Player> = self.players.iter().filter(|p| p.slot >= 0).collect();
        let teams = parts.iter().any(|p| p.ally);
        if parts.len() < 2 || (teams && !parts.iter().any(|p| p.bot && !p.ally)) {
            if self.phase == Phase::GameOver { self.return_to_lobby(); }
            return;
        }
        let mins = if minutes.is_finite() && minutes >= 1.0 { minutes.round().min(30.0) } else { 5.0 };
        let course = if course < self.maps.len() { course } else { 0 };
        self.versus = Some(Versus { course, remaining: mins * 60.0 });
        for p in &mut self.players { p.score = 0; p.spawn_point = None; }
        self.champion = 0;
        self.timed_out = false;
        self.event0(Ev::CourseStart);
        self.start_round();
    }

    fn start_round(&mut self) {
        self.clear_entities();
        let c = self.versus.as_ref().map(|v| v.course).unwrap_or(0);
        self.load_course(c);
        for i in 0..self.players.len() { if self.players[i].slot >= 0 { self.spawn_tank(i); } }
        self.round_winner = 0;
        self.phase = Phase::Countdown;
        self.timer = COUNTDOWN_TIME;
    }

    pub fn start_mission(&mut self, id: u32, stage: usize, coop: bool) {
        if !self.idle() || stage >= self.stages.len() { return; }
        let Some(pi) = self.idx(id) else { return };
        let requester = self.players[pi].id;
        if self.mission.is_some() { self.end_mission(); }
        let unlocked = if coop {
            self.players.iter().filter(|q| !q.bot).map(|q| q.mission_unlocked).max().unwrap_or(0)
        } else {
            self.players[self.idx(requester).unwrap()].mission_unlocked
        };
        if stage as u32 > unlocked { return; }
        // ロビーのCPUは退避して、ロビーに戻るときに戻す
        self.stash = self.players.iter().filter(|q| q.bot).map(|q| (q.ally, q.level)).collect();
        self.players.retain(|q| !q.bot);
        let mut first_other = true;
        for p in &mut self.players {
            p.lobby_slot = Some(p.slot);
            if p.id == requester { p.slot = 0; }
            else { p.slot = if coop && first_other { COOP_SLOT } else { -1 }; first_other = false; }
        }
        self.versus = None;
        self.champion = 0;
        self.round_winner = 0;
        self.timed_out = false;
        self.mission = Some(Mission { index: stage, coop, lives: if coop { 6 } else { 3 }, space: false, outcome: 0, clearing: false, escape: None });
        self.setup_stage(stage);
    }

    fn setup_stage(&mut self, index: usize) {
        let stage = self.stages[index].clone();
        let space = index >= self.missions_len;
        if let Some(m) = self.mission.as_mut() {
            m.index = index; m.space = space; m.clearing = false; m.escape = None;
        }
        self.players.retain(|q| !q.bot);
        self.clear_entities();
        self.load_course(stage.course);
        for &(c, r, dir, kind) in &stage.towers {
            let base = dir * std::f64::consts::PI / 2.0;
            let max_hp = if kind == 1 { 3.0 } else { 4.0 };
            let id = 1000 + self.eid();
            let cool = 2.0 + self.random() * 1.5;
            self.towers.push(Tower {
                id, kind, base, angle: base, hp: max_hp, max_hp, warning: false,
                x: c * TILE + TILE / 2.0 + base.cos() * 30.0, y: r * TILE + TILE / 2.0 + base.sin() * 30.0, cool,
            });
        }
        for (k, &level) in stage.enemies.iter().enumerate() {
            let mut e = self.new_player(true);
            e.level = level;
            e.slot = k as i32 + 1;
            e.spawn_point = Some(self.spawns[(k + 1).min(3)]);
            self.players.push(e);
            let i = self.players.len() - 1;
            self.spawn_tank(i);
        }
        let n_enemies = stage.enemies.len();
        let loan = index + 1 == self.missions_len;
        let humans: Vec<usize> = (0..self.players.len()).filter(|&i| !self.players[i].bot && self.players[i].slot >= 0).collect();
        for (k, &i) in humans.iter().enumerate() {
            let sp = if k == 0 { self.spawns[0] } else if n_enemies < 3 { self.spawns[3] } else { self.near_free(self.spawns[0]) };
            self.players[i].spawn_point = Some(sp);
            self.players[i].loan = loan;
            self.spawn_tank(i);
        }
        self.phase = Phase::Countdown;
        self.timer = COUNTDOWN_TIME + 0.5;
        self.event0(Ev::CourseStart);
    }

    fn near_free(&self, at: (f64, f64)) -> (f64, f64) {
        for (dc, dr) in [(0, 1), (1, 0), (0, -1), (-1, 0), (1, 1), (-1, 1), (1, -1), (-1, -1), (0, 2), (2, 0)] {
            let c = (at.0 / TILE).floor() as i64 + dc;
            let r = (at.1 / TILE).floor() as i64 + dr;
            if !self.blocked(c, r) { return (c as f64 * TILE + TILE / 2.0, r as f64 * TILE + TILE / 2.0); }
        }
        at
    }

    fn end_mission(&mut self) {
        self.players.retain(|q| !q.bot);
        for h in &mut self.players {
            h.slot = h.lobby_slot.take().unwrap_or(h.slot);
            if h.slot == COOP_SLOT { h.slot = -1; }
            h.loan = false;
            h.spawn_point = None;
        }
        for i in 0..self.players.len() {
            if self.players[i].slot < 0 { let s = self.free_slot(); self.players[i].slot = s; }
        }
        self.mission = None;
        self.towers.clear();
        let stash = std::mem::take(&mut self.stash);
        for (ally, level) in stash {
            if self.free_slot() < 0 { break; }
            self.add_bot(ally, level);
        }
    }

    // ───────── 毎フレーム ─────────

    pub fn update(&mut self, dt: f64) {
        self.time += dt;
        if self.pause_owner != 0 { self.drain_all(); return; }
        match self.phase {
            Phase::Countdown => {
                self.drain_all();
                self.timer -= dt;
                if self.timer <= 0.0 { self.phase = Phase::Playing; self.timer = 0.0; self.event0(Ev::Go); }
            }
            Phase::Playing => {
                self.simulate(dt);
                if self.phase != Phase::Playing { return; }
                if let Some(v) = self.versus.as_mut() {
                    v.remaining -= dt;
                    if v.remaining <= 0.0 { v.remaining = 0.0; self.finish_versus(true); return; }
                    self.check_round();
                } else if self.mission.is_some() {
                    self.check_mission();
                }
            }
            Phase::RoundEnd => {
                self.drain_all();
                self.timer -= dt;
                if self.timer <= 0.0 { self.after_round_end(); }
            }
            _ => self.drain_all(),
        }
    }

    fn drain(&mut self, i: usize) {
        let p = &mut self.players[i];
        if let Some(last) = p.inputs.back().copied() {
            p.seq = last.seq;
            p.aim = last.aim;
            if let Some(t) = p.tank.as_mut() { t.ack_seq = last.seq; t.ta = last.aim; }
        }
        p.inputs.clear();
    }
    fn drain_all(&mut self) { for i in 0..self.players.len() { self.drain(i); } }

    fn side_of(&self, i: usize, teams: bool) -> i64 {
        let p = &self.players[i];
        if teams { if p.bot && !p.ally { -2 } else { -1 } } else { p.id as i64 }
    }

    fn check_round(&mut self) {
        let teams = self.players.iter().any(|p| p.ally && p.slot >= 0);
        let mut alive: Vec<usize> = (0..self.players.len())
            .filter(|&i| self.players[i].slot >= 0 && self.players[i].tank.as_ref().is_some_and(|t| t.alive)).collect();
        let first = alive.first().map(|&i| self.side_of(i, teams));
        if alive.iter().any(|&i| Some(self.side_of(i, teams)) != first) { return; }
        alive.sort_by_key(|&i| self.players[i].slot);
        self.round_winner = alive.first().map(|&i| self.players[i].id).unwrap_or(0);
        if let Some(&w) = alive.first() { self.players[w].score += 1; }
        self.phase = Phase::RoundEnd;
        self.timer = ROUND_END_TIME;
        self.event0(Ev::End);
    }

    /// (代表 id, 得点) の一覧。チーム戦ならチームごと。
    fn side_scores(&self) -> Vec<(u32, u32)> {
        let parts: Vec<&Player> = self.players.iter().filter(|p| p.slot >= 0).collect();
        if !parts.iter().any(|p| p.ally) { return parts.iter().map(|p| (p.id, p.score)).collect(); }
        [false, true].iter().map(|&enemy| {
            let members: Vec<&&Player> = parts.iter().filter(|p| (p.bot && !p.ally) == enemy).collect();
            (members.first().map(|p| p.id).unwrap_or(0), members.iter().map(|p| p.score).sum())
        }).collect()
    }

    fn finish_versus(&mut self, time_up: bool) {
        let mut s = self.side_scores();
        s.sort_by(|a, b| b.1.cmp(&a.1));
        self.timed_out = time_up;
        self.champion = match (s.first(), s.get(1)) {
            (Some(top), second) if top.1 > 0 && second.is_none_or(|x| x.1 < top.1) => top.0,
            _ => 0,
        };
        self.phase = Phase::GameOver;
        self.timer = 0.0;
        if self.champion != 0 { self.event0(Ev::Champ); }
    }

    fn after_round_end(&mut self) {
        if let Some(m) = self.mission.as_mut() {
            if m.escape.is_some() { self.finish_mission(1); return; }
            let next = m.index + 1;
            if next >= self.stages.len() || next == self.missions_len { self.finish_mission(1); return; }
            if !m.space && next % 3 == 0 { m.lives += 1; } // 島を制覇したら残機ボーナス
            self.setup_stage(next);
            return;
        }
        if self.side_scores().iter().any(|s| s.1 >= WIN_SCORE) { self.finish_versus(false); return; }
        self.start_round();
    }

    fn check_mission(&mut self) {
        let enemies_alive = self.players.iter().any(|p| p.bot && p.tank.as_ref().is_some_and(|t| t.alive));
        if !enemies_alive && self.towers.is_empty() {
            let index = self.mission.as_ref().map(|m| m.index).unwrap_or(0);
            if let Some(m) = self.mission.as_mut() { m.clearing = true; }
            self.phase = Phase::RoundEnd;
            self.timer = CLEAR_TIME;
            for h in self.players.iter_mut().filter(|p| !p.bot && p.slot >= 0) {
                h.mission_unlocked = h.mission_unlocked.max(index as u32 + 1);
                h.coins += 1;
            }
            self.event0(Ev::End);
            return;
        }
        let all_down = self.players.iter().filter(|p| !p.bot && p.slot >= 0)
            .all(|h| !h.tank.as_ref().is_some_and(|t| t.alive) && h.respawn <= 0.0);
        if all_down { self.finish_mission(2); }
    }

    fn finish_mission(&mut self, outcome: u8) {
        if let Some(m) = self.mission.as_mut() { m.outcome = outcome; m.clearing = false; }
        self.phase = Phase::GameOver;
        self.timer = 0.0;
        self.bullets.clear(); self.missiles.clear(); self.beams.clear();
        if outcome == 1 { self.event0(Ev::Champ); }
    }

    // ───────── シミュレーション ─────────

    fn simulate(&mut self, dt: f64) {
        for i in 0..self.players.len() {
            if self.players[i].slot < 0 || self.players[i].tank.is_none() { continue; }
            {
                let t = self.players[i].tank.as_mut().unwrap();
                t.fire_cool = (t.fire_cool - dt).max(0.0);
                t.missile_cool = (t.missile_cool - dt).max(0.0);
                t.blink = (t.blink - dt).max(0.0);
                t.hit_time = (t.hit_time - dt).max(0.0);
            }
            if !self.players[i].tank.as_ref().unwrap().alive {
                self.drain(i);
                if self.players[i].respawn > 0.0 {
                    self.players[i].respawn -= dt;
                    if self.players[i].respawn <= 0.0 {
                        self.spawn_tank(i);
                        self.players[i].tank.as_mut().unwrap().blink = BLINK_TIME;
                    }
                }
                continue;
            }
            if self.players[i].bot {
                update_bot(self, i, dt);
                let (mx, my) = (self.players[i].mx, self.players[i].my);
                let tiles = self.tiles;
                let t = self.players[i].tank.as_mut().unwrap();
                drive_tank(&tiles, &mut t.body, mx, my, dt);
            } else {
                // 届いた入力を1つずつ処理（ブラウザ側の予測と同じ歩幅で進める）。
                // 砲塔は入力1回ごとに照準へ向かって少しずつ回る（ブラウザ側も同じ計算で表示）
                let p = &mut self.players[i];
                let mut ta = p.tank.as_ref().unwrap().ta;
                let mut n = if p.inputs.len() > 4 { 2 } else { 1 };
                while n > 0 {
                    let Some(inp) = p.inputs.pop_front() else { break };
                    p.mx = inp.mx; p.my = inp.my; p.aim = inp.aim; p.seq = inp.seq;
                    let step = TURRET_TURN_SPEED * dt;
                    ta += clamp(angle_diff(inp.aim, ta), -step, step);
                    n -= 1;
                }
                let (mx, my, seq) = (p.mx, p.my, p.seq);
                let t = p.tank.as_mut().unwrap();
                drive_tank(&self.tiles, &mut t.body, mx, my, dt);
                t.ta = ta;
                t.ack_seq = seq;
            }
            self.push_from_towers(i);
        }
        self.separate_tanks();
        self.update_walker(dt);
        self.update_towers(dt);
        self.update_beams(dt);
        self.update_bullets(dt);
        self.update_missiles(dt);
        self.update_mines(dt);
    }

    fn push_from_towers(&mut self, i: usize) {
        let tiles = self.tiles;
        let towers: Vec<(f64, f64)> = self.towers.iter().map(|t| (t.x, t.y)).collect();
        let t = self.players[i].tank.as_mut().unwrap();
        for (tx, ty) in towers {
            let (dx, dy) = (t.body.x - tx, t.body.y - ty);
            let d = hypot(dx, dy);
            let min = t.body.half + TOWER_RADIUS;
            if d < min && d > 0.01 { move_tank(&tiles, &mut t.body, dx / d * (min - d), dy / d * (min - d)); }
        }
    }

    fn separate_tanks(&mut self) {
        let idx: Vec<usize> = (0..self.players.len())
            .filter(|&i| self.players[i].slot >= 0 && self.players[i].tank.as_ref().is_some_and(|t| t.alive)).collect();
        let tiles = self.tiles;
        for a in 0..idx.len() {
            for b in a + 1..idx.len() {
                let ba = self.players[idx[a]].tank.as_ref().unwrap().body;
                let bb = self.players[idx[b]].tank.as_ref().unwrap().body;
                let min = ba.half + bb.half - 2.0;
                let (dx, dy) = (bb.x - ba.x, bb.y - ba.y);
                if dx.abs() >= min || dy.abs() >= min { continue; }
                let (px, py) = if dx.abs() > dy.abs() {
                    ((min - dx.abs()) / 2.0 * if dx >= 0.0 { 1.0 } else { -1.0 }, 0.0)
                } else {
                    (0.0, (min - dy.abs()) / 2.0 * if dy >= 0.0 { 1.0 } else { -1.0 })
                };
                move_tank(&tiles, &mut self.players[idx[a]].tank.as_mut().unwrap().body, -px, -py);
                move_tank(&tiles, &mut self.players[idx[b]].tank.as_mut().unwrap().body, px, py);
            }
        }
    }

    // ───────── 攻撃 ─────────

    fn max_bullets_of(&self, i: usize) -> usize {
        let p = &self.players[i];
        if p.bot { self.level_of(i).max_bullets } else { MAX_BULLETS + if p.equip[EQ_MAGAZINE] { 2 } else { 0 } }
    }

    pub fn fire_bullet(&mut self, i: usize, aim: f64) -> bool {
        if !aim.is_finite() || self.players[i].slot < 0 { return false; }
        let Some(t) = self.players[i].tank.as_ref() else { return false };
        if !t.alive || t.fire_cool > 0.0 { return false; }
        let (bot, id) = (self.players[i].bot, self.players[i].id);
        let eq = self.players[i].equip;
        let own = self.bullets.iter().filter(|b| b.owner == id).count();
        let twin = !bot && eq[EQ_TWIN];
        if own + if twin { 2 } else { 1 } > self.max_bullets_of(i) + if twin { 1 } else { 0 } { return false; }
        let cooldown = if bot { self.level_of(i).cooldown } else { FIRE_COOLDOWN * if eq[EQ_RAPID] { 0.5 } else { 1.0 } };
        let t = self.players[i].tank.as_mut().unwrap();
        t.ta = aim;
        t.fire_cool = cooldown;
        let (tx, ty) = (t.body.x, t.body.y);
        let speed = BULLET_SPEED * if !bot && eq[EQ_PLASMA] { 1.4 } else { 1.0 };
        let max_bounce = if !bot && eq[EQ_RICOCHET] { 2 } else { MAX_BOUNCE };
        let (mx, my) = (tx + aim.cos() * MUZZLE_DISTANCE, ty + aim.sin() * MUZZLE_DISTANCE);
        let offsets: &[f64] = if twin { &[-5.0, 5.0] } else { &[0.0] };
        for &off in offsets {
            let (x, y) = (mx - aim.sin() * off, my + aim.cos() * off);
            if is_solid_at(&self.tiles, x, y) { self.event(Ev::Pop, x, y); continue; }
            let bid = self.eid();
            self.bullets.push(Bullet { id: bid, x, y, vx: aim.cos() * speed, vy: aim.sin() * speed, owner: id, bounces: 0, max_bounce, age: 0.0, dead: false });
        }
        self.event(Ev::Shot, mx, my);
        true
    }

    pub fn can_missile(&self, i: usize) -> bool {
        let p = &self.players[i];
        if p.bot { self.level_of(i).missile || p.level == LV_WALKER } else { p.equip[EQ_MISSILE] || p.loan }
    }

    pub fn fire_missile(&mut self, i: usize, aim: f64, homing: bool) -> bool {
        if !aim.is_finite() || self.players[i].slot < 0 || !self.can_missile(i) { return false; }
        let Some(t) = self.players[i].tank.as_ref() else { return false };
        if !t.alive || t.missile_cool > 0.0 { return false; }
        let (bot, id, loader) = (self.players[i].bot, self.players[i].id, self.players[i].equip[EQ_LOADER]);
        let t = self.players[i].tank.as_mut().unwrap();
        let (x, y) = (t.body.x + aim.cos() * (MUZZLE_DISTANCE + 2.0), t.body.y + aim.sin() * (MUZZLE_DISTANCE + 2.0));
        t.ta = aim;
        t.missile_cool = if !bot && loader { FAST_MISSILE_RELOAD } else { MISSILE_RELOAD };
        if is_solid_at(&self.tiles, x, y) { self.explode(x, y, MISSILE_BLAST_RADIUS, id, Ev::Mboom); return true; }
        let mid = self.eid();
        self.missiles.push(Missile { id: mid, x, y, a: aim, owner: id, life: MISSILE_LIFE, homing, age: 0.0, dead: false, chain: false });
        self.event(Ev::Msl, x, y);
        true
    }

    pub fn drop_mine(&mut self, i: usize) -> bool {
        let p = &self.players[i];
        let Some(t) = p.tank.as_ref() else { return false };
        if !t.alive || p.slot < 0 { return false; }
        let limit = MAX_MINES + if !p.bot && p.equip[EQ_MINE_RACK] { 1 } else { 0 };
        if self.mines.iter().filter(|m| m.owner == p.id).count() >= limit { return false; }
        let (x, y, id, slot) = (t.body.x, t.body.y, p.id, p.slot);
        let mid = self.eid();
        self.mines.push(Mine { id: mid, x, y, owner: id, slot, age: 0.0, dead: false, chain: false });
        self.event(Ev::Mine, x, y);
        true
    }

    /// 光子砲（レーザー）のチャージを始める。
    pub fn start_laser(&mut self, i: usize, aim: f64) -> bool {
        let id = self.players[i].id;
        let Some(t) = self.players[i].tank.as_ref() else { return false };
        if !t.alive || t.fire_cool > 0.0 || self.beams.iter().any(|b| b.owner == id) { return false; }
        let charge = if self.players[i].level == LV_ORACLE { 0.7 } else { 0.9 };
        let cd = self.level_of(i).cooldown;
        let body = t.body;
        let mut beam = Beam { owner: id, angle: aim, time: charge, charge, fired: false, x: body.x, y: body.y, ex: body.x, ey: body.y, dead: false };
        aim_beam(&self.tiles, &mut beam, &body);
        self.beams.push(beam);
        self.players[i].tank.as_mut().unwrap().fire_cool = cd + charge + 0.4;
        self.event(Ev::LaserCharge, body.x, body.y);
        true
    }

    // ───────── ダメージ ─────────

    /// 戦車 vi にダメージ。from は当たった位置（ボスの背面判定用）。
    pub fn damage_tank(&mut self, vi: usize, kind: Kind, owner: u32, from: (f64, f64)) -> Hit {
        let Some(t) = self.players[vi].tank.as_ref() else { return Hit::Pass };
        if !t.alive || t.blink > 0.0 { return Hit::Pass; }
        let oi = self.idx(owner);
        let victim_bot = self.players[vi].bot;
        // ミッションでは敵同士・砲台の攻撃は敵CPUを傷つけない
        if self.mission.is_some() && victim_bot && oi.is_none_or(|o| self.players[o].bot) && owner != self.players[vi].id {
            return Hit::Pass;
        }
        let level = self.players[vi].level;
        let t = self.players[vi].tank.as_mut().unwrap();
        if t.cloaked && kind != Kind::Blast { return Hit::Pass; }
        if level == LV_WALKER && kind != Kind::Blast {
            let dir = (from.1 - t.body.y).atan2(from.0 - t.body.x);
            if angle_diff(dir, t.body.a + std::f64::consts::PI).abs() > std::f64::consts::PI / 2.4 {
                t.hit_time = 0.05;
                return Hit::Block;
            }
        }
        if kind == Kind::Blast {
            if t.cloaked { t.cloaked = false; t.cloak_timer = 3.0; }
            if t.blast_shield { t.blast_shield = false; t.hit_time = 0.15; return Hit::Block; }
        } else if t.armor > 0 { t.armor -= 1; t.hit_time = 0.15; return Hit::Block; }
        if let Some(hp) = t.hp {
            let hp = (hp - if kind == Kind::Blast { 2.0 } else { 1.0 }).max(0.0);
            t.hp = Some(hp);
            t.hit_time = 0.15;
            if hp > 0.0 { return Hit::Block; }
            if level == LV_WALKER { self.eject_pilot(vi); return Hit::Block; }
            if level == LV_PILOT { self.pilot_escapes(vi); return Hit::Kill; }
        }
        self.kill(vi, owner);
        Hit::Kill
    }

    fn kill(&mut self, vi: usize, killer: u32) {
        let vid = self.players[vi].id;
        let slot = self.players[vi].slot as f64;
        let t = self.players[vi].tank.as_mut().unwrap();
        t.alive = false;
        let (x, y, a) = (t.body.x, t.body.y, t.body.a);
        self.events.push(Event { k: Ev::Die, x, y, s: slot, a });
        for b in &mut self.beams { if b.owner == vid { b.dead = true; } }
        if let Some(ki) = self.idx(killer) {
            if !self.players[ki].bot && ki != vi && !self.friends(ki, vi) {
                self.players[ki].coins += if self.players[vi].level == LV_BOSS { 5 } else { 1 };
            }
        }
        if !self.players[vi].bot {
            if let Some(m) = self.mission.as_mut() {
                m.lives = m.lives.saturating_sub(1);
                if m.lives > 0 { self.players[vi].respawn = RESPAWN_DELAY; }
            }
        }
    }

    fn eject_pilot(&mut self, vi: usize) {
        let slot = self.players[vi].slot as f64;
        let b = self.players[vi].tank.as_ref().unwrap().body;
        self.events.push(Event { k: Ev::Die, x: b.x, y: b.y, s: slot, a: b.a });
        self.event(Ev::Mboom, b.x, b.y);
        for h in self.players.iter_mut().filter(|p| !p.bot && p.slot >= 0) { h.coins += 5; }
        let p = &mut self.players[vi];
        p.level = LV_PILOT;
        p.brain = None;
        let t = p.tank.as_mut().unwrap();
        t.hp = Some(PILOT_HP);
        t.max_hp = Some(PILOT_HP);
        t.body.half = 9.0;
        t.body.model = 1;
        t.cloaked = false;
        t.blink = 1.2;
    }

    fn pilot_escapes(&mut self, vi: usize) {
        let t = self.players[vi].tank.as_mut().unwrap();
        t.alive = false;
        let (x, y) = (t.body.x, t.body.y);
        if let Some(m) = self.mission.as_mut() { m.escape = Some((x, y)); }
        let ml = self.missions_len as u32;
        for h in self.players.iter_mut().filter(|p| !p.bot) { h.mission_unlocked = h.mission_unlocked.max(ml); }
        self.bullets.clear(); self.missiles.clear(); self.beams.clear();
        self.phase = Phase::RoundEnd;
        self.timer = ENDING_DURATION;
    }

    fn damage_tower(&mut self, ti: usize, amount: f64, owner: u32) {
        self.towers[ti].hp -= amount;
        if self.towers[ti].hp > 0.0 { return; }
        let tw = self.towers.remove(ti);
        self.event(Ev::Mboom, tw.x, tw.y);
        if let Some(oi) = self.idx(owner) { if !self.players[oi].bot { self.players[oi].coins += 1; } }
    }

    fn explode(&mut self, x: f64, y: f64, radius: f64, owner: u32, k: Ev) {
        self.event(k, x, y);
        if radius <= 0.0 { return; }
        for i in 0..self.players.len() {
            if self.players[i].slot < 0 { continue; }
            let Some(t) = self.players[i].tank.as_ref() else { continue };
            if t.alive && hypot(t.body.x - x, t.body.y - y) < radius + t.body.half * 0.5 {
                self.damage_tank(i, Kind::Blast, owner, (x, y));
            }
        }
        let mut ti = 0;
        while ti < self.towers.len() {
            let n = self.towers.len();
            if hypot(self.towers[ti].x - x, self.towers[ti].y - y) < radius + TOWER_RADIUS { self.damage_tower(ti, 2.0, owner); }
            if self.towers.len() == n { ti += 1; }
        }
        // コルクを壊す
        let mut changed = false;
        let c0 = ((x - radius) / TILE).floor().max(0.0) as usize;
        let c1 = (((x + radius) / TILE).floor() as i64).min(COLS as i64 - 1);
        let r0 = ((y - radius) / TILE).floor().max(0.0) as usize;
        let r1 = (((y + radius) / TILE).floor() as i64).min(ROWS as i64 - 1);
        if c1 >= 0 && r1 >= 0 {
            for r in r0..=r1 as usize {
                for c in c0..=c1 as usize {
                    if self.tiles[r][c] != T_CORK { continue; }
                    if hypot(c as f64 * TILE + TILE / 2.0 - x, r as f64 * TILE + TILE / 2.0 - y) < radius + TILE * 0.35 {
                        self.tiles[r][c] = T_FLOOR;
                        changed = true;
                    }
                }
            }
        }
        if changed && self.map_update < 1 { self.map_update = 1; }
        self.bullets.retain(|b| hypot(b.x - x, b.y - y) > radius * 0.8);
        for m in &mut self.mines { if !m.dead && hypot(m.x - x, m.y - y) < radius { m.chain = true; } }
        for m in &mut self.missiles { if !m.dead && hypot(m.x - x, m.y - y) < radius * 0.8 { m.chain = true; } }
    }

    // ───────── 弾・ミサイル・地雷・レーザー ─────────

    fn update_bullets(&mut self, dt: f64) {
        let tiles = self.tiles;
        for bi in 0..self.bullets.len() {
            if bi >= self.bullets.len() { break; }
            if self.bullets[bi].dead { continue; }
            let b = &mut self.bullets[bi];
            b.age += dt;
            let n = step_bullet(&tiles, &mut b.x, &mut b.y, &mut b.vx, &mut b.vy, dt);
            if n > 0 {
                b.bounces += n;
                let (x, y) = (b.x, b.y);
                if b.bounces > b.max_bounce { b.dead = true; self.event(Ev::Pop, x, y); continue; }
                self.event(Ev::Bnc, x, y);
            }
            let (bx, by, owner, age, bvx, bvy) = { let b = &self.bullets[bi]; (b.x, b.y, b.owner, b.age, b.vx, b.vy) };
            // 砲台
            if let Some(ti) = self.towers.iter().position(|tw| tw.id != owner && hypot(bx - tw.x, by - tw.y) <= TOWER_RADIUS + BULLET_RADIUS) {
                self.bullets[bi].dead = true;
                self.event(Ev::Pop, bx, by);
                let human = self.idx(owner).is_some_and(|o| !self.players[o].bot);
                if human { self.damage_tower(ti, 1.0, owner); }
                continue;
            }
            // 戦車
            for pi in 0..self.players.len() {
                if self.players[pi].slot < 0 { continue; }
                let Some(t) = self.players[pi].tank.as_ref() else { continue };
                if !t.alive || (t.id == owner && age < 0.12) { continue; }
                let h = t.body.half + BULLET_RADIUS - 2.0;
                if (bx - t.body.x).abs() > h || (by - t.body.y).abs() > h { continue; }
                let r = self.damage_tank(pi, Kind::Bullet, owner, (bx - bvx * 0.05, by - bvy * 0.05));
                if r == Hit::Pass { continue; }
                if bi < self.bullets.len() { self.bullets[bi].dead = true; }
                if r == Hit::Block { self.event(Ev::Pop, bx, by); }
                break;
            }
        }
        // 弾どうし・弾と地雷・弾とミサイル
        let n = self.bullets.len();
        let mut booms = Vec::new();
        for a in 0..n {
            if self.bullets[a].dead { continue; }
            for b in a + 1..n {
                if self.bullets[b].dead { continue; }
                let (ax, ay, bx, by) = (self.bullets[a].x, self.bullets[a].y, self.bullets[b].x, self.bullets[b].y);
                if hypot(ax - bx, ay - by) > BULLET_RADIUS * 2.0 + 2.0 { continue; }
                self.bullets[a].dead = true;
                self.bullets[b].dead = true;
                self.event(Ev::Pop, (ax + bx) / 2.0, (ay + by) / 2.0);
                break;
            }
            if self.bullets[a].dead { continue; }
            let (ax, ay, aowner) = (self.bullets[a].x, self.bullets[a].y, self.bullets[a].owner);
            for m in &mut self.mines { if !m.dead && hypot(ax - m.x, ay - m.y) < 12.0 { m.chain = true; self.bullets[a].dead = true; } }
            for m in &mut self.missiles {
                if m.dead || m.owner == aowner || hypot(ax - m.x, ay - m.y) > BULLET_RADIUS + MISSILE_RADIUS + 4.0 { continue; }
                self.bullets[a].dead = true;
                m.dead = true;
                booms.push((m.x, m.y, aowner));
                break;
            }
        }
        self.bullets.retain(|b| !b.dead);
        for (x, y, o) in booms { self.explode(x, y, 26.0, o, Ev::Mboom); }
    }

    fn update_missiles(&mut self, dt: f64) {
        let tiles = self.tiles;
        let mut i = 0;
        while i < self.missiles.len() {
            if self.missiles[i].dead { i += 1; continue; }
            if self.missiles[i].chain {
                self.missiles[i].dead = true;
                let (x, y, o) = (self.missiles[i].x, self.missiles[i].y, self.missiles[i].owner);
                self.explode(x, y, MISSILE_BLAST_RADIUS, o, Ev::Mboom);
                i += 1;
                continue;
            }
            let (owner, homing) = (self.missiles[i].owner, self.missiles[i].homing);
            if homing {
                let oi = self.idx(owner);
                let (mx, my) = (self.missiles[i].x, self.missiles[i].y);
                let mut best: Option<(f64, f64)> = None;
                let mut bd = f64::INFINITY;
                for pi in 0..self.players.len() {
                    if self.players[pi].slot < 0 { continue; }
                    let Some(t) = self.players[pi].tank.as_ref() else { continue };
                    if !t.alive || t.cloaked { continue; }
                    let friendly = match oi { Some(o) => self.friends(o, pi), None => self.players[pi].bot };
                    if friendly { continue; }
                    let d = hypot(t.body.x - mx, t.body.y - my);
                    if d < bd { bd = d; best = Some((t.body.x, t.body.y)); }
                }
                if let Some((tx, ty)) = best {
                    let m = &mut self.missiles[i];
                    m.a += clamp(angle_diff((ty - m.y).atan2(tx - m.x), m.a), -2.2 * dt, 2.2 * dt);
                }
            }
            let m = &mut self.missiles[i];
            m.age += dt;
            m.life -= dt;
            let speed = if m.homing { 210.0 } else { MISSILE_SPEED };
            m.x += m.a.cos() * speed * dt;
            m.y += m.a.sin() * speed * dt;
            let (mx, my, age, life) = (m.x, m.y, m.age, m.life);
            let mut hit = life <= 0.0 || is_solid_at(&tiles, mx, my);
            if !hit {
                hit = self.players.iter().any(|p| p.slot >= 0 && p.tank.as_ref().is_some_and(|t| {
                    t.alive && t.blink <= 0.0 && !(t.id == owner && age < 0.25) && hypot(t.body.x - mx, t.body.y - my) < t.body.half + MISSILE_RADIUS
                }));
            }
            if !hit { hit = self.towers.iter().any(|tw| tw.id != owner && hypot(tw.x - mx, tw.y - my) < TOWER_RADIUS + MISSILE_RADIUS); }
            if hit {
                self.missiles[i].dead = true;
                self.explode(mx, my, MISSILE_BLAST_RADIUS, owner, Ev::Mboom);
            }
            i += 1;
        }
        self.missiles.retain(|m| !m.dead);
    }

    fn update_mines(&mut self, dt: f64) {
        let mut i = 0;
        while i < self.mines.len() {
            if self.mines[i].dead { i += 1; continue; }
            self.mines[i].age += dt;
            let m = &self.mines[i];
            let mut go = m.chain || m.age >= MINE_FUSE;
            if !go && m.age > MINE_ARM_TIME {
                go = self.players.iter().any(|p| p.slot >= 0 && p.id != m.owner && p.tank.as_ref().is_some_and(|t| {
                    t.alive && hypot(t.body.x - m.x, t.body.y - m.y) < MINE_TRIGGER_DISTANCE + t.body.half - TANK_HALF
                }));
            }
            if go {
                let (x, y, o) = (m.x, m.y, m.owner);
                self.mines[i].dead = true;
                self.explode(x, y, MINE_BLAST_RADIUS, o, Ev::Boom);
            }
            i += 1;
        }
        self.mines.retain(|m| !m.dead);
    }

    fn update_beams(&mut self, dt: f64) {
        let tiles = self.tiles;
        for bi in 0..self.beams.len() {
            if bi >= self.beams.len() { break; }
            let owner = self.beams[bi].owner;
            let pi = self.idx(owner);
            let Some(pi) = pi.filter(|&pi| self.players[pi].tank.as_ref().is_some_and(|t| t.alive)) else { self.beams[bi].dead = true; continue };
            let solution = self.players[pi].brain.as_ref().and_then(|b| b.solution);
            let body = self.players[pi].tank.as_ref().unwrap().body;
            let beam = &mut self.beams[bi];
            if beam.dead { continue; }
            beam.time -= dt;
            if beam.fired {
                if beam.time < -0.3 { beam.dead = true; }
                continue;
            }
            if let Some(target) = solution { beam.angle += clamp(angle_diff(target, beam.angle), -0.5 * dt, 0.5 * dt); }
            aim_beam(&tiles, beam, &body);
            let fire = beam.time <= 0.0;
            if fire { beam.fired = true; }
            let (x, y, ang) = (beam.x, beam.y, beam.angle);
            self.players[pi].tank.as_mut().unwrap().ta = ang;
            if fire {
                self.event(Ev::LaserFire, x, y);
                self.laser_strike(bi);
            }
        }
        self.beams.retain(|b| !b.dead);
    }

    fn laser_strike(&mut self, bi: usize) {
        let (bx, by, ex, ey, owner) = { let b = &self.beams[bi]; (b.x, b.y, b.ex, b.ey, b.owner) };
        let (dx, dy) = (ex - bx, ey - by);
        let len = hypot(dx, dy).max(1e-9);
        let dist_to = |x: f64, y: f64| {
            let k = clamp(((x - bx) * dx + (y - by) * dy) / (len * len), 0.0, 1.0);
            hypot(bx + dx * k - x, by + dy * k - y)
        };
        for pi in 0..self.players.len() {
            if self.players[pi].slot < 0 { continue; }
            let Some(t) = self.players[pi].tank.as_ref() else { continue };
            if !t.alive || t.id == owner || dist_to(t.body.x, t.body.y) > t.body.half + 3.0 { continue; }
            let (x, y) = (t.body.x, t.body.y);
            if self.damage_tank(pi, Kind::Laser, owner, (bx, by)) != Hit::Pass { self.event(Ev::LaserHit, x, y); }
        }
        for b in &mut self.bullets { if dist_to(b.x, b.y) < 6.0 { b.dead = true; } }
        for m in &mut self.missiles { if dist_to(m.x, m.y) < 8.0 { m.chain = true; } }
    }

    // ───────── 砲台・ボス ─────────

    fn update_towers(&mut self, dt: f64) {
        let targets: Vec<(f64, f64)> = self.players.iter()
            .filter(|p| !p.bot && p.slot >= 0)
            .filter_map(|p| p.tank.as_ref().filter(|t| t.alive && t.blink <= 0.0).map(|t| (t.body.x, t.body.y)))
            .collect();
        for ti in 0..self.towers.len() {
            self.towers[ti].cool -= dt;
            let kind = self.towers[ti].kind;
            if kind == 0 {
                let tw = &mut self.towers[ti];
                tw.warning = tw.cool < 0.9;
                if tw.cool <= 0.0 {
                    tw.cool = 3.6;
                    if !targets.is_empty() { self.tower_missile(ti, false); }
                }
                continue;
            }
            let (tx, ty, base) = (self.towers[ti].x, self.towers[ti].y, self.towers[ti].base);
            let mut best: Option<f64> = None;
            let mut bd = f64::INFINITY;
            for &(x, y) in &targets {
                let a = (y - ty).atan2(x - tx);
                if angle_diff(a, base).abs() > 1.9 { continue; }
                if kind == 1 && !self.line_clear(tx, ty, x, y) { continue; }
                let d = hypot(x - tx, y - ty);
                if d < bd { bd = d; best = Some(a); }
            }
            let tw = &mut self.towers[ti];
            let want = best.unwrap_or(tw.base);
            tw.angle += clamp(angle_diff(want, tw.angle), -2.0 * dt, 2.0 * dt);
            let aligned = best.is_some() && angle_diff(want, tw.angle).abs() < 0.08;
            tw.warning = aligned && tw.cool < 0.5;
            if tw.cool > 0.0 || best.is_none() { continue; }
            if kind == 1 && aligned {
                tw.cool = 1.4;
                let (ang, id) = (tw.angle, tw.id);
                let (x, y) = (tx + ang.cos() * 24.0, ty + ang.sin() * 24.0);
                if is_solid_at(&self.tiles, x, y) { continue; }
                let bid = self.eid();
                self.bullets.push(Bullet { id: bid, x, y, vx: ang.cos() * BULLET_SPEED, vy: ang.sin() * BULLET_SPEED, owner: id, bounces: 0, max_bounce: MAX_BOUNCE, age: 0.0, dead: false });
                self.event(Ev::Shot, x, y);
            } else if kind == 2 {
                tw.cool = 5.0;
                self.tower_missile(ti, true);
            }
        }
    }

    fn tower_missile(&mut self, ti: usize, homing: bool) {
        let tw = &self.towers[ti];
        let (x, y) = (tw.x + tw.angle.cos() * 26.0, tw.y + tw.angle.sin() * 26.0);
        if is_solid_at(&self.tiles, x, y) { return; }
        let (a, owner) = (tw.angle, tw.id);
        let id = self.eid();
        self.missiles.push(Missile { id, x, y, a, owner, life: if homing { 4.5 } else { MISSILE_LIFE }, homing, age: 0.0, dead: false, chain: false });
        self.event(Ev::Msl, x, y);
    }

    fn update_walker(&mut self, dt: f64) {
        let Some(i) = self.players.iter().position(|p| p.level == LV_WALKER && p.tank.as_ref().is_some_and(|t| t.alive)) else { return };
        let t = self.players[i].tank.as_mut().unwrap();
        if t.hp.unwrap_or(0.0) > t.max_hp.unwrap_or(0.0) / 2.0 { return; }
        t.cloak_timer -= dt;
        if t.cloak_timer > 0.0 { return; }
        t.cloaked = !t.cloaked;
        t.cloak_timer = if t.cloaked { 4.5 } else { 3.0 };
        let (cloaked, x, y) = (t.cloaked, t.body.x, t.body.y);
        if cloaked { self.event(Ev::Cloak, x, y); }
    }
}

pub fn aim_beam(tiles: &Tiles, beam: &mut Beam, t: &Body) {
    beam.x = t.x + beam.angle.cos() * MUZZLE_DISTANCE;
    beam.y = t.y + beam.angle.sin() * MUZZLE_DISTANCE;
    let (mut x, mut y) = (beam.x, beam.y);
    let mut i = 0;
    while i < 400 && !is_solid_at(tiles, x, y) {
        x += beam.angle.cos() * 4.0;
        y += beam.angle.sin() * 4.0;
        i += 1;
    }
    beam.ex = x;
    beam.ey = y;
}
