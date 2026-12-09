import { Tabs, Slider, Switch, Textarea, ScrollArea, text, split } from 'tui';
import type { Frame, Rect } from 'tui';
import type { Session } from '../session.ts';
import type { Clip } from '../schema.ts';
import { panel, colors } from './theme.ts';
export function inspector(frame: Frame, rect: Rect, s: Session, safe: (fn: () => void) => void): void {
  const body = panel(frame, rect, 'INSPECTOR'), [tabs, content] = split(body, 'rows', [1, -1], 1);
  Tabs.Root(frame, { id: 'inspector', label: 'Inspector', items: ['Clip', 'Audio', 'Caption'].map(value => ({ value, label: value })) }, root => {
    Tabs.List(root, tabs); const c = s.project.clips.find(c => c.id === s.selectedClipId);
    if (root.api.value() === 'Caption') { const cap = s.project.captions.find(c => c.startMs <= s.playheadMs && c.endMs > s.playheadMs); if (cap) Textarea.Root(frame, { id: 'caption-inline', label: 'Caption text', value: cap.text, onValueChange: text => safe(() => s.edit({ type: 'UPDATE_CAPTION', id: cap.id, props: { text } })) }, field => Textarea.Field(field, content)); else text(frame, content.x, content.y, '[c] Add caption', { fg: colors.muted }, content); return; }
    if (!c) { text(frame, content.x, content.y, 'Select a clip', { fg: colors.muted }, content); return; }
    const props = (props: Partial<Clip>) => safe(() => s.edit({ type: 'UPDATE_CLIP_PROPS', clipId: c.id, props }));
    ScrollArea.Root(frame, { id: 'inspector-scroll', label: 'Clip properties', total: root.api.value() === 'Audio' ? 5 : 28 }, scroll => ScrollArea.Viewport(scroll, content, area => {
    let y = content.y - scroll.api.offset();
    const slider = (id: string, label: string, value: number, min: number, max: number, step: number, update: (value: number) => void) => {
      const top = y; y += 2; if (top >= content.y && top < content.y + content.rows) text(frame, content.x, top, label, { fg: colors.muted }, content);
      if (top + 1 >= content.y && top + 1 < content.y + content.rows) Slider.Root(frame, { id, label, value, min, max, step, onValueChange: update }, r => Slider.Content(r, { ...content, y: top + 1, rows: 1 }));
    };
    if (root.api.value() === 'Audio') {
      slider('volume', 'Volume', c.volume, 0, 2, .1, v => props({ volume: v }));
      Switch.Root(frame, { id: 'lufs', label: '-14 LUFS', checked: c.normalizeLufs, onCheckedChange: v => props({ normalizeLufs: v }) }, r => Switch.Content(r, { ...content, y: y++, rows: 1 }));
    } else {
      text(frame, content.x, y++, c.id + '  ' + c.trackId, { fg: colors.text }, content);
      slider('speed', 'Speed', c.speed, .25, 4, .25, v => props({ speed: v }));
      slider('zoom-start', 'Zoom start', c.zoom.scale, 1, 4, .1, v => props({ zoom: { ...c.zoom, scale: v } }));
      slider('zoom', 'Zoom in', c.zoom.targetScale, 1, 4, .1, v => props({ zoom: { ...c.zoom, targetScale: v } }));
      slider('zoom-x', 'Zoom focal X', c.zoom.x, 0, 1, .05, v => props({ zoom: { ...c.zoom, x: v } }));
      slider('zoom-y', 'Zoom focal Y', c.zoom.y, 0, 1, .05, v => props({ zoom: { ...c.zoom, y: v } }));
      slider('overlay-scale', 'Overlay size', c.overlay.scale, .05, 1, .05, v => props({ overlay: { ...c.overlay, scale: v } }));
      slider('overlay-x', 'Overlay X', c.overlay.x, 0, 1, .05, v => props({ overlay: { ...c.overlay, x: v } }));
      slider('overlay-y', 'Overlay Y', c.overlay.y, 0, 1, .05, v => props({ overlay: { ...c.overlay, y: v } }));
      slider('fade-in', 'Fade in (ms)', c.transitionIn.durationMs, 0, 4000, 100, v => props({ transitionIn: { type: v ? 'fade' : 'none', durationMs: v } }));
      slider('fade-out', 'Fade out (ms)', c.fadeOutMs || 0, 0, 4000, 100, v => props({ fadeOutMs: v }));
      const asset = s.project.assets.find(a => a.id === c.assetId)!;
      slider('source-in', 'Source in (ms)', c.sourceInMs, 0, c.sourceOutMs - 1, Math.round(1000 / s.project.settings.fps), v => safe(() => s.edit({ type: 'TRIM_IN', clipId: c.id, sourceMs: v })));
      slider('source-out', 'Source out (ms)', c.sourceOutMs, c.sourceInMs + 1, asset.durationMs, Math.round(1000 / s.project.settings.fps), v => safe(() => s.edit({ type: 'TRIM_OUT', clipId: c.id, sourceMs: v })));
      text(frame, content.x, y, `[ / ] Trim to playhead`, { fg: colors.muted }, content);
    }
    }));
  });
}
