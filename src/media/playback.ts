import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import type { Session } from '../session.ts';
import { endOf, projectDuration } from '../schema.ts';
export class Playback {
  session: Session; playing = false; anchor = 0; startMs = 0; timer: ReturnType<typeof setInterval> | null = null; audio: ChildProcess[] = []; audioKey = ''; generation = 0; busy = false;
  onFrame: (pixels: Uint8Array) => void; onChange: () => void;
  streams = new Map<string, { pixels: Uint8Array | null; stop: () => void }>();
  constructor(session: Session, onFrame: (pixels: Uint8Array) => void, onChange: () => void) { this.session = session; this.onFrame = onFrame; this.onChange = onChange; }
  toggle(): void { if (this.playing) this.pause(); else this.play(); }
  play(): void { if (this.playing) return; if (this.session.playheadMs >= projectDuration(this.session.project)) this.session.seek(0); this.playing = true; this.anchor = performance.now(); this.startMs = this.session.playheadMs; this.timer = setInterval(() => { this.session.seek(this.startMs + performance.now() - this.anchor); this.syncAudio(); this.requestFrame(); this.onChange(); if (this.session.playheadMs >= projectDuration(this.session.project)) this.pause(); }, 50); this.syncAudio(); }
  pause(): void { this.playing = false; if (this.timer) clearInterval(this.timer); this.timer = null; this.stopAudio(); for (const stream of this.streams.values()) stream.stop(); this.streams.clear(); this.onChange(); }
  stopAudio(): void { for (const child of this.audio) child.kill(); this.audio = []; this.audioKey = ''; }
  seek(timeMs: number): void { const wasPlaying = this.playing; this.pause(); this.generation++; this.session.seek(timeMs); this.requestFrame(); if (wasPlaying) this.play(); this.onChange(); }
  syncAudio(): void {
    const s = this.session, clips = s.project.clips.filter(c => c.timelineStartMs <= s.playheadMs && endOf(c) > s.playheadMs && !s.project.tracks.find(t => t.id === c.trackId)!.muted && c.volume > 0 && s.project.assets.find(a => a.id === c.assetId)!.hasAudio);
    const key = clips.map(c => c.id).join('|'); if (key === this.audioKey) return; this.stopAudio(); this.audioKey = key;
    for (const c of clips) {
      const a = s.project.assets.find(a => a.id === c.assetId)!, sourceMs = c.sourceInMs + (s.playheadMs - c.timelineStartMs) * c.speed;
      let speed = c.speed; const filters: string[] = []; while (speed < .5) { filters.push('atempo=0.5'); speed *= 2; } while (speed > 2) { filters.push('atempo=2'); speed /= 2; } filters.push(`atempo=${speed}`, `volume=${c.volume}`);
      const child = spawn('ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet', '-ss', String(sourceMs / 1000), '-t', String((c.sourceOutMs - sourceMs) / 1000), '-af', filters.join(','), a.path], { windowsHide: true, stdio: 'ignore' }); child.on('error', () => {}); this.audio.push(child);
    }
  }
  async requestFrame(): Promise<void> {
    if (this.busy) return; this.busy = true; const generation = this.generation, time = this.session.playheadMs, s = this.session;
    try {
      const pixels = new Uint8Array(160 * 90 * 4); for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
      const clips = s.project.clips.filter(c => c.trackId !== 'A1' && c.timelineStartMs <= time && endOf(c) > time && !s.project.tracks.find(t => t.id === c.trackId)!.muted).sort((a, b) => (a.trackId === 'V2' ? 1 : 0) - (b.trackId === 'V2' ? 1 : 0));
      for (const [id, stream] of this.streams) if (!clips.some(c => c.id === id)) { stream.stop(); this.streams.delete(id); }
      for (const c of clips) {
        const a = s.project.assets.find(a => a.id === c.assetId)!; if (a.kind === 'audio') continue;
        const sourceMs = Math.min(a.durationMs - 1, Math.round(c.sourceInMs + (time - c.timelineStartMs) * c.speed));
        if (this.playing && a.kind === 'video' && !this.streams.has(c.id)) { const stream = { pixels: null as Uint8Array | null, stop: () => {} }; stream.stop = s.engine.streamFrames(a.proxyPath || a.path, sourceMs, c.sourceOutMs, c.speed, 160, 90, pixels => { if (generation === this.generation && this.playing) stream.pixels = pixels; }); this.streams.set(c.id, stream); }
        const frame = this.streams.get(c.id)?.pixels || await s.engine.extractFrameRgba(a.proxyPath || a.path, sourceMs, 160, 90);
        const progress = (time - c.timelineStartMs) / Math.max(1, endOf(c) - c.timelineStartMs), zoom = c.zoom.scale + (c.zoom.targetScale - c.zoom.scale) * progress;
        const overlay = c.trackId === 'V2', scale = overlay ? c.overlay.scale : 1, width = Math.max(1, Math.round(160 * scale)), height = Math.max(1, Math.round(90 * scale));
        const alpha = Math.min(1, c.transitionIn.type === 'fade' && c.transitionIn.durationMs ? (time - c.timelineStartMs) / c.transitionIn.durationMs : 1, c.fadeOutMs ? (endOf(c) - time) / c.fadeOutMs : 1);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const dx = x + (overlay ? Math.round(160 * c.overlay.x) : 0), dy = y + (overlay ? Math.round(90 * c.overlay.y) : 0); if (dx >= 160 || dy >= 90) continue;
          const sx = Math.min(159, Math.floor(x / width * 160 / zoom + (160 - 160 / zoom) * c.zoom.x)), sy = Math.min(89, Math.floor(y / height * 90 / zoom + (90 - 90 / zoom) * c.zoom.y)), src = (sy * 160 + sx) * 4, dst = (dy * 160 + dx) * 4;
          for (let k = 0; k < 3; k++) pixels[dst + k] = Math.round(frame[src + k] * alpha + pixels[dst + k] * (1 - alpha));
        }
      }
      if (generation === this.generation) this.onFrame(pixels);
    } catch (error) { s.status = String(error); } finally { this.busy = false; if (generation !== this.generation) this.requestFrame(); }
  }
  dispose(): void { this.generation++; this.pause(); }
}
