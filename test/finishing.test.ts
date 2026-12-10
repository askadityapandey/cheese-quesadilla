import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,readdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {KinoRenderEngine} from '../src/media/kino-engine.ts';
import {execute} from '../src/media/process.ts';
import {createProject,createClip,projectDuration} from '../src/schema.ts';
import {reduceProject} from '../src/state.ts';
import {exportProject} from '../src/media/renderer.ts';
import {DesktopSession} from '../src/desktop.ts';
process.env.CQ_SETTINGS_DIR=join(tmpdir(),`cq-finish-settings-${process.pid}`);

test('dissolve blends adjacent clips; audio fades and export settings agree with preview',{timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-dissolve-')),engine=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache'));
  try{
    for(const color of ['red','blue'])await execute('ffmpeg',['-v','error','-f','lavfi','-i',`color=${color}:s=160x90:r=20:d=2`,'-f','lavfi','-i','sine=frequency=440:duration=2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',join(dir,color+'.mp4')]);
    let p=createProject();Object.assign(p.settings,{width:320,height:180,fps:20,autoAspect:false});
    for(const color of ['red','blue'])p.assets.push({id:color,path:join(dir,color+'.mp4'),kind:'video',durationMs:2000,width:160,height:90,hasAudio:true});
    p.clips.push(createClip('red',p.assets[0]),createClip('blue',p.assets[1],'V1',2000));p=reduceProject(p,{type:'SET_DISSOLVE',clipId:'blue',durationMs:500});assert.equal(projectDuration(p),3500);
    const frame=await engine.renderProjectFrame(p,1750,320,180),i=(90*320+160)*4;assert.ok(frame[i]>90&&frame[i+2]>90,`expected purple, got ${frame.slice(i,i+3)}`);
    p.clips[0].audioFadeInMs=500;const audio=await engine.prepareAudio(p),pcm=await execute('ffmpeg',['-v','error','-i',audio.get('red')!,'-f','f32le','-ac','1','pipe:1']);
    const floats=new Float32Array(pcm.stdout.buffer.slice(pcm.stdout.byteOffset,pcm.stdout.byteOffset+pcm.stdout.length));const rms=(from:number,to:number)=>Math.sqrt(floats.slice(from*48000,to*48000).reduce((s,v)=>s+v*v,0)/((to-from)*48000));assert.ok(rms(.01,.08)<rms(.7,.8)*.3);assert.ok(rms(1.9,1.98)<rms(.7,.8)*.3);
    const out=join(dir,'finished.mp4');await engine.exportTimeline(p,out,{preset:'software',resolution:360,fps:24,quality:'small'});const info=await engine.probe(out);assert.deepEqual([info.width,info.height,info.fps],[640,360,24]);assert.ok(Math.abs(info.durationMs-3500)<100);
    assert.throws(()=>exportProject(p,{resolution:999}),/resolution/);assert.throws(()=>exportProject(p,{fps:0}),/frame/);assert.equal(p.settings.width,320);
  }finally{await engine.dispose();rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});

test('cancelled render preserves an existing output; preview survives and export can retry',{timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-cancel-export-')),engine=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache'));
  try{
    const image=join(dir,'image.png');await execute('ffmpeg',['-v','error','-f','lavfi','-i','color=yellow:s=320x180','-frames:v','1',image]);
    const p=createProject();p.assets.push({id:'a',path:image,kind:'image',durationMs:30000,width:320,height:180,hasAudio:false});p.clips.push(createClip('a',p.assets[0]));const out=join(dir,'out.mp4');writeFileSync(out,'keep this');
    const pending=engine.exportTimeline(p,out,{preset:'software',overwrite:true});const rejected=assert.rejects(pending,/Cancelled/);await new Promise(r=>setTimeout(r,600));await engine.cancelExport();await rejected;assert.equal(readFileSync(out,'utf8'),'keep this');assert.ok(!readdirSync(engine.cacheDir).some(v=>v.startsWith('export-')));
    const preview=await engine.renderProjectFrame(p,100,160,90);assert.ok(preview[0]>200);p.clips[0].sourceOutMs=500;await engine.exportTimeline(p,out,{overwrite:true,preset:'software',resolution:360});assert.ok((await engine.probe(out)).durationMs<1000);
  }finally{await engine.dispose();rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});

test('proxy cancellation cleans partial files and allows a subsequent preparation',{timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-cancel-proxy-')),engine=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache'));
  try{
    const input=join(dir,'source.mp4');await execute('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=640x360:r=30:d=10','-c:v','libx264','-preset','ultrafast',input]);
    const task=engine.buildProxy(input,10000);const rejected=assert.rejects(task,/Cancelled/);setTimeout(()=>engine.cancelPreparation(),150);await rejected;assert.ok(!existsSync(engine.cacheDir)||!readdirSync(engine.cacheDir).some(v=>v.endsWith('.mp4')));const result=await engine.buildProxy(input,10000);assert.ok((await engine.probe(result)).durationMs>=9900);
  }finally{await engine.dispose();rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});

test('phone display rotation is probed and decoded with portrait geometry',{timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-rotation-')),engine=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache'));
  try{
    const input=join(dir,'encoded.mp4'),phone=join(dir,'phone.mp4');await execute('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=160x90:d=1','-c:v','libx264',input]);await execute('ffmpeg',['-v','error','-display_rotation','90','-i',input,'-c','copy',phone]);const info=await engine.probe(phone);assert.deepEqual([info.width,info.height],[90,160]);
    const p=createProject();Object.assign(p.settings,{width:320,height:180,autoAspect:false});p.assets.push({id:'a',path:phone,...info});p.clips.push(createClip('a',p.assets[0]));const frame=await engine.renderProjectFrame(p,100,320,180);assert.equal(frame[(90*320+20)*4],0);assert.ok(frame[(90*320+160)*4]>200);
  }finally{await engine.dispose();rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});

test('new projects use chosen names and never overwrite files or replace the current project',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-new-project-')),messages:any[]=[],studio=new DesktopSession(join(dir,'current.json'),m=>messages.push(m));
  try{const path=join(dir,'New.json');await studio.request({id:1,action:'new_project',path,name:'My film',aspect:'9:16',fps:24});assert.equal(JSON.parse(readFileSync(path,'utf8')).name,'My film');assert.equal(studio.session.project.name,'current.json');assert.ok(messages.some(m=>m.type==='open_project'));await studio.request({id:2,action:'new_project',path,name:'Overwrite',aspect:'16:9',fps:30});assert.equal(messages.find(m=>m.id===2).ok,false);assert.equal(JSON.parse(readFileSync(path,'utf8')).name,'My film');}
  finally{studio.dispose(false);await studio.session.engine.dispose?.();rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});
