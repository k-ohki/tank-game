/**
 * @file HTMLで作った画面部品（参加画面・ロビー・表示切替ボタン・切断メッセージ）を操作します。
 *
 * ゲーム画面そのものはキャンバスに描きますが、文字入力やボタンは
 * HTMLのほうが作りやすく、スマホでも扱いやすいので、HTMLを使っています。
 *
 * @module public/ui
 */

import { PLAYER_COLORS, BOT_LEVELS, BOT_LEVEL_NAMES, DEFAULT_BOT_LEVEL, BOSS_HP, PILOT_HP, UPGRADE_COST, EQUIPMENT, TANK_MODELS } from '../shared/constants.js';
import { MAPS, COURSES, MISSIONS, ALL_STAGES, ISLANDS, courseNumber } from '../shared/maps.js';
import { CoursePreview } from './course-preview.js';
import { MSG } from '../shared/protocol.js';

/** id から HTML の部品を取り出す短縮形。 @param {string} id @returns {HTMLElement} */
const $ = (id) => document.getElementById(id);

/**
 * 文字を HTML に安全に埋め込めるようにします。
 * 名前に `<script>` などが入っていても、ただの文字として表示されます（いたずら対策）。
 * @param {string} text 文字
 * @returns {string} 安全にした文字
 */
export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * ブラウザに小さなデータを保存します（次に開いたときも名前などを覚えておくため）。
 * 保存できない環境もあるので、失敗しても止まらないようにしています。
 * @param {string} key 名前
 * @param {string} [value] 保存する値。省略すると読み出し
 * @returns {string|null} 読み出した値
 */
export function storage(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch { /* 保存できなくても遊べる */ }
  return null;
}

/**
 * 画面部品をまとめて扱うクラスです。
 */
export class UI {
  /**
   * @param {object} opts 設定
   * @param {boolean} opts.offline 体験版（ひとり用）なら true
   * @param {function(string): void} opts.onJoin 「参加する」が押された（名前を渡す）
   * @param {function(string): void} opts.onModeChange 表示モードが選ばれた（'2d' か '3d'）
   * @param {function(object): void} opts.send ロビーのボタンからサーバーへ送る
   */
  constructor({ offline, onJoin, onModeChange, send, sendPartner }) {
    /** 前回のロビー表示の内容（変わったときだけ描き直すため）。 @private */
    this.lobbyKey = '';
    this.resultKey = '';
    this.atMenu = true;
    this.pending = null;
    this.snap = null;

    if (offline) {
      $('title').textContent = 'タンク！';
      $('subtitle').textContent = '対戦・地形ミッション';
      $('share').textContent = 'スタートで5本先取の対戦開始';
    } else {
      const local = /^(localhost|127\.)/.test(location.hostname);
      $('share').textContent = local
        ? '他の人はサーバーの画面に出ている http://192.168.… のURLで参加'
        : '他の人はこのURLで参加：' + location.host;
    }

    $('name').value = storage('tankName') || 'プレイヤー1';
    $('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('joinBtn').click(); });
    const enter = (action) => {
      if (this.snap) { action(); return; }
      if (this.pending) return;
      this.pending = action;
      const name = $('name').value.trim() || 'プレイヤー1';
      storage('tankName', name);
      $('menuStatus').textContent = '接続中…';
      onJoin(name);
    };
    const world = $('worldMap');
    let preview;
    const courseCard = (index, story) => (preview ??= new CoursePreview()).card(index, story);
    const dispatchShop = (msg) => {
      if (offline && $('shopPilot').value === '2') sendPartner(msg);
      else send(msg);
    };
    const unlockedStory = () => {
      const players = this.snap.players.filter((p) => !p.bot && p.slot >= 0);
      const me = players.find((p) => p.id === this.myId);
      return this.coop && players.length > 1 ? Math.max(...players.map((p) => p.missionUnlocked)) : me?.missionUnlocked ?? 0;
    };
    const selectIsland = (island) => {
      this.selectedIsland = island;
      this.space = island === ISLANDS.length;
      for (const node of $('worldTrail').children) node.setAttribute('aria-pressed', Number(node.dataset.island) === island);
      const progress = unlockedStory();
      $('islandCourses').replaceChildren();
      for (let n = 0; n < (this.space && island === ISLANDS.length ? ALL_STAGES.length - MISSIONS.length : island === 3 ? 4 : 3); n++) {
        const index = this.space ? MISSIONS.length + n : island * 3 + n;
        const stage = ALL_STAGES[index], course = COURSES[stage.course];
        const button = document.createElement('button');
        button.className = 'storyCourse';
        button.disabled = index > progress;
        const title = document.createElement('span');
        title.textContent = `${courseNumber(index)} ${course.name}`;
        const status = document.createElement('small');
        status.textContent = index < progress ? 'クリア済み' : index > progress ? '未開放' : '出撃';
        button.append(courseCard(index, true), title, status);
        button.onclick = () => {
          const humans = this.snap.players.filter((p) => !p.bot && p.slot >= 0);
          const ready = offline || humans.length === (this.coop ? 2 : 1);
          if (!ready) {
            $('worldStatus').textContent = this.coop ? '同じLANの別端末で「対戦モード」を開き、2人で参加してください。' : 'ひとり用は参加者が1人のときに始められます。';
            return;
          }
          this.atMenu = false;
          world.close();
          send({ t: MSG.MISSION, stage: index, coop: this.coop });
        };
        $('islandCourses').appendChild(button);
      }
    };
    [...ISLANDS, '宇宙編'].forEach((name, island) => {
      const button = document.createElement('button');
      button.className = `worldIsland ${island === ISLANDS.length ? 'orbit' : COURSES[MISSIONS[island * 3].course].theme}`;
      button.dataset.island = island;
      button.innerHTML = `<span>${island + 1}</span><strong>${name}</strong><small></small>`;
      button.onclick = () => selectIsland(island);
      $('worldTrail').appendChild(button);
    });
    const openWorld = (coop = false) => {
      this.coop = coop;
      const progress = unlockedStory();
      $('worldTitle').textContent = coop ? '協力ミッション' : 'ミッションマップ';
      const controls = $('coopControls');
      controls.classList.toggle('hidden', !coop);
      controls.textContent = offline
        ? '共有残機6機　｜　1P：WASD・マウス／2P：矢印キー・Jで通常弾・Kでミサイル・Lで地雷（自動照準）'
        : '共有残機6機。別の端末から同じURLを開き、「対戦モード」で参加してください。';
      selectIsland(progress >= MISSIONS.length ? ISLANDS.length : Math.min(3, Math.floor(progress / 3)));
      for (const node of $('worldTrail').children) {
        const island = Number(node.dataset.island);
        const space = island === ISLANDS.length;
        const first = space ? MISSIONS.length : island * 3;
        const count = island === ISLANDS.length ? ALL_STAGES.length - MISSIONS.length : island === 3 ? 4 : 3;
        node.disabled = first > progress;
        node.querySelector('small').textContent = node.disabled ? '未開放' : progress >= first + count ? '制覇' : (progress - first) + '/' + count;
      }
      $('worldStatus').textContent = progress < MISSIONS.length ? 'オルビスを撃破し、操縦士を追い詰めると宇宙編が開放されます。' : '宇宙編開放。火星から冥王星まで6つの惑星を攻略しましょう。';
      world.showModal();
    };
    $('joinBtn').onclick = () => enter(() => {
      this.atMenu = false;
      if (this.snap.phase === 'gameOver') send({ t: MSG.LOBBY });
    });
    $('missionBtn').onclick = () => $('missionParty').showModal();
    for (const [id, coop] of [['soloBtn', false], ['coopBtn', true]]) {
      $(id).onclick = () => { $('missionParty').close(); enter(() => openWorld(coop)); };
    }
    $('settingsBtn').onclick = () => $('settings').showModal();
    $('lobbyBack').onclick = () => { this.atMenu = true; };
    for (const b of document.querySelectorAll('#modeSel button')) b.onclick = () => onModeChange(b.dataset.m);
    if ($('modeBtn')) $('modeBtn').onclick = () => onModeChange($('modeBtn').dataset.next);
    const courses = $('courses');
    // 照準は手動（右手・マウスで狙う）が初期設定。自動にしたときだけ保存した選択を使う
    const setAim = (auto) => {
      $('autoAim').checked = auto;
      for (const b of document.querySelectorAll('#aimSel button')) b.classList.toggle('on', (b.dataset.aim === 'auto') === auto);
    };
    setAim(storage('tankAimMode') === 'auto');
    for (const b of document.querySelectorAll('#aimSel button')) {
      b.onclick = () => { setAim(b.dataset.aim === 'auto'); storage('tankAimMode', b.dataset.aim); };
    }
    this.offline = offline;

    const versusCards = [];
    MAPS.forEach((_, index) => {
      if (COURSES[index].missionOnly) return;
      const card = document.createElement('label');
      card.className = 'courseCard';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'course';
      radio.value = index;
      radio.checked = index === 0;
      const name = document.createElement('span');
      name.textContent = COURSES[index].name;
      card.append(radio, name);
      versusCards.push(card);
      if (COURSES[index].detail) {
        const detail = document.createElement('small');
        detail.textContent = COURSES[index].detail;
        card.append(detail);
      }
      $('courseList').appendChild(card);
    });
    const showCourses = () => {
      versusCards.forEach((card, index) => {
        if (!card.querySelector('canvas')) card.insertBefore(courseCard(index), card.querySelector('span'));
      });
      courses.showModal();
    };
    $('startBtn').onclick = () => {
      showCourses();
    };
    $('matchMinutes').value = storage('tankMatchMinutes') || '5';
    $('playCourse').onclick = (event) => {
      const limit = $('matchMinutes');
      if (!limit.reportValidity()) { event.preventDefault(); return; }
      storage('tankMatchMinutes', limit.value);
      const selected = courses.querySelector('input:checked');
      if (selected) send({ t: MSG.START, course: Number(selected.value), minutes: Number(limit.value) });
    };
    for (const [model, spec] of Object.entries(TANK_MODELS)) {
      const button = document.createElement('button');
      button.dataset.model = model;
      const art = document.createElement('span');
      art.className = `tankArt ${model}`;
      art.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      text.textContent = `${spec.label} · ${spec.detail}`;
      button.append(art, text);
      button.onclick = () => dispatchShop({ t: MSG.SELECT_TANK, model });
      $('tankModels').appendChild(button);
    }
    $('resultNext').onclick = () => {
      if (this.snap.mission) { openWorld(this.snap.mission.coop); }
      else showCourses();
    };
    $('resultMenu').onclick = () => { this.atMenu = true; };
    const openShop = () => { $('shopPilot').value = '1'; $('shop').showModal(); };
    $('resultShop').onclick = openShop;
    $('menuShop').onclick = () => enter(openShop);
    $('shopBtn').onclick = openShop;
    for (const button of $('shop').querySelectorAll('[data-upgrade]')) {
      button.onclick = () => dispatchShop({ t: MSG.BUY, upgrade: button.dataset.upgrade });
    }
    $('pauseBtn').onclick = () => send({ t: MSG.PAUSE });
    $('resumeBtn').onclick = () => send({ t: MSG.RESUME });
    $('pauseDialog').oncancel = (e) => { e.preventDefault(); if (this.snap.pauseOwner === this.myId) send({ t: MSG.RESUME }); };
    $('quitBtn').onclick = () => {
      const people = this.snap.players.filter((p) => !p.bot && p.slot >= 0);
      if ((!this.snap.mission?.coop && people.length > 1) || this.snap.pauseOwner !== this.myId) { location.reload(); return; }
      this.returning = true;
      send({ t: MSG.QUIT });
    };
    $('allyAdd').onclick = () => send({ t: MSG.BOT, add: true, ally: true });
    $('botAdd').onclick = () => send({ t: MSG.BOT, add: true });
    $('botDel').onclick = () => send({ t: MSG.BOT, add: false });

    this.setBotLevel = (botId, level) => send({ t: MSG.DIFF, botId, level });
    // BGM の音源は体験版のアーカイブに含まれていないため、再生しません。
    this.syncMusic = () => {};

  }

  /**
   * 表示モードのボタンの見た目を、今のモードに合わせます。
   * @param {'2d'|'3d'} mode 今のモード
   */
  showMode(mode) {
    for (const b of document.querySelectorAll('#modeSel button')) b.classList.toggle('on', b.dataset.m === mode);

  }

  /**
   * ロビーの表示（参加者の一覧とボタン）を更新します。ロビー以外では隠します。
   * @param {module:shared/protocol~Snapshot} snap 最新のスナップショット
   * @param {number} myId 自分の id
   */
  updateLobby(snap, myId) {
    this.myId = myId;
    if (snap.events.some(e=>e.k==='die' && snap.players.some(p=>p.id===myId && p.slot===e.s))) this.defeatUntil=performance.now()+1500;
    this.snap = snap;
    this.syncMusic();
    if (this.returning && snap.phase === 'lobby') { this.atMenu = true; this.returning = false; }
    if (this.pending) {
      const action = this.pending;
      this.pending = null;
      $('menuStatus').textContent = '';
      $('name').disabled = true;
      queueMicrotask(action);
    }
    const idle = snap.phase === 'lobby' || snap.phase === 'gameOver';
    if (!idle) this.atMenu = false;
    $('join').classList.toggle('hidden', !this.atMenu);
    $('menuScene').classList.toggle('hidden', !this.atMenu);
    const hud = $('missionHud');
    hud.classList.toggle('hidden', !snap.mission || idle || !!snap.mission.escape);
    if (snap.mission && !idle) {
      const armor = snap.tanks.find((tank) => tank.id === myId);
      const protection = [armor?.armor ? `装甲 ${armor.armor}` : '', armor?.blastShield ? '防爆' : ''].filter(Boolean).join(' / ');
      const towers = snap.towers.length;
      const text = `${courseNumber(snap.mission.index)} ${snap.mission.name}　${snap.mission.coop ? '共有' : ''}残機 ${snap.mission.lives}${towers ? '　砲台 ' + towers : ''}${protection ? '　' + protection : ''}`;
      const objective = snap.mission.index === 12 ? (snap.players.some(p => p.level === 'pilot') ? '　脱出した操縦士を狙え！' : snap.tanks.some(t => t.cloaked) ? '　光学迷彩：ミサイルを命中させよう！' : '　背面を狙え！ 貸与ミサイルは長押し') : '';
      if (hud.textContent !== text + objective) hud.textContent = text + objective;
    }
    const me = snap.players.find((p) => p.id === myId && p.slot >= 0);
    const boss = snap.tanks.find(t => snap.players.some(p => p.id===t.id && ['boss','walker','pilot'].includes(p.level)));
    const bossHud = $('bossHud');
    bossHud.classList.toggle('hidden', snap.phase !== 'playing' || !boss?.alive);
    if (boss?.alive && snap.phase === 'playing') {
      const bossName = snap.players.find((p) => p.id === boss.id)?.name ?? '';
      const name = boss.cloaked ? bossName + '　光学迷彩 発動中' : bossName;
      const maxHp = snap.players.some(p => p.id === boss.id && p.level === 'pilot') ? PILOT_HP : BOSS_HP;
      const hpText = boss.hp + ' / ' + maxHp;
      if ($('bossName').textContent !== name) $('bossName').textContent = name;
      if ($('bossHpText').textContent !== hpText) $('bossHpText').textContent = hpText;
      $('bossHp').max = maxHp;
      $('bossHp').value = boss.hp;
      bossHud.classList.toggle('rage', boss.hp <= maxHp / 2);
      bossHud.classList.toggle('cloaked', !!boss.cloaked);
    }
    const clock = $('versusClock');
    const showClock = !idle && snap.remaining !== null;
    clock.classList.toggle('hidden', !showClock);
    if (showClock) {
      const seconds = Math.ceil(snap.remaining);
      const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      if (clock.textContent !== time) clock.textContent = time;
    }
    if (!idle && $('worldMap').open) $('worldMap').close();
    const intro = snap.mission && snap.phase === 'countdown' && snap.timer > 1;
    $('stageCard').classList.toggle('hidden', !intro);
    if (intro) {
      const island = Math.floor(snap.mission.index / 3);
      $('stageIsland').textContent = snap.mission.space ? '惑星戦線' : ISLANDS[island] ?? '最終決戦';
      $('stageNumber').textContent = courseNumber(snap.mission.index);
      $('stageName').textContent = snap.mission.name;
    }
    const pause = $('pauseDialog');
    $('pauseBtn').classList.toggle('hidden', idle || !me || !!snap.pauseOwner);
    if (snap.pauseOwner) {
      if (!pause.open) pause.showModal();
      $('resumeBtn').disabled = snap.pauseOwner !== myId;
      $('pauseNote').textContent = $('resumeBtn').disabled ? 'ほかのプレイヤーが一時停止中です。' : '戦場とタイマーを一時停止しています。';
    } else if (pause.open) pause.close();
    const shop = $('shop');
    $('shopBtn').classList.toggle('hidden', !me || snap.phase !== 'playing');
    const partner = this.offline && snap.players.find((p) => !p.bot && p.slot >= 0 && p.id !== myId);
    $('shopPilotLabel').classList.toggle('hidden', !partner);
    if (!partner) $('shopPilot').value = '1';
    const pilot = partner && $('shopPilot').value === '2' ? partner : me;
    if (pilot) {
      const selection = pilot.model === pilot.nextModel
        ? `使用中：${TANK_MODELS[pilot.model].label}`
        : `次の出撃：${TANK_MODELS[pilot.nextModel].label}`;
      if ($('tankSelection').textContent !== selection) $('tankSelection').textContent = selection;
      for (const button of $('tankModels').querySelectorAll('button')) {
        const spec = TANK_MODELS[button.dataset.model];
        button.disabled = pilot.missionUnlocked < spec.unlock;
        const title = button.disabled ? `${spec.label} · ${spec.unlock % 3 === 0 ? ISLANDS[spec.unlock / 3 - 1] + '制覇で解放' : courseNumber(spec.unlock - 1) + 'クリアで解放'}` : `${spec.label} · ${spec.detail}`;
        if (button.lastElementChild.textContent !== title) button.lastElementChild.textContent = title;
        button.setAttribute('aria-pressed', button.dataset.model === pilot.nextModel);
      }
      const balance = `${pilot.coins} コイン`;
      if ($('shopBalance').textContent !== balance) {
        $('shopBalance').textContent = balance;
        $('shopBtn').textContent = `ショップ · ${me?.coins ?? 0} コイン`;
      }
      for (const button of shop.querySelectorAll('[data-upgrade]')) {
        const item = EQUIPMENT[button.dataset.upgrade];
        const unlocked = pilot[item.field];
        const label = item.label;
        const cost = UPGRADE_COST[button.dataset.upgrade];
        const text = unlocked ? `${label} ✓` : `${label} · ${cost} コイン`;
        if (button.textContent !== text) button.textContent = text;
        button.disabled = unlocked || pilot.coins < cost;
      }
    } else if (shop.open) shop.close();
    const results = snap.phase === 'gameOver';
    if (results) {
      const players = snap.players.filter((p) => p.slot >= 0);
      const key = JSON.stringify([snap.championId, snap.mission, players.map((p) => [p.id, p.score])]);
      if (this.resultKey !== key) {
        this.resultKey = key;
        const winner = players.find((p) => p.id === snap.championId);
        const solo = players.filter((p) => !p.bot).length === 1;
        $('resultWinner').textContent = snap.mission ? (snap.mission.outcome === 'cleared' ? (snap.mission.space ? '宇宙ミッションクリア' : '全地形クリア') : 'ゲームオーバー') : winner ? (players.some((p) => p.ally) ? winner.bot && !winner.ally ? '敵チームの勝利' : '味方チームの勝利' : solo && winner.bot ? 'CPUチームの勝利' : `${winner.name}の勝利`) : snap.timedOut ? '時間切れ・引き分け' : '';
        if (snap.timedOut && winner) $('resultWinner').textContent += '（時間切れ）';
        $('resultNext').textContent = snap.mission ? 'ミッションマップへ' : '次の対戦をする';
        $('resultScores').innerHTML = snap.mission
          ? `<li><span>${escapeHtml(snap.mission.name)}</span><strong>残機 ${snap.mission.lives}</strong></li>`
          : players.sort((a, b) => b.score - a.score)
          .map((p) => `<li><span>${escapeHtml(p.name)}${p.id === myId ? '（あなた）' : ''}</span><strong>${p.score} 点</strong></li>`).join('');
      }
      $('resultNext').disabled = !me || (!snap.mission && players.length < 2);
      $('playCourse').disabled = $('resultNext').disabled;
      $('resultShop').disabled = !me;
    } else {
      if (this.resultKey && shop.open) shop.close();
      this.resultKey = '';
    }
    $('results').classList.toggle('hidden', !results || this.atMenu);
    const show = snap.phase === 'lobby' && myId && !this.atMenu;
    $('lobby').classList.toggle('hidden', !show);
    if (!show) { this.lobbyKey = ''; if (!results && $('courses').open) $('courses').close(); return; }
    const players = snap.players.filter((p) => p.slot >= 0).sort((a, b) => a.slot - b.slot);
    const watching = snap.players.filter((p) => p.slot < 0).length;
    const level = snap.level || DEFAULT_BOT_LEVEL;
    const key = JSON.stringify([players, watching, level]);
    if (key === this.lobbyKey) return; // 変化がなければ何もしない（毎回書き換えると重い）
    this.lobbyKey = key;

    let html = '';
    for (let slot = 0; slot < 4; slot++) {
      const p = players.find((x) => x.slot === slot);
      html += p
        ? `<span class="chip" style="background:${PLAYER_COLORS[slot].main}">${escapeHtml(p.name)}${p.id === myId ? '（あなた）' : ''}</span>`
        : '<span class="chip empty">あき</span>';
    }
    if (watching) html += `<span class="chip empty">観戦 ${watching}</span>`;
    $('plist').innerHTML = html;
    const teams = players.some((p) => p.ally);
    const hasEnemy = players.some((p) => p.bot && !p.ally);
    $('teamNote').textContent = teams ? hasEnemy ? 'プレイヤー・味方CPU 対 敵CPU' : '敵CPUを追加すると対戦できます。' : '';
    $('startBtn').disabled = $('playCourse').disabled = players.length < 2 || (teams && !hasEnemy);
    $('allyAdd').disabled = players.length >= 4;
    $('botAdd').disabled = players.length >= 4;
    $('botDel').disabled = !players.some((p) => p.bot);
    $('levelSel').replaceChildren();
    for (const bot of players.filter((p) => p.bot)) {
      const label = document.createElement('label');
      label.textContent = `${bot.ally ? '味方CPU' : '敵CPU'} ${bot.slot + 1} `;
      const select = document.createElement('select');
      for (const name of BOT_LEVEL_NAMES) select.add(new Option("Lv."+BOT_LEVELS[name].rank+" "+BOT_LEVELS[name].label, name));
      select.value = bot.level ?? level;
      select.onchange = () => this.setBotLevel(bot.id, select.value);
      label.appendChild(select);
      $('levelSel').appendChild(label);
    }
  }

  /** 「接続が切れました」を表示します。 */
  showDisconnected() {
    if ($('courses').open) $('courses').close();
    if ($('shop').open) $('shop').close();
    if ($('worldMap').open) $('worldMap').close();
    if ($('pauseDialog').open) $('pauseDialog').close();
    $('msgText').textContent = 'サーバーとの接続が切れました';
    $('msg').style.display = 'block';
  }
}
