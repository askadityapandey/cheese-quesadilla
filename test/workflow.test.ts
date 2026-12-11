import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createProject,createClip,defaultTransform,transformAt,parseSrt,validateProject} from '../src/schema.ts';
import {createHistory,dispatch,reduceProject} from '../src/state.ts';
import {captionDocument,findCaptions} from '../src/captions.ts';
import {saveCaptionPreset,captionPresets} from '../src/presets.ts';
import {Session} from '../src/session.ts';
import {DesktopSession} from '../src/desktop.ts';
import {KinoRenderEngine} from '../src/media/kino-engine.ts';
import {execute} from '../src/media/process.ts';
import {resolve} from 'node:path';
process.env.CQ_SETTINGS_DIR=join(tmpdir(),`cq-workflow-settings-${process.pid}`);
function project(){const p=createProject('Workflow');p.settings.autoAspect=false;p.assets.push({id:'a',path:'source.mp4',kind:'video',durationMs:8000,hasAudio:true,width:320,height:180});p.clips.push(createClip('a',p.assets[0]),{...createClip('b',p.assets[0],'V2'),sourceOutMs:2000});p.captions.push({id:'t2',startMs:2300,endMs:3300,text:'HELLO — नमस्ते',style:'minimal',position:'bottom'},{id:'t1',startMs:1500,endMs:2500,text:'First\nsecond line',style:'bold-box',position:'center'});return p;}

test('markers and clip labels are undoable, validate atomically, and retain agent review',()=>{
  const p=project();let h=dispatch(createHistory(p),{type:'UPSERT_MARKER',marker:{id:'marker_1',timeMs:1500,label:'Beat'},origin:'agent'});assert.ok(h.lastAgentBatch.includes('marker_1'));
  h=dispatch(h,{type:'UPDATE_CLIP_PROPS',clipId:'a',props:{label:'Opening shot'},origin:'human'});const rejected=dispatch(h,{type:'REJECT_AGENT_BATCH',origin:'human'});assert.equal(rejected.project.markers?.length||0,0);assert.equal(rejected.project.clips[0].label,'Opening shot');
  assert.equal(dispatch(h,{type:'UNDO'}).project.clips[0].label,undefined);assert.throws(()=>reduceProject(p,{type:'UPSERT_MARKER',marker:{id:'bad',timeMs:-1,label:'Bad'}}),/marker/);assert.throws(()=>reduceProject(p,{type:'UPDATE_CLIP_PROPS',clipId:'a',props:{label:'x'.repeat(121)}}),/label/);
});

test('selective attributes preserve source media/timing, stretch animation, honor locks and undo once',()=>{
  const p=project(),source=p.clips[0];source.volume=.3;source.audioFadeOutMs=3000;source.colour={brightness:.2,contrast:1.1,saturation:.5};source.keyframes=[{...defaultTransform(),timeMs:0,x:.2,easing:'ease-in'},{...defaultTransform(),timeMs:8000,x:.8}];
  const result=dispatch(createHistory(p),{type:'PASTE_ATTRIBUTES',source,clipIds:['b'],groups:['animation','colour']});const target=result.project.clips[1];assert.equal(target.volume,1);assert.equal(target.sourceOutMs,2000);assert.equal(target.assetId,'a');assert.equal(target.keyframes?.[1].timeMs,2000);assert.equal(target.keyframes?.[0].easing,'ease-in');assert.equal(target.colour?.saturation,.5);assert.equal(result.past.length,1);assert.deepEqual(dispatch(result,{type:'UNDO'}).project,p);
  p.tracks.find(t=>t.id==='V2')!.locked=true;assert.equal(reduceProject(p,{type:'PASTE_ATTRIBUTES',source,clipIds:['a','b'],groups:['audio']}),p);
});

test('easing remains mathematically consistent across trims, split and speed changes',()=>{
  const p=project(),c=p.clips[0];c.keyframes=[{...defaultTransform(),timeMs:0,x:0,easing:'ease-in-out'},{...defaultTransform(),timeMs:8000,x:1}];assert.equal(transformAt(c,2000).x,.125);
  const trimmed=reduceProject(reduceProject(p,{type:'TRIM_IN',clipId:'a',sourceMs:1000}),{type:'TRIM_OUT',clipId:'a',sourceMs:7000});for(const at of [0,500,1750,3000,5500,6000])assert.ok(Math.abs(transformAt(trimmed.clips[0],at).x-transformAt(c,at+1000).x)<1e-8,`trim at ${at}`);
  const split=reduceProject(p,{type:'SPLIT_AT_PLAYHEAD',clipId:'a',timeMs:3000});for(const part of split.clips.filter(c=>c.trackId==='V1'))for(const at of [0,500,1000])assert.ok(Math.abs(transformAt(part,at).x-transformAt(c,part.timelineStartMs+at).x)<1e-8);
  const sped=reduceProject(p,{type:'UPDATE_CLIP_PROPS',clipId:'a',props:{speed:2}});assert.ok(Math.abs(transformAt(sped.clips[0],1000).x-.125)<1e-8);assert.throws(()=>validateProject({...p,clips:[{...c,keyframes:[{...c.keyframes[0],easing:'unknown'}]}]}),/easing/);
});

test('caption search and exports preserve chronological order, overlaps, Unicode and exact milliseconds',()=>{
  const p=project();assert.equal(findCaptions(p,'hello')[0].id,'t2');assert.equal(findCaptions(p,'नमस्ते')[0].id,'t2');assert.equal(findCaptions(p,'missing').length,0);
  const parsed=parseSrt(captionDocument(p,'srt'));assert.deepEqual(parsed.map(c=>[c.startMs,c.endMs,c.text]),findCaptions(p).map(c=>[c.startMs,c.endMs,c.text]));assert.ok(captionDocument(p,'vtt').startsWith('WEBVTT\n\n1\n00:00:01.500'));assert.ok(captionDocument(p,'txt').includes('नमस्ते'));assert.throws(()=>captionDocument(p,'exe' as any),/srt/);
});

test('bulk caption appearance preserves text/times, resets placement presets and respects a locked track',()=>{
  const p=project();p.captions[0].x=.2;p.captions[0].y=.3;const h=dispatch(createHistory(p),{type:'STYLE_CAPTIONS',props:{style:'minimal',position:'top',fontSize:72,maxWidth:.7}});assert.deepEqual(h.project.captions.map(c=>[c.text,c.startMs,c.endMs]),p.captions.map(c=>[c.text,c.startMs,c.endMs]));assert.equal(h.project.captions[0].x,undefined);assert.equal(h.project.captions[0].fontSize,72);assert.deepEqual(dispatch(h,{type:'UNDO'}).project,p);
  p.tracks.find(t=>t.id==='T1')!.locked=true;assert.equal(reduceProject(p,{type:'STYLE_CAPTIONS',props:{fontSize:90}}),p);
});

test('caption export protects projects/media and never changes history or saves the edit',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-subtitle-export-')),path=join(dir,'film.splice.json'),p=project();writeFileSync(path,JSON.stringify(p));const s=new Session(path);
  try{const before=readFileSync(path,'utf8'),history=s.history;const out=s.exportCaptions(join(dir,'captions.srt'),'srt');assert.equal(s.history,history);assert.equal(readFileSync(path,'utf8'),before);assert.throws(()=>s.exportCaptions(path,'srt',true),/cannot overwrite/);assert.throws(()=>s.exportCaptions(out,'srt'),/exist/i);assert.ok(readFileSync(out,'utf8').includes('नमस्ते'));}
  finally{await s.engine.dispose?.();rmSync(dir,{recursive:true,force:true});}
});

test('saved caption appearances are reusable between projects and reject corrupt properties',()=>{
  saveCaptionPreset('Social',{style:'bold-box',position:'bottom',fontSize:65,maxWidth:.8});assert.equal(captionPresets().find(p=>p.name==='Social')?.props.fontSize,65);saveCaptionPreset('social',{style:'minimal',position:'top',fontSize:80,maxWidth:.6});assert.equal(captionPresets().filter(p=>p.name.toLowerCase()==='social').length,1);assert.throws(()=>saveCaptionPreset('bad',{style:'minimal',position:'top',fontSize:-1,maxWidth:.6}),/placement/);
});

test('pasting dense animation onto a very short clip retains its first and final poses',()=>{
  const p=project(),source=p.clips[0];source.keyframes=[{...defaultTransform(),timeMs:0,x:0},{...defaultTransform(),timeMs:7000,x:.2},{...defaultTransform(),timeMs:8000,x:1}];p.clips[1].sourceOutMs=1;
  const result=reduceProject(p,{type:'PASTE_ATTRIBUTES',source,clipIds:['b'],groups:['animation']});assert.deepEqual(result.clips[1].keyframes?.map(k=>[k.timeMs,k.x]),[[0,0],[1,1]]);
});

test('agent caption search is read-only and subtitle export retains human approval',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-caption-agent-')),studio=new DesktopSession(join(dir,'p.json'),()=>{});studio.session.history=createHistory(project());let frames=0;studio.playback.requestFrame=async()=>{frames++;};
  try{const history=studio.session.history;assert.equal(studio.controller.perform('find_captions',{query:'hello'}),'');assert.equal(studio.controller.captionMatches[0].id,'t2');assert.equal(studio.session.history,history);assert.equal(frames,0);const output=join(dir,'out.srt');assert.equal(studio.controller.allow({ref:'session',action:'export_captions',args:[JSON.stringify({outputPath:output,format:'srt'})]}),false);assert.equal(existsSync(output),false);await studio.request({id:1,action:'approve',timeMs:studio.approvalId});assert.ok(existsSync(output));assert.equal(studio.session.history,history);studio.session.edit({type:'UPDATE_CAPTION',id:'t2',props:{text:'Goodbye'}});assert.equal(studio.controller.captionMatches.length,0,'Search results stay current after edits');}
  finally{studio.dispose(false);await studio.session.engine.dispose?.();rmSync(dir,{recursive:true,force:true});}
});

test('desktop copy/paste attributes and caption export use shared commands without copying media',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-attributes-')),messages:any[]=[],studio=new DesktopSession(join(dir,'p.json'),m=>messages.push(m));studio.session.history=createHistory(project());studio.session.engine.renderProjectFrame=async(_p,_at,w,h)=>new Uint8Array(w*h*4);
  try{studio.session.project.clips[0].colour={brightness:.1,contrast:1,saturation:0};await studio.request({id:1,action:'copy_attributes',clipId:'a'});await studio.request({id:2,action:'paste_attributes',clipIds:['b'],groups:['colour']});assert.equal(studio.session.project.clips[1].colour?.saturation,0);assert.equal(studio.session.history.past.length,1);await studio.request({id:3,action:'export_captions',path:join(dir,'captions.vtt'),format:'vtt'});assert.equal(messages.find(m=>m.id===3).ok,true);assert.ok(readFileSync(join(dir,'captions.vtt'),'utf8').startsWith('WEBVTT'));}
  finally{studio.dispose(false);await studio.session.engine.dispose?.();rmSync(dir,{recursive:true,force:true});}
});

test('CLI marker, attribute and subtitle commands compose; read/export actions do not save',()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-workflow-cli-')),path=join(dir,'film.splice.json');writeFileSync(path,JSON.stringify(project()));
  const cli=(...args:string[])=>{const r=spawnSync(process.execPath,[resolve('src/index.ts'),...args,'--json','--cache-dir',join(dir,'cache')],{encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(r.status,0,r.stdout+r.stderr);return JSON.parse(r.stdout);};
  try{cli('marker','add',path,'--at','1500','--label','Beat');assert.equal(cli('marker','list',path).markers[0].label,'Beat');cli('effects',path,'--clip','a','--props',JSON.stringify({colour:{brightness:0,contrast:1,saturation:0}}));cli('paste-attributes',path,'--from','a','--clips','b','--groups','colour');assert.equal(cli('inspect',path).clips[1].colour.saturation,0);const before=readFileSync(path,'utf8');assert.equal(cli('caption','find',path,'--query','hello').captions.length,1);cli('caption','export',path,'-o',join(dir,'out.srt'));assert.equal(readFileSync(path,'utf8'),before);}
  finally{rmSync(dir,{recursive:true,force:true});}
});

test('real Kino renders eased motion and colour identically through preview and export',{timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-grade-motion-')),image=join(dir,'source.png'),engine=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache'));
  try{await execute('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=160x90','-frames:v','1',image]);const p=createProject();Object.assign(p.settings,{width:320,height:180,autoAspect:false});p.assets.push({id:'a',path:image,kind:'image',durationMs:1000,hasAudio:false,width:160,height:90});const c=createClip('a',p.assets[0]);c.colour={brightness:.1,contrast:1,saturation:0};c.keyframes=[{...defaultTransform(),timeMs:0,x:.2,scale:.2,easing:'ease-in'},{...defaultTransform(),timeMs:1000,x:.8,scale:.2}];p.clips.push(c);
    const preview=await engine.renderProjectFrame(p,250,320,180),x=Math.round(transformAt(c,250).x*320),i=(90*320+x)*4;assert.ok(preview[i]>40);assert.ok(Math.abs(preview[i]-preview[i+1])<3&&Math.abs(preview[i+1]-preview[i+2])<3,'Saturation zero makes neutral pixels');assert.equal(preview[(90*320+120)*4],0,'Ease-in is behind linear position at quarter time');const output=join(dir,'edited.mp4');await engine.exportTimeline(p,output,{preset:'software',fps:20});const exported=await engine.extractFrameRgba(output,250,320,180);let error=0;for(let j=0;j<preview.length;j++)if(j%4!==3)error+=Math.abs(preview[j]-exported[j]);assert.ok(error/(320*180*3)<8);
  }finally{await engine.dispose();rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});
