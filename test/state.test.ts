import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClip, createProject, duration, parseSrt, validateProject } from '../src/schema.ts';
import type { Asset, Caption } from '../src/schema.ts';
import { createHistory, dispatch } from '../src/state.ts';
import type { Command, History } from '../src/state.ts';
const asset: Asset = { id: 'a', path: './raw.mp4', kind: 'video', durationMs: 12000, hasAudio: true };
function loaded(): History { return dispatch(createHistory(createProject()), { type: 'IMPORT_ASSET', asset }); }
const run = (s: History, ...commands: Command[]) => commands.reduce(dispatch, s);
const caption: Caption = { id: 'cap', startMs: 100, endMs: 1000, text: 'Hello', style: 'bold-box', position: 'bottom' };
test('factory and validation reject malformed projects and references', () => {
  assert.equal(validateProject(createProject()).version, 1);
  for (const value of [null, {}, { ...createProject(), version: 2 }, { ...createProject(), assets: [asset, asset] }, { ...createProject(), clips: [createClip('x', asset)] }]) assert.throws(() => validateProject(value));
});
test('import is immutable and auto-appends only the first asset', () => {
  const initial = createHistory(createProject()), s = dispatch(initial, { type: 'IMPORT_ASSET', asset });
  assert.equal(initial.project.assets.length, 0); assert.equal(s.project.clips[0].trackId, 'V1');
  const next = dispatch(s, { type: 'IMPORT_ASSET', asset: { ...asset, id: 'b', kind: 'audio' } });
  assert.equal(next.project.clips.length, 1);
  assert.equal(dispatch(initial, { type: 'IMPORT_ASSET', asset: { ...asset, kind: 'audio' } }).project.clips[0].trackId, 'A1');
  assert.throws(() => dispatch(s, { type: 'IMPORT_ASSET', asset }));
});
test('add appends, clamps collisions, supports source ranges and rejects unknown assets', () => {
  let s = loaded(); s = dispatch(s, { type: 'ADD_CLIP', assetId: 'a', trackId: 'V1', timelineStartMs: 500, sourceOutMs: 2000 });
  assert.equal(s.project.clips[1].timelineStartMs, 12000); assert.equal(duration(s.project.clips[1]), 2000);
  assert.throws(() => dispatch(s, { type: 'ADD_CLIP', assetId: 'missing', trackId: 'V1' }));
});
test('split is source/speed aware and preserves selection-independent lanes', () => {
  let s = loaded(); s = run(s, { type: 'UPDATE_CLIP_PROPS', clipId: 'clip_1', props: { speed: 2 } }, { type: 'SPLIT_AT_PLAYHEAD', timeMs: 2000 });
  assert.deepEqual(s.project.clips.map(c => [c.sourceInMs, c.sourceOutMs, c.timelineStartMs]), [[0, 4000, 0], [4000, 12000, 2000]]);
  assert.equal(dispatch(s, { type: 'SPLIT_AT_PLAYHEAD', timeMs: 2000 }), s);
});
test('split selected clip or all unlocked clips and honors track filter', () => {
  let s = loaded(); s = dispatch(s, { type: 'ADD_CLIP', assetId: 'a', trackId: 'V2' });
  assert.equal(dispatch(s, { type: 'SPLIT_AT_PLAYHEAD', timeMs: 2000, clipId: 'clip_1' }).project.clips.length, 3);
  assert.equal(dispatch(s, { type: 'SPLIT_AT_PLAYHEAD', timeMs: 2000 }).project.clips.length, 4);
  assert.equal(dispatch(s, { type: 'SPLIT_AT_PLAYHEAD', timeMs: 2000, trackId: 'V2' }).project.clips.filter(c => c.trackId === 'V1').length, 1);
});
test('lift leaves a gap while ripple closes only its track', () => {
  const s = run(loaded(), { type: 'SPLIT_AT_PLAYHEAD', timeMs: 4000 }, { type: 'ADD_CLIP', assetId: 'a', trackId: 'A1', timelineStartMs: 5000 });
  assert.equal(dispatch(s, { type: 'DELETE_CLIP', clipId: 'clip_1' }).project.clips[0].timelineStartMs, 4000);
  const r = dispatch(s, { type: 'RIPPLE_DELETE', clipId: 'clip_1' });
  assert.deepEqual(r.project.clips.map(c => c.timelineStartMs), [0, 5000]);
});
test('linked ripple moves unlocked lanes and captions', () => {
  let s = run(loaded(), { type: 'SPLIT_AT_PLAYHEAD', timeMs: 4000 }, { type: 'ADD_CLIP', assetId: 'a', trackId: 'A1', timelineStartMs: 5000 }, { type: 'ADD_CAPTION', caption: { ...caption, startMs: 5000, endMs: 6000 } });
  s = dispatch(s, { type: 'RIPPLE_DELETE', clipId: 'clip_1', linkedTracks: true });
  assert.deepEqual(s.project.clips.map(c => c.timelineStartMs), [0, 1000]); assert.equal(s.project.captions[0].startMs, 1000);
});
test('trim to playhead, source time and delta remain undoable', () => {
  const s = run(loaded(), { type: 'TRIM_IN', clipId: 'clip_1', timeMs: 1000 }, { type: 'TRIM_OUT', clipId: 'clip_1', sourceMs: 8000 }, { type: 'TRIM_OUT', clipId: 'clip_1', deltaMs: -500 });
  assert.equal(s.project.clips[0].sourceInMs, 1000); assert.equal(s.project.clips[0].timelineStartMs, 1000); assert.equal(s.project.clips[0].sourceOutMs, 7500);
  assert.equal(dispatch(s, { type: 'UNDO' }).project.clips[0].sourceOutMs, 8000);
});
test('move clamps overlap, snaps, and validates destination kind', () => {
  let s = run(loaded(), { type: 'SPLIT_AT_PLAYHEAD', timeMs: 4000 }, { type: 'MOVE_CLIP', clipId: 'clip_2', timeMs: 1000 });
  assert.equal(s.project.clips[1].timelineStartMs, 4000);
  s = dispatch(s, { type: 'MOVE_CLIP', clipId: 'clip_2', timeMs: 12000, trackId: 'V2' }); assert.equal(s.project.clips[1].trackId, 'V2');
  s = dispatch(s, { type: 'MOVE_CLIP', clipId: 'clip_2', timeMs: 15, snapMs: 20 }); assert.equal(s.project.clips[1].timelineStartMs, 0);
  assert.throws(() => dispatch(s, { type: 'MOVE_CLIP', clipId: 'clip_2', timeMs: 0, trackId: 'T1' }));
});
test('clip effects are validated atomically', () => {
  const s = loaded();
  for (const props of [{ speed: 0 }, { speed: 5 }, { volume: 3 }, { zoom: { scale: 0, targetScale: 1, x: .5, y: .5 } }]) assert.throws(() => dispatch(s, { type: 'UPDATE_CLIP_PROPS', clipId: 'clip_1', props }));
  const r = dispatch(s, { type: 'UPDATE_CLIP_PROPS', clipId: 'clip_1', props: { speed: .25, volume: 2, normalizeLufs: true, fadeOutMs: 500, transitionIn: { type: 'fade', durationMs: 200 } } });
  assert.equal(duration(r.project.clips[0]), 48000); assert.equal(s.project.clips[0].volume, 1);
});
test('speed/trim changes may not overlap a neighbor', () => {
  const s = dispatch(loaded(), { type: 'SPLIT_AT_PLAYHEAD', timeMs: 4000 });
  assert.throws(() => dispatch(s, { type: 'UPDATE_CLIP_PROPS', clipId: 'clip_1', props: { speed: .5 } }), /overlap/);
  assert.throws(() => dispatch(s, { type: 'TRIM_OUT', clipId: 'clip_1', sourceMs: 6000 }), /overlap/);
});
test('silence cuts merge overlaps, clamp source bounds, and ripple downstream in one undo', () => {
  const s = run(loaded(), { type: 'SPLIT_AT_PLAYHEAD', timeMs: 8000 }, { type: 'APPLY_SILENCE_CUTS', clipId: 'clip_1', spans: [{ startMs: 1000, endMs: 2000 }, { startMs: 1500, endMs: 3000 }, { startMs: 6000, endMs: 7000 }] });
  assert.deepEqual(s.project.clips.map(c => [c.sourceInMs, c.sourceOutMs, c.timelineStartMs]).sort((a, b) => a[2] - b[2]), [[0, 1000, 0], [3000, 6000, 1000], [7000, 8000, 4000], [8000, 12000, 5000]]);
  assert.equal(dispatch(s, { type: 'UNDO' }).project.clips.length, 2);
});
test('silence cuts account for speed and can remove an entire clip', () => {
  const s = dispatch(loaded(), { type: 'UPDATE_CLIP_PROPS', clipId: 'clip_1', props: { speed: 2 } });
  const r = dispatch(s, { type: 'APPLY_SILENCE_CUTS', clipId: 'clip_1', spans: [{ startMs: 2000, endMs: 4000 }] });
  assert.equal(r.project.clips.reduce((n, c) => n + duration(c), 0), 5000);
  assert.equal(dispatch(s, { type: 'APPLY_SILENCE_CUTS', clipId: 'clip_1', spans: [{ startMs: 0, endMs: 20000 }] }).project.clips.length, 0);
});
test('empty or out-of-range silence detection is a no-op', () => {
  const s = loaded();
  assert.equal(dispatch(s, { type: 'APPLY_SILENCE_CUTS', clipId: 'clip_1', spans: [] }), s);
  assert.equal(dispatch(s, { type: 'APPLY_SILENCE_CUTS', clipId: 'clip_1', spans: [{ startMs: 13000, endMs: 14000 }] }), s);
  assert.throws(() => dispatch(s, { type: 'APPLY_SILENCE_CUTS', clipId: 'clip_1', spans: [{ startMs: 2000, endMs: 1000 }] }));
});
test('serialized project round-trips and timestamps must be integer milliseconds', () => {
  const s = loaded(); assert.deepEqual(validateProject(JSON.parse(JSON.stringify(s.project))), s.project);
  for (const key of ['sourceInMs', 'sourceOutMs', 'timelineStartMs']) {
    const p = JSON.parse(JSON.stringify(s.project)); p.clips[0][key] = .5;
    assert.throws(() => validateProject(p));
  }
});
test('a new imported asset cannot append onto a locked lane', () => {
  const p = createProject(); p.tracks.find(t => t.id === 'V1')!.locked = true;
  const s = dispatch(createHistory(p), { type: 'IMPORT_ASSET', asset });
  assert.equal(s.project.assets.length, 1); assert.equal(s.project.clips.length, 0);
});
test('locked lanes reject edits without adding history', () => {
  const p = loaded().project; p.tracks.find(t => t.id === 'V1')!.locked = true; p.tracks.find(t => t.id === 'T1')!.locked = true;
  const s = createHistory(p);
  for (const cmd of [{ type: 'DELETE_CLIP', clipId: 'clip_1' }, { type: 'SPLIT_AT_PLAYHEAD', timeMs: 1000 }, { type: 'ADD_CAPTION', caption }] as Command[]) assert.equal(dispatch(s, cmd), s);
});
test('caption CRUD and SRT import allocate stable unique IDs', () => {
  const text = '\uFEFF1\r\n00:00:00,200 --> 00:00:01,800\r\nOne\r\nTwo\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,000\r\nThree';
  assert.deepEqual(parseSrt(text).map(c => [c.startMs, c.endMs, c.text]), [[200, 1800, 'One\nTwo'], [2000, 3000, 'Three']]);
  let s = run(loaded(), { type: 'ADD_CAPTION', caption }, { type: 'UPDATE_CAPTION', id: 'cap', props: { text: 'Edited' } }, { type: 'IMPORT_SRT', text }, { type: 'IMPORT_SRT', text });
  assert.equal(s.project.captions.length, 5); assert.equal(new Set(s.project.captions.map(c => c.id)).size, 5);
  s = dispatch(s, { type: 'DELETE_CAPTION', id: 'cap' }); assert.equal(s.project.captions.length, 4);
  assert.throws(() => parseSrt('1\n00:99:00,000 --> 00:00:01,000\nBad'));
  assert.throws(() => parseSrt('1\n00:00:02,000 --> 00:00:01,000\nBad'));
});
test('undo/redo retain at least 100 steps, clear branches, and preserve snapshots', () => {
  let s = loaded(); const first = s.project;
  for (let i = 1; i <= 120; i++) s = dispatch(s, { type: 'MOVE_CLIP', clipId: 'clip_1', timeMs: i * 100 });
  for (let i = 0; i < 120; i++) s = dispatch(s, { type: 'UNDO' });
  assert.deepEqual(s.project, first);
  s = dispatch(s, { type: 'REDO' }); assert.equal(s.project.clips[0].timelineStartMs, 100);
  s = dispatch(s, { type: 'MOVE_CLIP', clipId: 'clip_1', timeMs: 250 }); assert.equal(s.future.length, 0);
  assert.equal(dispatch(s, { type: 'REDO' }), s);
});
