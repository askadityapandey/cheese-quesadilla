import { execute } from './process.ts';
import type { Span } from '../schema.ts';
export async function extractWaveform(path: string, buckets = 240): Promise<number[]> {
  if (!Number.isSafeInteger(buckets) || buckets < 1 || buckets > 100000) throw new Error('Invalid waveform bucket count');
  const result = await execute('ffmpeg', ['-v', 'error', '-i', path, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1']);
  const samples = Math.floor(result.stdout.length / 2), peaks = Array<number>(buckets).fill(0);
  for (let i = 0; i < samples; i++) { const bucket = Math.min(buckets - 1, Math.floor(i * buckets / samples)); peaks[bucket] = Math.max(peaks[bucket], Math.abs(result.stdout.readInt16LE(i * 2)) / 32768); }
  return peaks;
}
export async function detectSilences(path: string, durationMs: number, noiseDb = -32, minDurationMs = 350): Promise<Span[]> {
  if (!Number.isFinite(noiseDb) || noiseDb < -100 || noiseDb > 0 || !Number.isSafeInteger(minDurationMs) || minDurationMs < 1) throw new Error('Invalid silence settings');
  const result = await execute('ffmpeg', ['-hide_banner', '-i', path, '-vn', '-af', `silencedetect=noise=${noiseDb}dB:d=${minDurationMs / 1000}`, '-f', 'null', '-']);
  const spans: Span[] = []; let start = -1;
  const regex = /silence_(start|end):\s*([\d.]+)/g; let match: RegExpExecArray | null;
  while ((match = regex.exec(result.stderr)) !== null) { const ms = Math.round(+match[2] * 1000); if (match[1] === 'start') start = ms; else if (start >= 0) { spans.push({ startMs: start, endMs: Math.min(durationMs, ms) }); start = -1; } }
  if (start >= 0) spans.push({ startMs: start, endMs: durationMs });
  return spans.filter(s => s.endMs > s.startMs);
}
