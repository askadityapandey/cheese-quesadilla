import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Playback } from '../src/media/playback.ts';
import { Session } from '../src/session.ts';
import { createProject, createClip } from '../src/schema.ts';
import { createHistory } from '../src/state.ts';
import { FfmpegRenderEngine } from '../src/media/engine.ts';
test('visual-only playback uses elapsed time, pauses, seeks, and releases frame streams', async () => {
  const s = new Session('playback-test.splice.json', new FfmpegRenderEngine('playback-test.splice.json')), p = createProject(); p.settings.aspect = '9:16'; p.assets.push({ id: 'a', path: 'fake.mp4', kind: 'video', durationMs: 4000, hasAudio: false }); p.clips.push(createClip('clip_1', p.assets[0])); s.history = createHistory(p);
  let stopped = 0, frames = 0; s.engine.streamFrames = (_path, _from, _end, _speed, width, height, cb) => { cb(new Uint8Array(width * height * 4)); return () => { stopped++; }; }; s.engine.extractFrameRgba = async (_path, _ms, width, height) => new Uint8Array(width * height * 4);
  const playback = new Playback(s, (pixels, width, height) => { assert.equal(width, 90); assert.equal(height, 160); assert.equal(pixels.length, width * height * 4); frames++; }, () => {});
  try {
    playback.play(); await new Promise(done => setTimeout(done, 180)); assert.ok(s.playheadMs >= 50); playback.pause(); const paused = s.playheadMs; await new Promise(done => setTimeout(done, 70)); assert.equal(s.playheadMs, paused); assert.ok(stopped > 0); assert.ok(frames > 0);
    playback.seek(500); await playback.requestFrame(); assert.equal(s.playheadMs, 500);
  } finally { playback.dispose(); }
});
