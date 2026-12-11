/**
 * @file ブラウザ側の入り口です。すべての部品を組み立てて、毎フレームの処理を回します。
 *
 * 【毎フレーム（1秒に約60回）やること】
 * 1. 1/60秒ごとに入力を読み、サーバーへ送り、自分の戦車を予測で動かす
 * 2. 表示する時刻（少し過去）を決め、その時刻までの出来事（音・爆発）を再生する
 * 3. その時刻の様子を、前後のスナップショットから計算する
 * 4. 自分の戦車だけは、予測した位置に差し替える
 * 5. 2D または 3D で描き、その上に照準やスコアを重ねる
 *
 * @module public/main
 */

import { TILE, TICK, TURRET_TURN_SPEED } from '../shared/constants.js';
import { angleDiff, clamp } from '../shared/physics.js';
import { MSG } from '../shared/protocol.js';
import { startLocalGame } from './net.js';
import { SnapshotBuffer } from './snapshots.js';
import { Predictor } from './prediction.js';
import { findAssistTarget } from './aim-assist.js';
import { Input } from './input.js';
import { FloorMarks } from './floor-marks.js';
import { Renderer2D } from './render2d.js';
import { Renderer3D } from './render3d.js';
import { Overlay } from './overlay.js';
import { UI, storage } from './ui.js';
import { unlockSound, playDefeatChime, playEventSound, playCountdownBeep } from './sound.js';

// ─────────────── 準備 ───────────────


const canvas3d = /** @type {HTMLCanvasElement} */ (document.getElementById('g'));
const canvas2d = /** @type {HTMLCanvasElement} */ (document.getElementById('c'));
const ctx = canvas2d.getContext('2d');

const floorMarks = new FloorMarks();

/**
 * 3D表示を作ります。古い端末などで 3D（WebGL）が使えないときは null を返し、2D表示だけで遊べるようにします。
 * （エラーで全体が止まらないように try...catch で受け止めるのがポイント）
 * @returns {Renderer3D|null}
 */
function create3D() {
  try {
    return new Renderer3D(canvas3d, floorMarks);
  } catch (err) {
    console.warn('3D表示が使えないため、2D表示にします:', err);
    canvas3d.style.display = 'none';
    for (const b of document.querySelectorAll('#modeSel button[data-m="3d"]')) b.remove();
    return null;
  }
}
const renderer3d = create3D();
const renderer2d = new Renderer2D(ctx, floorMarks);
const overlay = new Overlay(ctx);
const buffer = new SnapshotBuffer();
const predictor = new Predictor();

/** ゲームの状態のうち、画面側で覚えておくもの。 */
const state = {
  /** 自分の id（参加前は 0）。 */
  myId: 0,
  /** マップ（各行の文字列）。 @type {string[]|null} */
  rows: null,
  /** 表示モード。 @type {'2d'|'3d'} */
  mode: storage('tankMode') === '2d' ? '2d' : '3d',
  /** サーバーとの接続。 @type {module:public/net~Connection|null} */
  connection: null,
  /** 送った入力の通し番号。 */
  seq: 0,
  /** 1/60秒ごとの入力処理のための時間の貯金。 */
  inputTimer: 0,
  /** カウントダウンの「ピッ」を鳴らした数字。 */
  lastCount: 0,
};

/**
 * サーバーへメッセージを送ります（参加前は何もしません）。
 * @param {object} msg メッセージ
 */
function send(msg) {
  state.connection?.send(msg);
}

const input = new Input(canvas2d, {
  onReset: () => send({ t: MSG.INPUT, reset: true }),
  onFire: () => { if (buffer.latest?.phase === 'playing') send({ t: MSG.FIRE, aim: assistedAim() }); },
  onMine: () => { if (buffer.latest?.phase === 'playing') send({ t: MSG.MINE }); },
  // 長押しで離したとき：ミサイルが装填済みならミサイル、まだなら普通の弾にする
  onMissile: () => {
    const me = buffer.latest?.tanks.find((t) => t.id === state.myId);
    const searching=buffer.latest?.tanks.some(t=>t.cloaked);
    const aim = searching ? input.aim : assistedAim();
    if (!buffer.latest?.players.find((p) => p.id === state.myId)?.missileUnlocked || me?.missileCool > 0) send({ t: MSG.FIRE, aim });
    else if (searching || !state.assistTarget?.defense) send({ t: MSG.MISSILE, aim });
    else send({ t: MSG.FIRE, aim });
  },
});

/** 今使っている描画クラス。 @returns {Renderer2D|Renderer3D} */
const currentView = () => (state.mode === '3d' && renderer3d ? renderer3d : renderer2d);

const ui = new UI({
  offline: true,
  send,
  onModeChange: setMode,
  sendPartner: (msg) => state.connection?.sendPartner?.(msg),
  onJoin: async (name) => {
    unlockSound();
    const handlers = { onMessage: handleMessage, onClose: () => ui.showDisconnected() };
    state.connection = await startLocalGame(name, handlers);
  },
});

/**
 * 2D/3D の表示を切り替えます。選んだモードは次回のために保存します。
 * @param {'2d'|'3d'} mode モード
 */
function setMode(mode) {
  if (!renderer3d) mode = '2d'; // 3Dが使えない端末
  state.mode = mode;
  storage('tankMode', mode);
  canvas3d.style.display = mode === '3d' ? '' : 'none'; // 2Dのときは3Dのキャンバスを隠す
  ui.showMode(mode);
}

/** 画面サイズに合わせて、キャンバスと描画クラスを調整します。 */
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2); // 細かい画面でもくっきり（ただし重くなりすぎないよう2倍まで）
  const w = innerWidth, h = innerHeight;
  canvas2d.width = w * dpr;
  canvas2d.height = h * dpr;
  canvas2d.style.width = w + 'px';
  canvas2d.style.height = h + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  renderer3d?.resize(w, h, dpr);
  renderer2d.resize(w, h);
}

// ─────────────── 受信 ───────────────

/**
 * サーバー（または体験版のゲーム本体）から届いたメッセージを処理します。
 * @param {object} msg メッセージ
 */
function handleMessage(msg) {
  switch (msg.t) {
    case MSG.WELCOME:
      state.myId = msg.id;
      break;
    case MSG.MAP:
      state.rows = msg.rows;
      renderer3d?.setMap(msg.rows, msg.theme);
      renderer2d.setMap(msg.rows, msg.theme);
      if (msg.fresh) {
        floorMarks.clear();
        input.resetControls();
        input.setChargeEnabled(false);
        buffer.list.length = 0;
        predictor.current = null;
      }
      break;
    case MSG.SNAPSHOT: {
      const snap = msg.decoded; // net.js で名前付きの形に戻してある
      input.splitKeyboard = !!snap.mission?.coop;
      const me = snap.tanks.find((t) => t.id === state.myId);
      if (!me?.alive) input.cancelFire();
      input.setChargeEnabled(snap.phase === 'playing' && !!me?.alive && snap.players.some((p) => p.id === state.myId && p.missileUnlocked));
      buffer.push(snap);
      if (me?.blink && !state.wasBlinking) { input.resetControls(); predictor.current = null; state.turret = null; }
      state.wasBlinking = !!me?.blink;
      predictor.reconcile(snap, state.myId);
      ui.updateLobby(snap, state.myId);
      // カウントダウンの数字が変わったら「ピッ」
      const count = snap.phase === 'countdown' ? Math.ceil(snap.timer) : 0;
      if (count && count !== state.lastCount) playCountdownBeep();
      state.lastCount = count;
      break;
    }
  }
}

// ─────────────── 毎フレームの処理 ───────────────

/**
 * 入力を1回分（1/60秒ぶん）処理します。
 * 入力を読む → 自分の戦車を予測で動かす → サーバーへ送る。
 */
function assistedAim() {
  const snap = buffer.latest;
  const enabled = document.getElementById('autoAim').checked;
  const target = enabled && snap ? findAssistTarget(snap, state.myId, state.rows) : null;
  state.assistTarget = target;
  if (!target) return input.aim;
  const me = snap.tanks.find((t) => t.id === state.myId);
  return Math.atan2(target.y - me.y, target.x - me.x);
}

function inputStep() {
  if (!state.myId) return;
  const blocked = !!buffer.latest?.pauseOwner || document.hidden || !!document.querySelector('dialog[open]');
  if (blocked && !state.inputBlocked) input.resetControls();
  state.inputBlocked = blocked;
  if (blocked) return;
  if (buffer.latest?.phase === 'lobby') return;
  if (buffer.latest?.phase === 'gameOver' || buffer.latest?.phase === 'roundEnd') return;
  const { mx, my } = input.readMove();
  const moving = Math.hypot(mx, my) > 0.15;
  if (state.wasMoving && !moving) send({ t: MSG.INPUT, reset: true });
  state.wasMoving = moving;
  input.updateMouseAim();
  const aim = assistedAim();
  // 砲塔は照準へ向かって少しずつ回る（ゲーム本体と同じ速さ・同じ歩幅）。弾は砲塔の向きに飛ぶ
  const snap = buffer.latest;
  const me = snap?.tanks.find((t) => t.id === state.myId);
  if (snap?.phase !== 'playing' || !me?.alive) state.turret = snap?.phase === 'playing' ? null : aim;
  else {
    if (state.turret == null || Math.abs(angleDiff(me.ta, state.turret)) > 1.2) state.turret = me.ta;
    const step = TURRET_TURN_SPEED * TICK;
    state.turret += clamp(angleDiff(aim, state.turret), -step, step);
  }
  state.displayAim = state.turret ?? aim;
  state.seq++;
  predictor.step(state.rows, state.seq, mx, my);
  send({ t: MSG.INPUT, seq: state.seq, mx: +mx.toFixed(3), my: +my.toFixed(3), aim: +aim.toFixed(3) });
}

function partnerInput() {
  const snap = buffer.latest;
  if (!input.splitKeyboard || snap.phase !== 'playing') return;
  const ally = snap.players.find((p) => !p.bot && p.slot >= 0 && p.id !== state.myId);
  const tank = snap.tanks.find((t) => t.id === ally?.id && t.alive);
  if (!tank) return;
  const enemies = new Set(snap.players.filter((p) => p.bot).map((p) => p.id));
  const targets = snap.tanks.filter((t) => t.alive && !t.cloaked && enemies.has(t.id)).concat(snap.towers);
  const distance = (target) => Math.hypot(target.x - tank.x, target.y - tank.y);
  const score = (target) => {
    const d = distance(target);
    const steps = Math.ceil(d / 10);
    for (let i = 1; i < steps; i++) {
      const x = tank.x + (target.x - tank.x) * i / steps;
      const y = tank.y + (target.y - tank.y) * i / steps;
      if ('#o'.includes(state.rows?.[Math.floor(y / TILE)]?.[Math.floor(x / TILE)] ?? '#')) return d + 1200;
    }
    return d;
  };
  const target = input.keys.KeyJ || input.keys.KeyK
    ? targets.map((candidate) => ({ candidate, score: score(candidate) })).sort((a, b) => a.score - b.score)[0]?.candidate
    : null;
  const k = input.keys;
  const mx = Number(!!k.ArrowRight) - Number(!!k.ArrowLeft);
  const my = Number(!!k.ArrowDown) - Number(!!k.ArrowUp);
  const aim = target ? Math.atan2(target.y - tank.y, target.x - tank.x) : (mx || my) ? Math.atan2(my, mx) : tank.ta;
  const send2 = (msg) => state.connection?.sendPartner?.(msg);
  send2({ t: MSG.INPUT, mx, my, aim, seq: state.seq });
  if (k.KeyK && ally.missileUnlocked && !tank.missileCool) send2({ t: MSG.MISSILE, aim });
  else if (k.KeyJ) send2({ t: MSG.FIRE, aim });
  if (k.KeyL && !state.partnerMineHeld) send2({ t: MSG.MINE });
  state.partnerMineHeld = !!k.KeyL;
}

addEventListener('keydown', (event) => {
  if (input.splitKeyboard && event.code.startsWith('Arrow') && !event.target.closest?.('dialog')) event.preventDefault();
});

let lastTime = performance.now();

// ─────────────── 性能表示 ───────────────

const perfBox = document.getElementById('perf');
const perfToggle = document.getElementById('perfHud');
perfToggle.checked = new URLSearchParams(location.search).has('perf') || storage('tankPerf') === 'on';
perfToggle.onchange = () => storage('tankPerf', perfToggle.checked ? 'on' : 'off');
/** 0.5秒ごとの集計。window.tankPerf からも読めます（自動テスト用）。 */
const perf = { frames: 0, cpu: 0, cpuMax: 0, since: performance.now(), calls: 0, triangles: 0 };
function reportPerf(now, cpu) {
  perf.frames++;
  perf.cpu += cpu;
  perf.cpuMax = Math.max(perf.cpuMax, cpu);
  if (now - perf.since < 500) return;
  const secs = (now - perf.since) / 1000;
  const info = state.mode === '3d' && renderer3d ? renderer3d.renderer.info.render : null;
  window.tankPerf = {
    fps: perf.frames / secs, cpuAvg: perf.cpu / perf.frames, cpuMax: perf.cpuMax,
    calls: info?.calls ?? 0, triangles: info?.triangles ?? 0, tickMs: state.connection?.tickMs ?? 0,
  };
  perf.frames = perf.cpu = perf.cpuMax = 0;
  perf.since = now;
  perfBox.classList.toggle('hidden', !perfToggle.checked);
  if (!perfToggle.checked) return;
  const p = window.tankPerf;
  perfBox.textContent = `FPS ${p.fps.toFixed(0)}  画面側 ${p.cpuAvg.toFixed(1)}ms (最大 ${p.cpuMax.toFixed(1)})\n` +
    `描画 ${p.calls}回  三角形 ${(p.triangles / 1000).toFixed(0)}k  ゲーム計算 ${p.tickMs.toFixed(3)}ms/回`;
}

/**
 * 1フレーム分の処理。ブラウザが画面を描き直すたびに呼ばれます（requestAnimationFrame）。
 * @param {number} now 今の時刻（ミリ秒）
 */
function frame(now) {
  const frameStart = performance.now();
  const elapsed = (now - lastTime) / 1000;
  const dt = Math.min(0.05, elapsed); // 演出用（タブを戻したときに一気に進みすぎないように）
  lastTime = now;

  // 1. 入力：画面の描き直しの間隔に関係なく、きっちり1/60秒ごとに処理する
  state.inputTimer += Math.min(0.25, elapsed);
  for (let i = 0; state.inputTimer >= TICK && i < 10; i++) {
    state.inputTimer -= TICK;
    inputStep();
    if (!state.inputBlocked) partnerInput();
  }

  // 2. 表示する時刻までの出来事を再生
  const time = buffer.renderTime();
  for (const e of buffer.takeEvents(time)) {
    playEventSound(e);
    if (e.k === 'die' && buffer.latest?.players.some((p) => p.id === state.myId && p.slot === e.s)) playDefeatChime();
    floorMarks.onEvent(e);
    currentView().onEvent(e);
    overlay.onEvent(e);
  }

  // 3. その時刻の様子を作る
  const view = currentView();
  const snapshotFrame = buffer.frameAt(time);
  let myPos = null;
  if (snapshotFrame) {
    for (const t of snapshotFrame.tanks) {
      if (t.id === state.myId && t.alive) {
        // 4. 自分の戦車は予測した位置で描く。砲塔は手元の照準をそのまま使う
        if (predictor.active) Object.assign(t, predictor.displayPosition(state.inputTimer / TICK, dt));
        t.ta = state.displayAim ?? input.aim;
        myPos = { x: t.x, y: t.y };
      }
      if (t.alive && !t.cloaked) floorMarks.addTread(t);
    }
  }
  input.view = view;
  input.myPos = myPos;

  // 5. 描く
  if (state.mode === '3d' && renderer3d) {
    renderer3d.render(snapshotFrame, dt, now, buffer.latest);
    ctx.clearRect(0, 0, innerWidth, innerHeight); // 重ね表示用のキャンバスは毎回まっさらに
  } else {
    renderer2d.render(snapshotFrame, dt, now);
  }
  overlay.draw({ snap: buffer.latest, myId: state.myId, frame: snapshotFrame, myPos, rows: state.rows, input, view, aim: state.displayAim ?? input.aim, assistTarget: state.assistTarget, mode3d: state.mode === '3d' && !!renderer3d }, innerWidth, innerHeight, dt);

  reportPerf(now, performance.now() - frameStart);
  requestAnimationFrame(frame);
}

// ─────────────── 開始 ───────────────

addEventListener('resize', resize);
addEventListener('pointerdown', unlockSound);
addEventListener('touchstart', unlockSound, { passive: true });
resize();
setMode(state.mode);
requestAnimationFrame(frame);
