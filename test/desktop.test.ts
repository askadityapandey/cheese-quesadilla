import {terminateTree} from '../src/media/tasks.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from 'tui';
import { DesktopSession } from '../src/desktop.ts';
import { createProject, createClip } from '../src/schema.ts';
import { createHistory } from '../src/state.ts';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fixture } from './fixtures.ts';

process.env.CQ_SETTINGS_DIR = join(tmpdir(), `cq-settings-test-${process.pid}`);

test('desktop and MCP share history, AI review and human-only export approval', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'splice-desktop-'));
  const messages: any[] = [], desktop = new DesktopSession(join(dir, 'project.splice.json'), m => messages.push(m));
  desktop.playback.requestFrame = async () => {};
  const p = createProject('Desktop'); p.assets.push({ id: 'a', path: 'missing.mp4', kind: 'video', durationMs: 4000, hasAudio: false }); p.clips.push(createClip('clip_1', p.assets[0])); desktop.session.history = createHistory(p);
  const app = createTestApp({ columns: 1, rows: 1, view: f => desktop.controller.draw(f) });
  desktop.refresh = () => { app.frame.redraw(); app.settle(); };
  const agent = desktop.controller.connect(app);
  const act = (action: string, args: object) => agent.act({ steps: [{ ref: 'session', action, args: [JSON.stringify(args)] }] });
  try {
    assert.equal(act('split_at', { timeMs: 2000 }).ok, true);
    assert.equal(desktop.session.project.clips.length, 2);
    assert.ok(messages.some(m => m.timeline?.lastAgentBatch.includes('clip_2')));
    await desktop.request({ id: 1, action: 'edit', command: { type: 'REJECT_AGENT_BATCH' } });
    assert.equal(desktop.session.project.clips.length, 1);
    await desktop.request({ id: 2, action: 'edit', command: { type: 'SPLIT_AT_PLAYHEAD', timeMs: 1000, origin: 'agent' } });
    assert.deepEqual(desktop.session.history.lastAgentBatch, []); // GUI always human, even if caller tags it otherwise.
    let exported = 0; desktop.session.engine.exportTimeline = async () => { exported++; return 'out.mp4'; };
    assert.equal(act('export_video', { outputPath: join(dir, 'out.mp4') }).ok, false);
    const approval = messages.findLast(m => m.approval)?.approval; assert.ok(approval);
    assert.equal(agent.act({ steps: [{ ref: 'approve', action: 'press', args: [] }] }).ok, false);
    await desktop.request({ id: 3, action: 'approve', timeMs: approval.id - 1 }); assert.equal(exported, 0);
    await desktop.request({ id: 4, action: 'approve', timeMs: approval.id }); await desktop.controller.idle(); assert.equal(exported, 1);
    await desktop.request({ id: 5, action: 'approve', timeMs: approval.id }); assert.equal(exported, 1);
    await desktop.request({ id: 6, action: 'save' }); assert.equal(JSON.parse(readFileSync(desktop.session.path, 'utf8')).clips.length, 2);
    const s = desktop.session;
    s.history = { ...s.history, project: { ...s.project, assets: s.project.assets.map(a => ({ ...a, proxyPath: join(dir, 'cached.mp4'), peaks: [.2, .8] })) } };
    s.edit({ type: 'UPDATE_CLIP_PROPS', clipId: 'clip_1', props: { volume: .5 } }); assert.equal(s.dirty, true);
    s.edit({ type: 'UNDO' }); assert.equal(s.dirty, false);
  } finally { desktop.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

test('persistent desktop JSONL process edits, reports invalid input and closes cleanly', async () => {
  const media = await fixture();
  const dir = mkdtempSync(join(tmpdir(), 'splice-desktop-ipc-')), path = join(dir, 'project.splice.json'); writeFileSync(path, JSON.stringify(createProject('IPC')));
  const binary = process.env.SPLICE_BIN;
  const child = binary ? spawn(resolve(binary), ['--desktop-backend', path], { windowsHide: true, cwd: dir }) : spawn(process.execPath, [resolve('src/index.ts'), '--desktop-backend', path], { windowsHide: true, cwd: dir });
  let buffer = '', stderr = ''; const messages: any[] = [];
  child.stdout.on('data', chunk => { buffer += chunk; const lines = buffer.split('\n'); buffer = lines.pop()!; for (const line of lines) if (line.trim()) messages.push(JSON.parse(line)); });
  child.stderr.on('data', c => stderr += c);
  const exited = new Promise<number|null>(done => child.once('exit', done));
  const wait = async (predicate: () => boolean) => { const start = Date.now(); while (!predicate()) { if (child.exitCode !== null) throw new Error(`Engine exited ${child.exitCode}: ${stderr}`); if (Date.now() - start > 60000) throw new Error(`IPC timeout: ${stderr}`); await new Promise(r => setTimeout(r, 20)); } };
  try {
    await wait(() => messages.some(m => m.type === 'state'));
    child.stdin.write('invalid JSON\n');
    child.stdin.write('null\n'); child.stdin.write('[]\n');
    child.stdin.write(JSON.stringify({ id: 1, action: 'edit', command: { type: 'ADD_CAPTION', caption: { id: 'cap_1', startMs: 0, endMs: 1000, text: 'Live GUI', style: 'minimal', position: 'bottom' } } }) + '\n');
    child.stdin.write(JSON.stringify({ id: 2, action: 'save' }) + '\n');
    await wait(() => messages.some(m => m.id === 2 && m.ok));
    assert.ok(messages.some(m => m.ok === false && m.error === 'Invalid JSON'));
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).captions[0].text, 'Live GUI');
    child.stdin.write(JSON.stringify({ id: 3, action: 'import', path: media.path }) + '\n');
    await wait(() => messages.some(m => m.id === 3 && m.ok));
    await wait(() => messages.some(m => m.type === 'frame' && Buffer.from(m.rgba, 'base64').some((n, i) => i % 4 !== 3 && n !== 0)));
    const frame = messages.findLast(m => m.type === 'frame'); assert.equal(frame.width, 480); assert.equal(frame.height, 270); assert.equal(Buffer.from(frame.rgba, 'base64').length, 480 * 270 * 4);
    const output = join(dir, 'desktop-export.mp4');
    child.stdin.write(JSON.stringify({ id: 4, action: 'export', path: output, args: { aspect: '16:9', preset: 'software' } }) + '\n');
    await wait(() => messages.some(m => m.jobs?.some((j: any) => j.action === 'export_video' && j.status !== 'running')));
    const exported = messages.findLast(m => m.jobs?.some((j: any) => j.action === 'export_video' && j.status !== 'running'));
    assert.equal(exported.engine, 'kino'); assert.equal(exported.compositedPreview, true); assert.equal(exported.jobs[0].status, 'complete', exported.jobs[0].result); assert.ok(readFileSync(output).length > 1000);
    child.stdin.write(JSON.stringify({ id: 5, action: 'close' }) + '\n');
    const code = await new Promise(r => child.once('exit', r)); assert.equal(code, 0);
  } finally { await terminateTree(child); await exited; rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); media.cleanup(); }
});
