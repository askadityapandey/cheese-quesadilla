import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execute } from './process.ts';
import { spawn } from 'node:child_process';
import { mediaTool, mediaEnvironment } from './binaries.ts';
import type { TaskToken } from './tasks.ts';
export function streamFrames(path: string, sourceMs: number, sourceEndMs: number, speed: number, width: number, height: number, onFrame: (pixels: Uint8Array) => void): () => void {
  const child = spawn(mediaTool('ffmpeg'), ['-v', 'error', '-readrate', String(speed), '-ss', String(sourceMs / 1000), '-i', path, '-t', String((sourceEndMs - sourceMs) / 1000), '-an', '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,fps=${20 / speed}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { windowsHide: true, env:mediaEnvironment(), stdio: ['ignore', 'pipe', 'ignore'] });
  let pending = Buffer.alloc(0), stopped = false; const size = width * height * 4;
  child.stdout!.on('data', (data: Buffer) => { if (stopped) return; pending = Buffer.concat([pending, data]); while (pending.length >= size) { onFrame(new Uint8Array(pending.subarray(0, size))); pending = pending.subarray(size); } });
  child.on('error', () => {}); return () => { stopped = true; child.kill(); };
}
export async function buildProxy(input: string, output: string, durationMs: number, progress?: (ratio: number) => void, fps = 30, token?:TaskToken): Promise<string> {
  if (existsSync(output)) return output;
  mkdirSync(dirname(output), { recursive: true }); const work = mkdtempSync(join(dirname(output), 'proxy-')), temp = join(work, 'preview.mp4');
  try {
    await execute('ffmpeg', ['-v', 'error', '-y','-threads','2', '-i', input, '-an','-sn','-filter_threads','1', '-vf', `scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=${fps}`, '-c:v', 'libx264','-threads','2', '-preset', 'ultrafast', '-crf', '28', '-g', '1', '-progress', 'pipe:1', temp], line => { if (line.startsWith('out_time_us=')) progress?.(Math.min(1, +line.slice(12) / (durationMs * 1000))); },token);
    if (!existsSync(output)) renameSync(temp, output); progress?.(1); return output;
  } finally { rmSync(work, { recursive: true, force: true }); }
}
export class FrameCache {
  entries = new Map<string, Uint8Array>();
  limit: number;
  constructor(limit = 60) { this.limit = limit; }
  async extract(path: string, timeMs: number, width: number, height: number): Promise<Uint8Array> {
    const key = `${path}|${timeMs}|${width}|${height}`, cached = this.entries.get(key);
    if (cached) { this.entries.delete(key); this.entries.set(key, cached); return cached; }
    const result = await execute('ffmpeg', ['-v', 'error','-threads','2', '-ss', String(timeMs / 1000), '-i', path, '-frames:v', '1','-filter_threads','1', '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
    if (result.stdout.length !== width * height * 4) throw new Error('Incomplete RGBA frame');
    const pixels = new Uint8Array(result.stdout); this.entries.set(key, pixels);
    if (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!);
    return pixels;
  }
}
