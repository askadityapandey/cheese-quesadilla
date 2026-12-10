import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createProject,createClip,defaultTransform,transformAt} from '../src/schema.ts';
import {createHistory,dispatch,reduceProject} from '../src/state.ts';
import {KinoRenderEngine} from '../src/media/kino-engine.ts';
import {DesktopSession} from '../src/desktop.ts';
import {execute} from '../src/media/process.ts';
import {Session} from '../src/session.ts';
process.env.CQ_SETTINGS_DIR=join(tmpdir(),`cq-layer-settings-${process.pid}`);

test('detached audio stays synchronized and duplicate groups retain their spacing',()=>{
  const p=createProject();p.assets.push({id:'a',path:'a.mp4',kind:'video',hasAudio:true,durationMs:4000});p.clips.push(createClip('c',p.assets[0]),createClip('music',p.assets[0],'A1'));
  assert.throws(()=>reduceProject(p,{type:'DETACH_AUDIO',clipId:'c',trackId:'A1'}),/empty audio track/);assert.equal(p.clips[0].audioDetached,undefined);
  p.clips.push(createClip('b',p.assets[0],'V2',500));const duplicated=reduceProject(p,{type:'DUPLICATE_CLIPS',clipIds:['c','b'],timeMs:3000});const copies=duplicated.clips.slice(3);assert.equal(copies[1].timelineStartMs-copies[0].timelineStartMs,500);
});

test('asynchronous agent captions retain AI review origin and refuse a locked caption track',async()=>{
  const s=new Session(join(tmpdir(),`cq-caption-origin-${process.pid}.splice.json`));s.project.assets.push({id:'a',path:'missing.mp4',kind:'video',hasAudio:true,durationMs:2000});s.project.clips.push(createClip('c',s.project.assets[0]));
  s.engine.transcribe=async()=>[{id:'tmp',startMs:0,endMs:500,text:'Hello',style:'minimal',position:'bottom'}];
  try{await s.autoCaption('c','en',undefined,'agent');assert.ok(s.history.lastAgentBatch.includes(s.project.captions[0].id));s.project.tracks.find(t=>t.id==='T1')!.locked=true;await assert.rejects(s.autoCaption('c'),/locked/);}
  finally{await s.engine.dispose?.();}
});

test('portrait first imports select portrait; an explicitly chosen canvas stays unchanged',()=>{
  const p=createProject(),asset={id:'a',path:'portrait.mp4',kind:'video' as const,durationMs:2000,hasAudio:false,width:1080,height:1920};
  const imported=reduceProject(p,{type:'IMPORT_ASSET',asset});assert.equal(imported.settings.aspect,'9:16');assert.equal(imported.settings.width,1080);assert.equal(p.settings.aspect,'16:9');
  const explicit={...p,settings:{...p.settings,autoAspect:false}};assert.equal(reduceProject(explicit,{type:'IMPORT_ASSET',asset}).settings.aspect,'16:9');
});
test('multi-clip paste preserves speed and relative timing, moves atomically, and detaches audio in one undo',()=>{
  const p=createProject();p.assets.push({id:'a',path:'a.mp4',kind:'video',hasAudio:true,durationMs:4000});
  const a=createClip('a',p.assets[0]),b=createClip('b',p.assets[0],'V2',500);a.speed=2;p.clips.push(a,b);
  let h=createHistory(p);h=dispatch(h,{type:'PASTE_CLIPS',clips:[a,b],timeMs:5000});const copies=h.project.clips.slice(2);assert.deepEqual(copies.map(c=>c.timelineStartMs),[5000,5500]);assert.equal(copies[0].speed,2);
  const moved=dispatch(h,{type:'MOVE_CLIPS',clipIds:copies.map(c=>c.id),deltaMs:1000});assert.deepEqual(moved.project.clips.slice(2).map(c=>c.timelineStartMs),[6000,6500]);
  const detached=dispatch(h,{type:'DETACH_AUDIO',clipId:'a',trackId:'A1'});assert.equal(detached.project.clips.find(c=>c.id==='a')?.audioDetached,true);assert.equal(detached.project.clips.at(-1)?.trackId,'A1');assert.deepEqual(dispatch(detached,{type:'UNDO'}).project,h.project);
  assert.throws(()=>dispatch(h,{type:'MOVE_CLIPS',clipIds:copies.map(c=>c.id),deltaMs:-6000}),/range|overlap/i);
});
test('trims, speed changes and split retain the source-relative keyframe motion',()=>{
  const p=createProject();p.assets.push({id:'a',path:'a.mp4',kind:'video',durationMs:4000,hasAudio:false});const c=createClip('c',p.assets[0]);c.keyframes=[{...defaultTransform(),timeMs:0,x:.2},{...defaultTransform(),timeMs:4000,x:.8}];p.clips.push(c);
  const trimmed=reduceProject(p,{type:'TRIM_IN',clipId:'c',sourceMs:1000});assert.ok(Math.abs(transformAt(trimmed.clips[0],0).x-.35)<.0001);
  const sped=reduceProject(p,{type:'UPDATE_CLIP_PROPS',clipId:'c',props:{speed:2}});assert.equal(sped.clips[0].keyframes?.at(-1)?.timeMs,2000);assert.ok(Math.abs(transformAt(sped.clips[0],1000).x-.5)<.0001);
  const split=reduceProject(p,{type:'SPLIT_AT_PLAYHEAD',timeMs:2000});assert.ok(Math.abs(transformAt(split.clips[1],0).x-.5)<.0001);
  assert.throws(()=>reduceProject(p,{type:'UPDATE_CLIP_PROPS',clipId:'c',props:{keyframes:[{...defaultTransform(),timeMs:5000}]}}),/keyframe/i);
});
test('preview drag transactions render transient transforms and commit exactly one undo step',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-drag-')),messages:any[]=[],studio=new DesktopSession(join(dir,'p.splice.json'),m=>messages.push(m));
  const p=createProject();p.assets.push({id:'a',path:'missing.mp4',kind:'video',durationMs:2000,hasAudio:false});p.clips.push(createClip('c',p.assets[0]));studio.session.history=createHistory(p);
  studio.session.engine.renderProjectFrame=async(_p,_at,w,h)=>new Uint8Array(w*h*4);
  try{
    for(const x of [.2,.4,.6])await studio.request({id:1,action:'preview_edit',command:{type:'UPDATE_CLIP_PROPS',clipId:'c',props:{transform:{...defaultTransform(),x}}}});
    assert.equal(studio.session.history.past.length,0);assert.equal(studio.session.project.clips[0].transform,undefined);assert.equal(studio.playback.renderProject.clips[0].transform?.x,.6);
    await studio.request({id:2,action:'commit_preview'});assert.equal(studio.session.history.past.length,1);assert.equal(studio.session.project.clips[0].transform?.x,.6);
    studio.session.edit({type:'UNDO'});assert.equal(studio.session.project.clips[0].transform,undefined);
    await studio.request({id:3,action:'preview_edit',command:{type:'UPDATE_CLIP_PROPS',clipId:'c',props:{transform:{...defaultTransform(),x:.8}}}});await studio.request({id:4,action:'cancel_preview'});assert.equal(studio.session.project.clips[0].transform,undefined);
    await studio.request({id:5,action:'preview_edit',command:{type:'UPDATE_CLIP_PROPS',clipId:'c',props:{transform:defaultTransform()}}});studio.session.edit({type:'UPDATE_CLIP_PROPS',clipId:'c',props:{volume:.5}});await studio.request({id:6,action:'commit_preview'});assert.equal(messages.find(m=>m.id===6).ok,false);assert.equal(studio.session.project.clips[0].volume,.5);
  }finally{studio.dispose(false);await studio.session.engine.dispose?.();rmSync(dir,{recursive:true,force:true});}
});
test('Kino keeps portrait proportions and exports moved, cropped, rotated and keyframed layers', {timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-layer-pixels-')),image=join(dir,'portrait.png'),engine=new KinoRenderEngine(join(dir,'p.splice.json'),join(dir,'cache'));
  const pixel=(frame:Uint8Array,x:number,y:number)=>Array.from(frame.subarray((y*320+x)*4,(y*320+x)*4+3));
  try{
    await execute('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=90x160','-frames:v','1','-y',image]);
    const p=createProject();p.settings.width=320;p.settings.height=180;p.settings.autoAspect=false;p.assets.push({id:'image',path:image,kind:'image',durationMs:2000,width:90,height:160,hasAudio:false});p.clips.push(createClip('c',p.assets[0]));
    const fit=await engine.renderProjectFrame(p,500,320,180);assert.deepEqual(pixel(fit,10,90),[0,0,0]);assert.ok(pixel(fit,160,90)[0]>200);assert.deepEqual(pixel(fit,105,90),[0,0,0]);
    p.clips[0].transform={...defaultTransform(),x:.25,scale:.5};const moved=await engine.renderProjectFrame(p,500,320,180);assert.ok(pixel(moved,80,90)[0]>200);assert.deepEqual(pixel(moved,160,90),[0,0,0]);
    p.clips[0].transform={...defaultTransform(),rotation:90};const rotated=await engine.renderProjectFrame(p,500,320,180);assert.ok(pixel(rotated,80,90)[0]>200);assert.deepEqual(pixel(rotated,160,10),[0,0,0]);
    p.clips[0].transform={...defaultTransform(),crop:{left:.4,top:0,right:.4,bottom:0}};const crop=await engine.renderProjectFrame(p,500,320,180);assert.deepEqual(pixel(crop,140,90),[0,0,0]);assert.ok(pixel(crop,160,90)[0]>200);
    p.clips[0].transform=defaultTransform();p.clips[0].keyframes=[{...defaultTransform(),timeMs:0,x:.2,scale:.3},{...defaultTransform(),timeMs:2000,x:.8,scale:.3}];
    assert.ok(Math.abs(transformAt(p.clips[0],500).x-.35)<.00001);const keyed=await engine.renderProjectFrame(p,500,320,180);assert.ok(pixel(keyed,112,90)[0]>200);assert.deepEqual(pixel(keyed,208,90),[0,0,0]);
    p.captions.push({id:'t',startMs:0,endMs:2000,text:'Movable text',style:'minimal',position:'bottom',x:.2,y:.15,fontSize:70,maxWidth:.4});
    const preview=await engine.renderProjectFrame(p,500,320,180),out=join(dir,'layers.mp4');await engine.exportTimeline(p,out,{preset:'software'});const exported=await engine.extractFrameRgba(out,500,320,180);
    let error=0;for(let i=0;i<preview.length;i++)if(i%4!==3)error+=Math.abs(preview[i]-exported[i]);assert.ok(error/(320*180*3)<12);
    let textPixels=0;for(let y=10;y<55;y++)for(let x=0;x<130;x++){const c=pixel(preview,x,y);if(c[0]>180&&c[1]>180&&c[2]>180)textPixels++;}assert.ok(textPixels>10,'Text is burned in at its custom position');
  }finally{await engine.dispose();rmSync(dir,{recursive:true,force:true});}
});
