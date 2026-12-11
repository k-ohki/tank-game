/**
 * @file 床に残る跡（キャタピラの跡・やられた場所の×印・爆発の焦げ）を描くキャンバスです。
 *
 * 跡は毎フレーム消さずに「描き足していく」ので、専用のキャンバスに貯めておきます。
 * 2D表示ではそのまま床の上に重ね、3D表示では床に貼る模様（テクスチャ）として使います。
 *
 * @module public/floor-marks
 */

import { WIDTH, HEIGHT } from '../shared/constants.js';

/**
 * 床の跡を管理するクラスです。
 */
export class FloorMarks {
  constructor() {
    /** 跡を描くキャンバス（くっきり見えるよう2倍の解像度）。 */
    this.canvas = document.createElement('canvas');
    this.canvas.width = WIDTH * 2;
    this.canvas.height = HEIGHT * 2;
    /** @private */
    this.ctx = this.canvas.getContext('2d');
    this.ctx.scale(2, 2);
    /** 描き足したら true（3D表示が模様を更新する合図）。 */
    this.dirty = false;
    /**
     * 戦車ごとの「最後に跡を付けた場所」。
     * @type {Map<number, {x: number, y: number}>}
     * @private
     */
    this.lastMark = new Map();
    /** 3D表示（GpuFloorMarks）が GPU で描き足すための記録。3D表示を作ると配列になります。 */
    this.gpuOps = null;
    this.gpuOverflow = false;
  }

  /** @private */
  record(op) {
    if (!this.gpuOps) return;
    this.gpuOps.push(op);
    // 2D表示のまま長く遊ぶと溜まるので、溢れたら3Dに戻ったときキャンバスから写し直す
    if (this.gpuOps.length > 4000) { this.gpuOps.length = 0; this.gpuOverflow = true; }
  }

  /** 跡を全部消します（新しいラウンドの開始時）。 */
  clear() {
    this.ctx.clearRect(0, 0, WIDTH, HEIGHT);
    this.lastMark.clear();
    this.dirty = true;
    this.record({ k: 'clear' });
  }

  /**
   * 戦車が少し進むたびに、左右のキャタピラの跡を付けます。
   * @param {{id: number, x: number, y: number, a: number}} tank 戦車
   */
  addTread(tank) {
    const last = this.lastMark.get(tank.id);
    const moved = last ? Math.hypot(last.x - tank.x, last.y - tank.y) : Infinity;
    if (moved > 60) { this.lastMark.set(tank.id, { x: tank.x, y: tank.y }); return; } // ワープ（復活など）
    if (moved < 6) return; // まだあまり進んでいない
    const g = this.ctx;
    g.save();
    g.translate(tank.x, tank.y);
    g.rotate(tank.a);
    g.fillStyle = 'rgba(90,58,25,.2)';
    g.fillRect(-2.5, -16.5, 5, 7); // 左のキャタピラ
    g.fillRect(-2.5, 9.5, 5, 7);   // 右のキャタピラ
    g.restore();
    this.lastMark.set(tank.id, { x: tank.x, y: tank.y });
    this.dirty = true;
    this.record({ k: 'tread', x: tank.x, y: tank.y, a: tank.a });
  }

  /**
   * やられた場所に黒い×印を付けます。
   * @param {number} x 横位置
   * @param {number} y 縦位置
   */
  addCross(x, y) {
    const g = this.ctx;
    g.save();
    g.translate(x, y);
    g.strokeStyle = 'rgba(30,22,12,.75)';
    g.lineWidth = 7;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(-12, -12); g.lineTo(12, 12);
    g.moveTo(12, -12); g.lineTo(-12, 12);
    g.stroke();
    g.restore();
    this.dirty = true;
    this.record({ k: 'cross', x, y });
  }

  /**
   * 爆発の焦げ跡（中心が濃く、外側ほど薄い円）を付けます。
   * @param {number} x 横位置
   * @param {number} y 縦位置
   * @param {number} radius 半径
   */
  addScorch(x, y, radius) {
    const g = this.ctx;
    const grad = g.createRadialGradient(x, y, 0, x, y, radius);
    grad.addColorStop(0, 'rgba(35,22,10,.45)');
    grad.addColorStop(1, 'rgba(35,22,10,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, radius, 0, Math.PI * 2);
    g.fill();
    this.dirty = true;
    this.record({ k: 'scorch', x, y, r: radius });
  }

  /**
   * ゲームの出来事に応じて跡を付けます。
   * @param {module:shared/protocol~GameEvent} e 出来事
   */
  onEvent(e) {
    if (e.k === 'die') this.addCross(e.x, e.y);
    if (e.k === 'boom') this.addScorch(e.x, e.y, 62);
  }
}
