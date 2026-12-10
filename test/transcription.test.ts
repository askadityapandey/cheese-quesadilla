import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execute} from '../src/media/process.ts';
import {captionModelPath} from '../src/media/transcription.ts';
import {FfmpegRenderEngine} from '../src/media/engine.ts';
import {Session} from '../src/session.ts';

test('local automatic captions transcribe real speech, respect clip timing, cache, and undo as one edit',{timeout:180000,skip:!captionModelPath()},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-speech-')),voice=join(dir,'speech.wav'),engine=new FfmpegRenderEngine(join(dir,'p.splice.json'),join(dir,"speech [a], user's")),s=new Session(join(dir,'p.splice.json'),engine);
  try{
    await execute('ffmpeg',['-v','error','-f','lavfi','-i',"flite=text='The quick brown fox jumps over the lazy dog. This is a simple video editor.':voice=slt",'-ar','16000','-ac','1','-y',voice]);
    await s.import(voice);s.edit({type:'MOVE_CLIP',clipId:s.selectedClipId,timeMs:2000});const before=s.history.past.length,progress:number[]=[];
    const count=await s.autoCaption(s.selectedClipId,'en',p=>progress.push(p));assert.ok(count>0);assert.equal(s.history.past.length,before+1);assert.match(s.project.captions.map(c=>c.text).join(' '),/brown|video|editor/i);assert.equal(progress.at(-1),100);
    assert.ok(s.project.captions.every(c=>c.startMs>=2000&&c.endMs<=2000+s.project.assets[0].durationMs));
    s.edit({type:'UNDO'});assert.equal(s.project.captions.length,0);s.edit({type:'REDO'});assert.equal(s.project.captions.length,count);
    const clip=s.project.clips[0],cached:number[]=[];await engine.transcribe(voice,{sourceInMs:clip.sourceInMs,sourceOutMs:clip.sourceOutMs,speed:clip.speed,language:'en',onProgress:p=>cached.push(p)});assert.deepEqual(cached,[100]);
  }finally{engine.cancelTranscription();rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});

test('local caption processing can be cancelled without adding captions',{timeout:90000,skip:!captionModelPath()},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'cq-speech-cancel-')),voice=join(dir,'speech.wav'),engine=new FfmpegRenderEngine(join(dir,'p.splice.json'),join(dir,'cache'));
  try{
    await execute('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=300:duration=20','-ar','16000','-y',voice]);
    const work=engine.transcribe(voice,{sourceInMs:0,sourceOutMs:20000,speed:1,language:'en'});const cancel=setTimeout(()=>engine.cancelTranscription(),100);
    await assert.rejects(work,/Cancelled/);clearTimeout(cancel);assert.equal(engine.speechToken,null);
  }finally{engine.cancelTranscription();rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});
