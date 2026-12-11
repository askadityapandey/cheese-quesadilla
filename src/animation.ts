export type AnimationPreset='none'|'fade'|'rise'|'slide-left'|'slide-right'|'soft-pop'|'float'|'zoom';
export interface LayerAnimation {enter:AnimationPreset;exit:AnimationPreset;inMs:number;outMs:number;offsetMs?:number;totalMs?:number}
export interface AnimationPose {x:number;y:number;scale:number;opacity:number}
export const animationPresets:AnimationPreset[]=['none','fade','rise','slide-left','slide-right','soft-pop','float','zoom'];
function preset(name:AnimationPreset,t:number):AnimationPose {const u=Math.max(0,Math.min(1,t)),e=1-(1-u)**3;let x=0,y=0,scale=1,opacity=name==='none'?1:Math.min(1,u*2.5);
  if(name==='fade')opacity=e;if(name==='rise')y=.08*(1-e);if(name==='slide-left')x=-.12*(1-e);if(name==='slide-right')x=.12*(1-e);
  if(name==='soft-pop'){const a=u-1,back=1+2.4*a*a*a+1.4*a*a;scale=.84+.16*back;}
  if(name==='float'){y=.035*(1-e);scale=.97+.03*e;}if(name==='zoom')scale=1.08-.08*e;return {x:x||0,y:y||0,scale,opacity};
}
export function animationPose(a:LayerAnimation|undefined,time:number,length:number):AnimationPose {if(!a)return{x:0,y:0,scale:1,opacity:1};const at=time+(a.offsetMs||0),total=a.totalMs||length,entry=preset(a.enter,a.inMs?at/a.inMs:1),exit=preset(a.exit,a.outMs?(total-at)/a.outMs:1);return{x:entry.x+exit.x,y:entry.y+exit.y,scale:entry.scale*exit.scale,opacity:entry.opacity*exit.opacity};}
export function animationRange(a:LayerAnimation|undefined,from:number,length:number):LayerAnimation|undefined{return a?{...a,totalMs:a.totalMs||length,offsetMs:(a.offsetMs||0)+from}:undefined;}
export function validAnimation(a:LayerAnimation|undefined):boolean{return a===undefined||!!a&&animationPresets.includes(a.enter)&&animationPresets.includes(a.exit)&&[a.inMs,a.outMs,a.totalMs||0].every(v=>Number.isSafeInteger(v)&&v>=0)&&Number.isSafeInteger(a.offsetMs||0)&&a.inMs<=10000&&a.outMs<=10000;}
