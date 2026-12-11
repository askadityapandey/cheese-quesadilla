import {spawn} from 'node:child_process';
import type {ChildProcess} from 'node:child_process';
import {mkdirSync,mkdtempSync,existsSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {mediaTool} from './binaries.ts';
import {terminateTree} from './tasks.ts';
export interface AudioDevice {id:string;name:string}
export class AudioRecorder {
  child:ChildProcess|null=null;work='';done:Promise<string>|null=null;error='';
  async devices():Promise<AudioDevice[]>{
    if(process.platform!=='win32')return [{id:'default',name:'Default microphone'}];
    return new Promise((resolve,reject)=>{const child=spawn(mediaTool('ffmpeg'),['-hide_banner','-list_devices','true','-f','dshow','-i','dummy'],{windowsHide:true,stdio:['ignore','ignore','pipe']});let stderr='';child.stderr!.on('data',c=>stderr+=c);child.once('error',reject);child.once('close',()=>{const devices:AudioDevice[]=[];for(const line of stderr.split('\n')){const m=/"(.*)"\s+\(audio\)/.exec(line);if(m&&!devices.some(d=>d.id===m[1]))devices.push({id:m[1],name:m[1]});}resolve(devices);});});
  }
  start(cache:string,device:string,seconds=3600,testSource=false):void {
    if(this.child)throw new Error('A recording is already active');if(!device.trim())throw new Error('Choose a microphone');if(!Number.isFinite(seconds)||seconds<=0||seconds>3600)throw new Error('Recording must be between 0 and 3600 seconds');
    mkdirSync(cache,{recursive:true});this.work=mkdtempSync(join(cache,'voiceover-'));const work=this.work,temp=join(work,'recording.wav'),output=join(work,'voiceover.wav');
    const input=testSource?['-re','-f','lavfi','-i',device]:process.platform==='win32'?['-f','dshow','-i',`audio=${device}`]:process.platform==='darwin'?['-f','avfoundation','-i',`:${device==='default'?'0':device}`]:['-f','pulse','-i',device];
    const child=spawn(mediaTool('ffmpeg'),['-hide_banner','-v','error','-y',...input,'-t',String(seconds),'-vn','-ar','48000','-ac','1','-c:a','pcm_s16le',temp],{windowsHide:true,stdio:['pipe','ignore','pipe']});this.child=child;this.error='';this.cancelled=false;
    child.stdin!.on('error',()=>{});
    this.done=new Promise((resolve,reject)=>{child.stderr!.on('data',c=>this.error=(this.error+c.toString()).slice(-4000));child.once('error',reject);child.once('close',code=>{this.child=null;if(!this.cancelled&&code===0&&existsSync(temp)){renameSync(temp,output);resolve(output);}else{rmSync(work,{recursive:true,force:true,maxRetries:5});reject(new Error(this.cancelled?'Cancelled':`Microphone recording failed: ${this.error||code}`));}});});this.done.catch(()=>{});
  }
  async stop():Promise<string>{if(!this.done)throw new Error('No recording is active');if(this.child)this.child.stdin!.write('q\n');const result=await this.done;this.done=null;return result;}
  cancelled=false;
  async cancel():Promise<void>{this.cancelled=true;const child=this.child,done=this.done;if(child)await terminateTree(child);if(done)await done.catch(()=>{});this.child=null;this.done=null;if(this.work)rmSync(this.work,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
}
