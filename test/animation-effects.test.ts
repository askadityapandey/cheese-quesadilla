import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {animationPose,animationPresets} from '../src/animation.ts';
import {sourceAt,sourceTimelineMs} from '../src/timing.ts';
import {createProject,createClip,defaultTransform,duration,validateProject} from '../src/schema.ts';
import {createHistory,dispatch,reduceProject} from '../src/state.ts';
import {KinoRenderEngine} from '../src/media/kino-engine.ts';
import {AudioRecorder} from '../src/media/recording.ts';
import {execute} from '../src/media/process.ts';
import {Session} from '../src/session.ts';
import {DesktopSession} from '../src/desktop.ts';
process.env.CQ_SETTINGS_DIR=join(tmpdir(),`cq-animation-settings-${process.pid}`);

test('animation presets settle, preserve manual keys and keep their phase after split / trim',()=>{
  const p=createProject();p.assets.push({id:'a',path:'a.png',kind:'image',durationMs:4000,hasAudio:false});const c=createClip('c',p.assets[0]);p.clips.push(c);c.keyframes=[{...defaultTransform(),timeMs:0,x:.2},{...defaultTransform(),timeMs:4000,x:.7}];
  for(const name of animationPresets){const a={enter:name,exit:name,inMs:600,outMs:500};assert.deepEqual(animationPose(a,2000,4000),{x:0,y:0,scale:1,opacity:1});if(name!=='none')assert.equal(animationPose(a,0,4000).opacity,0);}
  const h=dispatch(createHistory(p),{type:'UPDATE_CLIP_PROPS',clipId:'c',props:{animation:{enter:'soft-pop',exit:'fade',inMs:600,outMs:500}},origin:'agent'});assert.deepEqual(h.project.clips[0].keyframes,c.keyframes);assert.deepEqual(h.lastAgentBatch,['c']);assert.deepEqual(dispatch(h,{type:'UNDO'}).project,p);
  const split=reduceProject(h.project,{type:'SPLIT_AT_PLAYHEAD',timeMs:200});const right=split.clips[1];assert.deepEqual(animationPose(right.animation,100,duration(right)),animationPose(h.project.clips[0].animation,300,4000));
  const trimmed=reduceProject(h.project,{type:'TRIM_IN',clipId:'c',sourceMs:300});assert.deepEqual(animationPose(trimmed.clips[0].animation,100,3700),animationPose(h.project.clips[0].animation,400,4000));
  assert.throws(()=>reduceProject(p,{type:'UPDATE_CLIP_PROPS',clipId:'c',props:{animation:{enter:'spin' as any,exit:'none',inMs:100,outMs:0}}}),/animation/i);
});

test('source-speed ramps integrate and invert exactly; split and ripple keep time',()=>{
  const p=createProject();p.assets.push({id:'a',path:'a.mp4',kind:'video',durationMs:4000,hasAudio:true});const c=createClip('c',p.assets[0]);p.clips.push(c,createClip('next',p.assets[0],'V1',4000));
  const ramp=[{at:0,speed:.5},{at:.4,speed:2},{at:1,speed:1}];const h=dispatch(createHistory(p),{type:'SET_SPEED_RAMP',clipId:'c',points:ramp});const r=h.project.clips[0];assert.equal(h.project.clips[1].timelineStartMs,duration(r));assert.deepEqual(dispatch(h,{type:'UNDO'}).project,p);
  for(let ms=0;ms<=4000;ms+=25)assert.ok(Math.abs(sourceAt(r,sourceTimelineMs(r,ms))-ms)<1e-6);
  for(const at of [100,507,1300,2001]){const split=reduceProject(h.project,{type:'SPLIT_AT_PLAYHEAD',clipId:'c',timeMs:at});const left=split.clips.find(c=>c.id==='c')!,right=split.clips.at(-1)!;assert.ok(Math.abs(duration(left)-at)<=1);assert.ok(Math.abs(duration(left)+duration(right)-duration(r))<=1);validateProject(split);}
});

async function samples(path:string):Promise<Float32Array>{const r=await execute('ffmpeg',['-v','error','-i',path,'-f','f32le','-ac','1','-ar','48000','pipe:1']);const b=Buffer.from(r.stdout);return new Float32Array(b.buffer,b.byteOffset,b.byteLength/4);}
function rms(a:Float32Array,start:number,end:number):number{let sum=0,n=0;for(let i=Math.round(start*48000);i<Math.min(a.length,end*48000);i++){sum+=a[i]*a[i];n++;}return Math.sqrt(sum/n);}

test('speed-ramped speech cues stay aligned with the analytic video source clock', {timeout:30000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-ramp-sync-')),engine=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache'));
  try{const path=join(dir,'cues.wav');await execute('ffmpeg',['-v','error','-f','lavfi','-i',"aevalsrc=if(between(t\\,1\\,1.1)+between(t\\,3\\,3.1)\\,0.5*sin(2*PI*700*t)\\,0):s=48000:d=4",'-y',path]);const p=createProject();p.assets.push({id:'a',path,kind:'audio',durationMs:4000,hasAudio:true});const c=createClip('c',p.assets[0],'A1');c.speedRamp=[{at:0,speed:.5},{at:1,speed:2}];p.clips.push(c);const a=await samples((await engine.prepareAudio(p)).get('c')!);const onsets:number[]=[];let active=false;for(let t=0;t<a.length/48000-.01;t+=.01){const loud=rms(a,t,t+.01)>.04;if(loud&&!active)onsets.push(t);active=loud;}assert.equal(onsets.length,2,JSON.stringify(onsets));for(let i=0;i<2;i++)assert.ok(Math.abs(onsets[i]-sourceTimelineMs(c,[1000,3000][i])/1000)<.09,`Cue ${i}: ${onsets[i]} vs ${sourceTimelineMs(c,[1000,3000][i])/1000}`);
  }finally{await engine.dispose();rmSync(dir,{recursive:true,force:true});}
});

test('ramped audio preserves tone pitch, duration and preview/export preparation; ducking follows speech', {timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-finish-audio-')),engine=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache'));
  try{const tone=join(dir,'tone.wav'),voice=join(dir,'voice.wav');await execute('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=4:sample_rate=48000','-y',tone]);await execute('ffmpeg',['-v','error','-f','lavfi','-i',"aevalsrc=if(between(t\\,1\\,2.5)\\,0.4*sin(2*PI*500*t)\\,0):s=48000:d=4",'-y',voice]);
    const p=createProject();p.assets.push({id:'tone',path:tone,kind:'audio',durationMs:4000,hasAudio:true},{id:'voice',path:voice,kind:'audio',durationMs:4000,hasAudio:true});p.tracks.push({id:'A2',kind:'audio',muted:false,locked:false});const music=createClip('music',p.assets[0],'A1'),v=createClip('voice',p.assets[1],'A2');p.clips.push(music,v);
    music.speedRamp=[{at:0,speed:.5},{at:1,speed:2}];const paths=await engine.prepareAudio(p),audio=await samples(paths.get('music')!);assert.ok(Math.abs(audio.length/48-duration(music))<2);let crossings=0;for(let i=24001;i<48000;i++)if(audio[i-1]<=0&&audio[i]>0)crossings++;assert.ok(Math.abs(crossings*2-440)<8,`Pitch ${crossings*2}Hz`);assert.equal(await engine.previewAudio(p,'music'),paths.get('music'));
    delete music.speedRamp;music.ducking={trackId:'A2',amountDb:-18,attackMs:100,releaseMs:300,noiseDb:-32,minSilenceMs:200};const ducked=await engine.prepareAudio(p),d=await samples(ducked.get('music')!);assert.ok(rms(d,1.4,2.2)<rms(d,.2,.6)*.18);assert.ok(rms(d,3.1,3.6)>rms(d,1.4,2.2)*5);v.volume=.001;const quiet=await samples((await engine.prepareAudio(p)).get('music')!);assert.ok(rms(quiet,1.4,2.2)>rms(d,1.4,2.2)*5);v.volume=1;p.tracks.find(t=>t.id==='A2')!.muted=true;const muted=await samples((await engine.prepareAudio(p)).get('music')!);assert.ok(rms(muted,1.4,2.2)>rms(d,1.4,2.2)*5);
  }finally{await engine.dispose();rmSync(dir,{recursive:true,force:true});}
});

test('synthetic voiceover capture saves durable media in one undo and cancellation discards it', {timeout:30000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-voice-test-')),r=new AudioRecorder(),engine=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache')),s=new Session(join(dir,'p.json'),engine);
  try{r.start(join(dir,'cache'),'sine=frequency=700:sample_rate=48000',.4,true);const raw=await r.done!;const saved=await s.addRecording(raw,300,'A1',join(dir,'saved.wav'));assert.ok(existsSync(saved));assert.equal(s.project.clips.length,1);assert.equal(s.project.clips[0].timelineStartMs,300);assert.equal(s.history.past.length,1);s.edit({type:'UNDO'});assert.equal(s.project.clips.length,0);assert.ok(existsSync(saved));r.start(join(dir,'cache'),'sine=frequency=700:sample_rate=48000',10,true);const pending=r.done!;await r.cancel();await assert.rejects(pending,/Cancelled/);assert.ok(!existsSync(r.work));
    s.project.assets.push({id:'a',path:'x.wav',kind:'audio',durationMs:1000,hasAudio:true});s.project.clips.push(createClip('occupied',s.project.assets[0],'A1'));assert.throws(()=>s.recordingTarget(200,'A1'),/empty audio track/);
  }finally{await r.cancel();await engine.dispose();rmSync(dir,{recursive:true,force:true});}
});

test('desktop recording requires a valid destination, stops explicitly and agent capture requires review', {timeout:30000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-record-desktop-')),messages:any[]=[],d=new DesktopSession(join(dir,'p.json'),m=>messages.push(m)),s=d.session;
  d.playback.requestFrame=async()=>{};const recorder=new AudioRecorder();let starts=0;s.engine.startRecording=(_device,seconds)=>{starts++;recorder.start(s.engine.cacheDir,'sine=frequency=700:sample_rate=48000',seconds,true);};s.engine.recordingActive=()=>!!recorder.child;s.engine.stopRecording=()=>recorder.stop();s.engine.cancelRecording=()=>recorder.cancel();
  try{await d.request({id:1,action:'start_recording',device:'synthetic',trackId:'bad',preview:false});assert.equal(starts,0);assert.equal(messages.find(m=>m.id===1).ok,false);
    assert.equal(d.controller.allow({ref:'session',action:'record_voiceover',args:[JSON.stringify({device:'synthetic',seconds:1})]}),false);assert.ok(d.pending);assert.equal(starts,0);d.pending=null;
    await d.request({id:2,action:'start_recording',device:'synthetic',trackId:'A1',preview:false,seconds:10});assert.equal(starts,1);assert.equal(s.engine.recordingActive(),true);await new Promise(r=>setTimeout(r,350));await d.request({id:3,action:'stop_recording',path:join(dir,'voice.wav')});assert.equal(messages.find(m=>m.id===3).ok,true);assert.equal(s.engine.recordingActive(),false);assert.equal(s.project.clips.length,1);assert.equal(s.history.past.length,1);assert.ok(existsSync(join(dir,'voice.wav')));
  }finally{d.dispose(false);await s.engine.dispose?.();rmSync(dir,{recursive:true,force:true});}
});

test('Kino composites animation, captions, masks and chroma key identically in preview and export', {timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-finish-pixel-')),engine=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache'));
  try{const red=join(dir,'red.png'),key=join(dir,'green.png');await execute('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=320x180','-frames:v','1','-y',red]);await execute('ffmpeg',['-v','error','-f','lavfi','-i','color=0x00ff00:s=320x180,drawbox=x=120:y=60:w=80:h=60:color=blue:t=fill','-frames:v','1','-y',key]);const p=createProject();p.settings.width=320;p.settings.height=180;p.settings.fps=20;p.assets.push({id:'r',path:red,kind:'image',width:320,height:180,durationMs:1000,hasAudio:false},{id:'k',path:key,kind:'image',width:320,height:180,durationMs:1000,hasAudio:false});p.clips.push(createClip('red',p.assets[0]),createClip('key',p.assets[1],'V2'));const c=p.clips[1];c.transform=defaultTransform();c.chromaKey={color:'#00ff00',tolerance:.18,softness:.1,spill:.7};c.animation={enter:'soft-pop',exit:'fade',inMs:300,outMs:200};p.captions.push({id:'caption',startMs:0,endMs:1000,text:'MOVE',style:'minimal',position:'bottom',animation:{enter:'rise',exit:'fade',inMs:300,outMs:200}});
    const pixel=(b:Uint8Array,x:number,y:number)=>Array.from(b.subarray((y*320+x)*4,(y*320+x)*4+3));const f=await engine.renderProjectFrame(p,500,320,180);assert.ok(pixel(f,10,10)[0]>230);assert.ok(pixel(f,160,80)[2]>220);const zero=await engine.renderProjectFrame(p,0,320,180);assert.ok(pixel(zero,160,80)[0]>230);
    c.mask={kind:'ellipse',x:.5,y:.5,width:.4,height:.5,feather:.02,invert:true};const masked=await engine.renderProjectFrame(p,500,320,180);assert.ok(pixel(masked,160,80)[0]>230);c.mask.invert=false;
    const out=join(dir,'out.mp4');await engine.exportTimeline(p,out,{preset:'software'});for(const at of [100,500,900]){const expected=await engine.renderProjectFrame(p,at,320,180),actual=await engine.extractFrameRgba(out,at,320,180);let diff=0;for(let i=0;i<actual.length;i+=4)for(let k=0;k<3;k++)diff+=Math.abs(actual[i+k]-expected[i+k]);assert.ok(diff/(320*180*3)<5,`At ${at}ms: mean pixel difference ${diff/(320*180*3)}`);}assert.ok(Math.abs((await engine.probe(out)).durationMs-1000)<80);
  }finally{await engine.dispose();rmSync(dir,{recursive:true,force:true});}
});

test('Kino variable-rate video samples the expected source frames in both preview and export',{timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-ramp-video-')),engine=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache'));
  try{const source=join(dir,'source.mp4');await execute('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=160x90:r=30:d=4,drawbox=color=blue:t=fill:enable=gte(t\\,2)','-c:v','libx264','-y',source]);const p=createProject();Object.assign(p.settings,{width:320,height:180,fps:20});p.assets.push({id:'a',path:source,kind:'video',width:160,height:90,durationMs:4000,hasAudio:false});const c=createClip('c',p.assets[0]);c.speedRamp=[{at:0,speed:.5},{at:1,speed:2}];p.clips.push(c);const before=await engine.renderProjectFrame(p,2000,320,180),after=await engine.renderProjectFrame(p,3000,320,180);assert.ok(before[0]>220&&before[2]<20);assert.ok(after[2]>220&&after[0]<20);const out=join(dir,'ramp.mp4');await engine.exportTimeline(p,out,{preset:'software'});const f=await engine.extractFrameRgba(out,3000,320,180);assert.ok(f[2]>220&&f[0]<20);assert.ok(Math.abs((await engine.probe(out)).durationMs-duration(c))<100);
  }finally{await engine.dispose();rmSync(dir,{recursive:true,force:true});}
});
