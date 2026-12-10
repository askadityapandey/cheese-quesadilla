import { definePrimitive, text, paint, createCanvas, drawCanvas } from 'tui';
import type { Frame, Rect, Key, RootProps, PrimitiveContext } from 'tui';
import type { Session } from '../session.ts';
import { endOf, duration } from '../schema.ts';
import { colors, timecode } from './theme.ts';
import { buttonRow } from './controls.ts';
export interface ClipDrag { clipId: string; mode: string; startX: number; startMs: number; sourceInMs: number; sourceOutMs: number; previewMs: number; trackId: string }
export interface TimelineView { zoom: number; offsetMs: number; rect: Rect | null; drag?: ClipDrag }
interface TimelineProps extends RootProps { session: Session; view: TimelineView; onKey: (key: Key) => boolean; seek: (ms: number) => void; action: (action: string) => void }
export const Timeline = definePrimitive({ name: 'splice-timeline', state: (_context: PrimitiveContext<TimelineProps>) => ({}), api: () => ({}), slots: (slot, Root) => ({ Root, Content: slot('content', { focusable: true, keys: (key, part) => part.props.onKey(key), mouse: (key, part) => {
  const m = key.mouse; if (!m || !['press', 'drag', 'release'].includes(m.action)) return false;
  const s = part.props.session, v = part.props.view, time = Math.round(v.offsetMs + Math.max(0, m.x - part.rect.x - 6) * v.zoom), lane = Math.floor((m.y - part.rect.y - 2) / 3);
  if (m.action === 'release') {
    const drag = v.drag; v.drag = undefined;
    if (drag && Math.abs(m.x - drag.startX) >= 1) {
      const c = s.project.clips.find(c => c.id === drag.clipId);
      if (c) try {
        const delta = Math.round((m.x - drag.startX) * v.zoom * c.speed);
        if (drag.mode === 'in') s.edit({ type: 'TRIM_IN', clipId: c.id, sourceMs: drag.sourceInMs + delta });
        else if (drag.mode === 'out') s.edit({ type: 'TRIM_OUT', clipId: c.id, sourceMs: drag.sourceOutMs + delta });
        else s.edit({ type: 'MOVE_CLIP', clipId: c.id, trackId: drag.trackId, timeMs: drag.previewMs, snapMs: Math.round(1000 / s.project.settings.fps) });
        s.status = 'Clip updated. Click Undo to restore it.';
      } catch (error) { s.status = String(error); }
    }
    part.frame.redraw(); return true;
  }
  if (m.action === 'drag' && v.drag) {
    const drag = v.drag, fps = s.project.settings.fps;
    drag.previewMs = Math.max(0, Math.round(Math.round((drag.startMs + (m.x - drag.startX) * v.zoom) * fps / 1000) * 1000 / fps));
    const track = s.project.tracks[lane]; if (track && track.kind !== 'caption' && !track.locked) drag.trackId = track.id;
    s.status = drag.mode === 'move' ? 'Release to move clip · Undo restores the original position' : 'Release to trim clip · Undo restores its original length'; part.frame.redraw(); return true;
  }
  if (lane >= 0 && lane < s.project.tracks.length) {
    const track = s.project.tracks[lane]; s.selectedTrackId = track.id;
    if (m.x < part.rect.x + 6) {
      if (m.action === 'press' && (m.y - part.rect.y - 2) % 3 === 1) s.edit({ type: 'UPDATE_TRACK', trackId: track.id, muted: m.x < part.rect.x + 3 ? !track.muted : undefined, locked: m.x >= part.rect.x + 3 ? !track.locked : undefined });
      part.frame.redraw(); return true;
    }
    const c = s.project.clips.find(c => c.trackId === track.id && c.timelineStartMs <= time && endOf(c) > time);
    if (c) {
      s.selectedClipId = c.id;
      if (m.action === 'press' && !track.locked) { const left = part.rect.x + 6 + Math.floor((c.timelineStartMs - v.offsetMs) / v.zoom), right = part.rect.x + 6 + Math.floor((endOf(c) - v.offsetMs) / v.zoom) - 1; v.drag = { clipId: c.id, mode: m.x <= left ? 'in' : m.x >= right ? 'out' : 'move', startX: m.x, startMs: c.timelineStartMs, sourceInMs: c.sourceInMs, sourceOutMs: c.sourceOutMs, previewMs: c.timelineStartMs, trackId: c.trackId }; }
    }
  }
  part.props.seek(time); part.frame.redraw(); return true;
}, wheel: (key, part) => { const view = part.props.view; if (key.shift) view.offsetMs = Math.max(0, view.offsetMs + (key.mouse?.action === 'scroll-up' ? -1 : 1) * view.zoom * 10); else view.zoom = Math.max(10, Math.min(10000, view.zoom * (key.mouse?.action === 'scroll-up' ? .8 : 1.25))); part.frame.redraw(); return true; } }) }) });
export function timeline(frame: Frame, rect: Rect, s: Session, view: TimelineView, onKey: (key: Key) => boolean, seek: (ms: number) => void, action: (action: string) => void): void {
  view.rect = rect;
  Timeline.Root(frame, { id: 'timeline', label: 'Timeline', session: s, view, onKey, seek, action, autoFocus: true } as TimelineProps, root => Timeline.Content(root, rect, () => {
    paint(frame, rect, { bg: colors.bg }); text(frame, rect.x + 1, rect.y, 'TIMELINE', { fg: colors.muted, bold: true }, rect);
    if (rect.columns >= 60) buttonRow(frame, { x: rect.x + rect.columns - 29, y: rect.y, columns: 28, rows: 1 }, [
      { id: 'timeline-zoom-out', label: '-', onPress: () => action('zoom-out') }, { id: 'timeline-zoom-in', label: '+', onPress: () => action('zoom-in') }, { id: 'timeline-fit', label: 'Fit', onPress: () => action('fit') }, { id: 'timeline-silence', label: 'Auto cut', disabled: !s.selectedClipId, onPress: () => action('jumpcut') },
    ]);
    const x0 = rect.x + 6, width = Math.max(1, rect.columns - 6), xAt = (ms: number) => x0 + Math.floor((ms - view.offsetMs) / view.zoom);
    const tickMs = Math.max(1000, Math.ceil(view.zoom * 12 / 1000) * 1000);
    for (let ms = Math.ceil(view.offsetMs / tickMs) * tickMs; xAt(ms) < x0 + width; ms += tickMs) text(frame, xAt(ms), rect.y + 1, timecode(ms, s.project.settings.fps).slice(3), { fg: colors.muted }, rect);
    s.project.tracks.forEach((track, index) => {
      const y = rect.y + 2 + index * 3; if (y >= rect.y + rect.rows) return;
      text(frame, rect.x + 1, y, track.id, { fg: track.id === s.selectedTrackId ? colors.pink : colors.muted, bold: true }, rect);
      text(frame, rect.x + 1, y + 1, 'M', { fg: track.muted ? colors.red : colors.muted }, rect); text(frame, rect.x + 3, y + 1, 'L', { fg: track.locked ? colors.amber : colors.muted }, rect);
      const lane = { x: x0, y, columns: width, rows: Math.min(3, rect.y + rect.rows - y) }; paint(frame, lane, { bg: index % 2 ? '#1C1C23' : '#141419' });
      if (track.id === 'T1') for (const cap of s.project.captions) { const start = Math.max(x0, xAt(cap.startMs)), end = Math.min(x0 + width, xAt(cap.endMs)); if (end <= start) continue; const ai = s.history.lastAgentBatch.includes(cap.id); paint(frame, { x: start, y, columns: end - start, rows: 2 }, { bg: ai ? '#45351D' : '#34303C' }); text(frame, start, y, `${ai ? '[AI] ' : ''}${cap.text}`, { fg: ai ? colors.amber : colors.text }, { x: start, y, columns: end - start, rows: 1 }); }
      for (const original of s.project.clips) {
        const drag = view.drag?.clipId === original.id && view.drag.mode === 'move' ? view.drag : undefined;
        const c = drag ? { ...original, timelineStartMs: drag.previewMs, trackId: drag.trackId } : original; if (c.trackId !== track.id) continue;
        const start = Math.max(x0, xAt(c.timelineStartMs)), end = Math.min(x0 + width, xAt(endOf(c))); if (end <= start) continue;
        const ai = s.history.lastAgentBatch.includes(c.id), selected = c.id === s.selectedClipId, a = s.project.assets.find(a => a.id === c.assetId)!;
        const clipRect = { x: start, y, columns: end - start, rows: 2 }; paint(frame, clipRect, { bg: selected ? '#432536' : '#2A2A33' });
        if (a.peaks?.length) { const canvas = createCanvas('blocks'); canvas.resize(end - start, 1); for (let x = 0; x < end - start; x++) { const source = c.sourceInMs + ((view.offsetMs + (start - x0 + x) * view.zoom) - c.timelineStartMs) * c.speed, peak = a.peaks[Math.min(a.peaks.length - 1, Math.max(0, Math.floor(source / a.durationMs * a.peaks.length)))]; canvas.line(x, 1 - peak, x, 1 + peak, 0x8BA05F); } drawCanvas(frame, { ...clipRect, y: y + 1, rows: 1 }, canvas); }
        text(frame, start, y, `${ai ? '[AI] ' : ''}${c.id}  ${(duration(c) / 1000).toFixed(1)}s`, { fg: ai ? colors.amber : selected ? colors.pink : colors.text, bold: selected }, { ...clipRect, rows: 1 });
        if (selected && end - start > 2) { text(frame, start, y + 1, '[', { fg: colors.pink }, clipRect); text(frame, end - 1, y + 1, ']', { fg: colors.pink }, clipRect); }
        if (selected) for (const span of s.silences) { const left = Math.max(start, xAt(c.timelineStartMs + (span.startMs - c.sourceInMs) / c.speed)), right = Math.min(end, xAt(c.timelineStartMs + (span.endMs - c.sourceInMs) / c.speed)); text(frame, left, y + 1, '╱'.repeat(Math.max(0, right - left)), { fg: colors.amber }, clipRect); }
      }
    });
    const needle = xAt(s.playheadMs); if (needle >= x0 && needle < rect.x + rect.columns) for (let y = rect.y + 1; y < rect.y + rect.rows; y++) text(frame, needle, y, y === rect.y + 1 ? '▼' : '│', { fg: colors.pink }, rect);
    if (s.history.lastAgentBatch.length) text(frame, rect.x + 13, rect.y, `[AI] ${s.history.lastAgentBatch.length} edits · y accept · U reject batch`, { fg: colors.amber }, rect);
  }));
}
