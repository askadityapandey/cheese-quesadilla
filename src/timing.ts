export interface SpeedPoint {at:number;speed:number}
export interface TimedSource {sourceInMs:number;sourceOutMs:number;speed:number;speedRamp?:SpeedPoint[]}
function integral(a:number,b:number,span:number):number{return Math.abs(b-a)<1e-9?span/a:span*Math.log(b/a)/(b-a);}
export function sourceTimelineMs(c:TimedSource,sourceMs:number):number{
  const size=c.sourceOutMs-c.sourceInMs,offset=sourceMs-c.sourceInMs,keys=c.speedRamp||[];
  if(keys.length<2)return offset/c.speed;
  if(offset<0)return offset/keys[0].speed;const fraction=Math.max(0,Math.min(1,offset/size));let elapsed=0;
  for(let i=1;i<keys.length;i++){const a=keys[i-1],b=keys[i],end=Math.min(b.at,fraction);if(end>a.at){const v=a.speed+(b.speed-a.speed)*(end-a.at)/(b.at-a.at);elapsed+=integral(a.speed,v,(end-a.at)*size);}if(b.at>=fraction)break;}
  return elapsed+Math.max(0,offset-size)/keys[keys.length-1].speed;
}
export function sourceAt(c:TimedSource,elapsedMs:number):number{
  const size=c.sourceOutMs-c.sourceInMs,keys=c.speedRamp||[];if(keys.length<2)return c.sourceInMs+elapsedMs*c.speed;
  if(elapsedMs<0)return c.sourceInMs+elapsedMs*keys[0].speed;let time=elapsedMs;
  for(let i=1;i<keys.length;i++){const a=keys[i-1],b=keys[i],span=(b.at-a.at)*size,length=integral(a.speed,b.speed,span);if(time<=length){const delta=b.speed-a.speed;return c.sourceInMs+a.at*size+(Math.abs(delta)<1e-9?time*a.speed:span*a.speed*Math.expm1(time*delta/span)/delta);}time-=length;}
  return c.sourceOutMs;
}
export function speedAt(keys:SpeedPoint[],at:number):number {if(!keys.length)return 1;const right=keys.findIndex(k=>k.at>at);if(right<0)return keys[keys.length-1].speed;if(!right)return keys[0].speed;const a=keys[right-1],b=keys[right];return a.speed+(b.speed-a.speed)*(at-a.at)/(b.at-a.at);}
export function sliceSpeedRamp(c:TimedSource,from:number,to:number):SpeedPoint[]|undefined{
  if(!c.speedRamp?.length)return undefined;const size=c.sourceOutMs-c.sourceInMs,a=(from-c.sourceInMs)/size,b=(to-c.sourceInMs)/size;
  return [{at:0,speed:speedAt(c.speedRamp,a)},...c.speedRamp.filter(k=>k.at>a&&k.at<b).map(k=>({at:(k.at-a)/(b-a),speed:k.speed})),{at:1,speed:speedAt(c.speedRamp,b)}];
}
