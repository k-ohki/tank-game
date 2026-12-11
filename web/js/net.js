/**
 * @file ゲーム本体との通信の窓口です。
 *
 * ゲーム本体（Rust → WebAssembly）は Web Worker の中で動きます（game/worker.js）。
 * この窓口は `send(メッセージ)` で操作を送り、`onMessage(メッセージ)` で
 * マップとスナップショットを受け取ります。
 *
 * @module public/net
 */

import { MSG } from '../shared/protocol.js';
import { decodeSnapshot, progressRecord } from '../game/wasm-game.js';

/**
 * 接続のインターフェース。
 * @typedef {object} Connection
 * @property {function(object): void} send 自分の操作を送る
 * @property {function(object): void} sendPartner 協力プレイの 2P の操作を送る
 */

/**
 * 受け取ったときに呼ばれる関数をまとめたもの。
 * @typedef {object} ConnectionHandlers
 * @property {function(object): void} onMessage メッセージを受け取った
 * @property {function(): void} onClose 止まった（読み込み失敗など）
 */

/**
 * Worker でゲーム本体を起動します。CPU を3台入れた状態で始まります。
 * 進行状況・コイン・装備は localStorage に保存します。
 *
 * @param {string} name 名前
 * @param {ConnectionHandlers} handlers 受け取り用の関数
 * @returns {Promise<Connection>} 接続
 */
export async function startLocalGame(name, handlers) {
  const saveKey = 'tankStory.v1.' + name;
  let saved = null;
  try {
    const data = JSON.parse(localStorage.getItem(saveKey));
    if (data && Number.isInteger(data.progress)) saved = data;
  } catch { /* 保存が使えない環境では新しく始める */ }

  const worker = new Worker(new URL('../game/worker.js', import.meta.url), { type: 'module' });
  const names = new Map();
  let myId = 0, lastSave = '';

  const save = (snap) => {
    const me = snap.players.find((p) => p.id === myId);
    if (!me) return;
    const json = JSON.stringify(progressRecord(me));
    if (json === lastSave) return;
    lastSave = json;
    try { localStorage.setItem(saveKey, json); } catch { /* 無効な場合はゲームを続行 */ }
  };

  worker.onmessage = ({ data }) => {
    switch (data.type) {
      case 'welcome':
        myId = data.id;
        names.set(myId, name);
        handlers.onMessage({ t: MSG.WELCOME, id: myId });
        break;
      case 'batch':
        if (data.tickMs !== undefined) connection.tickMs = data.tickMs;
        for (const item of data.items) {
          if (item.map) { handlers.onMessage(item.map); continue; }
          const snap = decodeSnapshot(item.snap, names);
          handlers.onMessage({ t: MSG.SNAPSHOT, decoded: snap });
          save(snap);
        }
        break;
      case 'error':
        console.error('ゲーム本体を起動できません:', data.message);
        handlers.onClose();
        break;
    }
  };
  worker.onerror = (e) => { console.error(e); handlers.onClose(); };
  worker.postMessage({ type: 'init', saved });

  const connection = {
    /** ゲーム本体の1回（1/60秒ぶん）の計算時間の平均（ミリ秒）。 */
    tickMs: 0,
    send(msg) { worker.postMessage({ type: 'msg', msg }); },
    sendPartner(msg) { worker.postMessage({ type: 'partner', msg }); },
  };
  return connection;
}
