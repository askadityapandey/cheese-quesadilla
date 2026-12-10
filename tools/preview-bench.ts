import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { KinoRenderEngine } from '../src/media/kino-engine.ts';
import { validateProject } from '../src/schema.ts';
const path = resolve(process.argv[2] || 'project.splice.json'), project = validateProject(JSON.parse(readFileSync(path, 'utf8')));
const cache = mkdtempSync(join(tmpdir(), 'cq-bench-')), engine = new KinoRenderEngine(path, cache);
try {
  const clip = project.clips.find(c => c.trackId === 'V1'); if (!clip) throw new Error('Add a video to V1 first');
  // Measure a temporary three-second edit; never save or change the input project/media.
  const p = { ...project, clips: [{ ...clip, timelineStartMs: 0, sourceOutMs: Math.min(clip.sourceOutMs, clip.sourceInMs + Math.round(3000 * clip.speed)), volume: 0 }], captions: [] };
  if (process.argv.includes('--proxy')) { const start = performance.now(); const asset = p.assets.find(a => a.id === clip.assetId)!; asset.proxyPath = await engine.buildProxy(asset.path, asset.durationMs); console.log(JSON.stringify({ proxyPreparationMs: Math.round(performance.now()-start) })); }
  const timings: number[] = [], width = p.settings.aspect === '9:16' ? 270 : 480, height = p.settings.aspect === '9:16' ? 480 : 270;
  const cold = performance.now(); await engine.renderProjectFrame(p, 0, width, height); const coldMs = performance.now() - cold;
  const begin = performance.now();
  for (let frame = 1; frame < 90; frame++) { const start = performance.now(); await engine.renderProjectFrame(p, Math.round(frame * 1000 / 30), width, height); timings.push(performance.now() - start); }
  const elapsed = performance.now() - begin; timings.sort((a,b) => a-b);
  const rewind = performance.now(); await engine.renderProjectFrame(p, 2967, width, height); const repeatedFrameMs = performance.now() - rewind;
  console.log(JSON.stringify({ width, height, coldMs: Math.round(coldMs), throughputFps: +(89000 / elapsed).toFixed(1), medianMs: +timings[44].toFixed(1), p95Ms: +timings[84].toFixed(1), repeatedFrameMs: +repeatedFrameMs.toFixed(1) }));
} finally { await engine.dispose(); rmSync(cache, { recursive: true, force: true }); }
