import { createClip, duration, endOf, parseSrt, validateProject } from './schema.ts';
import type { Asset, Caption, Clip, Project, Span } from './schema.ts';
type BaseCommand =
  | { type: 'IMPORT_ASSET'; asset: Asset }
  | { type: 'RELINK_ASSET'; asset: Asset }
  | { type: 'ADD_CLIP'; assetId: string; trackId: string; timelineStartMs?: number; sourceInMs?: number; sourceOutMs?: number; id?: string }
  | { type: 'SPLIT_AT_PLAYHEAD'; timeMs: number; clipId?: string; trackId?: string }
  | { type: 'RIPPLE_DELETE'; clipId: string; linkedTracks?: boolean }
  | { type: 'DELETE_CLIP'; clipId: string }
  | { type: 'TRIM_IN' | 'TRIM_OUT'; clipId: string; timeMs?: number; deltaMs?: number; sourceMs?: number }
  | { type: 'MOVE_CLIP'; clipId: string; trackId?: string; timeMs: number; snapMs?: number }
  | { type: 'UPDATE_CLIP_PROPS'; clipId: string; props: Partial<Pick<Clip, 'speed' | 'volume' | 'normalizeLufs' | 'zoom' | 'overlay' | 'transitionIn' | 'fadeOutMs'>> }
  | { type: 'APPLY_SILENCE_CUTS'; clipId: string; spans: Span[] }
  | { type: 'ADD_CAPTION'; caption: Caption }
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
  const ids = new Set([...p.clips.map(c => c.id), ...p.captions.map(c => c.id)]);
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
function place(p: Project, c: Clip, wanted: number, snapMs = 0): number {
  const others = p.clips.filter(o => o.id !== c.id && o.trackId === c.trackId).sort((a, b) => a.timelineStartMs - b.timelineStartMs);
  let start = Math.max(0, Math.round(wanted));
  for (const edge of [0, ...others.flatMap(o => [o.timelineStartMs, endOf(o)])]) if (Math.abs(start - edge) <= snapMs) { start = edge; break; }
  for (const o of others) if (start < endOf(o) && start + duration(c) > o.timelineStartMs) start = endOf(o);
  return start;
}
export function reduceProject(original: Project, command: Exclude<CoreCommand, { type: 'UNDO' | 'REDO' }>): Project {
  const p = copy(original), cmd = command;
  if (cmd.type === 'RELINK_ASSET') {
    const index = p.assets.findIndex(a => a.id === cmd.asset.id); if (index < 0) throw new Error('Unknown asset');
    if (p.assets[index].kind !== cmd.asset.kind) throw new Error('Replacement must be the same media type');
    if (p.clips.some(c => c.assetId === cmd.asset.id && c.sourceOutMs > cmd.asset.durationMs)) throw new Error('Replacement is shorter than an existing edit');
    p.assets[index] = copy(cmd.asset);
  } else if (cmd.type === 'IMPORT_ASSET') {
    if (p.assets.some(a => a.id === cmd.asset.id)) throw new Error('Duplicate asset');
    p.assets.push(copy(cmd.asset));
    if (!p.clips.length) { const track = cmd.asset.kind === 'audio' ? 'A1' : 'V1'; if (unlocked(p, track)) p.clips.push(createClip(nextId(p, 'clip'), cmd.asset, track)); }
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
      const source = Math.round(c.sourceInMs + (cmd.timeMs - c.timelineStartMs) * c.speed);
      if (source <= c.sourceInMs || source >= c.sourceOutMs) continue;
      const right = copy(c); right.id = nextId(p, 'clip'); right.sourceInMs = source; right.timelineStartMs = cmd.timeMs;
      right.transitionIn = { type: 'none', durationMs: 0 }; c.sourceOutMs = source; c.fadeOutMs = 0; p.clips.push(right);
    }
  } else if (cmd.type === 'ADD_CAPTION' || cmd.type === 'UPDATE_CAPTION' || cmd.type === 'DELETE_CAPTION' || cmd.type === 'IMPORT_SRT') {
    if (!unlocked(p, 'T1')) return original;
    if (cmd.type === 'ADD_CAPTION') p.captions.push(copy(cmd.caption));
    if (cmd.type === 'UPDATE_CAPTION') { const c = p.captions.find(c => c.id === cmd.id); if (!c) throw new Error('Unknown caption'); if (Object.keys(cmd.props).some(k => !['startMs', 'endMs', 'text', 'style', 'position'].includes(k))) throw new Error('Unknown caption property'); Object.assign(c, cmd.props); }
    if (cmd.type === 'DELETE_CAPTION') p.captions = p.captions.filter(c => c.id !== cmd.id);
    if (cmd.type === 'IMPORT_SRT') for (const c of parseSrt(cmd.text)) { c.id = nextId(p, 'cap'); p.captions.push(c); }
  } else {
    const c = clipById(p, cmd.clipId);
    if (!unlocked(p, c.trackId)) return original;
    if (cmd.type === 'DELETE_CLIP' || cmd.type === 'RIPPLE_DELETE') {
      p.clips = p.clips.filter(o => o.id !== c.id);
      if (cmd.type === 'RIPPLE_DELETE') {
        const len = duration(c), end = endOf(c);
        for (const o of p.clips) if (unlocked(p, o.trackId) && (cmd.linkedTracks || o.trackId === c.trackId) && o.timelineStartMs >= end) o.timelineStartMs -= len;
        if (cmd.linkedTracks && unlocked(p, 'T1')) for (const cap of p.captions) { if (cap.startMs >= end) { cap.startMs -= len; cap.endMs -= len; } }
      }
    } else if (cmd.type === 'TRIM_IN' || cmd.type === 'TRIM_OUT') {
      const isIn = cmd.type === 'TRIM_IN', old = isIn ? c.sourceInMs : c.sourceOutMs;
      const source = cmd.sourceMs ?? (cmd.timeMs === undefined ? old + (cmd.deltaMs ?? 0) : c.sourceInMs + (cmd.timeMs - c.timelineStartMs) * c.speed);
      if (isIn) { const n = Math.max(0, Math.min(c.sourceOutMs - 1, Math.round(source))); const start = c.timelineStartMs + Math.round((n - c.sourceInMs) / c.speed); if (start < 0) throw new Error('Trim before timeline start'); c.timelineStartMs = start; c.sourceInMs = n; }
      else c.sourceOutMs = Math.min(p.assets.find(a => a.id === c.assetId)!.durationMs, Math.max(c.sourceInMs + 1, Math.round(source)));
    } else if (cmd.type === 'MOVE_CLIP') {
      if (cmd.trackId) { if (!unlocked(p, cmd.trackId)) return original; c.trackId = cmd.trackId; }
      c.timelineStartMs = place(p, c, cmd.timeMs, cmd.snapMs);
    } else if (cmd.type === 'UPDATE_CLIP_PROPS') { if (Object.keys(cmd.props).some(k => !['speed', 'volume', 'normalizeLufs', 'zoom', 'overlay', 'transitionIn', 'fadeOutMs'].includes(k))) throw new Error('Unknown clip property'); Object.assign(c, copy(cmd.props)); }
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
        if (span.startMs > cursor) { const part = copy(c); part.id = nextId(p, 'clip'); part.sourceInMs = cursor; part.sourceOutMs = span.startMs; part.timelineStartMs = position; p.clips.push(part); position += duration(part); }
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
    for (let i = 1; i < clips.length; i++) if (clips[i].timelineStartMs < endOf(clips[i - 1])) throw new Error('Clip overlap');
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
    const before = new Map<string, string>(); for (const c of state.project.clips) before.set(c.id, JSON.stringify(c)); for (const c of state.project.captions) before.set(c.id, JSON.stringify(c));
    const after = new Map<string, string>(); for (const c of next.project.clips) after.set(c.id, JSON.stringify(c)); for (const c of next.project.captions) after.set(c.id, JSON.stringify(c));
    next.lastAgentBatch = [...new Set([...state.lastAgentBatch, ...[...before.keys(), ...after.keys()].filter(id => before.get(id) !== after.get(id))])];
  } else if (state.agentBaseline) next.humanSinceAgent = [...state.humanSinceAgent, core];
  return next;
}
