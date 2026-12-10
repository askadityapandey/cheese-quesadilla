import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from 'tui';
import { Session } from '../src/session.ts';
import { Studio } from '../src/ui/app.ts';
import { AgentController } from '../src/agent.ts';
import { createProject, createClip } from '../src/schema.ts';
import { createHistory } from '../src/state.ts';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
function setup() {
  const s = new Session('agent-test.splice.json'), p = createProject('Agent fixture'); p.assets.push({ id: 'a', path: 'missing.mp4', kind: 'video', durationMs: 4000, hasAudio: false }); p.clips.push(createClip('clip_1', p.assets[0])); s.history = createHistory(p); s.selectedClipId = 'clip_1';
  const studio = new Studio(s); studio.playback.requestFrame = async () => {}; const controller = new AgentController(studio), app = createTestApp({ ...studio.options(), columns: 120, rows: 40 }), agent = controller.connect(app);
  const act = (action: string, args: object = {}) => agent.act({ steps: [{ ref: 'session', action, args: [JSON.stringify(args)] }] }); return { s, studio, controller, app, agent, act };
}
test('tui/agent snapshot exposes timeline, and acts split/trim/caption with live AI markers', () => {
  const { s, act, agent, app } = setup(); const component = agent.snapshot().components.find(c => c.ref === 'session')!;
  assert.equal(JSON.parse(component.state.timeline as string).name, 'Agent fixture'); assert.ok(component.actions.includes('grab_frame'));
  assert.equal(act('split_at', { timeMs: 2000 }).ok, true); assert.equal(s.project.clips.length, 2);
  assert.equal(act('trim_clip', { clipId: 'clip_2', sourceOutMs: 3500 }).ok, true); assert.equal(s.project.clips[1].sourceOutMs, 3500);
  assert.equal(act('upsert_caption', { startMs: 100, endMs: 1000, text: 'Agent caption' }).ok, true); assert.equal(s.project.captions[0].text, 'Agent caption'); assert.ok(app.find('[AI]'));
  assert.equal(act('set_clip_effects', { clipId: 'clip_1', speed: 9 }).ok, false); assert.equal(s.project.clips[0].speed, 1);
});
test('export blocked through allow; agent cannot approve itself; human y executes once', async () => {
  const { s, studio, controller, app, agent, act } = setup(); let exports = 0;
  s.engine.exportTimeline = async () => { exports++; return 'approved.mp4'; };
  assert.equal(act('export_video', { outputPath: 'approved.mp4' }).ok, false); assert.equal(studio.modal, 'approval'); assert.equal(exports, 0);
  assert.equal(agent.act({ steps: [{ ref: '', action: 'press', args: ['y'] }] }).ok, false); assert.equal(exports, 0);
  assert.equal(agent.act({ steps: [{ ref: 'modal', action: 'press', args: ['y'] }] }).ok, false); assert.equal(exports, 0);
  assert.equal(agent.act({ steps: [{ ref: 'approve-request', action: 'press', args: [] }] }).ok, false); assert.equal(exports, 0);
  app.press('y'); await controller.idle(); assert.equal(exports, 1); assert.equal(controller.jobs[0].status, 'complete'); assert.equal(studio.modal, '');
});
test('denied export and arbitrary UI key actions cannot change disk or accept a batch', () => {
  const { studio, app, act, agent } = setup(); act('export_video', { outputPath: 'denied.mp4' }); app.press('n'); assert.equal(studio.pending, null);
  assert.equal(agent.act({ steps: [{ ref: 'timeline', action: 'press', args: ['ctrl+s'] }] }).ok, false);
});
test('vision actions dispatch through RenderEngine and report completion', async () => {
  const { s, controller, act } = setup(); const called: string[] = [];
  s.engine.grabFrame = async (_p, output, ms) => { called.push(`frame:${ms}`); return output; };
  s.engine.extractContactSheet = async (_p, output, from, to) => { called.push(`sheet:${from}:${to}`); return output; };
  assert.equal(act('grab_frame', { timeMs: 500, outputPath: 'frame.png' }).ok, true);
  assert.equal(act('render_contact_sheet', { fromMs: 0, toMs: 3000, outputPath: 'sheet.png' }).ok, true);
  await controller.idle(); assert.deepEqual(called, ['frame:500', 'sheet:0:3000']); assert.ok(controller.jobs.every(j => j.status === 'complete'));
});
test('overwriting a saved project requires approval, and denied requests never save', () => {
  const dir = mkdtempSync(join(tmpdir(), 'splice-approval-')), path = join(dir, 'existing.splice.json'); writeFileSync(path, '{}');
  try {
    const { s, act, app, studio } = setup(); let saves = 0; s.save = () => { saves++; };
    assert.equal(act('save_project', { path }).ok, false); assert.equal(saves, 0); app.press('n'); assert.equal(saves, 0);
    assert.equal(act('save_project', { path }).ok, false); app.press('y'); assert.equal(saves, 1); assert.equal(studio.pending, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('human captions are not mislabeled when an agent continues its batch', () => {
  const { s, act } = setup(); act('split_at', { timeMs: 2000 });
  s.edit({ type: 'ADD_CAPTION', origin: 'human', caption: { id: 'human', startMs: 0, endMs: 1000, text: 'Human', style: 'minimal', position: 'top' } });
  act('set_clip_effects', { clipId: 'clip_1', volume: .7 }); assert.equal(s.history.lastAgentBatch.includes('human'), false);
});
