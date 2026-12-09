import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from 'tui';
import { Session } from '../src/session.ts';
import { Studio } from '../src/ui/app.ts';
import { createClip, createProject } from '../src/schema.ts';
import { createHistory, dispatch } from '../src/state.ts';
function setup() {
  const s = new Session('test-nonexistent.splice.json'), p = createProject('UI fixture'); p.assets.push({ id: 'a', path: 'missing.mp4', kind: 'video', durationMs: 4000, hasAudio: false }); p.clips.push(createClip('clip_1', p.assets[0])); s.history = createHistory(p);
  s.selectedClipId = 'clip_1'; const studio = new Studio(s); studio.playback.requestFrame = async () => {};
  const app = createTestApp({ ...studio.options(), columns: 120, rows: 40 }); app.focus('timeline'); return { s, studio, app };
}
test('loaded studio renders four lanes and resizes gracefully to 100x30', () => {
  const { app } = setup(); assert.ok(app.screen().join('\n').includes('SPLICE')); assert.ok(app.find('V2')); assert.ok(app.find('T1')); app.resize(100, 30); assert.ok(app.find('TIMELINE')); assert.ok(app.find('T1'));
});
test('frame steps, split, ripple and undo route through the focused timeline', () => {
  const { app, s } = setup(); app.press('l'); assert.equal(s.playheadMs, 33); app.press('h'); assert.equal(s.playheadMs, 0); app.press('shift+right'); assert.equal(s.playheadMs, 1000); app.press('s'); assert.equal(s.project.clips.length, 2); app.press('x'); assert.equal(s.project.clips.length, 1); assert.equal(s.project.clips[0].timelineStartMs, 0); app.press('u'); assert.equal(s.project.clips.length, 2);
});
test('help, jump-cut and export dialogs trap focus and prevent timeline edits', () => {
  const { app, s, studio } = setup(); s.seek(1000);
  for (const key of ['?', 'a', 'e']) { app.press(key); assert.ok(studio.modal); assert.equal(app.focus('timeline'), false); app.press('s'); assert.equal(s.project.clips.length, 1); app.press('escape'); assert.equal(studio.modal, ''); app.focus('timeline'); }
});
test('caption editor saves actual text and closes on Enter', () => {
  const { app, s, studio } = setup(); s.seek(500); app.press('c'); app.type('Hello SPLICE'); app.press('enter'); assert.equal(studio.modal, ''); assert.equal(s.project.captions[0].text, 'Hello SPLICE'); assert.equal(s.project.captions[0].startMs, 500);
});
test('timeline mouse seeks and wheel zooms', () => {
  const { app, s, studio } = setup(); const rect = studio.timelineView.rect!; app.click(rect.x + 16, rect.y + 1); assert.equal(s.playheadMs, 1000); const zoom = studio.timelineView.zoom; app.wheel(rect.x + 20, rect.y + 3, 'up'); assert.ok(studio.timelineView.zoom < zoom);
});
test('agent markers accept or reject as a batch while preserving independent human edits', () => {
  const { app, s } = setup(); s.edit({ type: 'SPLIT_AT_PLAYHEAD', timeMs: 2000, origin: 'agent' }); s.edit({ type: 'UPDATE_CLIP_PROPS', clipId: 'clip_1', props: { volume: .5 }, origin: 'agent' });
  s.edit({ type: 'ADD_CAPTION', caption: { id: 'human', startMs: 0, endMs: 1000, text: 'Keep me', style: 'minimal', position: 'top' }, origin: 'human' });
  app.settle(); assert.ok(app.find('[AI]')); app.press('shift+u'); assert.equal(s.project.clips.length, 1); assert.equal(s.project.clips[0].volume, 1); assert.equal(s.project.captions[0].text, 'Keep me'); assert.deepEqual(s.history.lastAgentBatch, []);
  s.edit({ type: 'SPLIT_AT_PLAYHEAD', timeMs: 2000, origin: 'agent' }); app.settle(); app.press('y'); assert.equal(s.project.clips.length, 2); assert.deepEqual(s.history.lastAgentBatch, []);
});
test('agent cannot review its own batch', () => {
  let s = setup().s.history; s = dispatch(s, { type: 'SPLIT_AT_PLAYHEAD', timeMs: 2000, origin: 'agent' }); assert.throws(() => dispatch(s, { type: 'ACCEPT_AGENT_BATCH', origin: 'agent' }), /human/);
});
test('repeated frame stepping stays aligned to the FPS grid', () => {
  const { app, s } = setup(); for (let i = 0; i < 30; i++) app.press('l'); assert.equal(s.playheadMs, 1000); for (let i = 0; i < 30; i++) app.press('h'); assert.equal(s.playheadMs, 0);
});
