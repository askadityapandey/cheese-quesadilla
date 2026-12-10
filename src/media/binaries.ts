import {existsSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
export function mediaDirectory():string{
  const options=[process.env.SPLICE_MEDIA_DIR||'',join(dirname(process.execPath),'media-tools'),resolve('dist/media-tools')];
  return options.find(path=>path.length>0&&existsSync(join(path,process.platform==='win32'?'ffmpeg.exe':'ffmpeg')))||'';
}
export function mediaTool(name:string):string{const dir=mediaDirectory();return dir?join(dir,name+(process.platform==='win32'?'.exe':'')):name;}
export function mediaEnvironment():Record<string,string|undefined>{const env={...process.env},dir=mediaDirectory();if(dir){const key=Object.keys(env).find(k=>k.toLowerCase()==='path')||'PATH';env[key]=dir+(process.platform==='win32'?';':':')+(env[key]||'');}return env;}
