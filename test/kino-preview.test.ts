import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../src/session.ts';
import { Playback } from '../src/media/playback.ts';
import { KinoRenderEngine } from '../src/media/kino-engine.ts';
import { createProject } from '../src/schema.ts';
import { createClip } from '../src/schema.ts';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('Kino preview can use a proxy while export continues to read original media', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cq-proxy-route-')), original=join(dir,'original.mp4'), proxy=join(dir,'proxy.mp4');
  writeFileSync(original,'original');writeFileSync(proxy,'proxy');
  const engine=new KinoRenderEngine(join(dir,'p.splice.json'),join(dir,'cache')), p=createProject();
  p.assets.push({id:'a',path:original,proxyPath:proxy,kind:'video',durationMs:1000,hasAudio:false});p.clips.push(createClip('c',p.assets[0]));
  let previewPath='', exportPath='';
  engine.preview.call=async (_method,params) => {previewPath=params.timeline!.assets[0].path;return {width:160,height:90,rgbaBase64:Buffer.alloc(160*90*4).toString('base64')};};
  engine.software.call=async (_method,params) => {exportPath=params.timeline!.assets[0].path;writeFileSync(params.outputPath!,'verified');return {outputPath:params.outputPath};};
  try {await engine.renderProjectFrame(p,0,160,90);await engine.exportTimeline(p,join(dir,'out.mp4'),{preset:'software'});assert.equal(previewPath,proxy);assert.equal(exportPath,original);}
  finally {await engine.dispose();rmSync(dir,{recursive:true,force:true});}
});

test('rapid scrubbing coalesces pending seeks to the latest frame; disposal suppresses late output', async () => {
  const s = new Session('scrub-kino.splice.json'); let finish = (_pixels: Uint8Array) => {}; const calls: number[] = [], shown: number[] = [];
  s.engine.renderProjectFrame = async (_p, at, w, h) => { calls.push(at); if (calls.length === 1) return new Promise<Uint8Array>(r => finish = r); return new Uint8Array(w*h*4).fill(22); };
  s.edit({ type: 'ADD_CAPTION', caption: { id: 'c', startMs: 0, endMs: 4000, text: 'Scrub', style: 'minimal', position: 'bottom' } });
  const player = new Playback(s, pixels => shown.push(pixels[0]), () => {}); const first = player.requestFrame();
  for (const time of [100,300,800,2300]) player.seek(time);
  finish(new Uint8Array(160*90*4).fill(11)); await first; await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(calls, [0,2300]); assert.deepEqual(shown, [22]);
  s.engine.renderProjectFrame = async (_p,_at,w,h) => new Promise(r => finish = r);
  const pending = player.requestFrame(); player.dispose(); finish(new Uint8Array(160*90*4).fill(33)); await pending;
  assert.deepEqual(shown, [22]); await s.engine.dispose?.();
});

test('Kino scrubbing reuses previous frames and invalidates in-place caption edits', async () => {
  const engine = new KinoRenderEngine('cached-kino.splice.json'), p = createProject(); let calls = 0;
  engine.preview.call = async () => { calls++; return { width: 160, height: 90, rgbaBase64: Buffer.alloc(160*90*4).toString('base64') }; };
  try {
    await engine.renderProjectFrame(p, 100, 160, 90); await engine.renderProjectFrame(p, 100, 160, 90); assert.equal(calls, 1);
    await engine.renderProjectFrame(p, 500, 160, 90); await engine.renderProjectFrame(p, 100, 160, 90); assert.equal(calls, 2);
    p.captions.push({ id: 'new', startMs: 0, endMs: 1000, text: 'Changed', style: 'minimal', position: 'bottom' }); await engine.renderProjectFrame(p, 100, 160, 90); assert.equal(calls, 3);
  } finally { await engine.dispose(); }
});

test('edits during a pending Kino preview discard stale pixels and render the new timeline', async () => {
  const s = new Session('pending-kino.splice.json'); let finish = (_pixels: Uint8Array) => {}; let count = 0; const shown: number[] = [];
  s.engine.renderProjectFrame = async (_p, _at, w, h) => { if (++count === 1) return new Promise<Uint8Array>(done => { finish = done; }); return new Uint8Array(w * h * 4).fill(22); };
  const player = new Playback(s, pixels => shown.push(pixels[0]), () => {}); const first = player.requestFrame();
  s.edit({ type: 'ADD_CAPTION', caption: { id: 'new', startMs: 0, endMs: 1000, text: 'Latest', style: 'minimal', position: 'bottom' } }); finish(new Uint8Array(160 * 90 * 4).fill(11)); await first;
  await new Promise(r => setTimeout(r, 10)); assert.deepEqual(shown, [22]); assert.equal(count, 2); player.dispose(); await s.engine.dispose?.();
});
