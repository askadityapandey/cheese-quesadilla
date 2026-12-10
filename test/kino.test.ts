import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { KinoRenderEngine } from '../src/media/kino-engine.ts';
import { KinoRpc, disposeKinoEngines } from '../src/media/kino-rpc.ts';
import { kinoTimeline } from '../src/media/kino-timeline.ts';
import { fixture } from './fixtures.ts';
import { createClip, createProject } from '../src/schema.ts';
import { Session } from '../src/session.ts';
import { Playback } from '../src/media/playback.ts';
import { createHistory } from '../src/state.ts';
import { execute } from '../src/media/process.ts';

test('Kino adapter preserves project data, cover anchors, fades, mute and rounded edit boundaries', () => {
  const p = createProject(); p.assets.push({ id: 'a', path: 'input.mp4', kind: 'video', durationMs: 4000, hasAudio: true });
  const c = createClip('c', p.assets[0]); c.sourceOutMs = 1000; c.speed = 3; c.zoom = { scale: 1.2, targetScale: 2, x: .1, y: .8 }; c.transitionIn = { type: 'fade', durationMs: 500 }; c.fadeOutMs = 100; p.clips.push(c);
  p.captions.push({ id: 'cap', startMs: 0, endMs: 1000, text: 'Accent', style: 'accent-highlight', position: 'top' }); const before = JSON.stringify(p);
  const t = kinoTimeline(p, 'C:/projects/p.json'); assert.equal(t.clips[0].durationMs, 333); assert.equal(t.clips[0].viewport?.anchorX, .1); assert.equal(t.clips[0].transform?.scale.to, 2); assert.equal(t.clips[0].fadeOutMs, 100); assert.equal(t.clips[0].transitionIn?.type, 'crossfade'); assert.equal(t.audio.normalizeMix, false); assert.equal(JSON.stringify(p), before);
  p.tracks.find(t => t.id === 'V1')!.muted = true; p.tracks.find(t => t.id === 'T1')!.muted = true;
  const muted = kinoTimeline(p, 'p.json'); assert.equal(muted.clips.length, 0); assert.equal(muted.assets.length, 0); assert.ok(!muted.captions.some(c => c.id === 'cap')); assert.equal(muted.captions[0].endMs, 1000);
});

test('playback requests a complete Kino composition without the old per-clip compositor', async () => {
  const s = new Session('kino-routing.splice.json'); s.history = createHistory(createProject());
  let requested = 0, received = 0;
  s.engine.renderProjectFrame = async (_p, _at, w, h) => { requested++; return new Uint8Array(w * h * 4).fill(123); };
  s.engine.extractFrameRgba = async () => { throw new Error('Per-clip decode must not run'); };
  const playback = new Playback(s, pixels => { received++; assert.equal(pixels[0], 123); }, () => {}, 3);
  await playback.requestFrame(); playback.dispose(); assert.equal(requested, 1); assert.equal(received, 1); await s.engine.dispose?.();
});

test('real Kino renders preview, caption/overlay pixels, vision and matching MP4 exports', { timeout: 180000 }, async () => {
  const f = await fixture(), engine = new KinoRenderEngine(join(f.dir, 'project.json'), join(f.dir, "cache [gpu], user's"));
  try {
    const info = await engine.preview.call('engine.info', {}); assert.equal(info.name, 'KINO'); assert.equal(info.version, '0.2.0-splice.1'); assert.ok(info.backend);
    const p = f.project; p.captions = []; const base = await engine.renderProjectFrame(p, 500, 320, 180); assert.equal(base.length, 320 * 180 * 4);
    const cap = { id: 'cap', startMs: 0, endMs: 1000, text: 'KINO IN SPLICE', style: 'bold-box' as const, position: 'bottom' as const }; p.captions.push(cap);
    const captioned = await engine.renderProjectFrame(p, 500, 320, 180); assert.ok(captioned.some((n, i) => i % 4 !== 3 && n !== base[i]));
    const out = join(f.dir, 'kino.mp4'), progress: number[] = []; await engine.exportTimeline(p, out, { preset: 'software', onProgress: p => progress.push(p.percent) });
    const meta = await engine.probe(out); assert.equal(meta.width, 320); assert.equal(meta.height, 180); assert.ok(Math.abs(meta.durationMs - 4000) < 100); assert.equal(progress.at(-1), 100);
    const exported = await engine.extractFrameRgba(out, 500, 320, 180); let error = 0; for (let i = 0; i < exported.length; i++) if (i % 4 !== 3) error += Math.abs(exported[i] - captioned[i]); assert.ok(error / (320 * 180 * 3) < 12, 'Preview and encoded export must share geometry and captions');
    await engine.exportTimeline(p, join(f.dir, 'cached.mp4'), { preset: 'software' }); assert.equal(engine.lastExport?.chunksRendered, 0); assert.equal(engine.lastExport?.chunksCached, 2);
    cap.text = 'EDITED CAPTION'; await engine.exportTimeline(p, join(f.dir, 'edited.mp4'), { preset: 'software' }); assert.equal(engine.lastExport?.chunksRendered, 1); assert.equal(engine.lastExport?.chunksCached, 1);
    await assert.rejects(engine.exportTimeline(p, out), /exists/); await assert.rejects(engine.exportTimeline(p, f.path, { overwrite: true }), /source asset/);
    const sheet = join(f.dir, 'sheet.png'), frame = join(f.dir, 'frame.png'); await engine.grabFrame(p, frame, 500); await engine.extractContactSheet(p, sheet, 0, 3000, 2, 4); assert.equal(readFileSync(frame).subarray(1, 4).toString(), 'PNG'); assert.equal((await engine.probe(sheet)).width, 640);
    p.tracks.find(t => t.id === 'T1')!.muted = true; p.clips[0].fadeOutMs = 1000;
    const end = await engine.renderProjectFrame(p, 3990, 320, 180); const peak = end.reduce((max, n, i) => i % 4 === 3 ? max : Math.max(max, n), 0); assert.ok(peak < 10, 'Outgoing fade applies in Kino');
    p.tracks.find(t => t.id === 'V1')!.muted = true;
    const black = await engine.renderProjectFrame(p, 500, 320, 180); assert.ok(black.every((n, i) => n === (i % 4 === 3 ? 255 : 0)), 'Muted video and captions must be invisible');
    p.tracks.find(t => t.id === 'V1')!.muted = false; p.clips[0].fadeOutMs = 0;
    const overlay = createClip('overlay', p.assets[0], 'V2'); overlay.volume = 0; overlay.overlay = { x: .1, y: .15, scale: .4 }; overlay.zoom = { scale: 2, targetScale: 2, x: 1, y: 0 }; p.clips.push(overlay);
    const layered = await engine.renderProjectFrame(p, 500, 320, 180); const outside = (150 * 320 + 250) * 4; assert.deepEqual(layered.subarray(outside, outside + 4), base.subarray(outside, outside + 4)); assert.notDeepEqual(layered, base);
    let completed = false; const concurrent = engine.exportTimeline(p, join(f.dir, 'concurrent.mp4'), { preset: 'software' }).then(() => { completed = true; });
    await new Promise(r => setTimeout(r, 25)); await engine.renderProjectFrame(p, 500, 320, 180); assert.equal(completed, false, 'Export must not block the separate preview worker'); await concurrent; assert.notEqual(engine.preview.child!.pid, engine.software.child!.pid);
    await engine.exportTimeline(p, join(f.dir, 'portrait.mp4'), { aspect: '9:16', preset: 'software' }); const portrait = await engine.probe(join(f.dir, 'portrait.mp4')); assert.equal(portrait.width, 180); assert.equal(portrait.height, 320);
    const image = join(f.dir, 'cover.png'); await execute('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=320x180,drawbox=x=160:y=0:w=160:h=180:color=blue:t=fill', '-frames:v', '1', '-y', image]);
    const cover = createProject('Cover crop'); cover.settings = { ...cover.settings, width: 180, height: 320, aspect: '9:16' }; cover.assets.push({ id: 'image', path: image, kind: 'image', durationMs: 1000, hasAudio: false }); cover.clips.push(createClip('cover', cover.assets[0])); cover.clips[0].zoom = { scale: 2, targetScale: 2, x: 0, y: .5 };
    const red = await engine.renderProjectFrame(cover, 100, 180, 320); cover.clips[0].zoom.x = 1; const blue = await engine.renderProjectFrame(cover, 100, 180, 320); const center = (160 * 180 + 90) * 4; assert.ok(red[center] > 200 && red[center + 2] < 40, 'Left anchored cover zoom'); assert.ok(blue[center + 2] > 200 && blue[center] < 40, 'Right anchored cover zoom');
    // Protocol errors must leave the same GPU process usable.
    const pid = engine.preview.child!.pid; await assert.rejects(engine.preview.call('not.a.method', {}), /Method not found/); assert.equal((await engine.preview.call('engine.info', {})).name, 'KINO'); assert.equal(engine.preview.child!.pid, pid);
  } finally { await engine.dispose(); await disposeKinoEngines(); f.cleanup(); }
});

test('Kino audio export preserves pitch at 2x speed and accepts per-clip normalization', { timeout: 120000 }, async () => {
  const f = await fixture(), e = new KinoRenderEngine(join(f.dir, 'p.json'), join(f.dir, 'cache'));
  try {
    const c = f.project.clips[0]; c.sourceOutMs = 1000; c.speed = 2; c.normalizeLufs = true; f.project.captions = [];
    const paths = await e.prepareAudio(f.project); assert.ok(existsSync(paths.get(c.id)!));
    const pcm = (await execute('ffmpeg', ['-v', 'error', '-i', paths.get(c.id)!, '-f', 'f32le', '-ac', '1', '-ar', '48000', '-'])).stdout;
    let crossings = 0; for (let i = 4; i < pcm.length; i += 4) if (pcm.readFloatLE(i - 4) < 0 && pcm.readFloatLE(i) >= 0) crossings++;
    const hz = crossings / (pcm.length / 4 / 48000); assert.ok(hz > 410 && hz < 470, `Expected ~440Hz pitch, got ${hz}`);
    await e.exportTimeline(f.project, join(f.dir, 'speed.mp4'), { preset: 'software' }); assert.ok(Math.abs((await e.probe(join(f.dir, 'speed.mp4'))).durationMs - 500) < 100);
    f.project.settings.fps = 29.97; await e.exportTimeline(f.project, join(f.dir, 'fractional.mp4'), { preset: 'software' }); assert.ok(Math.abs((await e.probe(join(f.dir, 'fractional.mp4'))).fps - 29.97) < .001);
  } finally { await e.dispose(); f.cleanup(); }
});
