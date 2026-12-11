// crates/tank-core を WebAssembly にビルドして web/wasm/tank_core.wasm へ置きます。
//
// - target-dir は cargo の設定（CARGO_TARGET_DIR や ~/.cargo/config.toml の build.target-dir）に従います。
//   複数アプリで共有していても、`cargo metadata` で実際の場所を調べてから読み込みます。
// - wasm32 の標準ライブラリを rustup で入れられない環境では、TANK_BUILD_STD=1 を付けると
//   rust-src から標準ライブラリをビルドします（nightly 機能のため RUSTC_BOOTSTRAP=1 を自動で付けます）。
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const run = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...env } });

const args = ['build', '--release', '--target', 'wasm32-unknown-unknown', '-p', 'tank-core'];
const env = {};
if (process.env.TANK_BUILD_STD === '1') {
  args.push('-Zbuild-std=std,panic_abort');
  env.RUSTC_BOOTSTRAP = '1';
}
execFileSync('cargo', args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });

const { target_directory: targetDir } = JSON.parse(run('cargo', ['metadata', '--format-version', '1', '--no-deps']).toString());
const built = join(targetDir, 'wasm32-unknown-unknown', 'release', 'tank_core.wasm');
mkdirSync(join(root, 'web', 'wasm'), { recursive: true });
copyFileSync(built, join(root, 'web', 'wasm', 'tank_core.wasm'));
console.log(`web/wasm/tank_core.wasm (${(statSync(built).size / 1024).toFixed(0)} KB)`);
