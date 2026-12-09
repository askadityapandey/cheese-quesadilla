import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execute } from '../src/media/process.ts';
import { fixture } from './fixtures.ts';
test('CLI edits compose with deterministic JSON, persistent undo, dry-run and vision', { timeout: 120000 }, async () => {
  const f = await fixture(), path = join(f.dir, 'project.splice.json'); delete f.project.clips[0].fadeOutMs; writeFileSync(path, JSON.stringify(f.project));
  const cli = async (...args: string[]) => JSON.parse((await execute(process.env.SPLICE_BIN || process.execPath, [...(process.env.SPLICE_BIN ? [] : [resolve('src/index.ts')]), ...args, '--json'])).stdout.toString());
  try {
    const before = await cli('inspect', path), again = await cli('inspect', path); assert.deepEqual(before, again); assert.equal(before.durationMs, 4000);
    let r = await cli('split', path, '--at', '2000'); assert.equal(r.timeline.clips.length, 2);
    r = await cli('undo', path); assert.equal(r.timeline.clips.length, 1); r = await cli('redo', path); assert.equal(r.timeline.clips.length, 2);
    const content = readFileSync(path, 'utf8'); r = await cli('jumpcut', path, '--dry-run'); assert.ok(r.spans.length > 0); assert.equal(readFileSync(path, 'utf8'), content);
    r = await cli('caption', 'add', path, '--start', '100', '--end', '900', '--text', 'CLI caption'); assert.equal(r.timeline.captions.length, 2);
    assert.ok(r.timeline.lastAgentBatch.length > 0);
    r = await cli('caption', 'update', path, '--id', r.timeline.captions[1].id, '--start', '100', '--end', '900', '--text', 'Updated CLI caption'); assert.equal(r.timeline.captions[1].text, 'Updated CLI caption');
    r = await cli('trim', path, '--clip', 'clip_2', '--out', '3500'); assert.equal(r.timeline.clips[1].sourceOutMs, 3500);
    await cli('frame', path, '--at', '500', '-o', join(f.dir, 'cli-frame.png'));
    await cli('export', path, '-o', join(f.dir, 'cli-export.mp4')); assert.ok(readFileSync(join(f.dir, 'cli-export.mp4')).length > 1000);
    assert.equal((await cli(path, '--export', join(f.dir, 'alias-export.mp4'))).ok, true);
  } finally { f.cleanup(); }
});
