/**
 * @file 効果音です。音声ファイルは使わず、Web Audio API でその場で音を作ります。
 *
 * - `tone` … 「ピッ」「ポン」のような電子音（周波数＝音の高さ）
 * - `noise` … 「ザッ」「ドーン」のような雑音（爆発など）
 *
 * ブラウザは「ユーザーが画面を触るまで音を出さない」決まりがあるため、
 * 最初のタッチやクリックで `unlock()` を呼んで音を出せる状態にします。
 *
 * @module public/sound
 */

/** 音を作る装置（AudioContext）。最初は null で、unlock() で作ります。 */
let audio = null;
let chime = null;

export function playDefeatChime() {
  if (!audio || !chime) return;
  const source = audio.createBufferSource();
  source.buffer = chime;
  const gain = audio.createGain();
  gain.gain.value = 0.65;
  source.connect(gain).connect(audio.destination);
  source.start();
}


/**
 * 音を出せる状態にします。タッチやクリックの中で呼んでください。
 */
export function unlockSound() {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    // 敗北チャイムの音源は未収録のため読み込みません（電子音のみ）。
  } catch { /* 音が使えない環境では何もしない */ }
}

/**
 * 電子音を鳴らします。
 * @param {number} freq 音の高さ（Hz）。大きいほど高い音
 * @param {number} duration 長さ（秒）
 * @param {OscillatorType} [type='square'] 音色（square=ピコピコ, triangle=やわらかい, sawtooth=ジリジリ）
 * @param {number} [volume=0.06] 音量（0〜1）
 * @param {number} [endFreq=0] 指定すると、終わりに向けてこの高さへ変化します
 */
export function tone(freq, duration, type = 'square', volume = 0.06, endFreq = 0) {
  if (!audio) return;
  const t = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t + duration);
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration); // だんだん小さく
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + duration);
}

/**
 * 雑音（ノイズ）を鳴らします。爆発や弾が消える音に使います。
 * @param {number} duration 長さ（秒）
 * @param {number} [volume=0.2] 音量
 * @param {number} [cutoff=1000] これより高い音をカットします（小さいほどこもった「ドーン」に）
 */
export function noise(duration, volume = 0.2, cutoff = 1000) {
  if (!audio) return;
  const t = audio.currentTime;
  const n = Math.floor(audio.sampleRate * duration);
  const buffer = audio.createBuffer(1, n, audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n); // ランダムな波をだんだん小さく
  const src = audio.createBufferSource();
  const filter = audio.createBiquadFilter();
  const gain = audio.createGain();
  src.buffer = buffer;
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  gain.gain.value = volume;
  src.connect(filter).connect(gain).connect(audio.destination);
  src.start(t);
}

/**
 * ゲームの出来事に合った効果音を鳴らします。
 * @param {module:shared/protocol~GameEvent} e 出来事
 */
export function playEventSound(e) {
  switch (e.k) {
    case 'laserCharge': tone(245, 0.92, 'triangle', 0.055, 1120); break;
    case 'laserFire': tone(1480, 0.34, 'sawtooth', 0.055, 210); tone(720, 0.48, 'sine', 0.085, 110); break;
    case 'laserHit': noise(0.18, 0.23, 2400); break;
    case 'shot': tone(520, 0.09, 'square', 0.05, 180); break;
    case 'bnc': tone(1100, 0.03, 'triangle', 0.05); break;
    case 'pop': noise(0.07, 0.12, 2500); break;
    case 'die': noise(0.5, 0.35, 900); tone(160, 0.4, 'sawtooth', 0.06, 40); break;
    case 'boom': noise(0.8, 0.45, 600); break;
    case 'mine': tone(300, 0.1, 'triangle', 0.07); break;
    case 'msl': noise(0.45, 0.18, 1800); tone(240, 0.4, 'sawtooth', 0.05, 520); break;
    case 'mboom': noise(0.7, 0.4, 700); tone(120, 0.3, 'sawtooth', 0.05, 40); break;
    case 'courseStart':
      [330,440,660].forEach((f,i)=>setTimeout(()=>tone(f,.14,'triangle',.1),i*105)); break;
    case 'go': tone(990, 0.25, 'square', 0.06); break;
    case 'end':
      tone(523, 0.12, 'triangle', 0.08);
      setTimeout(() => tone(784, 0.25, 'triangle', 0.08), 130);
      break;
    case 'champ':
      [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.25, 'triangle', 0.08), i * 150));
      break;
  }
}

/** カウントダウンの「ピッ」。 */
export function playCountdownBeep() {
  tone(660, 0.12, 'square', 0.05);
}
