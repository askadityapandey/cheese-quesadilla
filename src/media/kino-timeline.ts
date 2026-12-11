import type {LayerAnimation} from '../animation.ts';
import type {SpeedPoint} from '../timing.ts';
import type {LayerMask,ChromaKey} from '../schema.ts';
import { dirname, resolve } from 'node:path';
import { duration, validateProject, transformAt } from '../schema.ts';
import type { Project } from '../schema.ts';
export interface KinoAsset { id: string; path: string; kind: string;sourceOffsetMs?:number }
interface Motion { from: number; to: number; easing: string }
export interface KinoClip {animation?:LayerAnimation;mask?:LayerMask;chromaKey?:ChromaKey;speedCurve?:SpeedPoint[]; id: string; trackId: string; assetId: string; timelineStartMs: number; sourceInMs: number; sourceOutMs: number; durationMs: number; speed: number; volume: number; fadeOutMs: number; viewport?: { width: number; height: number; anchorX: number; anchorY: number; fit?: string; scale?: number; crop?: number[] }; style?:{brightness:number;contrast:number;saturation:number}; keyframes?: {easing?:string;easingRange?:number[];timeMs:number;x:number;y:number;scale:number;rotation:number;opacity:number;crop:number[]}[]; transform?: { x: Motion; y: Motion; scale: Motion; rotationDeg?: Motion; opacity?: Motion }; transitionIn?: { type: string; durationMs: number } }
export interface KinoTimeline { schemaVersion: number; canvas: { width: number; height: number; fps: number; background: string }; audio: { sampleRate: number; targetLufs: number; cutCrossfadeMs: number; normalizeMix: boolean }; assets: KinoAsset[]; tracks: { id: string; kind: string; zIndex: number; muted: boolean }[]; clips: KinoClip[]; captions: { id: string; startMs: number; endMs: number; text: string; style: string; position: string; accentColor: string; x?:number; y?:number; fontSize?:number; maxWidth?:number;animation?:LayerAnimation }[] }
const motion = (from: number, to = from): Motion => ({ from, to, easing: 'linear' });
export function kinoTimeline(project: Project, projectPath: string, audioPaths = new Map<string, string>(), aspect?: '16:9' | '9:16'): KinoTimeline {
  validateProject(project); const p = project; let width = p.settings.width, height = p.settings.height;
  if (aspect && aspect !== p.settings.aspect) { const short = Math.min(width, height), long = Math.max(width, height); width = aspect === '9:16' ? short : long; height = aspect === '9:16' ? long : short; }
  const assets: KinoAsset[] = p.assets.map(a => ({ id: a.id, path: resolve(dirname(projectPath), a.path), kind: a.kind }));
  const occupied = new Set([...p.assets, ...p.clips, ...p.captions, ...p.tracks].map(item => item.id));
  const derivedId = (base: string): string => { let id = base; while (occupied.has(id)) id = '_' + id; occupied.add(id); return id; };
  const tracks = p.tracks.map((t,index) => ({ id: t.id, kind: t.kind, zIndex: t.kind==='overlay'?p.tracks.length-index:0, muted: t.muted }));
  const clips: KinoClip[] = []; const audioTrack = derivedId('__splice_audio'); tracks.push({ id: audioTrack, kind: 'audio', zIndex: 0, muted: false });
  for (const c of p.clips) {
    const track = p.tracks.find(t => t.id === c.trackId)!, asset = p.assets.find(a => a.id === c.assetId)!;
    const length = duration(c); if (length <= 0) continue;
    // Kino's track mute is audio-only; filtering preserves SPLICE's visual mute too.
    if (!track.muted && track.kind !== 'audio' && asset.kind !== 'audio') {
      const overlay = track.kind === 'overlay', transformed=!!c.transform||!!c.keyframes?.length, size = transformed ? 1 : overlay ? c.overlay.scale : 1, pose = transformAt(c,0); const fit = c.fit || ((asset.height||0)>(asset.width||0)&&width>height?'contain':'cover');
      clips.push({ animation:c.animation,mask:c.mask,chromaKey:c.chromaKey,speedCurve:c.speedRamp,id: c.id, assetId: c.assetId, trackId: c.trackId, timelineStartMs: c.timelineStartMs, sourceInMs: c.sourceInMs, sourceOutMs: c.sourceOutMs, durationMs: length, speed: c.speed, volume: 0, fadeOutMs: c.fadeOutMs || 0,
        ...(c.colour?{style:{...c.colour}}:{}),viewport: { width: size, height: size, anchorX: c.zoom.x, anchorY: c.zoom.y, fit, scale: transformed ? pose.scale : 1, crop: [pose.crop.left,pose.crop.top,pose.crop.right,pose.crop.bottom] }, keyframes: c.keyframes?.map(k=>({...k,crop:[k.crop.left,k.crop.top,k.crop.right,k.crop.bottom]})), transform: { x: motion(pose.x), y: motion(pose.y), scale: motion(c.zoom.scale, c.zoom.targetScale), rotationDeg:motion(pose.rotation), opacity:motion(pose.opacity) },
        ...(c.transitionIn.type !== 'none' ? { transitionIn: { type: c.transitionIn.type==='dissolve'?'dissolve':'crossfade', durationMs: c.transitionIn.durationMs } } : {}) });
    }
    const prepared = audioPaths.get(c.id);
    if (!track.muted && asset.hasAudio && !c.audioDetached && c.volume > 0 && prepared) {
      const id = derivedId(`__splice_audio_${c.id}`); assets.push({ id, path: prepared, kind: 'audio' });
      clips.push({ id, trackId: audioTrack, assetId: id, timelineStartMs: c.timelineStartMs, sourceInMs: 0, sourceOutMs: length, durationMs: length, speed: 1, volume: c.volume, fadeOutMs: 0 });
    }
  }
  // Preserve duration for muted/audio-only tails without introducing visible media.
  const total = Math.max(0, ...p.clips.map(c => c.timelineStartMs + duration(c)), ...p.captions.map(c => c.endMs));
  const captions = p.tracks.find(t => t.id === 'T1')?.muted ? [] : p.captions.map(c => ({ ...c, accentColor: '#FF2E88' }));
  if (total > 0 && Math.max(0, ...clips.map(c => c.timelineStartMs + c.durationMs), ...captions.map(c => c.endMs)) < total) captions.push({ id: derivedId('__splice_duration'), startMs: total - 1, endMs: total, text: '', style: 'minimal', position: 'bottom', accentColor: '#FF2E88' });
  const used = new Set(clips.map(c => c.assetId));
  return { schemaVersion: 1, canvas: { width, height, fps: p.settings.fps, background: '#000000' }, audio: { sampleRate: 48000, targetLufs: p.settings.loudnessTargetLufs, cutCrossfadeMs: 0, normalizeMix: false }, assets: assets.filter(a => used.has(a.id)), tracks, clips, captions };
}
