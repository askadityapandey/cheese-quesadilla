import { existsSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { execute } from './process.ts';
export async function buildProxy(input: string, output: string, durationMs: number, progress?: (ratio: number) => void): Promise<string> {
  if (existsSync(output)) return output;
  mkdirSync(dirname(output), { recursive: true }); const temp = output + '.partial.mp4';
  try {
    await execute('ffmpeg', ['-v', 'error', '-y', '-i', input, '-an', '-vf', 'scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2,fps=24', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-g', '1', '-progress', 'pipe:1', temp], line => { if (line.startsWith('out_time_us=')) progress?.(Math.min(1, +line.slice(12) / (durationMs * 1000))); });
    renameSync(temp, output); progress?.(1); return output;
  } catch (error) { if (existsSync(temp)) unlinkSync(temp); throw error; }
}
export class FrameCache {
  entries = new Map<string, Uint8Array>();
  limit: number;
  constructor(limit = 60) { this.limit = limit; }
  async extract(path: string, timeMs: number, width: number, height: number): Promise<Uint8Array> {
    const key = `${path}|${timeMs}|${width}|${height}`, cached = this.entries.get(key);
    if (cached) { this.entries.delete(key); this.entries.set(key, cached); return cached; }
    const result = await execute('ffmpeg', ['-v', 'error', '-ss', String(timeMs / 1000), '-i', path, '-frames:v', '1', '-vf', `scale=${width}:${height}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
    if (result.stdout.length !== width * height * 4) throw new Error('Incomplete RGBA frame');
    const pixels = new Uint8Array(result.stdout); this.entries.set(key, pixels);
    if (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!);
    return pixels;
  }
}
