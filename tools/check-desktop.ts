import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const target = process.env.CARGO_TARGET_DIR || join(process.env.LOCALAPPDATA || tmpdir(), 'splice-desktop-build');
const env = { ...process.env, CARGO_TARGET_DIR: target, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || '1' };
function run(command: string, args: string[]): void { const r = spawnSync(command, args, { env, stdio: 'inherit', windowsHide: true }); if (r.error) throw r.error; if (r.status !== 0) process.exit(r.status || 1); }
if (process.platform === 'win32') {
  // Link only the test target without a PDB: Rune's dependency symbols can
  // exceed MSVC's PDB limit even though the normal release build is small.
  run('cargo', ['+1.99.1', 'rustc', '--locked', '--manifest-path', 'desktop/Cargo.toml', '--bin', 'splice-desktop', '--', '--test', '-C', 'link-arg=/DEBUG:NONE']);
  run(join(target, 'debug', 'splice-desktop.exe'), []);
} else run('cargo', ['+1.99.1', 'test', '--locked', '--manifest-path', 'desktop/Cargo.toml']);
