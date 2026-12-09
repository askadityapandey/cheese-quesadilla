import { Listbox, createFilter, text } from 'tui';
import type { Frame, Rect } from 'tui';
import type { Session } from '../session.ts';
import { panel, colors } from './theme.ts';
const filter = createFilter();
export function mediabin(frame: Frame, rect: Rect, s: Session, query: string): void {
  const body = panel(frame, rect, `MEDIA  ${s.project.assets.length}   / Filter`), labels = s.project.assets.map(a => `${a.path.split(/[\\/]/).pop()}  ${(a.durationMs / 1000).toFixed(1)}s ${a.width || ''} ${a.kind}`);
  filter.update(labels, query); const items = Array.from({ length: filter.count }, (_, i) => ({ value: s.project.assets[filter.at(i)].id, label: labels[filter.at(i)] }));
  Listbox.Root(frame, { id: 'media', label: 'Media bin', items, onValueChange: id => { s.edit({ type: 'ADD_CLIP', assetId: id, trackId: s.selectedTrackId === 'T1' ? 'V1' : s.selectedTrackId, timelineStartMs: s.playheadMs }); } }, root => Listbox.Content(root, body));
  if (!items.length) text(frame, body.x, body.y, '[i] Import video / audio / SRT', { fg: colors.muted }, body);
}
