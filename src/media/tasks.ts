import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
export class TaskToken {
  cancelled=false; handlers=new Set<()=>void>();
  check():void{if(this.cancelled)throw new Error('Cancelled');}
  cancel():void{if(this.cancelled)return;this.cancelled=true;for(const handler of this.handlers)handler();}
}
export function terminateTree(child:ChildProcess):Promise<void>{
  return new Promise(done=>{
    if(child.exitCode!==null){done();return;}
    child.once('close',()=>done());
    if(process.platform==='win32'&&child.pid){const killer=spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});killer.on('error',()=>child.kill());killer.on('close',()=>{if(child.exitCode===null)child.kill();});}
    else if(child.pid){try{process.kill(-child.pid,'SIGTERM');}catch{child.kill();}}else child.kill();
  });
}
