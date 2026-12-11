import {extname,join} from 'node:path';
import {execute} from './process.ts';
import type {TaskToken} from './tasks.ts';
export interface DeliveryOptions {format?:'mp4'|'mov'|'mkv'|'webm';codec?:'h264'|'hevc'|'vp9';videoBitrateMbps?:number;audio?:boolean;audioBitrateKbps?:number;sampleRate?:number;quality?:'small'|'standard'|'high'}
export function deliveryOptions(o:DeliveryOptions,output?:string):DeliveryOptions {
  const suffix=output?extname(output).slice(1).toLowerCase():'';const format=o.format||(suffix||'mp4');if(!['mp4','mov','mkv','webm'].includes(format))throw new Error('Choose MP4, MOV, MKV or WebM');
  if(suffix&&suffix!==format)throw new Error('Output extension must match the selected format');const codec=o.codec||(format==='webm'?'vp9':'h264');if(!['h264','hevc','vp9'].includes(codec)||format==='webm'&&codec!=='vp9'||['mp4','mov'].includes(format)&&codec==='vp9')throw new Error('Codec is not compatible with this container');
  if(o.videoBitrateMbps!==undefined&&(!Number.isFinite(o.videoBitrateMbps)||o.videoBitrateMbps<.1||o.videoBitrateMbps>200))throw new Error('Video bitrate must be 0.1–200 Mbps');
  if(o.audio!==undefined&&typeof o.audio!=='boolean')throw new Error('Invalid audio setting');if(o.audioBitrateKbps!==undefined&&![96,128,192,256,320].includes(o.audioBitrateKbps))throw new Error('Invalid audio bitrate');if(o.sampleRate!==undefined&&![44100,48000].includes(o.sampleRate))throw new Error('Invalid audio sample rate');
  if(format==='webm'&&o.sampleRate!==undefined&&o.sampleRate!==48000)throw new Error('WebM / Opus requires a 48000 Hz sample rate');
  return {...o,format:format as 'mp4',codec:codec as 'h264'};
}
export function needsDelivery(o:DeliveryOptions):boolean{return o.format!=='mp4'||o.codec!=='h264'||o.videoBitrateMbps!==undefined||o.audio===false||o.audioBitrateKbps!==undefined||o.sampleRate!==undefined;}
export async function deliverVideo(input:string,work:string,o:DeliveryOptions,totalMs:number,progress:(percent:number)=>void,token?:TaskToken):Promise<string>{
  if(!needsDelivery(o))return input;const output=join(work,`delivery.${o.format}`),args=['-v','error','-y','-i',input,'-map','0:v:0'];if(o.audio!==false)args.push('-map','0:a:0?');
  const encode=o.codec!=='h264'||o.videoBitrateMbps!==undefined;if(encode){const crf=o.quality==='small'?28:o.quality==='standard'?22:18;args.push('-threads','2','-c:v',o.codec==='hevc'?'libx265':o.codec==='vp9'?'libvpx-vp9':'libx264','-pix_fmt','yuv420p');if(o.codec==='hevc')args.push('-preset','fast','-x265-params','pools=2:frame-threads=2');if(o.codec==='h264')args.push('-preset','veryfast');if(o.codec==='vp9')args.push('-deadline','good','-cpu-used','4');if(o.videoBitrateMbps!==undefined)args.push('-b:v',`${o.videoBitrateMbps}M`);else {args.push('-crf',String(o.codec==='vp9'?crf+10:crf));if(o.codec==='vp9')args.push('-b:v','0');}if(o.codec==='hevc'&&['mp4','mov'].includes(o.format!))args.push('-tag:v','hvc1');}else args.push('-c:v','copy');
  if(o.audio===false)args.push('-an');else args.push('-c:a',o.format==='webm'?'libopus':'aac','-b:a',`${o.audioBitrateKbps||192}k`,'-ar',String(o.sampleRate||48000));
  if(['mp4','mov'].includes(o.format!))args.push('-movflags','+faststart');args.push('-progress','pipe:1',output);await execute('ffmpeg',args,line=>{if(line.startsWith('out_time_us='))progress(Math.min(100,+line.slice(12)/10/Math.max(1,totalMs)));},token);return output;
}
