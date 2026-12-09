import { defaultTheme, text, paint } from 'tui';
import type { Frame, Rect, Theme } from 'tui';
export const colors = { bg: '#101014', panel: '#18181E', border: '#2A2A32', text: '#EEEEF2', muted: '#90909C', pink: '#FF2E88', green: '#B6FF00', amber: '#E7B45A', red: '#FF5268' } as const;
export const theme: Theme = { ...defaultTheme, primary: { fg: colors.pink, bold: true }, highlight: { fg: colors.text, bg: '#382433' }, selected: { fg: colors.pink, bold: true }, border: { fg: colors.border }, focusBorder: { fg: colors.pink }, heading: { fg: colors.text, bold: true }, muted: { fg: colors.muted }, success: { fg: colors.green }, warning: { fg: colors.amber }, destructive: { fg: colors.red }, surface: { bg: colors.panel }, active: { fg: colors.pink }, selection: { bg: '#382433' } };
export function panel(frame: Frame, rect: Rect, title: string): Rect {
  paint(frame, rect, { bg: colors.panel, fg: colors.text });
  text(frame, rect.x + 1, rect.y, title, { fg: colors.muted, bold: true }, rect);
  return { x: rect.x + 1, y: rect.y + 2, columns: Math.max(0, rect.columns - 2), rows: Math.max(0, rect.rows - 2) };
}
export function timecode(ms: number, fps = 30): string { const frames = Math.floor(ms * fps / 1000); return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}:${String(frames % Math.round(fps)).padStart(2, '0')}`; }
