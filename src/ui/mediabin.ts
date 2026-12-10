import { Listbox, createFilter, text, Input } from 'tui';
import type { Frame, Rect } from 'tui';
import type { Studio } from './app.ts';
import { button } from './controls.ts';
import { panel, colors } from './theme.ts';
const filter = createFilter();
export function mediabin(frame: Frame, rect: Rect, studio: Studio): void {
  const s = studio.session, query = studio.query;
  const body = panel(frame, rect, `MEDIA  ${s.project.assets.length}`), labels = s.project.assets.map(a => `${a.path.split(/[\\/]/).pop()}  ${(a.durationMs / 1000).toFixed(1)}s ${a.width || ''} ${a.kind}`);
  if (body.rows > 0) button(frame, { ...body, columns: Math.min(16, body.columns), rows: 1 }, { id: 'bin-import', label: '+ Add media', onPress: () => studio.runAction('import') });
  if (body.rows > 2) Input.Root(frame, { id: 'bin-search', label: 'Filter media', value: query, placeholder: 'Search files…', onValueChange: value => { studio.query = value; } }, root => Input.Field(root, { ...body, y: body.y + 2, rows: 1 }));
  const listRect = { ...body, y: body.y + 4, rows: Math.max(0, body.rows - 5) };
  filter.update(labels, query); const items = Array.from({ length: filter.count }, (_, i) => ({ value: s.project.assets[filter.at(i)].id, label: labels[filter.at(i)] }));
  Listbox.Root(frame, { id: 'media', label: 'Media bin', items, onValueChange: id => { try { const asset = s.project.assets.find(a => a.id === id)!; s.edit({ type: 'ADD_CLIP', assetId: id, trackId: asset.kind === 'audio' ? 'A1' : s.selectedTrackId === 'T1' ? 'V1' : s.selectedTrackId, timelineStartMs: s.playheadMs }); } catch (error) { s.status = String(error); frame.redraw(); } } }, root => Listbox.Content(root, listRect));
  if (!items.length && listRect.rows > 0) text(frame, listRect.x, listRect.y, 'Videos · audio · images · SRT', { fg: colors.muted }, listRect);
  if (body.rows > 5 && items.length) text(frame, body.x, body.y + body.rows - 1, 'Click a file to add it', { fg: colors.muted }, body);
}
