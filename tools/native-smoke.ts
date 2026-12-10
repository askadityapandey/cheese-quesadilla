import { copyFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fixture } from '../test/fixtures.ts';
const f = await fixture();
try {
  const binary = resolve(process.argv[2] || (process.platform === 'win32' ? 'dist/splice.exe' : 'dist/splice'));
  const portable = join(f.dir, process.platform === 'win32' ? 'splice.exe' : 'splice'); copyFileSync(binary, portable);
  const kino = process.platform === 'win32' ? 'kino.exe' : 'kino'; copyFileSync(resolve('dist', kino), join(f.dir, kino));
  const call = (...args: string[]) => {
    const result = spawnSync(portable, args, { cwd: f.dir, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr + result.stdout); return result.stdout;
  };
  assert.ok(call('--help').includes('SPLICE'));
  call('--new', 'native.splice.json');
  const cli = (...args: string[]) => JSON.parse(call(...args, '--json'));
  let result = cli('import', 'native.splice.json', f.path); assert.equal(result.timeline.clips.length, 1);
  result = cli('split', 'native.splice.json', '--at', '1500'); assert.equal(result.timeline.clips.length, 2); assert.ok(result.timeline.lastAgentBatch.includes('clip_2'));
  result = cli('trim', 'native.splice.json', '--clip', 'clip_2', '--out', '3500'); assert.equal(result.timeline.clips[1].sourceOutMs, 3500);
  result = cli('caption', 'add', 'native.splice.json', '--start', '100', '--end', '900', '--text', 'Native SPLICE'); assert.equal(result.timeline.captions[0].text, 'Native SPLICE');
  cli('frame', 'native.splice.json', '--at', '500', '-o', 'native-frame.png');
  cli('contact-sheet', 'native.splice.json', '--from', '100', '--to', '3000', '--cols', '2', '--count', '4', '-o', 'native-sheet.png');
  cli('native.splice.json', '--export', 'native-export.mp4'); assert.ok(existsSync(join(f.dir, 'native-export.mp4')));
  result = cli('undo', 'native.splice.json'); assert.equal(result.timeline.captions.length, 0); result = cli('redo', 'native.splice.json'); assert.equal(result.timeline.captions.length, 1);
  console.log('Standalone native smoke passed: help, import, split, trim, captions, frame, sheet, export, undo/redo.');
} finally { f.cleanup(); }
