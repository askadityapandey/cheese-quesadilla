import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
const env = { ...process.env, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || '1', CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR || join(process.env.LOCALAPPDATA || tmpdir(), 'splice-desktop-build') };
function run(command: string, args: string[]): void {
  const r = spawnSync(command, args, { stdio: 'inherit', windowsHide: true, env });
  if (r.error) throw r.error; if (r.status) process.exit(r.status);
}
run(process.execPath, ['tools/build.ts', '--out', 'dist/splice-engine.exe']);
copyFileSync('dist/splice-engine.exe', 'dist/splice.exe');
run('cargo', ['+1.99.1', 'build', '--locked', '--release', '--manifest-path', 'desktop/Cargo.toml']);
mkdirSync('dist', { recursive: true });
copyFileSync(join(env.CARGO_TARGET_DIR, 'release', 'splice-desktop.exe'), resolve('dist/splice-desktop.exe'));
console.log('Built dist/splice-desktop.exe + dist/splice-engine.exe + dist/kino.exe. Keep all three files together.');
