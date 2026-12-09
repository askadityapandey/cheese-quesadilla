import { Dialog, Input, Textarea, Tabs, Button, text, center, inset, split } from 'tui';
import type { Frame } from 'tui';
import type { Studio } from './app.ts';
import { colors } from './theme.ts';
export function modals(frame: Frame, studio: Studio): void {
  const s = studio.session, name = studio.modal; if (!name) return;
  const rect = center(frame.rect, Math.min(84, frame.rect.columns - 4), Math.min(name === 'help' ? 25 : 18, frame.rect.rows - 4));
  Dialog.Root(frame, { id: 'modal', label: name, title: name === 'approval' ? 'AGENT APPROVAL' : name.toUpperCase(), agent: name === 'approval' ? 'hidden' : undefined, open: true, onOpenChange: open => { if (!open) studio.closeModal(); }, keys: key => {
    if (name === 'approval' && key.text === 'y' && key.alone) { studio.approve(); return true; }
    if (name === 'approval' && key.text === 'n') { studio.closeModal(); return true; }
    if (name === 'quit' && key.text === 'y' && key.alone) { studio.quit(); return true; }
    if (name === 'jumpcut' && key.text === 'y') { studio.safe(() => { s.edit({ type: 'APPLY_SILENCE_CUTS', clipId: s.selectedClipId, spans: s.silences }); s.silences = []; studio.closeModal(); }); return true; }
    return false;
  } }, root => Dialog.Content(root, rect, () => {
    const body = inset(rect, 2); let y = body.y;
    if (name === 'help') {
      const lines = ['Space  Play / pause', 'h / l, ← / →  Step one frame (Shift: one second)', 'j / k, ↑ / ↓  Cycle clips', 's  Split     x  Ripple delete     d  Lift', '[ / ]  Trim selected edge to playhead', '+ / -  Timeline zoom    0 Fit', 'a  Auto jump-cut     c Caption     i Import', 'e  Export     Ctrl+S Save', 'u / Ctrl+Z Undo     Ctrl+R / Ctrl+Y Redo', 'y Accept AI batch     U Reject entire AI batch', '/  Filter media     Tab  Move focus', 'm Mute lane     L Lock lane', '? Help     q Quit     Esc Close dialog'];
      for (const line of lines) text(frame, body.x, y++, line, { fg: colors.text }, body);
    } else if (name === 'approval') { text(frame, body.x, y++, studio.pendingLabel, { fg: colors.amber }, body); text(frame, body.x, y++, 'y approve · n deny · Esc cancel', { fg: colors.text }, body); }
    else if (name === 'quit') text(frame, body.x, y, 'Unsaved edits. y quit without saving · Esc return', { fg: colors.amber }, body);
    else if (name === 'caption') {
      text(frame, body.x, y++, 'Caption text · Enter save · Shift+Enter newline', { fg: colors.muted }, body);
      Textarea.Root(frame, { id: 'caption-editor', label: 'Caption', value: studio.input, onValueChange: value => { studio.input = value; }, onSubmit: value => studio.saveCaption(value) }, r => Textarea.Field(r, { ...body, y, rows: Math.max(1, body.rows - 2) }));
    } else if (name === 'import' || name === 'filter') {
      text(frame, body.x, y++, name === 'import' ? 'Media or SRT path · Enter import' : 'Filter media by filename', { fg: colors.muted }, body);
      Input.Root(frame, { id: 'path-input', label: name, value: studio.input, onValueChange: value => { studio.input = value; }, onSubmit: value => { if (name === 'filter') { studio.query = value; studio.closeModal(); } else studio.job(async () => { await s.import(value); studio.closeModal(); await studio.warmAssets(); }); } }, r => Input.Field(r, { ...body, y, rows: 1 }));
    } else if (name === 'jumpcut') {
      text(frame, body.x, y++, 'Detect dead air; amber spans preview on timeline.', { fg: colors.muted }, body);
      text(frame, body.x, y++, 'Noise threshold (dB)', { fg: colors.muted }, body);
      Input.Root(frame, { id: 'noise-db', label: 'Noise dB', value: String(studio.noiseDb), onValueChange: value => { const n = Number(value); if (Number.isFinite(n)) studio.noiseDb = n; } }, r => Input.Field(r, { ...body, y: y++, rows: 1 }));
      text(frame, body.x, y++, 'Minimum silence (ms)', { fg: colors.muted }, body);
      Input.Root(frame, { id: 'min-ms', label: 'Minimum silence', value: String(studio.minMs), onValueChange: value => { const n = Number(value); if (Number.isFinite(n)) studio.minMs = n; } }, r => Input.Field(r, { ...body, y: y++, rows: 1 }));
      Button.Root(frame, { id: 'detect', label: 'Detect silence', onPress: () => studio.job(async () => { await s.detect(s.selectedClipId, studio.noiseDb, studio.minMs); }) }, r => Button.Content(r, { ...body, y: y++, rows: 1 }));
      text(frame, body.x, y++, `${s.silences.length} spans · y apply as one undoable edit`, { fg: colors.amber }, body);
    } else if (name === 'export') {
      text(frame, body.x, y++, 'Output MP4 path · Enter render', { fg: colors.muted }, body);
      Input.Root(frame, { id: 'export-path', label: 'Output path', value: studio.input, onValueChange: value => { studio.input = value; }, onSubmit: path => studio.export(path) }, r => Input.Field(r, { ...body, y: y++, rows: 1 }));
      Tabs.Root(frame, { id: 'export-aspect', label: 'Aspect', value: studio.aspect, items: ['16:9', '9:16'].map(value => ({ value, label: value })), onValueChange: value => { studio.aspect = value as '16:9'; } }, r => Tabs.List(r, { ...body, y: y++, rows: 1 }));
      Tabs.Root(frame, { id: 'export-preset', label: 'Encoder', value: studio.preset, items: ['auto', 'software'].map(value => ({ value, label: value })), onValueChange: value => { studio.preset = value as 'auto'; } }, r => Tabs.List(r, { ...body, y: y++, rows: 1 }));
      text(frame, body.x, y++, s.status, { fg: colors.green }, body);
      const args = studio.exportPlan(); for (const line of args.match(/.{1,76}/g) || []) { if (y >= body.y + body.rows) break; text(frame, body.x, y++, line, { fg: colors.muted }, body); }
    }
  }));
}
