import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const localCompiler = join(homedir(), '.codex', 'tools', 'splice-scriptc', 'node_modules', 'scriptc', 'bin', 'scriptc.exe');
const compiler = process.env.SPLICE_SCRIPTC || (process.platform === 'win32' && existsSync(localCompiler) ? localCompiler : 'scriptc');
const zigDir = join(homedir(), '.codex', 'tools', 'splice-zig', 'zig-x86_64-windows-0.16.0');
const env = { ...process.env }; const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH'; if (process.platform === 'win32' && existsSync(join(zigDir, 'zig.exe'))) env[pathKey] = zigDir + ';' + (env[pathKey] || '');
function run(args: string[]): void { const result = spawnSync(compiler, args, { stdio: 'inherit', windowsHide: true, env }); if (result.error) throw result.error; if (result.status !== 0) process.exit(result.status || 1); }
run(['coverage', 'src/index.ts', '--fail-on', 'blockers', '--no-copy-warning', '--no-key-order-warning']);
if (!process.argv.includes('--coverage-only')) { mkdirSync('dist', { recursive: true }); const kino = spawnSync(process.execPath, ['tools/build-kino.ts'], { stdio: 'inherit', windowsHide: true, env }); if (kino.error) throw kino.error; if (kino.status !== 0) process.exit(kino.status || 1); const outIndex = process.argv.indexOf('--out'); const output = outIndex >= 0 ? process.argv[outIndex + 1] : process.platform === 'win32' ? 'dist/splice.exe' : 'dist/splice'; if (!output) throw new Error('Missing --out path'); run(['build', 'src/index.ts', '-o', output, '--strip', '--no-copy-warning', '--no-key-order-warning']); }
