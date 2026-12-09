import { drawImage, text, align, paint } from 'tui';
import type { Frame, Rect, Image } from 'tui';
import type { Session } from '../session.ts';
import { colors, timecode } from './theme.ts';
export function viewport(frame: Frame, rect: Rect, session: Session, image: Image | null, playing: boolean): void {
  const area = { ...rect, rows: Math.max(0, rect.rows - 2) }; paint(frame, area, { bg: '#050507' });
  if (image) drawImage(frame, area, image); else { const center = align(area, { width: 27, height: 2, horizontal: 'center', vertical: 'center' }); text(frame, center.x, center.y, 'S P L I C E', { fg: colors.pink }, area); text(frame, center.x, center.y + 1, 'Import media to start editing', { fg: colors.muted }, area); }
  if (image && area.columns > 8 && area.rows > 5) {
    const cellRatio = frame.cellSize ? frame.cellSize.height / frame.cellSize.width : 2, ratio = image.width / image.height * cellRatio;
    const width = Math.min(area.columns, Math.floor(area.rows * ratio)), height = Math.min(area.rows, Math.floor(width / ratio));
    const imageRect = align(area, { width, height, horizontal: 'center', vertical: 'center' }), left = imageRect.x + Math.floor(width * .1), right = imageRect.x + Math.floor(width * .9), top = imageRect.y + Math.floor(height * .1), bottom = imageRect.y + Math.max(1, Math.floor(height * .9) - 1);
    for (const point of [{ x: left, y: top, glyph: '┌' }, { x: right, y: top, glyph: '┐' }, { x: left, y: bottom, glyph: '└' }, { x: right, y: bottom, glyph: '┘' }]) text(frame, point.x, point.y, point.glyph, { fg: '#707078', dim: true }, area);
  }
  if (!session.project.tracks.find(t => t.id === 'T1')!.muted) for (const c of session.project.captions.filter(c => c.startMs <= session.playheadMs && c.endMs > session.playheadMs)) {
    const y = c.position === 'top' ? area.y + 1 : c.position === 'center' ? area.y + Math.floor(area.rows / 2) : area.y + area.rows - 2;
    text(frame, area.x + Math.max(1, Math.floor((area.columns - c.text.length) / 2)), y, c.text.replace(/\n/g, ' '), { fg: c.style === 'accent-highlight' ? colors.pink : colors.text, bg: '#202024', bold: c.style !== 'minimal' }, area);
  }
  text(frame, rect.x, rect.y + rect.rows - 1, `${playing ? 'II' : '▶'}  ${timecode(session.playheadMs, session.project.settings.fps)}   [Space] transport`, { fg: colors.muted }, rect);
}
