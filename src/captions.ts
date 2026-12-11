import type {Caption,Project} from './schema.ts';
export type CaptionFormat='srt'|'vtt'|'txt';
export type CaptionAppearance=Pick<Caption,'style'|'position'|'x'|'y'|'fontSize'|'maxWidth'|'animation'>;
export function findCaptions(project:Project,query=''):Caption[]{
  const needle=query.trim().toLowerCase();return project.captions.filter(c=>!needle||c.text.toLowerCase().includes(needle)).sort((a,b)=>a.startMs-b.startMs||a.endMs-b.endMs||a.id.localeCompare(b.id));
}
function stamp(ms:number,separator:string):string{const n=Math.round(ms);return `${String(Math.floor(n/3600000)).padStart(2,'0')}:${String(Math.floor(n/60000)%60).padStart(2,'0')}:${String(Math.floor(n/1000)%60).padStart(2,'0')}${separator}${String(n%1000).padStart(3,'0')}`;}
export function captionDocument(project:Project,format:CaptionFormat):string{
  if(!['srt','vtt','txt'].includes(format))throw new Error('Choose srt, vtt or txt');
  const captions=findCaptions(project);
  if(format==='txt')return captions.map(c=>c.text).join('\n')+(captions.length?'\n':'');
  const separator=format==='srt'?',':'.';
  return (format==='vtt'?'WEBVTT\n\n':'')+captions.map((c,i)=>`${i+1}\n${stamp(c.startMs,separator)} --> ${stamp(c.endMs,separator)}\n${format==='vtt'?c.text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'):c.text}\n`).join('\n');
}
export function captionAppearance(c:Caption):CaptionAppearance{return {...(c.animation?{animation:{enter:c.animation.enter,exit:c.animation.exit,inMs:c.animation.inMs,outMs:c.animation.outMs}}:{}),style:c.style,position:c.position,fontSize:c.fontSize??59.4,maxWidth:c.maxWidth??.8,...(c.x!==undefined?{x:c.x}:{}),...(c.y!==undefined?{y:c.y}:{})};}
