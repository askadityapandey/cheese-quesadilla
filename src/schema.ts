import {sourceTimelineMs} from './timing.ts';
import type {SpeedPoint} from './timing.ts';
import {validAnimation} from './animation.ts';
import type {LayerAnimation} from './animation.ts';
export interface Asset {
  id: string; path: string; kind: 'video' | 'audio' | 'image'; durationMs: number;
  width?: number; height?: number; fps?: number; hasAudio: boolean;
  proxyPath?: string; peaks?: number[];
}
export interface Track { id: string; kind: 'overlay' | 'video' | 'audio' | 'caption'; muted: boolean; locked: boolean }
export interface LayerTransform { x: number; y: number; scale: number; rotation: number; opacity: number; crop: { left: number; top: number; right: number; bottom: number } }
export type MotionEasing='linear'|'ease-in'|'ease-out'|'ease-in-out';
export interface TransformKeyframe extends LayerTransform { timeMs: number; easing?:MotionEasing; easingRange?:number[] }
export interface ColourAdjustments { brightness:number;contrast:number;saturation:number }
export interface TimelineMarker {id:string;timeMs:number;label:string}
export interface LayerMask {kind:'rectangle'|'ellipse';x:number;y:number;width:number;height:number;feather:number;invert:boolean}
export interface ChromaKey {color:string;tolerance:number;softness:number;spill:number}
export interface Ducking {trackId:string;amountDb:number;attackMs:number;releaseMs:number;noiseDb:number;minSilenceMs:number}
export interface Clip {
  id: string; trackId: string; assetId: string; timelineStartMs: number;
  sourceInMs: number; sourceOutMs: number; speed: number; volume: number; normalizeLufs: boolean;
  zoom: { scale: number; targetScale: number; x: number; y: number };
  transitionIn: { type: 'none' | 'fade' | 'dissolve'; durationMs: number };
  animation?:LayerAnimation;speedRamp?:SpeedPoint[];mask?:LayerMask;chromaKey?:ChromaKey;ducking?:Ducking;
  label?:string; colour?:ColourAdjustments;
  fadeOutMs?: number; fit?: 'contain' | 'cover'; transform?: LayerTransform; keyframes?: TransformKeyframe[]; audioFadeInMs?: number; audioFadeOutMs?: number; audioDetached?: boolean;
  overlay: { x: number; y: number; scale: number };
}
export interface Caption { id: string; startMs: number; endMs: number; text: string; style: 'bold-box' | 'minimal' | 'accent-highlight'; position: 'top' | 'center' | 'bottom'; x?: number; y?: number; fontSize?: number; maxWidth?: number;animation?:LayerAnimation }
export interface Project {
  version: 1; name: string;
  settings: { width: number; height: number; fps: number; aspect: '16:9' | '9:16'; loudnessTargetLufs: number; autoAspect?: boolean };
  assets: Asset[]; tracks: Track[]; clips: Clip[]; captions: Caption[]; markers?:TimelineMarker[];
}
export interface Span { startMs: number; endMs: number }
export const duration = (c: Clip): number => Math.round(sourceTimelineMs(c,c.sourceOutMs));
export const endOf = (c: Clip): number => c.timelineStartMs + duration(c);
export const projectDuration = (p: Project): number => Math.max(0, ...p.clips.map(endOf), ...p.captions.map(c => c.endMs));
export function createProject(name = 'untitled'): Project {
  return { version: 1, name, settings: { width: 1920, height: 1080, fps: 30, aspect: '16:9', loudnessTargetLufs: -14, autoAspect: true }, assets: [], tracks: [
    { id: 'V2', kind: 'overlay', muted: false, locked: false },
    { id: 'V1', kind: 'video', muted: false, locked: false },
    { id: 'A1', kind: 'audio', muted: false, locked: false },
    { id: 'T1', kind: 'caption', muted: false, locked: false },
  ], clips: [], captions: [] };
}
export function createClip(id: string, asset: Asset, trackId = 'V1', start = 0): Clip {
  return { id, assetId: asset.id, trackId, timelineStartMs: start, sourceInMs: 0, sourceOutMs: asset.durationMs, speed: 1, volume: 1, normalizeLufs: false,
    fit: 'contain', zoom: { scale: 1, targetScale: 1, x: .5, y: .5 }, transitionIn: { type: 'none', durationMs: 0 }, fadeOutMs: 0, overlay: { x: .05, y: .05, scale: .35 } };
}
export function defaultTransform(): LayerTransform { return { x: .5, y: .5, scale: 1, rotation: 0, opacity: 1, crop: { left: 0, top: 0, right: 0, bottom: 0 } }; }
export function transformAt(c: Clip, elapsed: number): LayerTransform {
  const base = c.transform || { ...defaultTransform(), ...(c.trackId !== 'V1' ? { x: c.overlay.x + c.overlay.scale/2, y: c.overlay.y + c.overlay.scale/2, scale: c.overlay.scale } : {}) };
  const keys = c.keyframes || []; if (!keys.length) return base;
  const left = [...keys].reverse().find(k => k.timeMs <= elapsed) || keys[0], right = keys.find(k => k.timeMs > elapsed) || keys[keys.length-1];
  const t = Math.max(0,Math.min(1,(elapsed-left.timeMs)/Math.max(1,right.timeMs-left.timeMs)));
  const eased=keyframeFraction(left,t);
  const lerp=(a:number,b:number)=>a+(b-a)*eased;
  return { x:lerp(left.x,right.x), y:lerp(left.y,right.y), scale:lerp(left.scale,right.scale), rotation:lerp(left.rotation,right.rotation), opacity:lerp(left.opacity,right.opacity), crop:{ left:lerp(left.crop.left,right.crop.left),top:lerp(left.crop.top,right.crop.top),right:lerp(left.crop.right,right.crop.right),bottom:lerp(left.crop.bottom,right.crop.bottom) } };
}
export function easeValue(kind:MotionEasing|undefined,t:number):number {
  return kind==='ease-in'?t*t:kind==='ease-out'?1-(1-t)*(1-t):kind==='ease-in-out'?(t<.5?2*t*t:1-(-2*t+2)**2/2):t;
}
export function keyframeFraction(key:TransformKeyframe,t:number):number {
  const a=key.easingRange?.[0]??0,b=key.easingRange?.[1]??1,low=easeValue(key.easing,a),high=easeValue(key.easing,b);
  return (easeValue(key.easing,a+(b-a)*Math.max(0,Math.min(1,t)))-low)/Math.max(1e-12,high-low);
}
export function retimeTransformKeys(keys:TransformKeyframe[],factor:number):TransformKeyframe[]{
  const result:TransformKeyframe[]=[];
  for(const key of keys){const next={...key,crop:{...key.crop},timeMs:Math.round(key.timeMs*factor)},last=result[result.length-1];if(last&&last.timeMs===next.timeMs){if(next.timeMs>0)result[result.length-1]=next;}else result.push(next);}
  return result;
}
export function sliceTransformKeys(c:Clip,from:number,to:number):TransformKeyframe[]{
  const keys=c.keyframes||[];if(!keys.length)return [];
  const times=[from,...keys.filter(k=>k.timeMs>from&&k.timeMs<to).map(k=>k.timeMs),to];
  return times.filter((t,i)=>i===0||t>times[i-1]).map((at,i)=>{
    const pose=transformAt(c,at),left=[...keys].reverse().find(k=>k.timeMs<=at)||keys[0],right=keys.find(k=>k.timeMs>at)||keys[keys.length-1];
    const length=Math.max(1,right.timeMs-left.timeMs),a=left.easingRange?.[0]??0,b=left.easingRange?.[1]??1;
    const start=Math.max(0,Math.min(1,(at-left.timeMs)/length)),end=Math.max(0,Math.min(1,((times[i+1]??at)-left.timeMs)/length));
    return {...pose,timeMs:Math.round(at-from),...(right!==left&&end>start?{easing:left.easing||'linear',easingRange:[a+(b-a)*start,a+(b-a)*end]}:{})};
  });
}
function check(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message); }
function integer(n: unknown, min = 0): boolean { return typeof n === 'number' && Number.isSafeInteger(n) && n >= min; }
function bounded(n: number, min: number, max: number): boolean { return Number.isFinite(n) && n >= min && n <= max; }
export function validateProject(value: unknown): Project {
  check(value && typeof value === 'object', 'Project must be an object');
  const p = value as Project;
  check(p.version === 1 && typeof p.name === 'string', 'Unsupported project version or name');
  check(p.settings && integer(p.settings.width, 2) && integer(p.settings.height, 2) && bounded(p.settings.fps, 1, 240) && ['16:9', '9:16'].includes(p.settings.aspect) && bounded(p.settings.loudnessTargetLufs, -70, -5), 'Invalid project settings');
  for (const list of [p.assets, p.tracks, p.clips, p.captions, p.markers||[]]) {
    check(Array.isArray(list), 'Missing project collection');
    check(list.every(x => x !== null && typeof x === 'object' && typeof x.id === 'string' && x.id.length > 0) && new Set(list.map(x => x.id)).size === list.length, 'Invalid or duplicate IDs');
  }
  for (const a of p.assets) check(typeof a.path === 'string' && ['video', 'audio', 'image'].includes(a.kind) && integer(a.durationMs, 1) && typeof a.hasAudio === 'boolean' && (!a.peaks || a.peaks.every(n => bounded(n, 0, 1))), 'Invalid asset');
  for (const t of p.tracks) check(['overlay', 'video', 'audio', 'caption'].includes(t.kind) && typeof t.locked === 'boolean' && typeof t.muted === 'boolean', 'Invalid track');
  for(const m of p.markers||[])check(integer(m.timeMs)&&typeof m.label==='string'&&m.label.trim().length>0&&m.label.length<=120,'Invalid timeline marker');
  for (const c of p.clips) {
    check(validAnimation(c.animation),'Invalid layer animation');
    if(c.speedRamp){check(Array.isArray(c.speedRamp)&&c.speedRamp.length>=2&&c.speedRamp.length<=32&&c.speedRamp[0].at===0&&c.speedRamp[c.speedRamp.length-1].at===1&&c.speedRamp.every((k,i)=>bounded(k.at,0,1)&&bounded(k.speed,.25,4)&&(i===0||k.at>c.speedRamp![i-1].at)),'Invalid speed ramp');}
    if(c.mask){const m=c.mask;check(['rectangle','ellipse'].includes(m.kind)&&bounded(m.x,0,1)&&bounded(m.y,0,1)&&bounded(m.width,.01,1)&&bounded(m.height,.01,1)&&bounded(m.feather,0,.25)&&typeof m.invert==='boolean','Invalid mask');}
    if(c.chromaKey){const k=c.chromaKey;check(/^#[0-9a-fA-F]{6}$/.test(k.color)&&bounded(k.tolerance,0,.7)&&bounded(k.softness,.001,.5)&&bounded(k.spill,0,1),'Invalid chroma key');}
    if(c.ducking){const d=c.ducking;check(d.trackId!==c.trackId&&p.tracks.some(t=>t.id===d.trackId&&t.kind!=='caption')&&bounded(d.amountDb,-40,0)&&integer(d.attackMs)&&d.attackMs<=2000&&integer(d.releaseMs)&&d.releaseMs<=5000&&bounded(d.noiseDb,-70,-5)&&integer(d.minSilenceMs,50)&&d.minSilenceMs<=2000,'Invalid audio ducking');}
    check(c.label===undefined||(typeof c.label==='string'&&c.label.length<=120),'Invalid clip label');
    if(c.colour)check(bounded(c.colour.brightness,-1,1)&&bounded(c.colour.contrast,0,3)&&bounded(c.colour.saturation,0,3),'Invalid colour adjustments');
    const a = p.assets.find(a => a.id === c.assetId), t = p.tracks.find(t => t.id === c.trackId);
    check(a && t && t.kind !== 'caption' && (t.kind === 'audio' || a.kind !== 'audio'), 'Invalid clip reference or track');
    check(integer(c.timelineStartMs) && integer(c.sourceInMs) && integer(c.sourceOutMs, 1) && c.sourceOutMs > c.sourceInMs && c.sourceOutMs <= a.durationMs, 'Invalid clip range');
    check(bounded(c.speed, .25, 4) && bounded(c.volume, 0, 2) && typeof c.normalizeLufs === 'boolean', 'Invalid speed or volume');
    check(c.zoom && bounded(c.zoom.scale, 1, 8) && bounded(c.zoom.targetScale, 1, 8) && bounded(c.zoom.x, 0, 1) && bounded(c.zoom.y, 0, 1), 'Invalid zoom');
    check(c.overlay && bounded(c.overlay.x, 0, 1) && bounded(c.overlay.y, 0, 1) && bounded(c.overlay.scale, .01, 1), 'Invalid overlay');
    if (c.fit !== undefined) check(['contain','cover'].includes(c.fit), 'Invalid fit mode');
    for (const value of [c.audioFadeInMs,c.audioFadeOutMs]) check(value===undefined||integer(value), 'Invalid audio fade');
    const transforms = [...(c.transform ? [c.transform] : []), ...(c.keyframes || [])];
    for (const t of transforms) check(bounded(t.x,-2,3)&&bounded(t.y,-2,3)&&bounded(t.scale,.01,8)&&bounded(t.rotation,-36000,36000)&&bounded(t.opacity,0,1)&&t.crop!==undefined&&Object.values(t.crop).every(v=>bounded(v,0,.95))&&t.crop.left+t.crop.right<.99&&t.crop.top+t.crop.bottom<.99,'Invalid layer transform');
    if(c.keyframes)for(const k of c.keyframes){check(k.easing===undefined||['linear','ease-in','ease-out','ease-in-out'].includes(k.easing),'Invalid keyframe easing');check(k.easingRange===undefined||(Array.isArray(k.easingRange)&&k.easingRange.length===2&&k.easingRange.every(v=>bounded(v,0,1))&&k.easingRange[0]<k.easingRange[1]),'Invalid easing range');}
    if (c.keyframes) check(c.keyframes.every((k,i)=>integer(k.timeMs)&&k.timeMs<=duration(c)&&(i===0||k.timeMs>c.keyframes![i-1].timeMs)), 'Invalid keyframe times');
    check(c.transitionIn && ['none', 'fade', 'dissolve'].includes(c.transitionIn.type) && integer(c.transitionIn.durationMs) && (c.fadeOutMs === undefined || integer(c.fadeOutMs)), 'Invalid fade');
  }
  for (const c of p.captions) { check(validAnimation(c.animation),'Invalid text animation');check((c.x===undefined||bounded(c.x,0,1))&&(c.y===undefined||bounded(c.y,0,1))&&(c.fontSize===undefined||bounded(c.fontSize,8,300))&&(c.maxWidth===undefined||bounded(c.maxWidth,.1,1)), 'Invalid text placement'); check(integer(c.startMs) && integer(c.endMs, 1) && c.endMs > c.startMs && typeof c.text === 'string' && ['bold-box', 'minimal', 'accent-highlight'].includes(c.style) && ['top', 'center', 'bottom'].includes(c.position), 'Invalid caption'); }
  return p;
}
export function parseSrt(input: string): Caption[] {
  if (!input.trim()) return [];
  return input.replace(/^\uFEFF/, '').replace(/\r/g, '').trim().split(/\n\s*\n/).map((block, index) => {
    const lines = block.split('\n');
    if (/^\d+$/.test(lines[0].trim())) lines.shift();
    const m = /^(\d{2,}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2,}):(\d{2}):(\d{2})[,.](\d{3})(?:\s.*)?$/.exec(lines.shift() || '');
    check(m, `Invalid SRT block ${index + 1}`);
    const time = (i: number) => { check(+m[i + 1] < 60 && +m[i + 2] < 60, 'Invalid SRT time'); return +m[i] * 3600000 + +m[i + 1] * 60000 + +m[i + 2] * 1000 + +m[i + 3]; };
    const startMs = time(1), endMs = time(5);
    check(endMs > startMs, 'Invalid SRT interval');
    return { id: `cap_srt_${index + 1}`, startMs, endMs, text: lines.join('\n'), style: 'bold-box', position: 'bottom' };
  });
}
