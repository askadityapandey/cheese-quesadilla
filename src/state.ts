import type {SpeedPoint} from './timing.ts';
import {sourceAt,sourceTimelineMs,sliceSpeedRamp} from './timing.ts';
import {animationRange} from './animation.ts';
import type {CaptionAppearance} from './captions.ts';
import { createClip, duration, endOf, parseSrt, validateProject, transformAt, sliceTransformKeys, retimeTransformKeys } from './schema.ts';
import type { Asset, Caption, Clip, Project, Span, Track, TimelineMarker } from './schema.ts';
type BaseCommand =
  | {type:'SET_SPEED_RAMP';clipId:string;points:SpeedPoint[]}
  | {type:'CLEAR_EFFECT';clipId:string;effect:string}
  | { type:'UPSERT_MARKER'; marker:TimelineMarker }
  | { type:'DELETE_MARKER';id:string }
  | { type:'STYLE_CAPTIONS';ids?:string[];props:Partial<CaptionAppearance> }
  | { type:'PASTE_ATTRIBUTES';source:Clip;clipIds:string[];groups:string[] }
  | { type: 'IMPORT_ASSET'; asset: Asset; autoAdd?:boolean }
  | { type: 'BATCH'; commands: Command[] }
  | { type: 'ADD_TRACK'; track: Track }
  | { type: 'UPDATE_PROJECT'; name?: string; settings?: Partial<Project['settings']> }
  | { type: 'PASTE_CLIPS'; clips: Clip[]; timeMs: number }
  | { type: 'DUPLICATE_CLIPS'; clipIds: string[]; timeMs?: number }
  | { type: 'MOVE_CLIPS'; clipIds: string[]; deltaMs: number }
  | { type: 'DELETE_CLIPS'; clipIds: string[] }
  | { type: 'SET_DISSOLVE'; clipId: string; durationMs: number }
  | { type: 'DETACH_AUDIO'; clipId: string; trackId: string }
  | { type: 'RELINK_ASSET'; asset: Asset }
  | { type: 'ADD_CLIP'; assetId: string; trackId: string; timelineStartMs?: number; sourceInMs?: number; sourceOutMs?: number; id?: string }
  | { type: 'SPLIT_AT_PLAYHEAD'; timeMs: number; clipId?: string; trackId?: string }
  | { type: 'RIPPLE_DELETE'; clipId: string; linkedTracks?: boolean }
  | { type: 'DELETE_CLIP'; clipId: string }
  | { type: 'TRIM_IN' | 'TRIM_OUT'; clipId: string; timeMs?: number; deltaMs?: number; sourceMs?: number }
  | { type: 'MOVE_CLIP'; clipId: string; trackId?: string; timeMs: number; snapMs?: number }
  | { type: 'UPDATE_CLIP_PROPS'; clipId: string; props: Partial<Pick<Clip, 'speed' | 'volume' | 'normalizeLufs' | 'zoom' | 'overlay' | 'transitionIn' | 'fadeOutMs' | 'fit' | 'transform' | 'keyframes' | 'audioFadeInMs' | 'audioFadeOutMs' | 'audioDetached' | 'colour' | 'label' | 'animation' | 'speedRamp' | 'mask' | 'chromaKey' | 'ducking'>> }
  | { type: 'APPLY_SILENCE_CUTS'; clipId: string; spans: Span[] }
  | { type: 'ADD_CAPTION'; caption: Caption }
  | { type: 'ADD_CAPTIONS'; captions: Caption[] }
  | { type: 'UPDATE_CAPTION'; id: string; props: Partial<Omit<Caption, 'id'>> }
  | { type: 'DELETE_CAPTION'; id: string }
  | { type: 'IMPORT_SRT'; text: string }
  | { type: 'UPDATE_TRACK'; trackId: string; muted?: boolean; locked?: boolean }
  | { type: 'UNDO' }
  | { type: 'REDO' };
export type CoreCommand = BaseCommand & { origin?: 'human' | 'agent' };
export type Command = CoreCommand | ({ type: 'ACCEPT_AGENT_BATCH' | 'REJECT_AGENT_BATCH'; origin?: 'human' | 'agent' });
export interface History { project: Project; past: Project[]; future: Project[]; lastAgentBatch: string[]; agentBaseline: Project | null; humanSinceAgent: CoreCommand[]; commands: Command[] }
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
export const createHistory = (project: Project): History => ({ project: copy(validateProject(project)), past: [], future: [], lastAgentBatch: [], agentBaseline: null, humanSinceAgent: [], commands: [] });
function nextId(p: Project, prefix: string): string {
  const ids = new Set([...p.clips.map(c => c.id), ...p.captions.map(c => c.id), ...(p.markers||[]).map(m=>m.id)]);
  let i = 1; while (ids.has(`${prefix}_${i}`)) i++; return `${prefix}_${i}`;
}
function unlocked(p: Project, trackId: string): boolean {
  const t = p.tracks.find(t => t.id === trackId);
  if (!t) throw new Error('Unknown track');
  return !t.locked;
}
function clipById(p: Project, id: string): Clip {
  const c = p.clips.find(c => c.id === id); if (!c) throw new Error('Unknown clip'); return c;
}
function motionRange(c:Clip,sourceIn:number,sourceOut:number):Partial<Clip>{
  const from=sourceTimelineMs(c,sourceIn),to=sourceTimelineMs(c,sourceOut),extra:Partial<Clip>={...(c.speedRamp?{speedRamp:sliceSpeedRamp(c,sourceIn,sourceOut)}:{}),...(c.animation?{animation:animationRange(c.animation,Math.round(from),duration(c))}:{})};
  if(!c.keyframes?.length)return extra;const offset=from,length=Math.round(to-from),first=transformAt(c,offset);
  return {...extra,transform:first,keyframes:sliceTransformKeys(c,offset,offset+length)};
}
function place(p: Project, c: Clip, wanted: number, snapMs = 0): number {
  const others = p.clips.filter(o => o.id !== c.id && o.trackId === c.trackId).sort((a, b) => a.timelineStartMs - b.timelineStartMs);
  let start = Math.max(0, Math.round(wanted));
  for (const edge of [0, ...others.flatMap(o => [o.timelineStartMs, endOf(o)])]) if (Math.abs(start - edge) <= snapMs) { start = edge; break; }
  for (const o of others) if (start < endOf(o) && start + duration(c) > o.timelineStartMs) start = endOf(o);
  return start;
}
export function reduceProject(original: Project, command: Exclude<CoreCommand, { type: 'UNDO' | 'REDO' }>): Project {
  const p = copy(original), cmd = command;
  if (cmd.type === 'BATCH') {
    let next = original; for (const child of cmd.commands) { if (['UNDO','REDO','ACCEPT_AGENT_BATCH','REJECT_AGENT_BATCH','BATCH'].includes(child.type)) throw new Error('Invalid batch command'); next = reduceProject(next, child as Exclude<CoreCommand, {type:'UNDO'|'REDO'}>); } return next;
  } else if(cmd.type==='UPSERT_MARKER') {
    p.markers=[...(p.markers||[]).filter(m=>m.id!==cmd.marker.id),copy(cmd.marker)].sort((a,b)=>a.timeMs-b.timeMs||a.id.localeCompare(b.id));
  } else if(cmd.type==='DELETE_MARKER') {
    if(!(p.markers||[]).some(m=>m.id===cmd.id))return original;p.markers=(p.markers||[]).filter(m=>m.id!==cmd.id);
  } else if(cmd.type==='STYLE_CAPTIONS') {
    if(!unlocked(p,'T1'))return original;
    if(Object.keys(cmd.props).some(k=>!['style','position','fontSize','maxWidth','x','y','animation'].includes(k)))throw new Error('Unknown caption appearance');
    for(const c of p.captions)if(!cmd.ids||cmd.ids.includes(c.id)){if(cmd.props.position!==undefined){delete c.x;delete c.y;}Object.assign(c,copy(cmd.props));}
  } else if(cmd.type==='PASTE_ATTRIBUTES') {
    if(!cmd.groups.length||cmd.groups.some(g=>!['transform','animation','audio','colour'].includes(g)))throw new Error('Choose transform, animation, audio or colour attributes');
    if(p.clips.some(c=>cmd.clipIds.includes(c.id)&&!unlocked(p,c.trackId)))return original;
    const source=cmd.source,sourceLength=duration(source);if(!Number.isFinite(sourceLength)||sourceLength<=0)throw new Error('Invalid attribute source');
    for(const c of p.clips.filter(c=>cmd.clipIds.includes(c.id))){
      if(cmd.groups.includes('transform')){const asset=p.assets.find(a=>a.id===source.assetId);c.fit=source.fit||((asset?.height||0)>(asset?.width||0)&&p.settings.width>p.settings.height?'contain':'cover');c.overlay=copy(source.overlay);c.zoom=copy(source.zoom);if(source.mask)c.mask=copy(source.mask);else delete c.mask;if(source.chromaKey)c.chromaKey=copy(source.chromaKey);else delete c.chromaKey;if(source.transform)c.transform=copy(source.transform);else delete c.transform;}
      if(cmd.groups.includes('animation')){const length=duration(c);c.keyframes=retimeTransformKeys(source.keyframes||[],length/sourceLength);if(source.animation){c.animation=copy(source.animation);delete c.animation.offsetMs;delete c.animation.totalMs;}else delete c.animation;}
      if(cmd.groups.includes('colour'))c.colour=copy(source.colour||{brightness:0,contrast:1,saturation:1});
      if(cmd.groups.includes('audio')){c.volume=source.volume;c.normalizeLufs=source.normalizeLufs;c.audioFadeInMs=Math.min(duration(c),source.audioFadeInMs||0);c.audioFadeOutMs=Math.min(duration(c),source.audioFadeOutMs||0);}
    }
  } else if (cmd.type === 'UPDATE_PROJECT') {
    if(cmd.name!==undefined) p.name=cmd.name; if(cmd.settings) Object.assign(p.settings,cmd.settings);
  } else if (cmd.type === 'ADD_TRACK') {
    if(p.tracks.some(t=>t.id===cmd.track.id)) throw new Error('Duplicate track'); if(cmd.track.kind==='overlay')p.tracks.unshift(copy(cmd.track));else p.tracks.push(copy(cmd.track));
  } else if (cmd.type === 'PASTE_CLIPS') {
    if(!cmd.clips.length)return original; const first=Math.min(...cmd.clips.map(c=>c.timelineStartMs));let offset=cmd.timeMs-first;
    if(cmd.clips.some(c=>!unlocked(p,c.trackId)))return original;
    for(let iteration=0;iteration<=p.clips.length;iteration++){let wanted=offset;
      for(const c of cmd.clips)for(const other of p.clips)if(c.trackId===other.trackId&&c.timelineStartMs+offset<endOf(other)&&endOf(c)+offset>other.timelineStartMs)wanted=Math.max(wanted,endOf(other)-c.timelineStartMs);
      if(wanted===offset)break;offset=wanted;
    }
    for(const c of cmd.clips){const clone=copy(c);clone.id=nextId(p,'clip');clone.timelineStartMs+=offset;p.clips.push(clone);}
  } else if (cmd.type === 'DUPLICATE_CLIPS') {
    const selected=p.clips.filter(c=>cmd.clipIds.includes(c.id)); if(!selected.length)return original;
    return reduceProject(original,{type:'PASTE_CLIPS',clips:selected,timeMs:cmd.timeMs??Math.max(...selected.map(endOf))});
  } else if (cmd.type === 'MOVE_CLIPS') {
    if(!Number.isSafeInteger(cmd.deltaMs))throw new Error('Invalid move delta');
    if(p.clips.some(c=>cmd.clipIds.includes(c.id)&&!unlocked(p,c.trackId)))return original;
    for(const c of p.clips)if(cmd.clipIds.includes(c.id))c.timelineStartMs+=cmd.deltaMs;
  } else if (cmd.type === 'DELETE_CLIPS') {
    p.clips=p.clips.filter(c=>!cmd.clipIds.includes(c.id)||!unlocked(p,c.trackId));
  } else if (cmd.type === 'SET_DISSOLVE') {
    const c=clipById(p,cmd.clipId);if(!unlocked(p,c.trackId))return original;if(!Number.isSafeInteger(cmd.durationMs)||cmd.durationMs<0)throw new Error('Invalid dissolve duration');
    const old=c.transitionIn.type==='dissolve'?c.transitionIn.durationMs:0;
    const previous=p.clips.filter(o=>o.trackId===c.trackId&&o.id!==c.id&&o.timelineStartMs<c.timelineStartMs).sort((a,b)=>b.timelineStartMs-a.timelineStartMs)[0];
    if(cmd.durationMs&&(!previous||endOf(previous)!==c.timelineStartMs+old||duration(previous)<=cmd.durationMs||duration(c)<=cmd.durationMs))throw new Error('Dissolve needs adjacent clips longer than the transition');
    const shift=old-cmd.durationMs,start=c.timelineStartMs;
    for(const clip of p.clips)if(clip.trackId===c.trackId&&clip.timelineStartMs>=start)clip.timelineStartMs+=shift;
    c.transitionIn={type:cmd.durationMs?'dissolve':'none',durationMs:cmd.durationMs};
  } else if (cmd.type === 'DETACH_AUDIO') {
    const clip=clipById(p,cmd.clipId), asset=p.assets.find(a=>a.id===clip.assetId)!;
    if(!unlocked(p,clip.trackId)||!unlocked(p,cmd.trackId))return original;
    if(!asset.hasAudio||clip.audioDetached||p.tracks.find(t=>t.id===clip.trackId)?.kind==='audio')throw new Error('No attached audio');
    if(p.tracks.find(t=>t.id===cmd.trackId)?.kind!=='audio')throw new Error('Choose an audio track');
    const audio=copy(clip);audio.id=nextId(p,'clip');audio.trackId=cmd.trackId;audio.audioDetached=false;if(p.clips.some(c=>c.trackId===cmd.trackId&&c.timelineStartMs<endOf(audio)&&endOf(c)>audio.timelineStartMs))throw new Error('Choose an empty audio track at this time');p.clips.push(audio);clip.audioDetached=true;
  } else if (cmd.type === 'RELINK_ASSET') {
    const index = p.assets.findIndex(a => a.id === cmd.asset.id); if (index < 0) throw new Error('Unknown asset');
    if (p.assets[index].kind !== cmd.asset.kind) throw new Error('Replacement must be the same media type');
    if (p.clips.some(c => c.assetId === cmd.asset.id && c.sourceOutMs > cmd.asset.durationMs)) throw new Error('Replacement is shorter than an existing edit');
    p.assets[index] = copy(cmd.asset);
  } else if (cmd.type === 'IMPORT_ASSET') {
    if (p.assets.some(a => a.id === cmd.asset.id)) throw new Error('Duplicate asset');
    if(!p.assets.length&&!p.clips.length&&p.settings.autoAspect&&cmd.asset.kind!=='audio'&&cmd.asset.width&&cmd.asset.height) {
      const portrait=cmd.asset.height>cmd.asset.width;p.settings.aspect=portrait?'9:16':'16:9';p.settings.width=portrait?1080:1920;p.settings.height=portrait?1920:1080;
    }
    p.assets.push(copy(cmd.asset));
    if (!p.clips.length&&cmd.autoAdd!==false) { const track = cmd.asset.kind === 'audio' ? 'A1' : 'V1'; if (unlocked(p, track)) p.clips.push(createClip(nextId(p, 'clip'), cmd.asset, track)); }
  } else if (cmd.type === 'UPDATE_TRACK') {
    const track = p.tracks.find(t => t.id === cmd.trackId); if (!track) throw new Error('Unknown track');
    if (cmd.muted !== undefined) track.muted = cmd.muted; if (cmd.locked !== undefined) track.locked = cmd.locked;
  } else if (cmd.type === 'ADD_CLIP') {
    const a = p.assets.find(a => a.id === cmd.assetId); if (!a) throw new Error('Unknown asset');
    if (!unlocked(p, cmd.trackId)) return original;
    const c = createClip(cmd.id || nextId(p, 'clip'), a, cmd.trackId);
    c.sourceInMs = cmd.sourceInMs ?? 0; c.sourceOutMs = cmd.sourceOutMs ?? a.durationMs;
    c.timelineStartMs = place(p, c, cmd.timelineStartMs ?? Math.max(0, ...p.clips.filter(c => c.trackId === cmd.trackId).map(endOf)));
    p.clips.push(c);
  } else if (cmd.type === 'SPLIT_AT_PLAYHEAD') {
    for (const c of [...p.clips]) {
      if ((cmd.clipId && c.id !== cmd.clipId) || (cmd.trackId && c.trackId !== cmd.trackId) || !unlocked(p, c.trackId) || cmd.timeMs <= c.timelineStartMs || cmd.timeMs >= endOf(c)) continue;
      const source = Math.round(sourceAt(c,cmd.timeMs-c.timelineStartMs));
      if (source <= c.sourceInMs || source >= c.sourceOutMs) continue;
        const oldEnd=endOf(c),right = copy(c); right.id = nextId(p, 'clip'); right.sourceInMs = source; right.timelineStartMs = cmd.timeMs;
      const rightMotion=motionRange(c,source,c.sourceOutMs),leftMotion=motionRange(c,c.sourceInMs,source);Object.assign(right,rightMotion);Object.assign(c,leftMotion);
        right.transitionIn = { type: 'none', durationMs: 0 }; c.sourceOutMs = source; c.fadeOutMs = 0;
        // Source boundaries have millisecond precision; keep rounded ramp segments contiguous.
        right.timelineStartMs=endOf(c);const rounding=endOf(right)-oldEnd;
        if(rounding)for(const other of p.clips)if(other.id!==c.id&&other.trackId===c.trackId&&other.timelineStartMs>=oldEnd)other.timelineStartMs+=rounding;
        p.clips.push(right);
    }
  } else if (cmd.type === 'ADD_CAPTION' || cmd.type === 'ADD_CAPTIONS' || cmd.type === 'UPDATE_CAPTION' || cmd.type === 'DELETE_CAPTION' || cmd.type === 'IMPORT_SRT') {
    if (!unlocked(p, 'T1')) return original;
    if (cmd.type === 'ADD_CAPTION') p.captions.push(copy(cmd.caption));
    if (cmd.type === 'ADD_CAPTIONS') p.captions.push(...copy(cmd.captions));
    if (cmd.type === 'UPDATE_CAPTION') { const c = p.captions.find(c => c.id === cmd.id); if (!c) throw new Error('Unknown caption'); if (Object.keys(cmd.props).some(k => !['startMs', 'endMs', 'text', 'style', 'position', 'x', 'y', 'fontSize', 'maxWidth', 'animation'].includes(k))) throw new Error('Unknown caption property'); Object.assign(c, cmd.props); }
    if (cmd.type === 'DELETE_CAPTION') p.captions = p.captions.filter(c => c.id !== cmd.id);
    if (cmd.type === 'IMPORT_SRT') for (const c of parseSrt(cmd.text)) { c.id = nextId(p, 'cap'); p.captions.push(c); }
  } else {
    const c = clipById(p, cmd.clipId);
    if (!unlocked(p, c.trackId)) return original;
    if(cmd.type==='SET_SPEED_RAMP'){const old=duration(c),end=endOf(c);if(cmd.points.length)c.speedRamp=copy(cmd.points);else delete c.speedRamp;c.speed=1;const delta=duration(c)-old;if(c.keyframes)c.keyframes=retimeTransformKeys(c.keyframes,duration(c)/old);if(c.animation){delete c.animation.offsetMs;delete c.animation.totalMs;}for(const other of p.clips)if(other.id!==c.id&&other.trackId===c.trackId&&other.timelineStartMs>=end)other.timelineStartMs+=delta;}
    else if(cmd.type==='CLEAR_EFFECT'){if(cmd.effect==='mask')delete c.mask;else if(cmd.effect==='chromaKey')delete c.chromaKey;else if(cmd.effect==='ducking')delete c.ducking;else if(cmd.effect==='animation')delete c.animation;else throw new Error('Unknown effect');}
    else if (cmd.type === 'DELETE_CLIP' || cmd.type === 'RIPPLE_DELETE') {
      p.clips = p.clips.filter(o => o.id !== c.id);
      if (cmd.type === 'RIPPLE_DELETE') {
        const len = duration(c), end = endOf(c);
        for (const o of p.clips) if (unlocked(p, o.trackId) && (cmd.linkedTracks || o.trackId === c.trackId) && o.timelineStartMs >= end) o.timelineStartMs -= len;
        if (cmd.linkedTracks && unlocked(p, 'T1')) for (const cap of p.captions) { if (cap.startMs >= end) { cap.startMs -= len; cap.endMs -= len; } }
      }
    } else if (cmd.type === 'TRIM_IN' || cmd.type === 'TRIM_OUT') {
      const isIn = cmd.type === 'TRIM_IN', old = isIn ? c.sourceInMs : c.sourceOutMs;
      const source = cmd.sourceMs ?? (cmd.timeMs === undefined ? old + (cmd.deltaMs ?? 0) : sourceAt(c,cmd.timeMs-c.timelineStartMs));
      if (isIn) { const n = Math.max(0, Math.min(c.sourceOutMs - 1, Math.round(source))); const start = c.timelineStartMs + Math.round(sourceTimelineMs(c,n)); if (start < 0) throw new Error('Trim before timeline start'); const motion=motionRange(c,n,c.sourceOutMs);c.timelineStartMs = start; c.sourceInMs = n;Object.assign(c,motion); }
      else {const n=Math.min(p.assets.find(a => a.id === c.assetId)!.durationMs, Math.max(c.sourceInMs + 1, Math.round(source))),motion=motionRange(c,c.sourceInMs,n);c.sourceOutMs=n;Object.assign(c,motion);}
    } else if (cmd.type === 'MOVE_CLIP') {
      if (cmd.trackId) { if (!unlocked(p, cmd.trackId)) return original; c.trackId = cmd.trackId; }
      c.timelineStartMs = place(p, c, cmd.timeMs, cmd.snapMs);
    } else if (cmd.type === 'UPDATE_CLIP_PROPS') { if (Object.keys(cmd.props).some(k => !['speed', 'volume', 'normalizeLufs', 'zoom', 'overlay', 'transitionIn', 'fadeOutMs', 'fit', 'transform', 'keyframes', 'audioFadeInMs', 'audioFadeOutMs', 'audioDetached', 'colour', 'label', 'animation', 'speedRamp', 'mask', 'chromaKey', 'ducking'].includes(k))) throw new Error('Unknown clip property'); const oldLength=duration(c);Object.assign(c,copy(cmd.props));if(cmd.props.speedRamp?.length)c.speed=1;if(cmd.props.speed!==undefined&&cmd.props.speedRamp===undefined)delete c.speedRamp;if((cmd.props.speed!==undefined||cmd.props.speedRamp!==undefined)&&cmd.props.keyframes===undefined&&c.keyframes)c.keyframes=retimeTransformKeys(c.keyframes,duration(c)/oldLength); }
    else if (cmd.type === 'APPLY_SILENCE_CUTS') {
      const spans: Span[] = [];
      for (const span of [...cmd.spans].sort((a, b) => a.startMs - b.startMs)) {
        if (!Number.isSafeInteger(span.startMs) || !Number.isSafeInteger(span.endMs) || span.endMs <= span.startMs) throw new Error('Invalid silence span');
        const startMs = Math.max(c.sourceInMs, span.startMs), endMs = Math.min(c.sourceOutMs, span.endMs);
        if (endMs <= startMs) continue;
        const last = spans[spans.length - 1]; if (last && startMs <= last.endMs) last.endMs = Math.max(last.endMs, endMs); else spans.push({ startMs, endMs });
      }
      if (!spans.length) return original;
      let cursor = c.sourceInMs, position = c.timelineStartMs;
      p.clips = p.clips.filter(o => o.id !== c.id);
      for (const span of [...spans, { startMs: c.sourceOutMs, endMs: c.sourceOutMs }]) {
        if (span.startMs > cursor) { const part = copy(c); part.id = nextId(p, 'clip'); Object.assign(part,motionRange(c,cursor,span.startMs));part.sourceInMs = cursor; part.sourceOutMs = span.startMs; part.timelineStartMs = position; p.clips.push(part); position += duration(part); }
        cursor = span.endMs;
      }
      const removed = endOf(c) - position;
      for (const o of p.clips) if (o.trackId === c.trackId && o.timelineStartMs >= endOf(c)) o.timelineStartMs -= removed;
    }
  }
  validateProject(p);
  // Each lane is a non-overlapping sequence. Changes that extend into a neighbor fail atomically.
  for (const t of p.tracks) {
    const clips = p.clips.filter(c => c.trackId === t.id).sort((a, b) => a.timelineStartMs - b.timelineStartMs);
    for (let i = 1; i < clips.length; i++) if (clips[i].timelineStartMs < endOf(clips[i - 1]) && !(clips[i].transitionIn.type==='dissolve'&&endOf(clips[i-1])-clips[i].timelineStartMs<=clips[i].transitionIn.durationMs&&(i<2||endOf(clips[i-2])<=clips[i].timelineStartMs))) throw new Error('Clip overlap');
  }
  return JSON.stringify(p) === JSON.stringify(original) ? original : p;
}
function coreDispatch(state: History, cmd: CoreCommand): History {
  if (cmd.type === 'UNDO') { const project = state.past.at(-1); return project ? { ...state, project, past: state.past.slice(0, -1), future: [state.project, ...state.future].slice(0, 200) } : state; }
  if (cmd.type === 'REDO') { const project = state.future[0]; return project ? { ...state, project, past: [...state.past, state.project].slice(-200), future: state.future.slice(1) } : state; }
  const project = reduceProject(state.project, cmd);
  return project === state.project ? state : { ...state, project, past: [...state.past, state.project].slice(-200), future: [] };
}
export function dispatch(state: History, cmd: Command): History {
  const origin = cmd.origin || 'human';
  if (cmd.type === 'ACCEPT_AGENT_BATCH' || cmd.type === 'REJECT_AGENT_BATCH') {
    if (origin !== 'human') throw new Error('Agent batch review requires a human');
    if (!state.agentBaseline) return state;
    let project = state.project;
    if (cmd.type === 'REJECT_AGENT_BATCH') {
      let replay = createHistory(state.agentBaseline);
      for (const human of state.humanSinceAgent) replay = coreDispatch(replay, human);
      project = replay.project;
    }
    return { ...state, project, past: project === state.project ? state.past : [...state.past, state.project].slice(-200), future: [], lastAgentBatch: [], agentBaseline: null, humanSinceAgent: [], commands: [...state.commands, { ...cmd, origin }].slice(-200) };
  }
  const core = cmd as CoreCommand;
  const next = coreDispatch(state, core); if (next === state) return state;
  next.commands = [...state.commands, { ...cmd, origin }].slice(-200);
  if (origin === 'agent') {
    const baseline = state.agentBaseline !== null ? state.agentBaseline : state.project; next.agentBaseline = baseline;
    const before = new Map<string, string>(); for (const c of state.project.clips) before.set(c.id, JSON.stringify(c)); for (const c of state.project.captions) before.set(c.id, JSON.stringify(c));for(const m of state.project.markers||[])before.set(m.id,JSON.stringify(m));
    const after = new Map<string, string>(); for (const c of next.project.clips) after.set(c.id, JSON.stringify(c)); for (const c of next.project.captions) after.set(c.id, JSON.stringify(c));for(const m of next.project.markers||[])after.set(m.id,JSON.stringify(m));
    next.lastAgentBatch = [...new Set([...state.lastAgentBatch, ...[...before.keys(), ...after.keys()].filter(id => before.get(id) !== after.get(id))])];
  } else if (state.agentBaseline) next.humanSinceAgent = [...state.humanSinceAgent, core];
  return next;
}
