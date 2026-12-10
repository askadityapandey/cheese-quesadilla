import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { FfmpegRenderEngine } from './engine.ts';
import { KinoRpc } from './kino-rpc.ts';
import type { KinoResult } from './kino-rpc.ts';
import { kinoTimeline } from './kino-timeline.ts';
import { execute } from './process.ts';
import { projectDuration } from '../schema.ts';
import type { Project } from '../schema.ts';
import type { ExportOptions } from './renderer.ts';
export class KinoRenderEngine extends FfmpegRenderEngine {
  name = 'kino'; compositedPreview = true;
  preview = new KinoRpc(); renderer = new KinoRpc(); software = new KinoRpc('libx264');
  lastExport: KinoResult | null = null;
  frameProject: Project | null = null; frameSignature = ''; frameCache = new Map<string, Uint8Array>();
  async renderProjectFrame(project: Project, timeMs: number, width: number, height: number): Promise<Uint8Array> {
    const signature = JSON.stringify([this.projectPath, project.settings, project.assets.map(a => [a.id,a.path,a.proxyPath,a.kind,a.durationMs]), project.tracks, project.clips, project.captions]);
    if (this.frameProject !== project || this.frameSignature !== signature) { this.frameCache.clear(); this.frameProject = project; this.frameSignature = signature; }
    const at = Math.round(Math.max(0, timeMs)), key = `${at}:${width}:${height}`;
    const cached = this.frameCache.get(key); if (cached) { this.frameCache.delete(key); this.frameCache.set(key, cached); return cached; }
    const previewProject = { ...project, assets: project.assets.map(a => a.proxyPath && existsSync(this.mediaPath(a.proxyPath)) ? { ...a, path: a.proxyPath } : a) };
    const timeline = kinoTimeline(previewProject, this.projectPath); let scale = width / timeline.canvas.width;
    if (scale > 2 || Math.round(timeline.canvas.height * scale) !== height) { timeline.canvas.width = width; timeline.canvas.height = height; scale = 1; }
    const frame = await this.preview.call('frame.render', { timeline, atMs: at, scale, format: 'rgba' });
    if (frame.width !== width || frame.height !== height || !frame.rgbaBase64) throw new Error('Kino returned unexpected preview dimensions');
    const pixels = Buffer.from(frame.rgbaBase64, 'base64'); if (pixels.length !== width * height * 4) throw new Error('Kino returned an incomplete RGBA frame');
    if (this.frameProject === project && this.frameSignature === signature) { this.frameCache.set(key, pixels); while (this.frameCache.size > 32) this.frameCache.delete(this.frameCache.keys().next().value!); } return pixels;
  }
  async prepareAudio(project: Project): Promise<Map<string, string>> {
    const paths = new Map<string, string>(), cacheDir = this.cacheDir; mkdirSync(cacheDir, { recursive: true });
    for (const c of project.clips) {
      const asset = project.assets.find(a => a.id === c.assetId)!; if (!asset.hasAudio || c.volume <= 0 || project.tracks.find(t => t.id === c.trackId)!.muted) continue;
      const source = this.mediaPath(asset.path), stat = statSync(source);
      const key = createHash('sha256').update(JSON.stringify([source, stat.size, stat.mtimeMs, c.sourceInMs, c.sourceOutMs, c.speed, c.normalizeLufs, project.settings.loudnessTargetLufs])).digest('hex').slice(0, 24), path = join(cacheDir, `${key}.audio.wav`);
      if (!existsSync(path)) {
        const work = mkdtempSync(join(cacheDir, 'audio-'));
        try {
          const filters = ['asetpts=PTS-STARTPTS']; let speed = c.speed;
          while (speed < .5) { filters.push('atempo=0.5'); speed *= 2; } while (speed > 2) { filters.push('atempo=2'); speed /= 2; } filters.push(`atempo=${speed}`);
          if (c.normalizeLufs) filters.push(`loudnorm=I=${project.settings.loudnessTargetLufs}:TP=-1.5:LRA=11`);
          const temp = join(work, 'audio.wav');
          await execute('ffmpeg', ['-v', 'error', '-y', '-ss', String(c.sourceInMs / 1000), '-t', String((c.sourceOutMs - c.sourceInMs) / 1000), '-i', source, '-vn', '-af', filters.join(','), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_f32le', temp]); renameSync(temp, path);
        } finally { rmSync(work, { recursive: true, force: true }); }
      }
      paths.set(c.id, path);
    }
    return paths;
  }
  async exportTimeline(project: Project, output: string, options: ExportOptions = {}): Promise<string> {
    project = this.materialize(project);
    output = resolve(output); if (existsSync(output) && !options.overwrite) throw new Error('Output exists; explicit overwrite required');
    if (projectDuration(project) <= 0) throw new Error('Timeline is empty');
    const target = existsSync(output) ? realpathSync(output) : output;
    for (const a of project.assets) { const source = this.mediaPath(a.path), canonical = existsSync(source) ? realpathSync(source) : source; if (canonical.toLowerCase() === target.toLowerCase()) throw new Error('Output cannot overwrite a source asset'); }
    const audio = await this.prepareAudio(project), timeline = kinoTimeline(project, this.projectPath, audio, options.aspect);
    timeline.canvas.width = Math.floor(timeline.canvas.width / 2) * 2; timeline.canvas.height = Math.floor(timeline.canvas.height / 2) * 2;
    mkdirSync(dirname(output), { recursive: true }); const start = performance.now(), rpc = options.preset === 'software' ? this.software : this.renderer;
    const report = await rpc.call('render.start', { timeline, outputPath: output, cacheDir: join(this.cacheDir, 'kino') }, fraction => { const elapsed = (performance.now() - start) / 1000; options.onProgress?.({ percent: fraction * 100, speed: elapsed ? projectDuration(project) / 1000 * fraction / elapsed : 0, etaSeconds: fraction ? elapsed * (1 - fraction) / fraction : 0 }); });
    this.lastExport = report; options.onProgress?.({ percent: 100, speed: projectDuration(project) / Math.max(1, performance.now() - start), etaSeconds: 0 }); return report.outputPath || output;
  }
  async grabFrame(project: Project, output: string, timeMs: number): Promise<string> {
    const timeline = kinoTimeline(project, this.projectPath); mkdirSync(dirname(resolve(output)), { recursive: true });
    const result = await this.renderer.call('frame.render', { timeline, atMs: Math.round(timeMs), scale: Math.min(1, 960 / timeline.canvas.width), hud: true, outputPath: resolve(output) }); return result.outputPath || resolve(output);
  }
  async extractContactSheet(project: Project, output: string, fromMs: number, toMs: number, cols = 4, count = 8): Promise<string> {
    const timeline = kinoTimeline(project, this.projectPath); mkdirSync(dirname(resolve(output)), { recursive: true });
    const result = await this.renderer.call('frame.contact_sheet', { timeline, fromMs, toMs, cols, count, scale: Math.min(1, 960 / timeline.canvas.width), outputPath: resolve(output) }); return result.outputPath || resolve(output);
  }
  rebase(projectPath: string): void { super.rebase(projectPath); this.frameProject = null; this.frameCache.clear(); }
  async dispose(): Promise<void> { await Promise.all([this.preview.close(), this.renderer.close(), this.software.close()]); }
}
