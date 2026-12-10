import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp, createImage } from 'tui';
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
test('mouse toolbar and transport support split, remove, undo and playback', t => {
  const { app, s, studio } = setup(); t.after(() => studio.playback.dispose());
  const click = (label: string) => { const point = app.find(label); assert.ok(point, `Missing clickable ${label}`); app.click(point.x + 1, point.y); };
  click('Split'); assert.equal(s.project.clips.length, 1, 'Split disabled at the clip start');
  click('Next'); assert.equal(s.playheadMs, 33); click('Back'); assert.equal(s.playheadMs, 0);
  const rect = studio.timelineView.rect!; app.click(rect.x + 16, rect.y + 1); click('Split'); assert.equal(s.project.clips.length, 2);
  click('Remove'); assert.equal(s.project.clips.length, 1); click('Undo'); assert.equal(s.project.clips.length, 2);
  click('Play'); assert.equal(studio.playback.playing, true); click('Pause'); assert.equal(studio.playback.playing, false);
});
test('mouse import uses the file chooser without requiring a typed path', async () => {
  const { app, studio, s } = setup(); let imported = ''; let picks = 0;
  studio.pickFile = async () => { picks++; return 'C:/Videos/my video.mp4'; }; s.import = async path => { imported = path; }; studio.warmAssets = async () => {};
  const point = app.find('Import')!; app.click(point.x + 1, point.y); assert.equal(studio.modal, 'import');
  const browse = app.find('Browse files')!; app.click(browse.x + 1, browse.y); await new Promise(done => setImmediate(done)); app.settle();
  assert.equal(picks, 1); assert.equal(imported, 'C:/Videos/my video.mp4'); assert.equal(studio.modal, '');
});
test('caption, export, help and quit dialogs are usable through buttons', async () => {
  const { app, studio, s } = setup();
  const click = (label: string) => { const point = app.find(label); assert.ok(point, `Missing ${label}`); app.click(point.x + 1, point.y); };
  click('Caption'); app.focus('caption-editor'); app.type('Mouse-friendly captions'); click('Save caption'); assert.equal(s.project.captions[0].text, 'Mouse-friendly captions');
  click('Help'); click('Close help'); assert.equal(studio.modal, '');
  let savedPath = ''; studio.pickFile = async () => 'C:/Videos/new-mouse-export-9876.mp4'; s.engine.exportTimeline = async (_p, path) => { savedPath = path; return path; };
  click('Export'); click('Choose output file'); await new Promise(done => setImmediate(done)); app.settle(); click('Export video'); await new Promise(done => setImmediate(done)); assert.ok(savedPath.endsWith('new-mouse-export-9876.mp4')); click('Cancel');
  let saved = 0, quit = 0; s.dirty = true; s.save = () => { saved++; }; studio.quit = () => { quit++; }; studio.runAction('quit'); app.settle(); click('Cancel'); assert.equal(quit, 0); studio.runAction('quit'); app.settle(); click('Save and quit'); assert.equal(saved, 1); assert.equal(quit, 1);
});
test('clip move and edge trimming commit once on mouse release', () => {
  const { app, studio, s } = setup(), rect = studio.timelineView.rect!, x0 = rect.x + 6, y = rect.y + 5;
  const mouse = (code: number, x: number, action: string) => app.input(`\x1b[<${code};${x + 1};${y + 1}${action}`);
  const past = s.history.past.length;
  mouse(0, x0 + 10, 'M'); mouse(32, x0 + 15, 'M'); assert.equal(s.project.clips[0].timelineStartMs, 0); assert.equal(s.history.past.length, past);
  mouse(0, x0 + 15, 'm'); assert.equal(s.project.clips[0].timelineStartMs, 500); assert.equal(s.history.past.length, past + 1); app.press('u');
  mouse(0, x0 + 39, 'M'); mouse(32, x0 + 34, 'M'); mouse(0, x0 + 34, 'm'); assert.equal(s.project.clips[0].sourceOutMs, 3500); app.press('u');
  mouse(0, x0, 'M'); mouse(32, x0 + 5, 'M'); mouse(0, x0 + 5, 'm'); assert.equal(s.project.clips[0].sourceInMs, 500); assert.equal(s.project.clips[0].timelineStartMs, 500);
});
test('track mute and lock toggles respond to mouse clicks', () => {
  const { app, studio, s } = setup(), rect = studio.timelineView.rect!;
  app.click(rect.x + 1, rect.y + 6); assert.equal(s.project.tracks.find(t => t.id === 'V1')!.muted, true);
  app.click(rect.x + 3, rect.y + 6); assert.equal(s.project.tracks.find(t => t.id === 'V1')!.locked, true);
});
test('empty project keeps its import guidance even after a blank preview frame', () => {
  const { app, studio, s } = setup(); s.history = createHistory(createProject()); studio.image = createImage(new Uint8Array(160 * 90 * 4), 160, 90); app.frame.redraw(); app.settle();
  const point = app.find('Choose your first video'); assert.ok(point); app.click(point.x + 1, point.y); assert.equal(studio.modal, 'import');
});
