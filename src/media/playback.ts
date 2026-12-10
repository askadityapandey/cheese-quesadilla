import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import type { Session } from '../session.ts';
import { endOf, projectDuration } from '../schema.ts';
export class Playback {
  session: Session; playing = false; anchor = 0; startMs = 0; timer: ReturnType<typeof setInterval> | null = null; audio: ChildProcess[] = []; audioKey = ''; generation = 0; busy = false; disposed = false; error = '';
  onFrame: (pixels: Uint8Array, width: number, height: number) => void; onChange: () => void;
  streams = new Map<string, { pixels: Uint8Array | null; stop: () => void }>();
  previewScale: number;
  constructor(session: Session, onFrame: (pixels: Uint8Array, width: number, height: number) => void, onChange: () => void, previewScale = 1) { this.session = session; this.onFrame = onFrame; this.onChange = onChange; this.previewScale = previewScale; }
  toggle(): void { if (this.playing) this.pause(); else this.play(); }
  play(): void { if (this.playing) return; if (this.session.playheadMs >= projectDuration(this.session.project)) this.session.seek(0); this.playing = true; this.anchor = performance.now(); this.startMs = this.session.playheadMs; this.timer = setInterval(() => { this.session.seek(this.startMs + performance.now() - this.anchor); this.syncAudio(); this.requestFrame(); this.onChange(); if (this.session.playheadMs >= projectDuration(this.session.project)) this.pause(); }, 1000 / Math.min(30, this.session.project.settings.fps)); this.syncAudio(); }
  pause(): void { this.playing = false; if (this.timer) clearInterval(this.timer); this.timer = null; this.stopAudio(); for (const stream of this.streams.values()) stream.stop(); this.streams.clear(); this.onChange(); }
  stopAudio(): void { for (const child of this.audio) child.kill(); this.audio = []; this.audioKey = ''; }
  seek(timeMs: number): void { const wasPlaying = this.playing; this.pause(); this.generation++; this.session.seek(timeMs); this.requestFrame(); if (wasPlaying) this.play(); this.onChange(); }
  syncAudio(): void {
    const s = this.session, clips = s.project.clips.filter(c => c.timelineStartMs <= s.playheadMs && endOf(c) > s.playheadMs && !s.project.tracks.find(t => t.id === c.trackId)!.muted && c.volume > 0 && s.project.assets.find(a => a.id === c.assetId)!.hasAudio);
    const key = clips.map(c => c.id).join('|'); if (key === this.audioKey) return; this.stopAudio(); this.audioKey = key;
    for (const c of clips) {
      const a = s.project.assets.find(a => a.id === c.assetId)!, sourceMs = c.sourceInMs + (s.playheadMs - c.timelineStartMs) * c.speed;
      let speed = c.speed; const filters: string[] = []; while (speed < .5) { filters.push('atempo=0.5'); speed *= 2; } while (speed > 2) { filters.push('atempo=2'); speed /= 2; } filters.push(`atempo=${speed}`, `volume=${c.volume}`);
      if (c.normalizeLufs) filters.splice(filters.length - 1, 0, `loudnorm=I=${s.project.settings.loudnessTargetLufs}:TP=-1.5:LRA=11`);
      const child = spawn('ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet', '-ss', String(sourceMs / 1000), '-t', String((c.sourceOutMs - sourceMs) / 1000), '-af', filters.join(','), resolve(dirname(s.path), a.path)], { windowsHide: true, stdio: 'ignore' }); child.on('error', () => {}); this.audio.push(child);
    }
  }
  async requestFrame(): Promise<void> {
    if (this.busy || this.disposed) return; this.busy = true; const generation = this.generation, time = this.session.playheadMs, s = this.session, project = s.project;
    let failed = false;
    try {
      this.error = '';
      const outputW = (s.project.settings.aspect === '9:16' ? 90 : 160) * this.previewScale, outputH = (s.project.settings.aspect === '9:16' ? 160 : 90) * this.previewScale;
      if (s.engine.renderProjectFrame) {
        const pixels = await s.engine.renderProjectFrame(project, time, outputW, outputH);
        if (!this.disposed && generation === this.generation && project === s.project) this.onFrame(pixels, outputW, outputH);
        return;
      }
      const pixels = new Uint8Array(outputW * outputH * 4); for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
      const clips = s.project.clips.filter(c => c.trackId !== 'A1' && c.timelineStartMs <= time && endOf(c) > time && !s.project.tracks.find(t => t.id === c.trackId)!.muted).sort((a, b) => (a.trackId === 'V2' ? 1 : 0) - (b.trackId === 'V2' ? 1 : 0));
      for (const [id, stream] of this.streams) if (!clips.some(c => c.id === id)) { stream.stop(); this.streams.delete(id); }
      for (const c of clips) {
        const a = s.project.assets.find(a => a.id === c.assetId)!; if (a.kind === 'audio') continue;
        const sourceMs = Math.min(a.durationMs - 1, Math.round(c.sourceInMs + (time - c.timelineStartMs) * c.speed));
        if (this.playing && a.kind === 'video' && !this.streams.has(c.id)) { const stream = { pixels: null as Uint8Array | null, stop: () => {} }; stream.stop = s.engine.streamFrames(a.proxyPath || a.path, sourceMs, c.sourceOutMs, c.speed, outputW, outputH, pixels => { if (generation === this.generation && this.playing) stream.pixels = pixels; }); this.streams.set(c.id, stream); }
        const frame = this.streams.get(c.id)?.pixels || await s.engine.extractFrameRgba(a.proxyPath || a.path, sourceMs, outputW, outputH);
        const progress = (time - c.timelineStartMs) / Math.max(1, endOf(c) - c.timelineStartMs), zoom = c.zoom.scale + (c.zoom.targetScale - c.zoom.scale) * progress;
        const overlay = c.trackId === 'V2', scale = overlay ? c.overlay.scale : 1, width = Math.max(1, Math.round(outputW * scale)), height = Math.max(1, Math.round(outputH * scale));
        const alpha = Math.min(1, c.transitionIn.type === 'fade' && c.transitionIn.durationMs ? (time - c.timelineStartMs) / c.transitionIn.durationMs : 1, c.fadeOutMs ? (endOf(c) - time) / c.fadeOutMs : 1);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const dx = x + (overlay ? Math.round(outputW * c.overlay.x) : 0), dy = y + (overlay ? Math.round(outputH * c.overlay.y) : 0); if (dx >= outputW || dy >= outputH) continue;
          const sx = Math.min(outputW - 1, Math.floor(x / width * outputW / zoom + (outputW - outputW / zoom) * c.zoom.x)), sy = Math.min(outputH - 1, Math.floor(y / height * outputH / zoom + (outputH - outputH / zoom) * c.zoom.y)), src = (sy * outputW + sx) * 4, dst = (dy * outputW + dx) * 4;
          for (let k = 0; k < 3; k++) pixels[dst + k] = Math.round(frame[src + k] * alpha + pixels[dst + k] * (1 - alpha));
        }
      }
      if (generation === this.generation) this.onFrame(pixels, outputW, outputH);
    } catch (error) { failed = true; this.error = String(error); if (this.playing) this.pause(); s.status = this.error; this.onChange(); } finally { this.busy = false; if (!this.disposed && (generation !== this.generation || project !== s.project || (!failed && this.playing && time !== s.playheadMs))) this.requestFrame(); }
  }
  dispose(): void { this.disposed = true; this.generation++; this.pause(); }
}
