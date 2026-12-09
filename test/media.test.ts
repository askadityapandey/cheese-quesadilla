import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { FfmpegRenderEngine, projectCacheDir } from '../src/media/engine.ts';
import { compileTimeline, escapeFilterPath } from '../src/media/renderer.ts';
import { fixture } from './fixtures.ts';
test('real FFmpeg pipeline: probe, proxy, RGBA, peaks, silences, captions, export and vision', { timeout: 120000 }, async () => {
  const f = await fixture(), engine = new FfmpegRenderEngine(join(f.dir, 'project.splice.json'), join(f.dir, 'cache'));
  try {
    const info = await engine.probe(f.path); assert.equal(info.width, 320); assert.equal(info.height, 180); assert.equal(info.fps, 24); assert.ok(Math.abs(info.durationMs - 4000) < 100); assert.equal(info.hasAudio, true);
    const progress: number[] = [], proxy = await engine.buildProxy(f.path, 4000, p => progress.push(p)); assert.ok(existsSync(proxy)); assert.equal(progress.at(-1), 1);
    const rgba = await engine.extractFrameRgba(proxy, 500, 160, 90); assert.equal(rgba.length, 160 * 90 * 4); assert.equal(await engine.extractFrameRgba(proxy, 500, 160, 90), rgba);
    const peaks = await engine.extractWaveform(f.path, 40); assert.equal(peaks.length, 40); assert.ok(peaks.every(x => x >= 0 && x <= 1)); assert.ok(peaks[5] > .1); assert.ok(peaks[15] < .02);
    const spans = await engine.detectSilences(f.path, 4000, -32, 350); assert.ok(spans.some(s => Math.abs(s.startMs - 1000) < 100 && Math.abs(s.endMs - 2000) < 100));
    const out = join(f.dir, 'export.mp4'); await engine.exportTimeline(f.project, out, { preset: 'software' }); const rendered = await engine.probe(out); assert.equal(rendered.width, 320); assert.ok(Math.abs(rendered.durationMs - 4000) < 100);
    const original = await engine.extractFrameRgba(f.path, 500, 320, 180), captioned = await engine.extractFrameRgba(out, 500, 320, 180); let bottomDifference = 0; for (let i = 140 * 320 * 4; i < original.length; i++) bottomDifference += Math.abs(original[i] - captioned[i]); assert.ok(bottomDifference > 10000, 'Burned caption changes lower image pixels');
    const frame = join(f.dir, 'frame.png'); await engine.grabFrame(f.project, frame, 500); assert.equal(readFileSync(frame).subarray(1, 4).toString(), 'PNG');
    const sheet = join(f.dir, 'sheet.png'); await engine.extractContactSheet(f.project, sheet, 500, 3000, 2, 4); const sheetInfo = await engine.probe(sheet); assert.ok(sheetInfo.width > 960 && sheetInfo.height > 500);
    await assert.rejects(engine.exportTimeline(f.project, out), /exists/);
  } finally { f.cleanup(); }
});
test('cache defaults outside workspace and ASS paths escape Windows drive colon', () => {
  assert.ok(projectCacheDir('project.splice.json').startsWith(join(tmpdir(), 'splice-cache')));
  assert.equal(escapeFilterPath('C:\\Temp\\captions.ass'), 'C\\:/Temp/captions.ass');
});
test('render graph covers gaps, overlay, speed, fades, audio normalization, and muted tracks', async () => {
  const f = await fixture(), engine = new FfmpegRenderEngine(f.path, join(f.dir, 'cache'));
  try {
    f.project.clips[0].sourceOutMs = 2000; f.project.clips[0].timelineStartMs = 500; f.project.clips[0].speed = 2; f.project.clips[0].normalizeLufs = true;
    f.project.clips[0].zoom.targetScale = 1.5; f.project.clips[0].transitionIn = { type: 'fade', durationMs: 150 }; f.project.clips[0].fadeOutMs = 150;
    f.project.clips.push({ ...JSON.parse(JSON.stringify(f.project.clips[0])), id: 'overlay', trackId: 'V2', timelineStartMs: 1000, volume: 0 });
    const plan = compileTimeline(f.project, join(f.dir, 'cap.ass')); assert.ok(plan.args.join(' ').includes('loudnorm')); assert.ok(plan.args.join(' ').includes('zoompan'));
    await engine.exportTimeline(f.project, join(f.dir, 'effects.mp4'), { preset: 'software', aspect: '9:16' });
    const info = await engine.probe(join(f.dir, 'effects.mp4')); assert.equal(info.width, 180); assert.equal(info.height, 320);
  } finally { f.cleanup(); }
});
test('render artifacts support apostrophes, brackets and spaces in cache paths', async () => {
  const f = await fixture(), engine = new FfmpegRenderEngine(join(f.dir, 'p.json'), join(f.dir, "cache [work], user's"));
  try { await engine.exportTimeline(f.project, join(f.dir, 'quoted.mp4'), { preset: 'software' }); } finally { f.cleanup(); }
});
test('persistent RGBA stream produces complete frames and can be stopped', { timeout: 10000 }, async () => {
  const f = await fixture(), engine = new FfmpegRenderEngine(f.path); let stop = () => {};
  try {
    await new Promise<void>((done, fail) => { const timer = setTimeout(() => fail(new Error('No RGBA stream frames')), 7000); let count = 0; stop = engine.streamFrames(f.path, 0, 3000, 1, 80, 45, pixels => { assert.equal(pixels.length, 80 * 45 * 4); if (++count === 3) { clearTimeout(timer); done(); } }); });
  } finally { stop(); await new Promise(done => setTimeout(done, 100)); f.cleanup(); }
});
