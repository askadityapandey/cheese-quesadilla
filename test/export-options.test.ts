import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {deliveryOptions} from '../src/media/delivery.ts';
import {exportProject} from '../src/media/renderer.ts';
import {createProject,createClip} from '../src/schema.ts';
import {KinoRenderEngine} from '../src/media/kino-engine.ts';
import {execute} from '../src/media/process.ts';
test('export validates codec/container pairs, extension, video bitrate and audio settings',()=>{
  assert.equal(deliveryOptions({},'video.webm').codec,'vp9');assert.equal(deliveryOptions({codec:'hevc'},'video.mov').format,'mov');
  for(const o of [{format:'webm',codec:'h264'},{format:'mp4',codec:'vp9'},{videoBitrateMbps:0},{videoBitrateMbps:Infinity},{sampleRate:123},{audioBitrateKbps:999},{audio:'yes'},{format:'webm',sampleRate:44100}])assert.throws(()=>deliveryOptions(o as any));
  assert.throws(()=>deliveryOptions({format:'mov'},'out.mp4'),/extension/);assert.throws(()=>exportProject(createProject(),{fps:121}),/frame/);
});
test('Kino exports real MP4, MOV, MKV and WebM with selected codecs, FPS and audio settings',{timeout:120000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-delivery-')),e=new KinoRenderEngine(join(dir,'p.json'),join(dir,'cache'));
  try{const source=join(dir,'source.mp4');await execute('ffmpeg',['-v','error','-f','lavfi','-i','color=red:s=160x90:r=30:d=1','-f','lavfi','-i','sine=frequency=440:duration=1','-c:v','libx264','-c:a','aac','-shortest',source]);const p=createProject();Object.assign(p.settings,{width:320,height:180,fps:30});p.assets.push({id:'a',path:source,kind:'video',durationMs:1000,width:160,height:90,hasAudio:true});p.clips.push(createClip('c',p.assets[0]));
    for(const [format,codec,audio] of [['mp4','h264',false],['mov','hevc',true],['mkv','h264',true],['webm','vp9',true]] as const){const out=join(dir,`out.${format}`);const percents:number[]=[];await e.exportTimeline(p,out,{format,codec,audio,preset:'software',fps:25,quality:'standard',audioBitrateKbps:128,sampleRate:format==='mov'?44100:48000,...(format==='mp4'?{videoBitrateMbps:.4}:{}),onProgress:p=>percents.push(p.percent)});const probe=JSON.parse((await execute('ffprobe',['-v','error','-show_streams','-show_format','-of','json',out])).stdout.toString()),v=probe.streams.find((s:any)=>s.codec_type==='video'),a=probe.streams.find((s:any)=>s.codec_type==='audio');assert.equal(v.codec_name,codec);assert.equal(v.avg_frame_rate,'25/1');assert.deepEqual([v.width,v.height],[320,180]);assert.equal(!!a,audio);if(a){assert.equal(a.codec_name,format==='webm'?'opus':'aac');assert.equal(+a.sample_rate,format==='mov'?44100:48000);}assert.ok(Math.abs(+probe.format.duration-1)<.15);assert.ok(percents.every((v,i)=>!i||v>=percents[i-1]));assert.equal(percents.at(-1),100);}
    const out=join(dir,'keep.webm');writeFileSync(out,'keep');await assert.rejects(e.exportTimeline(p,out,{format:'webm',codec:'h264',overwrite:true}),/compatible/);assert.equal(readFileSync(out,'utf8'),'keep');const cancelled=e.exportTimeline(p,out,{format:'webm',codec:'vp9',overwrite:true,preset:'software',onProgress:p=>{if(p.percent>=80)e.cancelExport().catch(()=>{});}});await assert.rejects(cancelled,/Cancelled/);assert.equal(readFileSync(out,'utf8'),'keep');assert.equal(p.settings.fps,30);
  }finally{await e.dispose();rmSync(dir,{recursive:true,force:true});}
});
