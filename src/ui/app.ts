import { runApp, split, paint, text, createKeymap, drawHelp, createImage, updateImage } from 'tui';
import type { AppOptions, Frame, Image, Key } from 'tui';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Session } from '../session.ts';
import { projectDuration } from '../schema.ts';
import { Playback } from '../media/playback.ts';
import { compileTimeline } from '../media/renderer.ts';
import { theme, colors, timecode } from './theme.ts';
import { mediabin } from './mediabin.ts';
import { viewport } from './viewport.ts';
import { inspector } from './inspector.ts';
import { timeline } from './timeline.ts';
import type { TimelineView } from './timeline.ts';
import { modals } from './modals.ts';
import type { AppAgent } from 'tui';
export class Studio {
  session: Session; modal = ''; input = ''; query = ''; image: Image | null = null; playback: Playback; timelineView: TimelineView = { zoom: 100, offsetMs: 0, rect: null }; aspect: '16:9' | '9:16' = '16:9'; preset: 'auto' | 'software' = 'auto'; noiseDb = -32; minMs = 350; pendingLabel = ''; pending: (() => void) | null = null; redraw = () => {}; quit = () => {}; drawAgent: ((frame: Frame) => void) | null = null;
  keymap = createKeymap([
    { keys: 'space', action: 'play', description: 'Play' }, { keys: ['h', 'left', 'shift+left', 'shift+h'], action: 'back' }, { keys: ['l', 'right', 'shift+right', 'shift+l'], action: 'forward' },
    { keys: ['j', 'down'], action: 'next' }, { keys: ['k', 'up'], action: 'previous' },
    { keys: 's', action: 'split', description: 'Split' }, { keys: 'x', action: 'ripple', description: 'Ripple' }, { keys: 'd', action: 'delete' }, { keys: '[', action: 'trim-in' }, { keys: ']', action: 'trim-out' },
    { keys: ['+', '='], action: 'zoom-in' }, { keys: '-', action: 'zoom-out' }, { keys: '0', action: 'fit' },
    { keys: 'a', action: 'jumpcut', description: 'Jump-cut' }, { keys: 'c', action: 'caption', description: 'Caption' }, { keys: 'i', action: 'import', description: 'Import' }, { keys: 'e', action: 'export', description: 'Export' },
    { keys: ['u', 'ctrl+z'], action: 'undo' }, { keys: ['ctrl+r', 'ctrl+y'], action: 'redo' }, { keys: 'ctrl+s', action: 'save' }, { keys: '?', action: 'help', description: 'Help' }, { keys: 'q', action: 'quit' }, { keys: '/', action: 'filter' }, { keys: 'y', action: 'accept' }, { keys: 'shift+u', action: 'reject' }, { keys: 'm', action: 'mute' }, { keys: 'shift+l', action: 'lock' },
  ]);
  constructor(session: Session) { this.session = session; session.onChange = () => this.redraw(); this.playback = new Playback(session, (pixels, width, height) => { if (this.image) updateImage(this.image, pixels, width, height); else this.image = createImage(pixels, width, height); this.redraw(); }, () => this.redraw()); }
  safe(fn: () => void): void { try { fn(); this.playback.requestFrame(); } catch (error) { this.session.status = String(error); } this.redraw(); }
  job(fn: () => Promise<void>): void { this.session.status = 'Working…'; this.redraw(); fn().then(() => { this.session.status = 'Ready'; this.redraw(); }).catch((error: Error) => { this.session.status = error.message; this.redraw(); }); }
  closeModal(): void { this.modal = ''; this.pending = null; this.pendingLabel = ''; this.redraw(); }
  approve(): void { const action = this.pending; this.closeModal(); if (action) this.safe(action); }
  requestApproval(label: string, action: () => void): void { if (this.pending) throw new Error('Another request awaits approval'); this.pendingLabel = label; this.pending = action; this.modal = 'approval'; this.redraw(); }
  saveCaption(value: string): void { this.safe(() => { const s = this.session, c = s.project.captions.find(c => c.startMs <= s.playheadMs && c.endMs > s.playheadMs); if (c) s.edit({ type: 'UPDATE_CAPTION', id: c.id, props: { text: value } }); else { let n = 1; while (s.project.captions.some(c => c.id === `cap_${n}`)) n++; s.edit({ type: 'ADD_CAPTION', caption: { id: `cap_${n}`, startMs: s.playheadMs, endMs: s.playheadMs + 2000, text: value, style: 'bold-box', position: 'bottom' } }); } this.closeModal(); }); }
  exportPlan(): string { try { return 'ffmpeg ' + compileTimeline(this.session.project, join(this.session.engine.cacheDir, 'captions.ass'), { aspect: this.aspect }).args.map(a => JSON.stringify(a)).join(' ') + ' -c:v libx264 -preset veryfast -crf 20 -c:a aac ' + JSON.stringify(this.input); } catch (error) { return String(error); } }
  export(path: string): void { const run = () => this.job(async () => { await this.session.engine.exportTimeline(this.session.project, resolve(path), { aspect: this.aspect, preset: this.preset, overwrite: existsSync(path), onProgress: p => { this.session.status = `${p.percent.toFixed(1)}% · ${p.speed.toFixed(1)}x · ETA ${Math.ceil(p.etaSeconds)}s`; this.redraw(); } }); }); if (existsSync(path)) this.requestApproval(`Overwrite ${resolve(path)}?`, run); else run(); }
  async warmAssets(): Promise<void> {
    for (const asset of [...this.session.project.assets]) {
      try {
        let proxyPath = asset.proxyPath, peaks = asset.peaks;
        if (asset.kind === 'video' && !proxyPath) proxyPath = await this.session.engine.buildProxy(asset.path, asset.durationMs, p => { this.session.status = `Proxy ${(p * 100).toFixed(0)}%`; this.redraw(); });
        if (asset.hasAudio && !peaks) peaks = await this.session.engine.extractWaveform(asset.path);
        this.session.history = { ...this.session.history, project: { ...this.session.project, assets: this.session.project.assets.map(a => a.id === asset.id ? { ...a, proxyPath, peaks } : a) } }; this.redraw();
      } catch (error) { this.session.status = String(error); }
    }
    await this.playback.requestFrame();
  }
  handleKey(key: Key): boolean {
    if (this.modal) return false;
    const action = this.keymap.handle(key); if (!action) return false; const s = this.session;
    this.safe(() => {
      if (action === 'play') this.playback.toggle();
      else if (action === 'back' || action === 'forward') { const direction = action === 'back' ? -1 : 1, fps = s.project.settings.fps; this.playback.seek(key.shift ? s.playheadMs + direction * 1000 : Math.round((Math.round(s.playheadMs * fps / 1000) + direction) * 1000 / fps)); }
      else if (action === 'next' || action === 'previous') { const clips = s.project.clips; if (clips.length) { const index = clips.findIndex(c => c.id === s.selectedClipId), c = clips[(index + (action === 'next' ? 1 : clips.length - 1)) % clips.length]; s.selectedClipId = c.id; s.selectedTrackId = c.trackId; this.playback.seek(c.timelineStartMs); } }
      else if (action === 'split') s.edit({ type: 'SPLIT_AT_PLAYHEAD', timeMs: s.playheadMs, clipId: s.selectedClipId || undefined });
      else if (action === 'ripple' || action === 'delete') s.edit({ type: action === 'ripple' ? 'RIPPLE_DELETE' : 'DELETE_CLIP', clipId: s.selectedClipId });
      else if (action === 'trim-in' || action === 'trim-out') s.edit({ type: action === 'trim-in' ? 'TRIM_IN' : 'TRIM_OUT', clipId: s.selectedClipId, timeMs: s.playheadMs });
      else if (action === 'undo' || action === 'redo') s.edit({ type: action === 'undo' ? 'UNDO' : 'REDO' });
      else if (action === 'accept' || action === 'reject') s.edit({ type: action === 'accept' ? 'ACCEPT_AGENT_BATCH' : 'REJECT_AGENT_BATCH', origin: 'human' });
      else if (action === 'zoom-in') this.timelineView.zoom = Math.max(10, this.timelineView.zoom * .8);
      else if (action === 'zoom-out') this.timelineView.zoom = Math.min(10000, this.timelineView.zoom * 1.25);
      else if (action === 'fit') { this.timelineView.zoom = Math.max(10, projectDuration(s.project) / Math.max(1, (this.timelineView.rect?.columns || 100) - 6)); this.timelineView.offsetMs = 0; }
      else if (action === 'save') s.save();
      else if (action === 'quit') { if (s.dirty) this.modal = 'quit'; else this.quit(); }
      else if (action === 'mute' || action === 'lock') { const track = s.project.tracks.find(t => t.id === s.selectedTrackId)!; s.edit({ type: 'UPDATE_TRACK', trackId: track.id, muted: action === 'mute' ? !track.muted : undefined, locked: action === 'lock' ? !track.locked : undefined }); }
      else { this.playback.pause(); this.modal = action; this.input = action === 'export' ? resolve('export.mp4') : action === 'filter' ? this.query : action === 'caption' ? s.project.captions.find(c => c.startMs <= s.playheadMs && c.endMs > s.playheadMs)?.text || '' : ''; }
    }); return true;
  }
  view(frame: Frame): void {
    const s = this.session; this.redraw = frame.redraw;
    paint(frame, frame.rect, { bg: colors.bg, fg: colors.text });
    const [header, middle, bottom, footer] = split(frame.rect, 'rows', [2, -1, 15, 1], 1);
    text(frame, header.x + 1, header.y, 'SPLICE', { fg: colors.pink, bold: true });
    text(frame, header.x + 10, header.y, `${s.project.name}${s.dirty ? ' *' : ''}  │  ${timecode(s.playheadMs, s.project.settings.fps)}  │  ${s.project.settings.height}p ${s.project.settings.fps}fps  │  ${this.drawAgent ? 'MCP LIVE' : 'LOCAL'}`, { fg: colors.text }, header);
    text(frame, header.x + 1, header.y + 1, s.status, { fg: colors.muted }, header);
    const [left, center, right] = split(middle, 'columns', [{ percent: 22 }, { percent: 52 }, -1], 1);
    mediabin(frame, left, s, this.query); viewport(frame, center, s, this.image, this.playback.playing); inspector(frame, right, s, fn => this.safe(fn));
    timeline(frame, bottom, s, this.timelineView, key => this.handleKey(key), time => this.playback.seek(time));
    drawHelp(frame, footer, this.keymap.help()); if (this.drawAgent) this.drawAgent(frame); modals(frame, this);
  }
  options(): AppOptions { return { view: frame => this.view(frame), keys: key => this.handleKey(key), mouse: true, theme, colors: 'truecolor', onSignal: async () => this.playback.dispose() }; }
}
export async function runStudio(session: Session, setupAgent?: (studio: Studio) => AppAgent & { close?: () => void }): Promise<void> {
  const studio = new Studio(session), agent = setupAgent ? setupAgent(studio) : undefined, app = runApp({ ...studio.options(), agent }); studio.quit = app.stop; studio.job(() => studio.warmAssets()); const code = await app.done(); studio.playback.dispose(); agent?.close?.(); process.exitCode = code;
}
