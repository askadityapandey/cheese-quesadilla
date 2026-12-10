import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
const env = { ...process.env, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || '1', CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR || join(process.env.LOCALAPPDATA || tmpdir(), 'splice-desktop-build') };
function run(command: string, args: string[]): void {
  const r = spawnSync(command, args, { stdio: 'inherit', windowsHide: true, env });
  if (r.error) throw r.error; if (r.status) process.exit(r.status);
}
if (!process.argv.includes('--desktop-only')) run(process.execPath, ['tools/build.ts', '--out', 'dist/splice-engine.exe']);
else for (const file of ['dist/splice-engine.exe', 'dist/kino.exe']) if (!existsSync(file)) throw new Error(`${file} is missing; run a full build first`);
copyFileSync('dist/splice-engine.exe', 'dist/splice.exe');
// Keep thin LTO compatible with the cached Rune bitcode, and distribute the UI
// crate across codegen units instead of the slow size-focused single unit.
const resourceArgs:string[]=[];
if(process.platform==='win32'){
  const kits=join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Windows Kits','10','bin');
  const rc=process.env.SPLICE_RC||readdirSync(kits).sort().reverse().map(v=>join(kits,v,'x64','rc.exe')).find(existsSync);
  if(!rc)throw new Error('Windows SDK resource compiler missing; set SPLICE_RC');
  const res=join(env.CARGO_TARGET_DIR,'app.res');
  run(rc,['/nologo','/i',resolve('desktop/assets'),'/fo',res,resolve('desktop/assets/app.rc')]);resourceArgs.push('-C',`link-arg=${res}`);
}
run('cargo', ['+1.99.1', 'rustc', '--locked', '--release', '--manifest-path', 'desktop/Cargo.toml', '--bin', 'splice-desktop', '--', '-C', 'opt-level=0', '-C', 'codegen-units=8',...resourceArgs]);
mkdirSync('dist', { recursive: true });
copyFileSync(join(env.CARGO_TARGET_DIR, 'release', 'splice-desktop.exe'), resolve('dist/splice-desktop.exe'));
copyFileSync(join(env.CARGO_TARGET_DIR, 'release', 'splice-desktop.exe'), resolve('dist/cheese-quesadilla.exe'));
console.log('Built dist/cheese-quesadilla.exe + dist/splice-engine.exe + dist/kino.exe. Keep all three files together.');
