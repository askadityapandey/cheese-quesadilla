import { drawImage, text, align, paint, Slider } from 'tui';
import type { Frame, Rect } from 'tui';
import type { Studio } from './app.ts';
import { button, buttonRow } from './controls.ts';
import { projectDuration } from '../schema.ts';
import { colors, timecode } from './theme.ts';
export function viewport(frame: Frame, rect: Rect, studio: Studio): void {
  const session = studio.session, playing = studio.playback.playing;
  const hasVideo = session.project.clips.some(c => c.trackId !== 'A1' && session.project.assets.find(a => a.id === c.assetId)?.kind !== 'audio');
  const image = hasVideo ? studio.image : null;
  const area = { ...rect, rows: Math.max(0, rect.rows - 2) }; paint(frame, area, { bg: '#050507' });
  if (image) drawImage(frame, area, image);
  else {
    const center = align(area, { width: Math.min(34, area.columns - 2), height: Math.min(7, area.rows), horizontal: 'center', vertical: 'center' });
    text(frame, center.x, center.y, hasVideo ? 'Preparing your preview…' : 'Your first edit starts here', { fg: colors.text, bold: true }, area);
    if (center.rows >= 4) { text(frame, center.x, center.y + 2, '1  Import a video', { fg: colors.muted }, area); text(frame, center.x, center.y + 3, '2  Click, trim, and split', { fg: colors.muted }, area); }
    if (center.rows >= 6) text(frame, center.x, center.y + 4, '3  Export your finished video', { fg: colors.muted }, area);
    if (!hasVideo && center.rows >= 2) button(frame, { x: center.x, y: center.y + center.rows - 1, columns: Math.min(26, center.columns), rows: 1 }, { id: 'empty-import', label: 'Choose your first video', primary: true, onPress: () => studio.runAction('import') });
  }
  if (image && area.columns > 8 && area.rows > 5) {
    const cellRatio = frame.cellSize ? frame.cellSize.height / frame.cellSize.width : 2, ratio = image.width / image.height * cellRatio;
    const width = Math.min(area.columns, Math.floor(area.rows * ratio)), height = Math.min(area.rows, Math.floor(width / ratio));
    const imageRect = align(area, { width, height, horizontal: 'center', vertical: 'center' }), left = imageRect.x + Math.floor(width * .1), right = imageRect.x + Math.floor(width * .9), top = imageRect.y + Math.floor(height * .1), bottom = imageRect.y + Math.max(1, Math.floor(height * .9) - 1);
    for (const point of [{ x: left, y: top, glyph: '┌' }, { x: right, y: top, glyph: '┐' }, { x: left, y: bottom, glyph: '└' }, { x: right, y: bottom, glyph: '┘' }]) text(frame, point.x, point.y, point.glyph, { fg: '#707078', dim: true }, area);
  }
  if (!session.engine.compositedPreview && !session.project.tracks.find(t => t.id === 'T1')!.muted) for (const c of session.project.captions.filter(c => c.startMs <= session.playheadMs && c.endMs > session.playheadMs)) {
    const y = c.position === 'top' ? area.y + 1 : c.position === 'center' ? area.y + Math.floor(area.rows / 2) : area.y + area.rows - 2;
    text(frame, area.x + Math.max(1, Math.floor((area.columns - c.text.length) / 2)), y, c.text.replace(/\n/g, ' '), { fg: c.style === 'accent-highlight' ? colors.pink : colors.text, bg: '#202024', bold: c.style !== 'minimal' }, area);
  }
  const ready = session.project.clips.length > 0;
  buttonRow(frame, { ...rect, y: rect.y + rect.rows - 2, rows: 1 }, [
    { id: 'transport-start', label: 'Start', disabled: !ready, onPress: () => studio.runAction('start'), hint: 'Go to the beginning.' },
    { id: 'transport-back', label: 'Back', disabled: !ready, onPress: () => studio.runAction('back'), hint: 'Step back one frame.' },
    { id: 'transport-play', label: playing ? 'Pause' : 'Play', primary: ready, disabled: !ready, onPress: () => studio.runAction('play'), hint: 'Play / pause preview.' },
    { id: 'transport-next', label: 'Next', disabled: !ready, onPress: () => studio.runAction('forward'), hint: 'Step forward one frame.' },
    { id: 'transport-end', label: 'End', disabled: !ready, onPress: () => studio.runAction('end'), hint: 'Go to the end.' },
  ], hint => { studio.hint = hint; });
  if (rect.columns > 48) text(frame, rect.x + 36, rect.y + rect.rows - 2, timecode(session.playheadMs, session.project.settings.fps), { fg: colors.muted }, rect);
  Slider.Root(frame, { id: 'preview-scrubber', label: 'Seek preview', min: 0, max: Math.max(1, projectDuration(session.project)), value: session.playheadMs, step: Math.round(1000 / session.project.settings.fps), disabled: !ready, showValue: false, onValueChange: ms => studio.playback.seek(ms) }, root => Slider.Content(root, { ...rect, y: rect.y + rect.rows - 1, rows: 1 }));
}
