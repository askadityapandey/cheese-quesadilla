import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { probe } from './ffprobe.ts';
import type { MediaInfo } from './ffprobe.ts';
import { buildProxy, FrameCache, streamFrames } from './proxy.ts';
import { detectSilences, extractWaveform } from './waveform.ts';
import { exportTimeline, renderVision } from './renderer.ts';
import type { ExportOptions } from './renderer.ts';
import type { Project, Span } from '../schema.ts';
export interface RenderEngine {
  cacheDir: string;
  probe(path: string): Promise<MediaInfo>;
  buildProxy(path: string, durationMs: number, progress?: (ratio: number) => void): Promise<string>;
  extractFrameRgba(path: string, timeMs: number, width: number, height: number): Promise<Uint8Array>;
  streamFrames(path: string, sourceMs: number, sourceEndMs: number, speed: number, width: number, height: number, onFrame: (pixels: Uint8Array) => void): () => void;
  extractContactSheet(project: Project, output: string, fromMs: number, toMs: number, cols?: number, count?: number): Promise<string>;
  grabFrame(project: Project, output: string, timeMs: number): Promise<string>;
  extractWaveform(path: string, buckets?: number): Promise<number[]>;
  detectSilences(path: string, durationMs: number, noiseDb?: number, minDurationMs?: number): Promise<Span[]>;
  exportTimeline(project: Project, output: string, options?: ExportOptions): Promise<string>;
}
export function projectCacheDir(projectPath: string, override?: string): string {
  if (override) return resolve(override);
  const hash = createHash('sha256').update(resolve(projectPath)).digest('hex').slice(0, 24);
  return join(tmpdir(), 'splice-cache', hash);
}
export class FfmpegRenderEngine implements RenderEngine {
  cacheDir: string; frames = new FrameCache();
  constructor(projectPath: string, cacheDir?: string) { this.cacheDir = projectCacheDir(projectPath, cacheDir); }
  probe(path: string): Promise<MediaInfo> { return probe(path); }
  buildProxy(path: string, durationMs: number, progress?: (ratio: number) => void): Promise<string> { const hash = createHash('sha256').update(path + ':' + durationMs).digest('hex').slice(0, 24); return buildProxy(path, join(this.cacheDir, `${hash}.proxy.mp4`), durationMs, progress); }
  extractFrameRgba(path: string, timeMs: number, width: number, height: number): Promise<Uint8Array> { return this.frames.extract(path, timeMs, width, height); }
  streamFrames(path: string, sourceMs: number, sourceEndMs: number, speed: number, width: number, height: number, onFrame: (pixels: Uint8Array) => void): () => void { return streamFrames(path, sourceMs, sourceEndMs, speed, width, height, onFrame); }
  extractWaveform(path: string, buckets?: number): Promise<number[]> { return extractWaveform(path, buckets); }
  detectSilences(path: string, durationMs: number, noiseDb?: number, minDurationMs?: number): Promise<Span[]> { return detectSilences(path, durationMs, noiseDb, minDurationMs); }
  exportTimeline(project: Project, output: string, options?: ExportOptions): Promise<string> { return exportTimeline(project, output, this.cacheDir, options); }
  grabFrame(project: Project, output: string, timeMs: number): Promise<string> { return renderVision(project, output, this.cacheDir, timeMs, timeMs); }
  extractContactSheet(project: Project, output: string, fromMs: number, toMs: number, cols = 4, count = 8): Promise<string> { return renderVision(project, output, this.cacheDir, fromMs, toMs, cols, count); }
}
