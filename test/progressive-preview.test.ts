import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DesktopSession} from '../src/desktop.ts';
import {Session,projectFingerprint} from '../src/session.ts';
import {Playback} from '../src/media/playback.ts';
import {createProject,createClip} from '../src/schema.ts';
import {createHistory} from '../src/state.ts';
import {PreviewProxies} from '../src/media/preview-proxies.ts';
import {KinoRenderEngine} from '../src/media/kino-engine.ts';
import {execute} from '../src/media/process.ts';
process.env.CQ_SETTINGS_DIR=join(tmpdir(),`cq-progressive-settings-${process.pid}`);
async function until(f:()=>boolean){for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,5));}throw new Error('Expected asynchronous preview event');}

test('first preview is displayed before a whole-file proxy, and proxy handoff does not wait for waveform',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-progressive-')),source=join(dir,'source.mp4'),proxy=join(dir,'proxy.mp4'),messages:any[]=[],d=new DesktopSession(join(dir,'p.json'),m=>messages.push(m));writeFileSync(source,'source');writeFileSync(proxy,'proxy');
  const p=createProject();p.assets.push({id:'a',path:source,kind:'video',durationMs:10000,width:3840,height:2160,fps:30,hasAudio:true});p.clips.push(createClip('c',p.assets[0]));d.session.history=createHistory(p);const fingerprint=projectFingerprint(p);let finishProxy=(_p:string)=>{},finishWave=(_p:number[])=>{},waveStarted=false,proxyStarted=false;
  d.session.engine.renderProjectFrame=async(_p,_t,w,h)=>new Uint8Array(w*h*4).fill(120);d.session.engine.extractFrameRgba=async(_p,_t,w,h)=>new Uint8Array(w*h*4);
  d.session.engine.buildProxy=async(_p,_d,onProgress)=>{proxyStarted=true;onProgress?.(.21);return new Promise(r=>finishProxy=r);};d.session.engine.extractWaveform=async()=>{waveStarted=true;return new Promise(r=>finishWave=r);};
  try{d.prepare();await until(()=>proxyStarted);assert.ok(messages.some(m=>m.type==='frame'));assert.ok(d.session.status.includes('Background proxy 21%'));assert.equal(d.session.project.assets[0].proxyPath,undefined);const count=messages.filter(m=>m.type==='frame').length;finishProxy(proxy);await until(()=>waveStarted);assert.equal(d.session.project.assets[0].proxyPath,proxy);assert.ok(messages.filter(m=>m.type==='frame').length>count);assert.equal(projectFingerprint(d.session.project),fingerprint);assert.equal(d.session.history.past.length,0);
    d.session.edit({type:'UPDATE_CLIP_PROPS',clipId:'c',props:{volume:.5}});finishWave([.1,.8]);await d.preparation;assert.equal(d.session.project.clips[0].volume,.5);assert.deepEqual(d.session.project.assets[0].peaks,[.1,.8]);
  }finally{d.dispose(false);await d.session.engine.dispose?.();rmSync(dir,{recursive:true,force:true});}
});

test('callers can await an in-flight preview without starting a duplicate render',async()=>{
  const s=new Session(join(tmpdir(),`cq-await-frame-${process.pid}.json`));let finish=(_p:Uint8Array)=>{},shown=0;s.engine.renderProjectFrame=async(_p,_t,w,h)=>new Promise(r=>finish=r);const player=new Playback(s,()=>shown++,()=>{});
  try{const first=player.requestFrame(),second=player.requestFrame();assert.equal(first,second);finish(new Uint8Array(160*90*4));await second;assert.equal(shown,1);}finally{player.dispose();await s.engine.dispose?.();}
});

test('short preview proxies coalesce, retain source offsets and leave export on original media',{timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-preview-segment-')),source=join(dir,'source.mp4'),e=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache'));
  try{await execute('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=1920x1080:r=30:d=9,drawbox=color=blue:t=fill:enable=gte(t\\,4)','-c:v','libx264','-preset','ultrafast','-threads','2',source]);const a=e.previewProxies.get(source,6000,9000,30,e.cacheDir),b=e.previewProxies.get(source,6500,9000,30,e.cacheDir);assert.equal(e.previewProxies.pending.size,1);const [segment,again]=await Promise.all([a,b]);assert.equal(segment.path,again.path);assert.equal(segment.startMs,4000);assert.equal(segment.endMs,8000);const info=await e.probe(segment.path);assert.deepEqual([info.width,info.height],[640,360]);assert.ok(Math.abs(info.durationMs-4000)<50);assert.equal(e.previewProxies.cached(source,7000,9000,30,e.cacheDir)?.path,segment.path);
    const p=createProject();Object.assign(p.settings,{width:320,height:180});p.assets.push({id:'a',path:source,kind:'video',durationMs:9000,width:1920,height:1080,hasAudio:false,fps:30});const clip=createClip('c',p.assets[0]);clip.sourceInMs=2000;clip.sourceOutMs=8000;clip.timelineStartMs=1000;p.clips.push(clip);const frame=await e.renderProjectFrame(p,5000,320,180);assert.ok(frame[2]>220&&frame[0]<20,'source time 6000ms resolves inside proxy starting at 4000ms');
    let exportSource='';e.software.call=async(_m,params)=>{exportSource=params.timeline!.assets[0].path;assert.ok(params.timeline!.assets.every(a=>!a.sourceOffsetMs));writeFileSync(params.outputPath!,'verified');return{outputPath:params.outputPath};};await e.exportTimeline(p,join(dir,'out.mp4'),{preset:'software'});assert.equal(exportSource,source);
    const pending=e.previewProxies.get(source,0,9000,30,e.cacheDir),rejected=assert.rejects(pending,/Cancelled/);await e.previewProxies.close();await rejected;assert.ok(!readdirSync(e.cacheDir).some(n=>n.startsWith('segment-')));
  }finally{await e.dispose();rmSync(dir,{recursive:true,force:true});}
});
