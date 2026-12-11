import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {speedAt} from '../timing.ts';
import type {Clip,Span} from '../schema.ts';
import {escapeFilterPath} from './renderer.ts';
export function tempoFilters(c:Clip,work:string):string[]{
  if(!c.speedRamp?.length){let speed=c.speed;const chain:string[]=[];while(speed<.5){chain.push('atempo=0.5');speed*=2;}while(speed>2){chain.push('atempo=2');speed/=2;}chain.push(`atempo=${speed}`);return chain;}
  const length=c.sourceOutMs-c.sourceInMs,step=Math.max(20,Math.ceil(length/12000)),commands:string[]=[];
  for(let ms=0;ms<length;ms+=step)commands.push(`${(ms/1000).toFixed(6)} rubberband tempo ${speedAt(c.speedRamp,(ms+step*.5)/length).toFixed(8)};`);
  const file=join(work,'tempo.commands');writeFileSync(file,commands.join('\n'));
  return [`asendcmd=f='${escapeFilterPath(file)}'`,`rubberband=tempo=${c.speedRamp[0].speed}:smoothing=off:pitchq=consistency`];
}
export function speechSpans(silences:Span[],length:number):Span[]{let at=0;const spans:Span[]=[];for(const s of [...silences,{startMs:length,endMs:length}].sort((a,b)=>a.startMs-b.startMs)){if(s.startMs>at)spans.push({startMs:at,endMs:Math.min(length,s.startMs)});at=Math.max(at,s.endMs);}return spans.filter(s=>s.endMs>s.startMs);}
export function duckExpression(spans:Span[],amountDb:number,attackMs:number,releaseMs:number):string{
  const gain=10**(amountDb/20);let expressions:string[]=[];
  // Merge nearby speech first, keeping the expression bounded on long recordings.
  const merged:Span[]=[];for(const s of spans.sort((a,b)=>a.startMs-b.startMs)){const last=merged[merged.length-1];if(last&&s.startMs<=last.endMs+releaseMs)last.endMs=Math.max(last.endMs,s.endMs);else merged.push({...s});}
  for(const s of merged){const a=s.startMs/1000,b=s.endMs/1000,attack=Math.max(.001,attackMs/1000),release=Math.max(.001,releaseMs/1000);const weight=`min(1,max(0,(t-${a-attack})/${attack}))*min(1,max(0,(${b+release}-t)/${release}))`;expressions.push(`1-${1-gain}*(${weight})`);}
  if(!expressions.length)return '1';while(expressions.length>1){const next:string[]=[];for(let i=0;i<expressions.length;i+=2)next.push(i+1<expressions.length?`min(${expressions[i]},${expressions[i+1]})`:expressions[i]);expressions=next;}return expressions[0];
}
export function audioFingerprint(values:unknown):string{return createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0,24);}
