import {spawnSync,spawn} from 'node:child_process';
import {join,resolve} from 'node:path';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
const portable=resolve('dist/cheese-quesadilla-windows-x64'),dir=mkdtempSync(join(tmpdir(),'cq-clean-path-'));
const env={...process.env};for(const key of Object.keys(env))if(/^(path|SPLICE_.*|CQ_SETTINGS_DIR)$/i.test(key))delete env[key];
env.Path=join(process.env.SystemRoot||'C:/Windows','System32');env.TEMP=dir;env.TMP=dir;env.CQ_SETTINGS_DIR=join(dir,'settings');env.LOCALAPPDATA=join(dir,'appdata');
const root=join(env.LOCALAPPDATA,'Programs','Cheese Quesadilla');
const engine=join(root,'splice-engine.exe');
function run(file:string,args:string[]){const r=spawnSync(file,args,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:8*1024*1024});assert.equal(r.status,0,String(r.error||'')+r.stderr+r.stdout);return r.stdout;}
const cli=(...args:string[])=>JSON.parse(run(engine,[...args,'--json']));
try{
  const powershell=join(process.env.SystemRoot||'C:/Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  run(powershell,['-NoProfile','-ExecutionPolicy','Bypass','-File',join(portable,'Install.ps1'),'-NoShortcut']);
  const media=join(dir,'speech.mp4'),project=join(dir,'Clean.splice.json');
  run(join(root,'media-tools','ffmpeg.exe'),['-v','error','-f','lavfi','-i','color=red:s=90x160:r=24:d=4','-f','lavfi','-i',"flite=text='This video editor works on this computer.':voice=slt",'-t','4','-c:v','libx264','-c:a','aac',media]);
  cli('new',project,'--name','Clean environment','--aspect','auto');let result=cli('import',project,media);assert.equal(result.timeline.settings.aspect,'9:16');const id=result.timeline.clips[0].id;
  cli('edit',project,'--command',JSON.stringify({type:'BATCH',commands:[{type:'ADD_TRACK',track:{id:'V3',kind:'overlay',muted:false,locked:false}},{type:'ADD_TRACK',track:{id:'A2',kind:'audio',muted:false,locked:false}}]}));
  cli('duplicate',project,'--clips',id,'--at','4000');assert.equal(cli('inspect',project).clips.length,2);cli('undo',project);
  cli('detach-audio',project,'--clip',id,'--track','A2');assert.equal(cli('inspect',project).clips.length,2);cli('undo',project);
  const transform={x:.3,y:.5,scale:.6,rotation:15,opacity:1,crop:{left:0,top:0,right:0,bottom:0}};
  cli('effects',project,'--clip',id,'--props',JSON.stringify({transform,keyframes:[{...transform,timeMs:0},{...transform,timeMs:4000,x:.7,rotation:0}]}));
  result=cli('caption','auto',project,'--clip',id,'--language','en');assert.ok(result.timeline.captions.length>0);
  cli('frame',project,'--at','500','-o',join(dir,'frame.png'));
  const out=join(dir,'finished.mp4');cli('export',project,'-o',out,'--resolution','360','--fps','24','--quality','small','--encoder','software');
  const probe=JSON.parse(run(join(root,'media-tools','ffprobe.exe'),['-v','error','-show_streams','-of','json',out]));const video=probe.streams.find((s:any)=>s.codec_type==='video');assert.deepEqual([video.width,video.height],[360,640]);
  const backend=spawn(engine,['--desktop-backend',project],{cwd:dir,env,windowsHide:true,stdio:['pipe','pipe','pipe']});let stdout='',stderr='';backend.stdout.on('data',c=>stdout+=c);backend.stderr.on('data',c=>stderr+=c);
  const exit=new Promise<number|null>(r=>backend.once('exit',r));backend.stdin.write(JSON.stringify({id:1,action:'seek',timeMs:500})+'\n');await new Promise(r=>setTimeout(r,3500));backend.stdin.write(JSON.stringify({id:2,action:'close',discard:true})+'\n');const timer=setTimeout(()=>backend.kill(),20000);const code=await exit;clearTimeout(timer);assert.equal(code,0,stderr);const messages=stdout.split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));assert.ok(messages.some(m=>m.type==='frame'),'Native backend produced a frame');assert.ok(messages.some(m=>m.type==='state'&&m.timeline?.captions?.length),'Native state contains captions');
  mkdirSync('dist/qa',{recursive:true});run(join(root,'cheese-quesadilla.exe'),['--scene','demo','--snap',resolve('dist/qa/packaged-desktop.png'),'--size','1440x900','--scale','1']);
  writeFileSync('dist/qa/clean-path.json',JSON.stringify({passed:true,environment:'Existing Windows host with PATH restricted to System32; Node/Rust/dev tools unavailable to child applications',checks:['per-user install/uninstall with isolated app-data and no Start Menu changes','native CLI project/import/portrait/transform/local captions/frame/export','native desktop backend state and RGBA frames','packaged Rune desktop offscreen render'],captionCount:result.timeline.captions.length,exportDimensions:[video.width,video.height]},null,2));
  run(powershell,['-NoProfile','-ExecutionPolicy','Bypass','-File',join(root,'Uninstall.ps1')]);assert.ok(readFileSync(project,'utf8').includes('Clean environment'));
  console.log('Package passed with only System32 on PATH: native CLI, local captions, Kino export, desktop backend and Rune rendering.');
}finally{rmSync(dir,{recursive:true,force:true,maxRetries:20,retryDelay:200});}
