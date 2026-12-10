import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,statSync,rmSync,renameSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {execute} from './process.ts';
import type {TaskToken} from './tasks.ts';
import {escapeFilterPath} from './renderer.ts';
import {parseSrt} from '../schema.ts';
import type {Caption} from '../schema.ts';
export interface TranscriptionOptions {sourceInMs:number;sourceOutMs:number;speed:number;language?:string;onProgress?:(percent:number)=>void}
export function captionModelPath():string{
  const paths=[process.env.SPLICE_CAPTION_MODEL||'',join(dirname(process.execPath),'models','ggml-base.bin'),resolve(dirname(fileURLToPath(import.meta.url)),'../../dist/models/ggml-base.bin'),join(process.env.LOCALAPPDATA||tmpdir(),'cheese-quesadilla-models','ggml-base.bin')];
  return paths.find(path=>path.length>0&&existsSync(path))||'';
}
export async function transcribe(source:string,cacheDir:string,options:TranscriptionOptions,token:TaskToken):Promise<Caption[]>{
  const model=captionModelPath();if(!model)throw new Error('The local caption model is missing. Install the full Windows package or run npm run setup:captions.');
  const language=options.language||'auto';if(!/^(auto|[a-z]{2,3})$/.test(language))throw new Error('Invalid caption language');
  const info=statSync(source),weight=statSync(model),key=createHash('sha256').update(JSON.stringify([source,info.size,info.mtimeMs,model,weight.size,weight.mtimeMs,options.sourceInMs,options.sourceOutMs,options.speed,language])).digest('hex').slice(0,24);
  mkdirSync(cacheDir,{recursive:true});const cached=join(cacheDir,`${key}.captions.srt`);token.check();
  if(existsSync(cached)){options.onProgress?.(100);return parseSrt(readFileSync(cached,'utf8'));}
  const work=mkdtempSync(join(cacheDir,'transcribe-')),output=join(work,'captions.srt');
  try{
    const filters:string[]=[];let speed=options.speed;while(speed<0.5){filters.push('atempo=0.5');speed*=2;}while(speed>2){filters.push('atempo=2');speed/=2;}filters.push(`atempo=${speed}`,'aresample=16000',`whisper=model='${escapeFilterPath(model)}':language=${language}:queue=8:use_gpu=0:destination='${escapeFilterPath(output)}':format=srt:max_len=42`);
    const length=(options.sourceOutMs-options.sourceInMs)/options.speed;
    await execute('ffmpeg',['-hide_banner','-v','error','-nostdin','-ss',String(options.sourceInMs/1000),'-t',String((options.sourceOutMs-options.sourceInMs)/1000),'-i',source,'-vn','-af',filters.join(','),'-progress','pipe:1','-f','null','-'],line=>{if(line.startsWith('out_time_us='))options.onProgress?.(Math.min(99,Number(line.slice(12))/1000/length*100));},token);
    token.check();const text=existsSync(output)?readFileSync(output,'utf8'):'';const result=parseSrt(text);writeFileSync(cached+'.tmp',text);renameSync(cached+'.tmp',cached);options.onProgress?.(100);return result;
  }finally{rmSync(work,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
}
