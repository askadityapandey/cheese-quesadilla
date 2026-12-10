import { Button, paint, text } from 'tui';
import type { Frame, Rect } from 'tui';
import { colors } from './theme.ts';
export interface Control {
  id: string; label: string; onPress: () => void; disabled?: boolean; primary?: boolean; destructive?: boolean; hidden?: boolean; hint?: string;
}
export function button(frame: Frame, rect: Rect, control: Control): boolean {
  const hovered = frame.pointer.x >= rect.x && frame.pointer.x < rect.x + rect.columns && frame.pointer.y >= rect.y && frame.pointer.y < rect.y + rect.rows;
  Button.Root(frame, { id: control.id, label: control.label, disabled: control.disabled, agent: control.hidden ? 'hidden' : undefined, onPress: control.onPress }, root => Button.Content(root, rect, part => {
    const active = hovered || part.focused;
    const bg = control.disabled ? '#202026' : control.primary ? colors.pink : active ? '#3B3B46' : '#292932';
    const fg = control.disabled ? '#686873' : control.primary ? '#101014' : control.destructive ? colors.red : colors.text;
    paint(frame, rect, { bg, fg });
    text(frame, rect.x + Math.max(0, Math.floor((rect.columns - control.label.length) / 2)), rect.y + Math.floor(rect.rows / 2), control.label, { bg, fg, bold: control.primary || active }, rect);
  }));
  return hovered && !control.disabled;
}
export function buttonRow(frame: Frame, rect: Rect, controls: Control[], onHint?: (hint: string) => void): void {
  let x = rect.x;
  for (const control of controls) {
    const width = control.label.length + 2; if (x + width > rect.x + rect.columns) break;
    if (button(frame, { x, y: rect.y, columns: width, rows: rect.rows }, control) && control.hint) onHint?.(control.hint);
    x += width + 1;
  }
}
