import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const target = process.env.SPLICE_KINO_TARGET || join(process.env.LOCALAPPDATA || tmpdir(), 'splice-kino-build');
const env = { ...process.env, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || '1', CARGO_TARGET_DIR: target };
const result = spawnSync('cargo', ['+1.99.1', 'build', '--locked', '--release', '--manifest-path', 'vendor/kino/Cargo.toml'], { stdio: 'inherit', windowsHide: true, env });
if (result.error) throw result.error; if (result.status !== 0) process.exit(result.status || 1);
const dist=process.env.SPLICE_DIST_DIR||'dist';mkdirSync(dist, { recursive: true }); const exe = process.platform === 'win32' ? 'kino.exe' : 'kino', source = join(target, 'release', exe), output = join(dist, exe);
// A running editor may have the unchanged companion mapped on Windows.
if (!existsSync(output) || !readFileSync(source).equals(readFileSync(output))) copyFileSync(source, output);
console.log(`Built ${output}`);
copyFileSync('vendor/kino/LICENSE', join(dist,'KINO-LICENSE.txt')); copyFileSync('vendor/kino/assets/fonts/OFL.txt', join(dist,'KINO-FONT-LICENSE.txt'));
