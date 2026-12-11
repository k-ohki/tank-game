# タンク！

- **ブラウザで遊ぶ**：https://k-ohki.github.io/tank-game/
- **Android アプリ（APK）**：https://github.com/k-ohki/tank-game/releases/download/android-latest/tank-game.apk
  （最新ビルドのページ：https://github.com/k-ohki/tank-game/releases/tag/android-latest）

ブラウザで遊ぶ見下ろし型の戦車ゲームです。弾は壁で跳ね返り、地雷・ミサイルも使って CPU と対戦したり、島や惑星を巡るミッションを攻略します。3D（Three.js）と 2D の表示を切り替えられ、スマホのタッチ操作にも対応しています。

- **ゲーム本体**（ルール・CPU・物理）は Rust で書かれ、WebAssembly として **Web Worker** の中で動きます。画面の描画とは別スレッドなので、CPU の思考が重い瞬間も描画が止まりません。
- **描画**は GPU に処理を寄せています（下の「描画の工夫」）。
- 公開は GitHub Pages（`main` に push すると Actions がビルドして配信）。

## 遊び方

| | 操作 |
|---|---|
| PC | WASD で移動 / マウスで狙ってクリックで発射 / スペースか右クリックで地雷 / 長押しして離すとミサイル |
| スマホ | 左側ドラッグで移動 / 右側ドラッグで狙って離すと発射 / 「地雷」ボタン |
| 協力プレイの 2P | 矢印キーで移動 / J 通常弾 / K ミサイル / L 地雷（自動照準） |

照準は**手動**が初期設定です（スマホは右側ドラッグ、PC はマウスで向きを決め、壁の反射を狙えます）。砲塔は照準へ一定の速さ（半回転に約0.7秒）で回り、弾は**今の砲塔の向き**に飛びます。点線のガイドは砲塔の向きを表すので、回りきるのを見て撃つ・回りながら撃つ、を選べます。設定で「自動」に切り替えると、飛んでくる弾や射線の通る敵へ自動で向きます。名前は最初「プレイヤー1」が入っており、変えた名前は次回も使われます（進行状況は名前ごとに保存）。

設定の「性能表示」をオンにする（または URL に `?perf` を付ける）と、FPS・描画回数・ゲーム計算時間を表示します。

## 構成

```
crates/tank-core/       ゲーム本体（Rust）
  src/consts.rs           定数（web/shared/constants.js と同じ値。テストで一致を確認）
  src/physics.rs          移動・跳ね返り・当たり判定（JS 版 physics.js と同じ計算）
  src/game.rs             ルール：対戦・ミッション・弾・地雷・ミサイル・レーザー・砲台・ボス
  src/bot.rs              CPU：経路探索・跳ね返し射撃・回避・迎撃
  src/lib.rs              JS との窓口（数値だけの extern "C" 関数 + f64 配列のスナップショット）
web/                    GitHub Pages で配信するファイル一式
  index.html, style.css
  game/worker.js          Worker：WASM を 1/60 秒ずつ進め、スナップショットを転送
  game/wasm-game.js       WASM の読み込み・メッセージ変換・スナップショットの復元
  js/                     画面側（入力・予測・描画・UI・効果音）
  js/gpu-effects.js       GPU パーティクル・GPU 床跡・部品の結合・影カメラの調整
  shared/                 定数・マップ/ステージ・物理（予測の予備）・メッセージの形
  wasm/tank_core.wasm     ビルド成果物（git には入れない）
  vendor/three.min.js     Three.js r128（MIT）
tests/                  Node のテスト（WASM を通したゲームの動作・定数の一致・予測の一致）
scripts/                build-wasm.mjs（wasm ビルド）/ serve.mjs（開発用サーバー）
```

マップとステージのデータは `web/shared/maps.js` だけに置き、起動時に WASM へ渡します（二重管理なし）。

## 開発

必要なもの：Rust（stable）と `wasm32-unknown-unknown` ターゲット、Node.js 22 以上、pnpm。

```sh
rustup target add wasm32-unknown-unknown
pnpm install
pnpm dev        # wasm をビルドして http://localhost:8080/ で配信
pnpm test       # Rust の単体テスト → wasm ビルド → Node のテスト
```

- cargo の `target-dir` は各自の設定（`CARGO_TARGET_DIR` や `~/.cargo/config.toml`）に従います。複数アプリで共有していても `scripts/build-wasm.mjs` が実際の場所を調べて成果物を拾います。
- rustup でターゲットを入れられない環境では `TANK_BUILD_STD=1 pnpm build` で rust-src から標準ライブラリをビルドできます（rust-src が必要）。
- wasm-bindgen などの生成ツールは使っていません。追加の CLI は不要です。

## 公開（GitHub Pages）

`.github/workflows/pages.yml` が `main` への push で `pnpm test`（ビルドを含む）を実行し、`web/` を Pages に配信します。初回のみ、リポジトリの **Settings → Pages → Build and deployment → Source** を **GitHub Actions** にしてください。

## Android アプリ

`android/` は Capacitor で web/ をそのまま包んだアプリです（オフラインで動き、横向き・全画面）。

- `.github/workflows/android.yml` が `main` への push ごとに APK をビルドし、リリース **android-latest** に `tank-game.apk` を置きます。スマホでリリースのページを開いてダウンロードし、インストールしてください（「提供元不明のアプリ」の許可が必要です）。
- 署名鍵を Secrets に登録すると、毎回同じ鍵で署名され、上書きインストールできます。未登録のときはビルドごとに変わる debug 鍵で署名されるため、更新時はアンインストールが必要です。

  ```sh
  keytool -genkeypair -v -keystore release.jks -alias tank -keyalg RSA -keysize 2048 -validity 10000
  base64 -w0 release.jks   # 出力を Secrets の ANDROID_KEYSTORE_BASE64 に
  ```
  ほかに `ANDROID_KEYSTORE_PASSWORD`・`ANDROID_KEY_ALIAS`（上の例では tank）・`ANDROID_KEY_PASSWORD` を登録します（Settings → Secrets and variables → Actions）。鍵ファイルはリポジトリに入れないでください。
- 手元でビルドする場合：Node 24 以上・JDK 21・Android SDK を用意し、`pnpm android` のあと `cd android && ./gradlew assembleRelease`。

## 描画の工夫

解像度は変えず、GPU の使い方で負荷を下げています。

- **影**：GPU のシャドウマップ（PCF）。影カメラの範囲を盤面ぴったりにし、影を落とす物（戦車・弾・ミサイル・地雷・砲台）が動いたフレームだけ描き直します。
- **戦車・砲台**：部品を材質ごとに 1 つの形へ結合（影の描画回数も減る）。弾は InstancedMesh で全弾を 1 回で描画。
- **煙・炎**：GPU パーティクル。発生時の値だけを GPU に送り、動き・大きさ・濃さは頂点シェーダーが時刻から計算。
- **床の跡**：GPU 上の画像（レンダーターゲット）に直接描き足し、2D キャンバスの再転送をなくしました。

参考値（ヘッドレス Chrome・ソフトウェア GPU、1280×720、CPU 3 台の対戦中）：1 フレームの描画回数 304 → 30、画面側 JS の処理時間 21.9ms → 1.5ms。ゲーム計算は 1 回あたり約 0.03〜0.07ms です。

## 由来と注意

元は保存された Web ページ（webarchive）でした。ゲーム本体と音源（BGM・チャイム）はアーカイブに含まれていなかったため、ゲーム本体はクライアントのコードと定数から作り直したもので、元の挙動とは細部が異なる可能性があります。音は効果音（電子音）のみです。
