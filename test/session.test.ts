import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Session } from '../src/session.ts';
import { fixture } from './fixtures.ts';
import { disposeKinoEngines } from '../src/media/kino-rpc.ts';
test('relative assets, pending agent batch, human edits and history survive save/reload', async () => {
  const f = await fixture(), path = join(f.dir, 'project.splice.json'); f.project.assets[0].path = 'synthetic.mp4'; writeFileSync(path, JSON.stringify(f.project));
  try {
    const s = new Session(path); assert.equal((s.snapshot() as { warnings: string[] }).warnings.length, 0);
    s.edit({ type: 'SPLIT_AT_PLAYHEAD', timeMs: 2000, origin: 'agent' }); s.edit({ type: 'UPDATE_TRACK', trackId: 'A1', muted: true, origin: 'human' }); s.save();
    const reloaded = new Session(path); assert.ok(reloaded.history.lastAgentBatch.includes('clip_2')); reloaded.edit({ type: 'REJECT_AGENT_BATCH', origin: 'human' }); assert.equal(reloaded.project.clips.length, 1); assert.equal(reloaded.project.tracks.find(t => t.id === 'A1')!.muted, true);
    await reloaded.engine.exportTimeline(reloaded.project, join(f.dir, 'relative.mp4'), { preset: 'software' });
    const savedDir = join(f.dir, 'other'); mkdirSync(savedDir); reloaded.save(join(savedDir, 'copy.splice.json')); assert.equal(reloaded.project.assets[0].path, '../synthetic.mp4');
    const copy = new Session(join(savedDir, 'copy.splice.json')); await copy.engine.grabFrame(copy.project, join(f.dir, 'rebased.png'), 500);
  } finally { await disposeKinoEngines(); f.cleanup(); }
});
