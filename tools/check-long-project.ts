// Opt-in check against a real phone source; never writes the input project/media.
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {createProject,createClip,defaultTransform,projectDuration} from '../src/schema.ts';
import {execute} from '../src/media/process.ts';
import {KinoRenderEngine} from '../src/media/kino-engine.ts';
const input=resolve(process.argv[2]||'project.splice.json'),saved=JSON.parse(readFileSync(input,'utf8'));
const asset=saved.assets.find((a:any)=>a.kind==='video');if(!asset)throw new Error('Supply a project with a real video source');
const work=mkdtempSync(join(tmpdir(),'cq-long-check-')),engine=new KinoRenderEngine(input,join(work,'cache'));
try{
  const p=createProject('Long-project verification');p.settings.autoAspect=false;p.assets.push({...asset,path:resolve(dirname(input),asset.path)});
  const landscape=join(work,'landscape.mp4');await execute('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=640x360:r=24:d=2','-c:v','libx264','-preset','ultrafast',landscape]);p.assets.push({id:'landscape',path:landscape,kind:'video',durationMs:2000,width:640,height:360,fps:24,hasAudio:false});
  let time=0;for(let i=0;i<24;i++){const c=createClip(`phone_${i}`,p.assets[0],'V1',time);c.fit=i%2?'cover':'contain';p.clips.push(c);time+=asset.durationMs;const wide=createClip(`wide_${i}`,p.assets[1],'V1',time);p.clips.push(wide);time+=2000;}
  p.assets.push({...p.assets[0],id:'broll'});for(let i=0;i<12;i++){const c=createClip(`overlay_${i}`,p.assets[2],'V2',i*150000+5000);c.sourceOutMs=5000;c.transform={...defaultTransform(),scale:.3,x:.75,y:.3};p.clips.push(c);p.captions.push({id:`text_${i}`,startMs:c.timelineStartMs,endMs:c.timelineStartMs+5000,text:`Layer ${i+1}`,style:'minimal',position:'bottom',x:.3,y:.7});}
  const timings:number[]=[];let seed=42;
  for(let i=0;i<64;i++){seed=(seed*1664525+1013904223)>>>0;const at=i<24?i*asset.durationMs+100:seed%time,start=performance.now();const frame=await engine.renderProjectFrame(p,at,480,270);if(frame.length!==480*270*4)throw new Error('Incomplete frame');timings.push(performance.now()-start);if(engine.frameCache.size>32)throw new Error('Preview cache exceeded its bound');}
  const retainedFrames=engine.frameCache.size;
  const sample=createProject('Original-source export check');Object.assign(sample.settings,{width:640,height:360,autoAspect:false});sample.assets=[p.assets[0]];sample.clips=[createClip('sample',sample.assets[0])];sample.clips[0].sourceInMs=1000;sample.clips[0].sourceOutMs=3000;sample.clips[0].fit='contain';const out=join(work,'real-source.mp4');await engine.exportTimeline(sample,out,{preset:'software'});const a=await engine.renderProjectFrame(sample,500,320,180),b=await engine.extractFrameRgba(out,500,320,180);let error=0;for(let i=0;i<a.length;i++)if(i%4!==3)error+=Math.abs(a[i]-b[i]);const meanError=error/(320*180*3);if(meanError>20)throw new Error(`Preview/export mismatch: ${meanError}`);
  const sorted=timings.slice(1).sort((a,b)=>a-b),report={timelineMinutes:projectDuration(p)/60000,clips:p.clips.length,seeks:timings.length,firstSeekMs:timings[0],medianSeekMs:sorted[Math.floor(sorted.length/2)],p95SeekMs:sorted[Math.floor(sorted.length*.95)],cachedFrames:retainedFrames,exportedRealSourceSeconds:2,previewExportMeanChannelError:meanError,note:'Random-seek and original-source export check; not a continuous 30-minute playback or physical audio-device sync measurement.'};mkdirSync('dist/qa',{recursive:true});writeFileSync('dist/qa/long-project.json',JSON.stringify(report,null,2));console.log(report);
}finally{await engine.dispose();rmSync(work,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
