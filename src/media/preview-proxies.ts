import {createHash} from 'node:crypto';
import {existsSync,statSync,mkdirSync,mkdtempSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {execute} from './process.ts';
import {TaskToken} from './tasks.ts';
export interface PreviewSegment {path:string;startMs:number;endMs:number}
// Derived media only: original source ranges and all animation clocks stay intact.
function descriptor(source:string,timeMs:number,lengthMs:number,fps:number,cache:string){const startMs=Math.floor(Math.max(0,Math.min(lengthMs-1,timeMs))/4000)*4000,endMs=Math.min(lengthMs,startMs+4000),rate=Math.min(60,Math.max(1,fps||30)),stat=statSync(source);const key=createHash('sha256').update(JSON.stringify(['segment-v1',source,stat.size,stat.mtimeMs,startMs,endMs,rate])).digest('hex').slice(0,24);return {key,path:join(cache,`${key}.preview.mp4`),startMs,endMs,rate};}
export class PreviewProxies {
  pending=new Map<string,Promise<PreviewSegment>>();token=new TaskToken();
  cached(source:string,timeMs:number,lengthMs:number,fps:number,cache:string):PreviewSegment|undefined{const d=descriptor(source,timeMs,lengthMs,fps,cache);return existsSync(d.path)?{path:d.path,startMs:d.startMs,endMs:d.endMs}:undefined;}
  async get(source:string,timeMs:number,lengthMs:number,fps:number,cache:string):Promise<PreviewSegment>{
    this.token.check();const {key,path,startMs,endMs,rate}=descriptor(source,timeMs,lengthMs,fps,cache),segment={path,startMs,endMs};
    if(existsSync(path))return segment;const previous=this.pending.get(key);if(previous)return previous;
    const work=async():Promise<PreviewSegment>=>{mkdirSync(cache,{recursive:true});const dir=mkdtempSync(join(cache,'segment-')),temp=join(dir,'preview.mp4');try{await execute('ffmpeg',['-v','error','-y','-threads','2','-ss',String(startMs/1000),'-i',source,'-t',String((endMs-startMs)/1000),'-an','-sn','-filter_threads','1','-vf',`scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=${rate}`,'-c:v','libx264','-threads','2','-preset','ultrafast','-crf','28','-g','1',temp],undefined,this.token);this.token.check();if(!existsSync(path))renameSync(temp,path);return segment;}finally{rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}};
    const promise=work().finally(()=>this.pending.delete(key));this.pending.set(key,promise);return promise;
  }
  async close():Promise<void>{this.token.cancel();await Promise.all([...this.pending.values()].map(p=>p.catch(()=>{})));}
}
