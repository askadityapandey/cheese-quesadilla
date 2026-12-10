import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session } from '../src/session.ts';
import { Recovery } from '../src/recovery.ts';
import { FfmpegRenderEngine } from '../src/media/engine.ts';
import { createProject, createClip } from '../src/schema.ts';
import { DesktopSession } from '../src/desktop.ts';

process.env.CQ_SETTINGS_DIR = join(tmpdir(), `cq-settings-test-${process.pid}`);

test('crash draft restores edits, undo and agent review without overwriting the saved project', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cq-recovery-')), path = join(dir, 'project.splice.json');
  const p = createProject('Recovery'); p.assets.push({ id: 'a', path: 'missing.mp4', kind: 'video', durationMs: 4000, hasAudio: false }); p.clips.push(createClip('clip_1', p.assets[0]));
  writeFileSync(path, JSON.stringify(p)); const saved = readFileSync(path, 'utf8');
  const open = () => new Session(path, new FfmpegRenderEngine(path, join(dir, 'cache')));
  try {
    const s = open(), recovery = new Recovery(s);
    s.edit({ type: 'SPLIT_AT_PLAYHEAD', timeMs: 2000, origin: 'agent' }); s.seek(1500); recovery.checkpoint(s);
    const reopened = open(), draft = new Recovery(reopened); assert.ok(draft.pending);
    draft.restore(reopened); assert.equal(reopened.project.clips.length, 2); assert.equal(reopened.playheadMs, 1500); assert.equal(reopened.dirty, true);
    assert.ok(reopened.history.lastAgentBatch.length); assert.equal(readFileSync(path, 'utf8'), saved);
    reopened.edit({ type: 'REJECT_AGENT_BATCH' }); assert.equal(reopened.project.clips.length, 1);
    reopened.edit({ type: 'UNDO' }); assert.equal(reopened.project.clips.length, 2);
    reopened.save(); draft.discard(reopened); assert.equal(existsSync(draft.path(reopened)), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('recovery ignores corrupt drafts and drafts for a different saved revision; undo clears autosave', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cq-draft-')), path = join(dir, 'p.splice.json'); writeFileSync(path, JSON.stringify(createProject('Before')));
  const open = () => new Session(path, new FfmpegRenderEngine(path, dir));
  try {
    const s = open(), r = new Recovery(s); s.edit({ type: 'ADD_CAPTION', caption: { id: 'c', text: 'Draft', startMs: 0, endMs: 1000, style: 'minimal', position: 'bottom' } }); r.checkpoint(s);
    writeFileSync(path, JSON.stringify(createProject('External change'))); assert.equal(new Recovery(open()).pending, null);
    writeFileSync(r.path(s), '{bad'); assert.equal(new Recovery(s).pending, null);
    r.checkpoint(s); s.edit({ type: 'UNDO' }); r.checkpoint(s); assert.equal(existsSync(r.path(s)), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('relink keeps clip edits, rejects short/wrong media, and is undoable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cq-relink-')), path = join(dir, 'p.splice.json');
  const p = createProject(); p.assets.push({ id: 'a', path: 'lost.mp4', kind: 'video', durationMs: 4000, hasAudio: true }); p.clips.push(createClip('clip_1', p.assets[0])); writeFileSync(path, JSON.stringify(p));
  const engine = new FfmpegRenderEngine(path, dir), s = new Session(path, engine); let kind: 'video'|'audio' = 'video', durationMs = 5000;
  engine.probe = async () => ({ kind, durationMs, width: 320, height: 180, fps: 24, hasAudio: true });
  try {
    await s.relink('a', join(dir, 'replacement.mp4')); assert.equal(s.project.assets[0].path, 'replacement.mp4'); assert.deepEqual(s.project.clips, p.clips);
    s.edit({ type: 'UNDO' }); assert.equal(s.project.assets[0].path, 'lost.mp4');
    durationMs = 1000; await assert.rejects(s.relink('a', 'short.mp4'), /shorter/); assert.equal(s.project.assets[0].path, 'lost.mp4');
    kind = 'audio'; await assert.rejects(s.relink('a', 'audio.wav'), /same media type/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('desktop export failure is visible and retry reruns the export; concurrent exports are rejected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cq-export-')), messages: any[] = [], desktop = new DesktopSession(join(dir, 'p.splice.json'), m => messages.push(m));
  let release = () => {}, attempts = 0;
  desktop.session.engine.exportTimeline = async (_p, path) => { attempts++; if (attempts === 1) { await new Promise<void>(r => release = r); throw new Error('Encoder unavailable'); } return path; };
  try {
    await desktop.request({ id: 1, action: 'export', path: join(dir, 'out.mp4') });
    await desktop.request({ id: 2, action: 'export', path: join(dir, 'other.mp4') }); assert.equal(messages.find(m => m.id === 2).ok, false);
    release(); await desktop.controller.idle(); assert.equal(desktop.controller.jobs[0].status, 'failed'); assert.match(desktop.controller.jobs[0].result, /Encoder/);
    await desktop.request({ id: 3, action: 'retry_export' }); await desktop.controller.idle(); assert.equal(attempts, 2); assert.equal(desktop.controller.jobs[1].status, 'complete');
  } finally { desktop.dispose(); await desktop.session.engine.dispose?.(); rmSync(dir, { recursive: true, force: true }); }
});

test('discarded edits cannot be checkpointed again by a second close/EOF callback', async () => {
  const dir=mkdtempSync(join(tmpdir(),'cq-discard-')), desktop=new DesktopSession(join(dir,'p.splice.json'),()=>{});
  try {
    desktop.session.edit({type:'ADD_CAPTION',caption:{id:'c',text:'Discard me',startMs:0,endMs:1000,style:'minimal',position:'bottom'}});
    desktop.checkpoint();assert.equal(existsSync(desktop.recovery.path(desktop.session)),true);
    await desktop.request({id:1,action:'close',discard:true});desktop.dispose();desktop.checkpoint();
    assert.equal(existsSync(desktop.recovery.path(desktop.session)),false);
  } finally {desktop.dispose(false);await desktop.session.engine.dispose?.();rmSync(dir,{recursive:true,force:true});}
});
