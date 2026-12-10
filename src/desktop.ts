import { createTestApp } from 'tui';
import type { Frame } from 'tui';
import { Session } from './session.ts';
import { Playback } from './media/playback.ts';
import { AgentController } from './agent.ts';
import type { AgentHost, ActionArgs } from './agent.ts';
import type { Command } from './state.ts';
import { resolve, dirname } from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { Recovery } from './recovery.ts';
interface Request { id: number; action: string; path?: string; timeMs?: number; clipId?: string; trackId?: string; assetId?: string; command?: Command; args?: ActionArgs; overwrite?: boolean; discard?: boolean }
export class DesktopSession implements AgentHost {
  session: Session; playback: Playback; controller: AgentController;
  pending: (() => void) | null = null; pendingLabel = ''; approvalId = 0; drawAgent: ((frame: Frame) => void) | null = null;
  output: (message: object) => void; queue: Promise<void> = Promise.resolve(); jobs = 0; closed = false;
  detectedClipId = ''; detectedProject = ''; preparation: Promise<void> = Promise.resolve();
  recovery: Recovery; autosave: ReturnType<typeof setTimeout> | null = null; thumbnails = new Set<string>(); discardDraft = false;
  exportProgress = 0; lastExport: Request | null = null;
  refresh = () => {};
  checkpoint(): void { if (this.discardDraft) return; try { this.recovery.checkpoint(this.session); } catch (error) { this.session.status = `Recovery draft failed: ${error}`; } }
  prepare(): void { this.preparation = this.preparation.then(() => this.warm()).catch(error => { this.session.status = String(error); this.redraw(); }); }
  constructor(path: string, output: (message: object) => void) {
    this.session = new Session(path); this.output = output; this.recovery = new Recovery(this.session);
    this.playback = new Playback(this.session, (pixels, width, height) => {
      if (!this.closed) this.output({ type: 'frame', width, height, rgba: Buffer.from(pixels).toString('base64') });
    }, () => this.redraw(), 3);
    this.controller = new AgentController(this); this.session.onChange = () => { if (this.autosave) clearTimeout(this.autosave); this.autosave = setTimeout(() => { this.autosave = null; this.checkpoint(); }, 250); this.redraw(); };
  }
  redraw = (): void => {
    if (this.closed) return; this.refresh();
    this.output({ type: 'state', previewError: this.playback.error, recovery: this.recovery.pending ? { savedAt: this.recovery.pending.savedAt } : null, missingAssets: this.session.project.assets.filter(a => !existsSync(resolve(dirname(this.session.path), a.path))).map(a => ({ id: a.id, path: a.path })), exportProgress: this.exportProgress, canRetryExport: !!this.lastExport, timeline: this.session.snapshot(), engine: this.session.engine.name, compositedPreview: !!this.session.engine.compositedPreview, path: this.session.path, dirty: this.session.dirty, playing: this.playback.playing, canUndo: !!this.session.history.past.length, canRedo: !!this.session.history.future.length, jobs: this.controller.jobs, approval: this.pending ? { id: this.approvalId, label: this.pendingLabel } : null });
  };
  requestApproval(label: string, action: () => void): void {
    if (this.pending) throw new Error('Another request awaits approval');
    this.approvalId++; this.pendingLabel = label; this.pending = action; this.redraw();
  }
  async warm(): Promise<void> {
    for (const asset of [...this.session.project.assets]) {
      if (this.closed) return;
      try {
        if (!existsSync(resolve(dirname(this.session.path), asset.path))) continue;
        if (asset.kind !== 'audio') {
          const key = `${asset.id}:${asset.path}`;
          if (!this.thumbnails.has(key)) {
            for (let index = 0; index < 3; index++) {
              if (this.closed) return;
              const timeMs = Math.min(asset.durationMs - 1, Math.round(asset.durationMs * (index + .5) / 3));
              const pixels = await this.session.engine.extractFrameRgba(asset.path, timeMs, 128, 72);
              if (this.session.project.assets.find(a => a.id === asset.id)?.path !== asset.path) break;
              if (this.closed) return;
              this.output({ type: 'thumbnail', key: `${asset.id}-${index}`, width: 128, height: 72, rgba: Buffer.from(pixels).toString('base64') });
            }
            this.thumbnails.add(key);
          }
        }
        let proxyPath = asset.proxyPath, peaks = asset.peaks;
        if (proxyPath && !existsSync(resolve(dirname(this.session.path), proxyPath))) proxyPath = undefined;
        if (asset.kind === 'video' && !proxyPath && (!this.session.engine.compositedPreview || (asset.width || 0) > 1280 || (asset.height || 0) > 1280)) proxyPath = await this.session.engine.buildProxy(asset.path, asset.durationMs, ratio => { this.session.status = `Preparing preview ${Math.round(ratio * 100)}%`; this.redraw(); });
        if (asset.hasAudio && !peaks) peaks = await this.session.engine.extractWaveform(asset.path);
        this.session.history = { ...this.session.history, project: { ...this.session.project, assets: this.session.project.assets.map(a => a.id === asset.id && a.path === asset.path ? { ...a, proxyPath, peaks } : a) } };
      } catch (error) { this.session.status = String(error); }
    }
    if (!this.session.status.startsWith('Error:')) this.session.status = this.session.engine.name === 'kino' ? 'Kino GPU ready' : 'Ready'; this.redraw(); await this.playback.requestFrame();
  }
  async request(request: Request): Promise<void> {
    try {
      const s = this.session, action = request.action;
      if (action === 'snapshot') {}
      else if (action === 'edit') { if (!request.command) throw new Error('Missing command'); s.edit({ ...request.command, origin: 'human' }); this.playback.seek(s.playheadMs); }
      else if (action === 'seek') this.playback.seek(request.timeMs ?? 0);
      else if (action === 'retry_preview') this.playback.seek(s.playheadMs);
      else if (action === 'play') this.playback.toggle();
      else if (action === 'select') { s.selectedClipId = request.clipId || ''; const c = s.project.clips.find(c => c.id === s.selectedClipId); if (c) s.selectedTrackId = c.trackId; }
      else if (action === 'save') { const oldDraft = this.recovery.path(s); s.save(request.path || s.path); this.recovery.discard(s); if (oldDraft !== this.recovery.path(s)) { rmSync(oldDraft, { force: true }); } s.status = 'Project saved'; }
      else if (action === 'import') { if (!request.path) throw new Error('Missing media path'); await s.import(request.path, request.trackId); this.playback.seek(s.playheadMs); this.prepare(); }
      else if (action === 'relink') { if (!request.path || !request.assetId) throw new Error('Choose a replacement media file'); await s.relink(request.assetId, request.path); this.thumbnails.clear(); this.playback.seek(s.playheadMs); this.prepare(); }
      else if (action === 'recover') { this.recovery.restore(s); this.checkpoint(); this.playback.seek(s.playheadMs); this.prepare(); s.status = 'Draft restored. Save to keep these edits.'; }
      else if (action === 'discard_recovery') this.recovery.discard(s);
      else if (action === 'retry_export') { if (!this.lastExport) throw new Error('No export to retry'); await this.request({ ...this.lastExport, id: request.id }); return; }
      else if (action === 'detect') { const before = JSON.stringify(s.project), clipId = request.clipId || s.selectedClipId; await s.detect(clipId, request.args?.noiseDb, request.args?.minDurationMs); if (before !== JSON.stringify(s.project)) { s.silences = []; throw new Error('Timeline changed during detection; retry'); } this.detectedClipId = clipId; this.detectedProject = before; }
      else if (action === 'apply_cuts') { if ((request.clipId || s.selectedClipId) !== this.detectedClipId || JSON.stringify(s.project) !== this.detectedProject) throw new Error('Select the analyzed clip and run silence detection again'); s.edit({ type: 'APPLY_SILENCE_CUTS', clipId: this.detectedClipId, spans: s.silences, origin: 'human' }); s.silences = []; this.detectedClipId = ''; }
      else if (action === 'approve' || action === 'deny') {
        if (request.timeMs !== this.approvalId || !this.pending) throw new Error('Approval request is no longer active');
        const pending = this.pending; this.pending = null; this.pendingLabel = ''; if (action === 'approve') pending();
      }
      else if (action === 'export') {
        if (this.controller.jobs.some(j => j.action === 'export_video' && j.status === 'running')) throw new Error('An export is already running');
        if (!request.path) throw new Error('Missing output path'); this.lastExport = { ...request }; this.exportProgress = 0; const path = resolve(request.path), project = s.project;
        this.controller.job('export_video', async () => s.engine.exportTimeline(project, path, { aspect: request.args?.aspect, preset: request.args?.preset, overwrite: request.overwrite, onProgress: p => { this.exportProgress = p.percent; s.status = `Export ${p.percent.toFixed(1)}% · ${p.speed.toFixed(1)}x · ETA ${Math.ceil(p.etaSeconds)}s`; this.redraw(); } }));
      }
      else if (action === 'close') { if (request.discard) this.recovery.discard(s); this.dispose(!request.discard); await s.engine.dispose?.(); this.output({ type: 'response', id: request.id, ok: true }); return; }
      else throw new Error(`Unknown desktop action: ${action}`);
      this.redraw(); this.output({ type: 'response', id: request.id, ok: true });
    } catch (error) { this.session.status = String(error); this.redraw(); this.output({ type: 'response', id: request.id, ok: false, error: String(error) }); }
  }
  dispose(preserveDraft = true): void { if (!preserveDraft) this.discardDraft = true; if (this.autosave) clearTimeout(this.autosave); this.autosave = null; if (preserveDraft) this.checkpoint(); this.playback.dispose(); this.closed = true; }
}
export function runDesktopBackend(path: string): void {
  const desktop = new DesktopSession(path, message => process.stdout.write(JSON.stringify(message) + '\n'));
  // Register the existing tui/agent session primitive, with no terminal/UI rendering.
  const app = createTestApp({ columns: 1, rows: 1, view: frame => desktop.controller.draw(frame) });
  desktop.refresh = () => { app.frame.redraw(); app.settle(); };
  const server = desktop.controller.server(); server.listen(app);
  desktop.redraw(); desktop.playback.requestFrame(); desktop.prepare();
  let buffer = '';
  process.stdin.on('data', (chunk: Uint8Array) => {
    buffer += Buffer.from(chunk).toString('utf8'); const lines = buffer.split('\n'); buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      desktop.queue = desktop.queue.then(async () => {
        let request: Request;
        try { request = JSON.parse(line) as Request; if (!request || typeof request !== 'object' || !Number.isSafeInteger(request.id) || typeof request.action !== 'string') throw new Error('Invalid request'); } catch { desktop.output({ type: 'response', id: 0, ok: false, error: 'Invalid JSON' }); return; }
        await desktop.request(request);
        if (desktop.closed) { server.close(); process.exit(0); }
      });
    }
  });
  process.stdin.on('end', () => { desktop.dispose(); desktop.session.engine.dispose?.().finally(() => { server.close(); process.exit(0); }); if (!desktop.session.engine.dispose) { server.close(); process.exit(0); } });
}
