/**
 * @file ゲーム画面の「上に重ねる」表示です（2D/3D共通）。
 *
 * - 照準の点線（弾がどう跳ね返るかの予告）
 * - 戦車の名前
 * - マウスの照準マーク
 * - スコア、カウントダウン、勝者などの文字
 * - スマホ用のスティックと地雷ボタン
 *
 * どれも「ゲーム座標 → 画面座標」の変換（view.toScreen）さえできれば描けるので、
 * 2D表示でも3D表示でも同じコードが使えます。
 *
 * @module public/overlay
 */

import { BOT_LEVELS, ENDING_DURATION, MUZZLE_DISTANCE, PLAYER_COLORS, SHOT_HEIGHT, MISSILE_RELOAD, FAST_MISSILE_RELOAD } from '../shared/constants.js';
import { isSolidAt, traceBulletPath } from '../shared/physics.js';
import { fillRoundRect } from './render2d.js';
import { STICK_RADIUS } from './input.js';

/**
 * 重ね表示に必要な情報。
 * @typedef {object} OverlayState
 * @property {module:shared/protocol~Snapshot} snap 最新のスナップショット
 * @property {number} myId 自分の id
 * @property {module:public/snapshots~Frame|null} frame 今のフレーム
 * @property {{x: number, y: number}|null} myPos 自分の戦車の位置
 * @property {string[]|null} rows マップ
 * @property {module:public/input.Input} input 操作
 * @property {module:public/input~View} view 今の描画クラス
 */

/**
 * 縁取りつきの文字を描きます（どんな背景の上でも読みやすいように）。
 * @param {CanvasRenderingContext2D} g 描く場所
 * @param {string} text 文字
 * @param {number} x 中心（横）
 * @param {number} y 中心（縦）
 * @param {number} size 文字の大きさ
 * @param {string} [fill='#fff'] 文字の色
 */
export function outlinedText(g, text, x, y, size, fill = '#fff') {
  g.font = `900 ${size}px system-ui,"Hiragino Sans",sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = size / 6;
  g.lineJoin = 'round';
  g.strokeStyle = '#3a2410';
  g.strokeText(text, x, y);
  g.fillStyle = fill;
  g.fillText(text, x, y);
}

/**
 * 重ね表示を担当するクラスです。
 */
export class Overlay {
  /**
   * @param {CanvasRenderingContext2D} ctx 描く場所
   */
  constructor(ctx) {
    /** @private */
    this.ctx = ctx;
    /** 「GO!」を表示している残り時間。 @private */
    this.goFlash = 0;
  }

  /**
   * 出来事に反応します（「GO!」の表示など）。
   * @param {object} e 出来事
   */
  onEvent(e) {
    if (e.k === 'die') this.lastHits = [...(this.lastHits ?? []), {...e,age:0}];
    if (e.k === 'laserHit') this.laserHits = [...(this.laserHits ?? []), {...e, age: 0}];
    if (e.k === 'cloak') this.prism = {x:e.x, y:e.y, age:0};
    if (e.k === 'go') this.goFlash = 0.8;
  }

  /**
   * 照準の点線を描きます。弾道シミュレーションで、1回跳ね返った先まで示します。
   * @param {OverlayState} s 状態
   * @private
   */
  drawAimGuide(s) {
    const { myPos, rows, view } = s;
    const sx = myPos.x + Math.cos(s.aim) * MUZZLE_DISTANCE;
    const sy = myPos.y + Math.sin(s.aim) * MUZZLE_DISTANCE;
    if (isSolidAt(rows, sx, sy)) return;
    const g = this.ctx;
    traceBulletPath(rows, sx, sy, s.aim, { maxBounce: s.snap.players.find((p) => p.id === s.myId)?.ricochet ? 2 : 1, maxLength: 900, step: 4 }, (x, y, len, bounces) => {
      if (len % 16 !== 0) return undefined; // 16ピクセルおきに点を打つ
      const p = view.toScreen(x, y, SHOT_HEIGHT);
      g.fillStyle = bounces ? 'rgba(255,255,255,.45)' : 'rgba(255,255,255,.9)'; // 跳ね返った後は薄く
      g.beginPath();
      g.arc(p.x, p.y, bounces ? 2 : 2.6, 0, Math.PI * 2);
      g.fill();
      return undefined;
    });
  }

  /**
   * ミサイルの長押しゲージと、再装填の表示を描きます。
   * - 押している間：照準（マウスの輪／指の位置）のまわりに、たまっていく輪を描く
   * - 画面の下：ミサイルが撃てるか、再装填まであと何秒か
   * @param {OverlayState} s 状態
   * @param {number} width 画面の幅
   * @param {number} height 画面の高さ
   * @private
   */
  drawMissileHud(s, width, height) {
    const g = this.ctx, { input, snap } = s;
    const me = snap.tanks.find((t) => t.id === s.myId);
    if (!me || !me.alive || snap.phase !== 'playing') return;
    const player = snap.players.find((p) => p.id === s.myId);
    if (!player?.missileUnlocked) return;
    const reload = player.loader ? FAST_MISSILE_RELOAD : MISSILE_RELOAD;
    const wait = me.missileCool || 0;
    const ready = wait <= 0;

    // 長押しゲージ
    const k = input.chargeProgress();
    if (k > 0 && s.myPos) {
      const at = input.aimStick ? { x: input.aimStick.x, y: input.aimStick.y } : input.mouse;
      if (at) {
        const full = k >= 1;
        g.lineWidth = 5; g.lineCap = 'round';
        g.strokeStyle = 'rgba(0,0,0,.35)';
        g.beginPath(); g.arc(at.x, at.y, 22, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = !full ? '#fff' : ready ? '#ff5a2a' : '#999';
        g.beginPath(); g.arc(at.x, at.y, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k); g.stroke();
        if (full) outlinedText(g, ready ? '🚀 ミサイル！' : '再装填中…', at.x, at.y - 36, 14, ready ? '#ffb347' : '#ddd');
      }
    }

    // 画面下の表示
    const w = 120, x = width / 2 - w / 2, y = height - 14;
    g.fillStyle = 'rgba(0,0,0,.4)'; fillRoundRect(g, x, y, w, 7, 3.5);
    g.fillStyle = ready ? '#ff7a3a' : '#c9b48a'; fillRoundRect(g, x, y, Math.max(7, w * (1 - wait / reload)), 7, 3.5);
    g.font = '700 11px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'bottom';
    g.fillStyle = '#fff';
    g.fillText(ready ? 'ミサイル OK（長押しして離す）' : `ミサイル 装填中 ${wait.toFixed(1)}s`, width / 2, y - 3);
  }

  /**
   * スコアの札を描きます。横に余白があれば左に縦並び、なければ上に横並び。
   * @param {OverlayState} s 状態
   * @param {number} width 画面の幅
   * @private
   */
  drawScores(s, width) {
    const g = this.ctx, snap = s.snap;
    const participants = snap.players.filter((p) => p.slot >= 0).sort((a, b) => a.slot - b.slot);
    const teams = participants.some((p) => p.ally);
    const players = teams ? [false, true].map((enemy) => {
      const members = participants.filter((p) => (p.bot && !p.ally) === enemy);
      return { slot: enemy ? 1 : 0, name: enemy ? '敵チーム' : '味方チーム',
        score: members.reduce((n, p) => n + p.score, 0),
        alive: members.some((p) => snap.tanks.some((t) => t.id === p.id && t.alive)) };
    }) : participants;
    const side = s.view.arenaLeft >= 110;
    const w = side ? Math.min(150, s.view.arenaLeft - 16) : Math.min(150, (width - (teams ? 110 : 20)) / players.length - 6);
    let x = side ? 8 : width / 2 - (players.length * (w + 6) - 6) / 2;
    let y = side ? 8 : 4;
    for (const p of players) {
      if (teams && !side) x = p.slot === 0 ? width / 2 - 42 - w : width / 2 + 42;
      const col = PLAYER_COLORS[p.slot];
      const alive = p.alive ?? snap.tanks.some((t) => t.id === p.id && t.alive);
      g.globalAlpha = alive ? 0.94 : 0.5; // やられた人は薄く
      g.fillStyle = col.dark; fillRoundRect(g, x, y, w, 24, 12);
      g.fillStyle = col.main; fillRoundRect(g, x + 2, y + 2, w - 4, 20, 10);
      g.globalAlpha = 1;
      g.font = '700 12px system-ui,sans-serif';
      g.textBaseline = 'middle';
      g.fillStyle = '#fff';
      g.textAlign = 'left';
      g.fillText(p.name.length > 5 ? p.name.slice(0, 5) + '…' : p.name, x + 9, y + 12);
      g.textAlign = 'right';
      g.fillText('★' + p.score, x + w - 9, y + 12);
      if (side) y += 30; else x += w + 6;
    }
  }

  /**
   * 画面中央のメッセージ（カウントダウン・勝者・優勝など）を描きます。
   * @param {OverlayState} s 状態
   * @param {number} width 画面の幅
   * @param {number} height 画面の高さ
   * @param {number} dt 経過時間
   * @private
   */
  drawMessages(s, width, height, dt) {
    const g = this.ctx, snap = s.snap;
    const cx = width / 2, cy = height / 2, big = Math.min(80, width / 9);
    const playerById = (id) => snap.players.find((p) => p.id === id);
    const nameOf = (id) => {
      const player = playerById(id);
      if (!snap.mission && snap.players.some((p) => p.ally) && player) {
        return player.bot && !player.ally ? '敵チーム' : '味方チーム';
      }
      return player?.name ?? '?';
    };
    const colorOf = (id, fallback) => PLAYER_COLORS[playerById(id)?.slot]?.main ?? fallback;

    if (snap.phase === 'countdown') outlinedText(g, 'READY?', cx, cy, big * 1.3);
    else if (this.goFlash > 0) { this.goFlash -= dt; outlinedText(g, 'GO!', cx, cy, big * 1.3, '#ffd34d'); }

    if (snap.mission?.clearing) {
      const conquered = !snap.mission.space && snap.mission.index % 3 === 2;
      outlinedText(g, '撃破！', cx, cy - big * 0.7, big * 0.42, '#fff');
      outlinedText(g, 'コースクリア！', cx, cy, big * 0.80, '#ffd34d');
      if (conquered) outlinedText(g, '島を制覇！', cx, cy + big * 0.8, big * 0.45, '#fff');
      return;
    }
    if (snap.phase === 'roundEnd') {
      if (snap.roundWinnerId) outlinedText(g, nameOf(snap.roundWinnerId) + ' の勝ち！', cx, cy, big * 0.7, colorOf(snap.roundWinnerId, '#fff'));
      else outlinedText(g, '引き分け！', cx, cy, big * 0.7);
    }
    if (snap.phase === 'gameOver') {
      outlinedText(g, '🏆 ' + nameOf(snap.championId) + ' 優勝！', cx, cy - 10, big * 0.8, colorOf(snap.championId, '#ffd34d'));
      outlinedText(g, 'まもなくロビーへ', cx, cy + big * 0.6, big * 0.3);
    }
    const me = playerById(s.myId);
    if (me && me.slot < 0 && snap.phase !== 'lobby') outlinedText(g, '観戦中 — 次の試合から参加', cx, height - 30, 18);
    else if (me && snap.phase === 'playing' && !snap.tanks.some((t) => t.id === s.myId && t.alive)) outlinedText(g, 'やられた…', cx, height - 30, 18);
  }

  /**
   * スマホ用のスティックと地雷ボタンを描きます。
   * @param {module:public/input.Input} input 操作
   * @param {number} width 画面の幅
   * @param {number} height 画面の高さ
   * @param {number} dt 経過時間
   * @private
   */
  drawTouchControls(input, width, height, dt) {
    const g = this.ctx;
    const drawStick = (stick, homeX, homeY, label) => {
      const x0 = stick ? stick.ox : homeX, y0 = stick ? stick.oy : homeY;
      g.globalAlpha = stick ? 0.5 : 0.2;
      g.strokeStyle = '#fff';
      g.lineWidth = 3;
      g.beginPath(); g.arc(x0, y0, STICK_RADIUS, 0, Math.PI * 2); g.stroke();
      if (stick) {
        // つまみ（倒しすぎても円の外には出さない）
        const dx = stick.x - stick.ox, dy = stick.y - stick.oy, d = Math.hypot(dx, dy), k = d > STICK_RADIUS ? STICK_RADIUS / d : 1;
        g.fillStyle = '#fff';
        g.beginPath(); g.arc(x0 + dx * k, y0 + dy * k, 22, 0, Math.PI * 2); g.fill();
      } else {
        g.globalAlpha = 0.4;
        g.font = '700 13px system-ui';
        g.fillStyle = '#fff';
        g.textAlign = 'center';
        g.fillText(label, x0, y0);
      }
      g.globalAlpha = 1;
    };
    drawStick(input.moveStick, 90, height - 90, '移動');
    drawStick(input.aimStick, width - 90, height - 90, '狙う→離して発射');

    const btn = input.mineButton();
    if (input.mineFlash > 0) input.mineFlash -= dt;
    g.globalAlpha = input.mineFlash > 0 ? 0.95 : 0.55;
    g.fillStyle = '#f4d03f';
    g.beginPath(); g.arc(btn.x, btn.y, btn.r, 0, Math.PI * 2); g.fill();
    g.globalAlpha = 1;
    g.font = '800 15px system-ui';
    g.fillStyle = '#5a3d1d';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('地雷', btn.x, btn.y);
  }

  /**
   * 重ね表示をすべて描きます。
   * @param {OverlayState} s 状態
   * @param {number} width 画面の幅
   * @param {number} height 画面の高さ
   * @param {number} dt 経過時間（秒）
   */
  drawPrism(view, dt) {
    const effect = this.prism, g = this.ctx;
    effect.age += dt;
    const t = Math.min(1,effect.age / 0.85);
    const at = view.toScreen(effect.x,effect.y,18);
    g.save();
    g.globalAlpha = 1 - t*t;
    g.lineCap = 'round';
    for (let i=0; i<28; i++) {
      const a = i*Math.PI/14 + t*0.35;
      const r = 12 + (32 + i%4*8)*t;
      g.strokeStyle = 'hsl(' + (i*360/28 + t*75) + ' 100% 68%)';
      g.lineWidth = 3*(1-t)+1;
      g.beginPath();
      g.moveTo(at.x+Math.cos(a)*r, at.y+Math.sin(a)*r*0.72);
      g.lineTo(at.x+Math.cos(a)*(r+9), at.y+Math.sin(a)*(r+9)*0.72);
      g.stroke();
    }
    g.restore();
    if (t === 1) this.prism = null;
  }

  drawEnding(s,w,h) {
    const g = this.ctx, escape = s.snap.mission.escape;
    const elapsed = ENDING_DURATION - s.snap.timer;
    const at = s.view.toScreen(escape.x,escape.y,8);
    const size = Math.min(1.45,w/530,h/360);
    const heading = at.x > w/2 ? -1 : 1;
    const approach = Math.max(0,1-elapsed/1.25);
    const flight = Math.min(1,Math.max(0,(elapsed-2.5)/2.9));
    const px = at.x + heading*(30*size);
    const py = at.y - approach*h*0.15 - flight*flight*h*1.3;
    g.save();
    if (elapsed < 5.5 && !s.mode3d) {
      g.save(); g.translate(px,py); g.scale(size*heading,size);
      g.rotate(-Math.PI/2);
      const shape = (color,points) => {
        g.fillStyle=color; g.beginPath(); g.moveTo(...points[0]);
        for (const point of points.slice(1)) g.lineTo(...point);
        g.closePath(); g.fill();
      };
      shape('#ece5d1',[[-20,-7],[12,-7],[28,0],[12,7],[-20,7]]);
      shape('#296271',[[-22,-13],[-10,-6],[-10,6],[-22,13],[-18,0]]);
      g.fillStyle='#5ec7d1'; g.beginPath();g.arc(6,0,4,0,Math.PI*2);g.fill();
      if(flight>0||approach>0)shape('#ffba48',[[-20,-4],[-36,0],[-20,4]]);
      g.restore();
      if (elapsed < 2.25) {
        const walk = Math.max(0,(elapsed-1.25));
        const x=at.x+heading*30*size*walk;
        g.fillStyle='#384853'; g.fillRect(x-4,at.y-2,8,9);
        g.fillStyle='#e7ae56'; g.beginPath(); g.arc(x,at.y-4,4,0,Math.PI*2); g.fill();
      }
    }
    if (elapsed < 5.5) {
      outlinedText(g,elapsed<2.5?'操縦士がロケットへ！':'ロケット、発射！',w/2,h*0.82,Math.min(29,w/18));
    }
    if (elapsed > 4.6) {
      const sky = g.createLinearGradient(0,0,0,h);
      sky.addColorStop(0,'#132b47'); sky.addColorStop(0.48,'#708ca3'); sky.addColorStop(0.73,'#dfac91'); sky.addColorStop(0.84,'#ffe4b5'); sky.addColorStop(1,'#839eac');
      g.globalAlpha=Math.min(1,(elapsed-4.6)/1.1); g.fillStyle=sky; g.fillRect(0,0,w,h);
      const sunX=w*0.74,sunY=h*(0.79-Math.min(0.08,(elapsed-4.6)*0.012)), radius=Math.min(w,h)*0.22;
      const glow=g.createRadialGradient(sunX,sunY,0,sunX,sunY,radius);
      glow.addColorStop(0,'rgba(255,249,207,1)'); glow.addColorStop(0.13,'rgba(255,236,181,0.98)');
      glow.addColorStop(0.16,'rgba(255,216,170,0.6)'); glow.addColorStop(1,'rgba(255,207,177,0)');
      g.fillStyle=glow; g.fillRect(sunX-radius,sunY-radius,2*radius,2*radius);
      for (let layer=0;layer<3;layer++) {
        g.fillStyle=['#526773','#344e5a','#203843'][layer];
        g.beginPath(); g.moveTo(0,h);
        for(let x=0;x<=w+8;x+=8) {
          const u=x/w; g.lineTo(x,h*(0.78+layer*0.071-0.045*Math.sin(9*u+layer)-0.021*Math.cos(19*u-layer)));
        }
        g.lineTo(w,h); g.fill();
      }
      g.globalAlpha=Math.min(1,Math.max(0,(elapsed-5.6)/1.1));
      outlinedText(g,'四つの島に、朝が来た。',w/2,h*0.40,Math.min(46,w/15),'#fff4d9');
      if(elapsed>7.5) {
        g.globalAlpha=Math.min(1,elapsed-7.5);
        outlinedText(g,'逃走ロケットの信号を、火星軌道で捕捉。',w/2,h*0.52,Math.min(22,w/23),'#e1eeec');
        outlinedText(g,'宇宙編へ',w/2,h*0.67,Math.min(29,w/15),'#ffd489');
      }
    }
    g.restore();
  }

  drawLaser(s, beam) {
    const g = this.ctx;
    const gun = s.frame?.tanks.find(t => t.id === beam.owner && t.alive);
    if (!gun) return;
    const a = s.view.toScreen(beam.x,beam.y,SHOT_HEIGHT);
    const b = s.view.toScreen(beam.ex,beam.ey,SHOT_HEIGHT);
    const dx=b.x-a.x, dy=b.y-a.y, length=Math.hypot(dx,dy);
    const fired=beam.fired, charge=Math.max(0,Math.min(1,1-beam.time/beam.chargeTime));
    const radius=fired ? 4.5 : 4+charge*8;
    g.save();
    g.lineCap = 'round';
    if (!fired) g.setLineDash([6, 8]);
    const stroke = (color, width) => {
      g.strokeStyle = color; g.lineWidth = width; g.beginPath();
      g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    };
    if (length > 1) {
      if (fired) {
        g.globalCompositeOperation='lighter';
        stroke('rgba(99,40,238,.22)', 9);
        stroke('rgba(20,110,214,.38)', 5);
        stroke('#23dff4', 3);
        stroke('#f3ffff', 1.25);
        // Twin energy filaments wrap around the white core.
        for (const side of [-1,1]) {
          g.beginPath();
          for(let i=0;i<=24;i++) {
            const t=i/24;
            const wave=side*Math.sin(t*14+beam.time*18)*Math.sin(t*Math.PI)*1.45;
            const x=a.x+t*dx-wave*dy/length, y=a.y+t*dy+wave*dx/length;
            if (i===0) g.moveTo(x,y); else g.lineTo(x,y);
          }
          g.lineWidth=.8; g.strokeStyle=side>0?'#cf8bff':'#83f9ff'; g.stroke();
        }
      } else stroke('#ff95b5', 1.6);
    }
    g.setLineDash([]);
    const flare = (point, r, color) => {
      const glow = g.createRadialGradient(point.x, point.y, 0, point.x, point.y, r);
      glow.addColorStop(0, '#fff'); glow.addColorStop(0.23, color); glow.addColorStop(1, 'transparent');
      g.fillStyle = glow; g.beginPath(); g.arc(point.x, point.y, r, 0, Math.PI * 2); g.fill();
    };
    flare(a, radius * 1.55, fired ? '#57ffff' : '#ff82be');
    if (fired) {
      flare(b, 7, '#89ffff');
      const elapsed = -beam.time;
      g.strokeStyle = '#dbffff'; g.lineWidth = 2;
      for (let i = 0; i < 6; i++) {
        const ray = i * Math.PI / 3 + beam.owner, r = 6 + (elapsed * 52 + i * 3) % 11;
        g.beginPath(); g.moveTo(b.x + Math.cos(ray)*4, b.y + Math.sin(ray)*4);
        g.lineTo(b.x + Math.cos(ray)*r, b.y + Math.sin(ray)*r); g.stroke();
      }
    } else {
      for(let i=0;i<6;i++){
        const theta=i*Math.PI/3+charge*2.8, distance=7+17*(1-charge);
        flare({x:a.x+Math.cos(theta)*distance,y:a.y+Math.sin(theta)*distance},3.5,'#d89aff');
      }
      g.strokeStyle = '#ffb8de'; g.lineWidth = 1.6;
      g.beginPath(); g.arc(a.x, a.y, 14 - 7 * charge, 0, Math.PI * 2); g.stroke();
    }
    g.restore();
  }

  draw(s, width, height, dt) {
    const g = this.ctx, snap = s.snap;
    if (!snap) return;
    if (snap.phase === 'roundEnd' && snap.mission?.escape) { this.drawEnding(s,width,height); return; }
    if (snap.phase === 'playing') {
      for (const beam of s.frame?.beams ?? []) this.drawLaser(s, beam);
      for (const hit of this.laserHits ?? []) {
        const at = s.view.toScreen(hit.x, hit.y, SHOT_HEIGHT);
        const radius = 12 + hit.age * 68;
        g.save();
        g.globalAlpha = Math.max(0, 1 - hit.age / 0.48);
        g.strokeStyle = '#ff794e'; g.lineWidth = 4;
        g.beginPath(); g.arc(at.x, at.y, radius, 0, Math.PI * 2); g.stroke();
        outlinedText(g, 'レーザー被弾', at.x, at.y - radius - 10, 16, '#ffe3a6');
        g.restore();
        hit.age += dt;
      }
      this.laserHits = this.laserHits?.filter(hit => hit.age < 0.48);
    } else this.laserHits = [];
    for (const hit of this.lastHits ?? []) {
      g.save(); g.globalAlpha=Math.max(0,1-hit.age/.16)*.88; g.fillStyle='#ff3025';
      g.beginPath();
      const angle=hit.a ?? 0;
      for (const [i,[dx,dy]] of [[-15,-11],[15,-11],[15,11],[-15,11]].entries()) {
        const at=s.view.toScreen(hit.x+dx*Math.cos(angle)-dy*Math.sin(angle),hit.y+dx*Math.sin(angle)+dy*Math.cos(angle),10);
        if (i===0) g.moveTo(at.x,at.y); else g.lineTo(at.x,at.y);
      }
      g.fill();g.restore();hit.age+=dt;
    }
    this.lastHits=this.lastHits?.filter(hit=>hit.age<.16);
    if (this.prism && snap.phase === 'playing') this.drawPrism(s.view,dt);
    else this.prism = null;
    const canAim = snap.phase === 'playing' || snap.phase === 'lobby' || snap.phase === 'countdown';
    if (s.myPos && s.rows && canAim) this.drawAimGuide(s);

    for (const tower of snap.towers ?? []) {
      const { x, y, angle, warning, hp, maxHp, type } = tower;
      const at = s.view.toScreen(x, y, s.mode3d ? 44 : 0);
      const end = s.view.toScreen(x + 27 * Math.cos(angle), y + 27 * Math.sin(angle), 0);
      const radius = s.mode3d ? 0 : Math.max(3, Math.hypot(end.x - at.x, end.y - at.y) * 0.54);
      g.save();
      if (!s.mode3d) {
        g.fillStyle = '#343d41'; g.strokeStyle = type === 'sentry' ? '#8bb1be' : '#d1a46e'; g.lineWidth = Math.max(1, radius / 5);
        g.beginPath(); g.arc(at.x, at.y, radius, 0, Math.PI * 2); g.fill(); g.stroke();
        g.strokeStyle = '#333942'; g.lineWidth = radius * 0.85; g.lineCap = 'round';
        g.beginPath(); g.moveTo(at.x, at.y); g.lineTo(end.x, end.y); g.stroke();
        g.fillStyle = warning ? '#ff6a42' : '#87b69a'; g.beginPath(); g.arc(at.x, at.y, radius * 0.34, 0, Math.PI * 2); g.fill();
      }
      const bar = s.mode3d ? 30 : Math.max(21, radius * 2);
      const barY = at.y - (s.mode3d ? 3 : radius + 5);
      g.fillStyle = '#171b1b'; g.fillRect(at.x - bar / 2 - 1, barY - 1, bar + 2, 5);
      g.fillStyle = type === 'sentry' ? '#8fdfed' : '#ffc25f';
      g.fillRect(at.x - bar / 2, barY, bar * hp / maxHp, 3);
      g.restore();
    }

    // 名前
    if (s.frame) {
      for (const t of s.frame.tanks) {
        if (!t.alive || t.cloaked) continue;
        const name = snap.players.find((p) => p.id === t.id)?.name;
        if (!name) continue;
        const p = s.view.toScreen(t.x, t.y, 50);
        g.globalAlpha = 0.92;
        const rank = BOT_LEVELS[snap.players.find(player=>player.id===t.id)?.level]?.rank;
        outlinedText(g, rank ? 'Lv.'+rank+' '+name : t.id === s.myId ? '▼ '+name : name, p.x, p.y, 12);
        if (t.maxHp) {
          g.fillStyle='#20232a'; g.fillRect(p.x-18,p.y-13,36,5);
          g.fillStyle=t.hit?'#ff5346':'#9ce072'; g.fillRect(p.x-17,p.y-12,34*t.hp/t.maxHp,3);
        }
        g.globalAlpha = 1;
      }
    }

    if (s.assistTarget && snap.phase === 'playing' && s.myPos) {
      const { x, y } = s.view.toScreen(s.assistTarget.x, s.assistTarget.y, SHOT_HEIGHT);
      g.strokeStyle = s.assistTarget.defense ? '#ffca64' : '#7de9d4';
      g.lineWidth = 2.5;
      g.strokeRect(x - 9, y - 9, 18, 18);
    }

    // マウスの照準マーク（自分の色の輪）
    const { input } = s;
    if (!s.assistTarget && !input.touchMode && input.mouse && s.myPos) {
      const me = snap.players.find((p) => p.id === s.myId);
      const col = PLAYER_COLORS[me?.slot] || PLAYER_COLORS[0];
      const { x, y } = input.mouse;
      g.lineWidth = 3; g.strokeStyle = '#fff'; g.beginPath(); g.arc(x, y, 11, 0, Math.PI * 2); g.stroke();
      g.lineWidth = 2; g.strokeStyle = col.main; g.beginPath(); g.arc(x, y, 11, 0, Math.PI * 2); g.stroke();
      g.fillStyle = col.main; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
    }

    this.drawMissileHud(s, width, height);
    if (!snap.mission && snap.phase !== 'lobby') this.drawScores(s, width);
    this.drawMessages(s, width, height, dt);
    if (input.touchMode) this.drawTouchControls(input, width, height, dt);
  }
}
