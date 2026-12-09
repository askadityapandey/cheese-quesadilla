export interface Asset {
  id: string; path: string; kind: 'video' | 'audio' | 'image'; durationMs: number;
  width?: number; height?: number; fps?: number; hasAudio: boolean;
  proxyPath?: string; peaks?: number[];
}
export interface Track { id: string; kind: 'overlay' | 'video' | 'audio' | 'caption'; muted: boolean; locked: boolean }
export interface Clip {
  id: string; trackId: string; assetId: string; timelineStartMs: number;
  sourceInMs: number; sourceOutMs: number; speed: number; volume: number; normalizeLufs: boolean;
  zoom: { scale: number; targetScale: number; x: number; y: number };
  transitionIn: { type: 'none' | 'fade'; durationMs: number };
  fadeOutMs?: number;
  overlay: { x: number; y: number; scale: number };
}
export interface Caption { id: string; startMs: number; endMs: number; text: string; style: 'bold-box' | 'minimal' | 'accent-highlight'; position: 'top' | 'center' | 'bottom' }
export interface Project {
  version: 1; name: string;
  settings: { width: number; height: number; fps: number; aspect: '16:9' | '9:16'; loudnessTargetLufs: number };
  assets: Asset[]; tracks: Track[]; clips: Clip[]; captions: Caption[];
}
export interface Span { startMs: number; endMs: number }
export const duration = (c: Clip): number => Math.round((c.sourceOutMs - c.sourceInMs) / c.speed);
export const endOf = (c: Clip): number => c.timelineStartMs + duration(c);
export const projectDuration = (p: Project): number => Math.max(0, ...p.clips.map(endOf), ...p.captions.map(c => c.endMs));
export function createProject(name = 'untitled'): Project {
  return { version: 1, name, settings: { width: 1920, height: 1080, fps: 30, aspect: '16:9', loudnessTargetLufs: -14 }, assets: [], tracks: [
    { id: 'V2', kind: 'overlay', muted: false, locked: false },
    { id: 'V1', kind: 'video', muted: false, locked: false },
    { id: 'A1', kind: 'audio', muted: false, locked: false },
    { id: 'T1', kind: 'caption', muted: false, locked: false },
  ], clips: [], captions: [] };
}
export function createClip(id: string, asset: Asset, trackId = 'V1', start = 0): Clip {
  return { id, assetId: asset.id, trackId, timelineStartMs: start, sourceInMs: 0, sourceOutMs: asset.durationMs, speed: 1, volume: 1, normalizeLufs: false,
    zoom: { scale: 1, targetScale: 1, x: .5, y: .5 }, transitionIn: { type: 'none', durationMs: 0 }, fadeOutMs: 0, overlay: { x: .05, y: .05, scale: .35 } };
}
function check(ok: unknown, message: string): asserts ok { if (!ok) throw new Error(message); }
function integer(n: unknown, min = 0): boolean { return typeof n === 'number' && Number.isSafeInteger(n) && n >= min; }
function bounded(n: number, min: number, max: number): boolean { return Number.isFinite(n) && n >= min && n <= max; }
export function validateProject(value: unknown): Project {
  check(value && typeof value === 'object', 'Project must be an object');
  const p = value as Project;
  check(p.version === 1 && typeof p.name === 'string', 'Unsupported project version or name');
  check(p.settings && integer(p.settings.width, 2) && integer(p.settings.height, 2) && bounded(p.settings.fps, 1, 240) && ['16:9', '9:16'].includes(p.settings.aspect) && bounded(p.settings.loudnessTargetLufs, -70, -5), 'Invalid project settings');
  for (const list of [p.assets, p.tracks, p.clips, p.captions]) {
    check(Array.isArray(list), 'Missing project collection');
    check(list.every(x => x !== null && typeof x === 'object' && typeof x.id === 'string' && x.id.length > 0) && new Set(list.map(x => x.id)).size === list.length, 'Invalid or duplicate IDs');
  }
  for (const a of p.assets) check(typeof a.path === 'string' && ['video', 'audio', 'image'].includes(a.kind) && integer(a.durationMs, 1) && typeof a.hasAudio === 'boolean' && (!a.peaks || a.peaks.every(n => bounded(n, 0, 1))), 'Invalid asset');
  for (const t of p.tracks) check(['overlay', 'video', 'audio', 'caption'].includes(t.kind) && typeof t.locked === 'boolean' && typeof t.muted === 'boolean', 'Invalid track');
  for (const c of p.clips) {
    const a = p.assets.find(a => a.id === c.assetId), t = p.tracks.find(t => t.id === c.trackId);
    check(a && t && t.kind !== 'caption' && (t.kind === 'audio' || a.kind !== 'audio'), 'Invalid clip reference or track');
    check(integer(c.timelineStartMs) && integer(c.sourceInMs) && integer(c.sourceOutMs, 1) && c.sourceOutMs > c.sourceInMs && c.sourceOutMs <= a.durationMs, 'Invalid clip range');
    check(bounded(c.speed, .25, 4) && bounded(c.volume, 0, 2) && typeof c.normalizeLufs === 'boolean', 'Invalid speed or volume');
    check(c.zoom && bounded(c.zoom.scale, 1, 8) && bounded(c.zoom.targetScale, 1, 8) && bounded(c.zoom.x, 0, 1) && bounded(c.zoom.y, 0, 1), 'Invalid zoom');
    check(c.overlay && bounded(c.overlay.x, 0, 1) && bounded(c.overlay.y, 0, 1) && bounded(c.overlay.scale, .01, 1), 'Invalid overlay');
    check(c.transitionIn && ['none', 'fade'].includes(c.transitionIn.type) && integer(c.transitionIn.durationMs) && (c.fadeOutMs === undefined || integer(c.fadeOutMs)), 'Invalid fade');
  }
  for (const c of p.captions) check(integer(c.startMs) && integer(c.endMs, 1) && c.endMs > c.startMs && typeof c.text === 'string' && ['bold-box', 'minimal', 'accent-highlight'].includes(c.style) && ['top', 'center', 'bottom'].includes(c.position), 'Invalid caption');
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
