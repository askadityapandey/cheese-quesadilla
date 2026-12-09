import { definePrimitive, text, paint, createCanvas, drawCanvas } from 'tui';
import type { Frame, Rect, Key, RootProps, PrimitiveContext } from 'tui';
import type { Session } from '../session.ts';
import { endOf, duration } from '../schema.ts';
import { colors, timecode } from './theme.ts';
export interface TimelineView { zoom: number; offsetMs: number; rect: Rect | null }
interface TimelineProps extends RootProps { session: Session; view: TimelineView; onKey: (key: Key) => boolean; seek: (ms: number) => void }
export const Timeline = definePrimitive({ name: 'splice-timeline', state: (_context: PrimitiveContext<TimelineProps>) => ({}), api: () => ({}), slots: (slot, Root) => ({ Root, Content: slot('content', { focusable: true, keys: (key, part) => part.props.onKey(key), mouse: (key, part) => {
  const m = key.mouse; if (!m || (m.action !== 'press' && m.action !== 'drag')) return false;
  const s = part.props.session, v = part.props.view, time = Math.round(v.offsetMs + Math.max(0, m.x - part.rect.x - 6) * v.zoom), lane = Math.floor((m.y - part.rect.y - 2) / 3);
  if (lane >= 0 && lane < s.project.tracks.length) { const track = s.project.tracks[lane]; s.selectedTrackId = track.id; const c = s.project.clips.find(c => c.trackId === track.id && c.timelineStartMs <= time && endOf(c) > time); if (c) s.selectedClipId = c.id; }
  part.props.seek(time); part.frame.redraw(); return true;
}, wheel: (key, part) => { const view = part.props.view; if (key.shift) view.offsetMs = Math.max(0, view.offsetMs + (key.mouse?.action === 'scroll-up' ? -1 : 1) * view.zoom * 10); else view.zoom = Math.max(10, Math.min(10000, view.zoom * (key.mouse?.action === 'scroll-up' ? .8 : 1.25))); part.frame.redraw(); return true; } }) }) });
export function timeline(frame: Frame, rect: Rect, s: Session, view: TimelineView, onKey: (key: Key) => boolean, seek: (ms: number) => void): void {
  view.rect = rect;
  Timeline.Root(frame, { id: 'timeline', label: 'Timeline', session: s, view, onKey, seek, autoFocus: true } as TimelineProps, root => Timeline.Content(root, rect, () => {
    paint(frame, rect, { bg: colors.bg }); text(frame, rect.x + 1, rect.y, 'TIMELINE', { fg: colors.muted, bold: true }, rect);
    const x0 = rect.x + 6, width = Math.max(1, rect.columns - 6), xAt = (ms: number) => x0 + Math.floor((ms - view.offsetMs) / view.zoom);
    const tickMs = Math.max(1000, Math.ceil(view.zoom * 12 / 1000) * 1000);
    for (let ms = Math.ceil(view.offsetMs / tickMs) * tickMs; xAt(ms) < x0 + width; ms += tickMs) text(frame, xAt(ms), rect.y + 1, timecode(ms, s.project.settings.fps).slice(3), { fg: colors.muted }, rect);
    s.project.tracks.forEach((track, index) => {
      const y = rect.y + 2 + index * 3; if (y >= rect.y + rect.rows) return;
      text(frame, rect.x + 1, y, track.id, { fg: track.id === s.selectedTrackId ? colors.pink : colors.muted, bold: true }, rect);
      text(frame, rect.x + 1, y + 1, track.locked ? 'LOCK' : track.muted ? 'MUTE' : '', { fg: colors.muted }, rect);
      const lane = { x: x0, y, columns: width, rows: Math.min(3, rect.y + rect.rows - y) }; paint(frame, lane, { bg: index % 2 ? '#1C1C23' : '#141419' });
      if (track.id === 'T1') for (const cap of s.project.captions) { const start = Math.max(x0, xAt(cap.startMs)), end = Math.min(x0 + width, xAt(cap.endMs)); if (end <= start) continue; const ai = s.history.lastAgentBatch.includes(cap.id); paint(frame, { x: start, y, columns: end - start, rows: 2 }, { bg: ai ? '#45351D' : '#34303C' }); text(frame, start, y, `${ai ? '[AI] ' : ''}${cap.text}`, { fg: ai ? colors.amber : colors.text }, { x: start, y, columns: end - start, rows: 1 }); }
      for (const c of s.project.clips.filter(c => c.trackId === track.id)) {
        const start = Math.max(x0, xAt(c.timelineStartMs)), end = Math.min(x0 + width, xAt(endOf(c))); if (end <= start) continue;
        const ai = s.history.lastAgentBatch.includes(c.id), selected = c.id === s.selectedClipId, a = s.project.assets.find(a => a.id === c.assetId)!;
        const clipRect = { x: start, y, columns: end - start, rows: 2 }; paint(frame, clipRect, { bg: selected ? '#432536' : '#2A2A33' });
        if (a.peaks?.length) { const canvas = createCanvas('blocks'); canvas.resize(end - start, 1); for (let x = 0; x < end - start; x++) { const source = c.sourceInMs + ((view.offsetMs + (start - x0 + x) * view.zoom) - c.timelineStartMs) * c.speed, peak = a.peaks[Math.min(a.peaks.length - 1, Math.max(0, Math.floor(source / a.durationMs * a.peaks.length)))]; canvas.line(x, 1 - peak, x, 1 + peak, 0x8BA05F); } drawCanvas(frame, { ...clipRect, y: y + 1, rows: 1 }, canvas); }
        text(frame, start, y, `${ai ? '[AI] ' : ''}${c.id}  ${(duration(c) / 1000).toFixed(1)}s`, { fg: ai ? colors.amber : selected ? colors.pink : colors.text, bold: selected }, { ...clipRect, rows: 1 });
        if (selected) for (const span of s.silences) { const left = Math.max(start, xAt(c.timelineStartMs + (span.startMs - c.sourceInMs) / c.speed)), right = Math.min(end, xAt(c.timelineStartMs + (span.endMs - c.sourceInMs) / c.speed)); text(frame, left, y + 1, '╱'.repeat(Math.max(0, right - left)), { fg: colors.amber }, clipRect); }
      }
    });
    const needle = xAt(s.playheadMs); if (needle >= x0 && needle < rect.x + rect.columns) for (let y = rect.y + 1; y < rect.y + rect.rows; y++) text(frame, needle, y, y === rect.y + 1 ? '▼' : '│', { fg: colors.pink }, rect);
    if (s.history.lastAgentBatch.length) text(frame, rect.x + 13, rect.y, `[AI] ${s.history.lastAgentBatch.length} edits · y accept · U reject batch`, { fg: colors.amber }, rect);
  }));
}
