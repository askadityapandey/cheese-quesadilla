import { existsSync, mkdirSync, mkdtempSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execute } from './process.ts';
import { duration, endOf, projectDuration, validateProject } from '../schema.ts';
import type { Project } from '../schema.ts';
import {deliveryOptions,deliverVideo} from './delivery.ts';
import type {DeliveryOptions} from './delivery.ts';
export interface ExportProgress { percent: number; speed: number; etaSeconds: number }
export interface ExportOptions extends DeliveryOptions { aspect?: '16:9' | '9:16'; preset?: 'auto' | 'software'; overwrite?: boolean; onProgress?: (progress: ExportProgress) => void; resolution?: number; fps?: number; quality?: 'small'|'standard'|'high' }
export function exportProject(project:Project, options:ExportOptions):Project {
  deliveryOptions(options);
  const settings={...project.settings};
  if(options.aspect){if(!['16:9','9:16'].includes(options.aspect))throw new Error('Invalid export aspect');if(options.aspect!==settings.aspect){const w=settings.width;settings.width=settings.height;settings.height=w;}settings.aspect=options.aspect;}
  if(options.resolution!==undefined){if(![360,480,720,1080,1440,2160].includes(options.resolution))throw new Error('Invalid export resolution');const short=options.resolution,long=Math.round(short*16/9/2)*2;settings.width=settings.aspect==='9:16'?short:long;settings.height=settings.aspect==='9:16'?long:short;}
  if(options.fps!==undefined){if(!Number.isFinite(options.fps)||options.fps<1||options.fps>120)throw new Error('Invalid export frame rate');settings.fps=options.fps;}
  if(options.quality!==undefined&&!['small','standard','high'].includes(options.quality))throw new Error('Invalid export quality');
  settings.width=Math.floor(settings.width/2)*2;settings.height=Math.floor(settings.height/2)*2;
  const result={...project,settings};validateProject(result);return result;
}
export function exportCrf(options:ExportOptions):number{return options.quality==='small'?28:options.quality==='standard'?22:18;}
export interface RenderPlan { args: string[]; durationMs: number; width: number; height: number; ass: string }
const sec = (ms: number): string => (ms / 1000).toFixed(6);
function assTime(ms: number): string { const cs = Math.floor(ms / 10); return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; }
export function escapeFilterPath(path: string): string { return path.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, () => "'" + '\\'.repeat(3) + "''").replace(/,/g, '\\,').replace(/\[/g, '\\[').replace(/\]/g, '\\]'); }
function assText(text: string): string { return text.replace(/\\/g, '\\h').replace(/{/g, '｛').replace(/}/g, '｝').replace(/\r?\n/g, '\\N'); }
export function compileAss(p: Project, width: number, height: number, timestampMs?: number): string {
  const font = Math.max(16, Math.round(height * .045));
  const header = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 0\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n`;
  const styles = [`Style: bold-box,Arial,${font},&H00FFFFFF,&H00FFFFFF,&H00202020,&H80202020,-1,0,0,0,100,100,0,0,3,7,0,2,20,20,${Math.round(height * .08)},1`, `Style: minimal,Arial,${font},&H00FFFFFF,&H00FFFFFF,&H00202020,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,20,20,${Math.round(height * .08)},1`, `Style: accent-highlight,Arial,${font},&H00882EFF,&H00FFFFFF,&H00202020,&H00000000,-1,0,0,0,100,100,0,0,1,2,0,2,20,20,${Math.round(height * .08)},1`];
  const captions = p.tracks.find(t => t.id === 'T1')?.muted ? [] : p.captions;
  const events = captions.map(c => `Dialogue: 0,${assTime(c.startMs)},${assTime(c.endMs)},${c.style},,0,0,0,,{\\an${c.position === 'top' ? 8 : c.position === 'center' ? 5 : 2}}${assText(c.text)}`);
  if (timestampMs !== undefined) events.push(`Dialogue: 1,0:00:00.00,${assTime(Math.max(projectDuration(p) + 1000, timestampMs + 1000))},minimal,,0,0,0,,{\\an7\\fs${font}}${assTime(timestampMs)}`);
  return header + styles.join('\n') + '\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n' + events.join('\n') + '\n';
}
export function compileTimeline(p: Project, assPath: string, options: ExportOptions = {}, timestampMs?: number): RenderPlan {
  p=exportProject(p,options); validateProject(p); if(p.clips.some(c=>c.transform||c.keyframes?.length||c.animation||c.speedRamp||c.mask||c.chromaKey||c.ducking)||p.captions.some(c=>c.animation))throw new Error('Movable layers and keyframe animation require the Kino render engine'); const total = projectDuration(p); if (total <= 0) throw new Error('Timeline is empty');
  let width = p.settings.width, height = p.settings.height;
  if (options.aspect && options.aspect !== p.settings.aspect) { const short = Math.min(width, height), long = Math.max(width, height); width = options.aspect === '9:16' ? short : long; height = options.aspect === '9:16' ? long : short; }
  width = Math.floor(width / 2) * 2; height = Math.floor(height / 2) * 2;
  const fps = p.settings.fps, args = ['-hide_banner', '-v', 'error', '-y'], graph: string[] = [];
  const active = p.clips.filter(c => !p.tracks.find(t => t.id === c.trackId)!.muted).sort((a, b) => (a.trackId === 'V2' ? 1 : 0) - (b.trackId === 'V2' ? 1 : 0) || a.timelineStartMs - b.timelineStartMs || a.id.localeCompare(b.id));
  for (const c of active) { const a = p.assets.find(a => a.id === c.assetId)!; if (a.kind === 'image') args.push('-loop', '1', '-t', sec(duration(c))); args.push('-i', a.path); }
  graph.push(`color=c=black:s=${width}x${height}:r=${fps}:d=${sec(total)}[base]`);
  let base = 'base'; const audio: string[] = [];
  for (let i = 0; i < active.length; i++) {
    const c = active[i], a = p.assets.find(a => a.id === c.assetId)!, length = duration(c);
    if (p.tracks.find(t=>t.id===c.trackId)!.kind !== 'audio' && a.kind !== 'audio') {
      const overlay = p.tracks.find(t=>t.id===c.trackId)!.kind === 'overlay', w = overlay ? Math.max(2, Math.floor(width * c.overlay.scale / 2) * 2) : width, h = overlay ? Math.max(2, Math.floor(height * c.overlay.scale / 2) * 2) : height;
      let filters = `[${i}:v]trim=start=${sec(c.sourceInMs)}:end=${sec(c.sourceOutMs)},setpts=(PTS-STARTPTS)/${c.speed},fps=${fps},scale=${w}:${h}:force_original_aspect_ratio=${c.fit==='contain'?'decrease':'increase'},${c.fit==='contain'?`pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`:`crop=${w}:${h}`},setsar=1`;
      if (c.zoom.scale !== 1 || c.zoom.targetScale !== 1) filters += `,zoompan=z='${c.zoom.scale}+(${c.zoom.targetScale}-${c.zoom.scale})*min(on/${Math.max(1, Math.round(length * fps / 1000) - 1)},1)':x='(iw-iw/zoom)*${c.zoom.x}':y='(ih-ih/zoom)*${c.zoom.y}':d=1:s=${w}x${h}:fps=${fps}`;
      if(c.colour)filters+=`,eq=brightness=${c.colour.brightness}:contrast=${c.colour.contrast}:saturation=${c.colour.saturation}`;
      filters += ',format=rgba';
      if (['fade','dissolve'].includes(c.transitionIn.type) && c.transitionIn.durationMs > 0) filters += `,fade=t=in:st=0:d=${sec(c.transitionIn.durationMs)}:alpha=1`;
      const fadeOutMs = c.fadeOutMs || 0;
      if (fadeOutMs > 0) filters += `,fade=t=out:st=${sec(Math.max(0, length - fadeOutMs))}:d=${sec(fadeOutMs)}:alpha=1`;
      graph.push(filters + `,setpts=PTS+${sec(c.timelineStartMs)}/TB[v${i}]`);
      graph.push(`[${base}][v${i}]overlay=x=${overlay ? Math.round(width * c.overlay.x) : 0}:y=${overlay ? Math.round(height * c.overlay.y) : 0}:eof_action=pass:repeatlast=0:enable='gte(t,${sec(c.timelineStartMs)})*lt(t,${sec(endOf(c))})'[b${i}]`); base = `b${i}`;
    }
    if (a.hasAudio && !c.audioDetached && c.volume > 0) {
      let tempo = c.speed, chain: string[] = [];
      while (tempo < .5) { chain.push('atempo=0.5'); tempo /= .5; } while (tempo > 2) { chain.push('atempo=2'); tempo /= 2; } chain.push(`atempo=${tempo}`);
      if (c.normalizeLufs) chain.push(`loudnorm=I=${p.settings.loudnessTargetLufs}:TP=-1.5:LRA=11`);
      if(c.audioFadeInMs)chain.push(`afade=t=in:st=0:d=${sec(Math.min(length,c.audioFadeInMs))}`);if(c.audioFadeOutMs)chain.push(`afade=t=out:st=${sec(Math.max(0,length-c.audioFadeOutMs))}:d=${sec(Math.min(length,c.audioFadeOutMs))}`);
      chain.push(`volume=${c.volume}`, 'aresample=48000', `adelay=${c.timelineStartMs}:all=1`);
      graph.push(`[${i}:a]atrim=start=${sec(c.sourceInMs)}:end=${sec(c.sourceOutMs)},asetpts=PTS-STARTPTS,${chain.join(',')}[a${i}]`); audio.push(`[a${i}]`);
    }
  }
  graph.push(`[${base}]ass=filename='${escapeFilterPath(assPath)}',format=yuv420p[vout]`);
  graph.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${sec(total)}[silence]`);
  graph.push(`[silence]${audio.join('')}amix=inputs=${audio.length + 1}:duration=first:normalize=0:dropout_transition=0,alimiter=limit=0.95[aout]`);
  args.push('-filter_complex_threads', '1', '-filter_complex', graph.join(';'), '-map', '[vout]', '-map', '[aout]', '-t', sec(total));
  return { args, durationMs: total, width, height, ass: compileAss(p, width, height, timestampMs) };
}
let encoder = '';
export async function detectEncoder(): Promise<string> {
  if (encoder) return encoder;
  const candidates = process.platform === 'darwin' ? ['h264_videotoolbox'] : ['h264_nvenc'];
  for (const candidate of candidates) { try { await execute('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=128x128:d=0.1', '-frames:v', '1', '-c:v', candidate, '-f', 'null', '-']); encoder = candidate; return encoder; } catch {} }
  encoder = 'libx264'; return encoder;
}
export async function exportTimeline(p: Project, output: string, cacheDir: string, options: ExportOptions = {}): Promise<string> {
  options={...options,...deliveryOptions(options,output)};
  if (existsSync(output) && !options.overwrite) throw new Error('Output exists; explicit overwrite required');
  mkdirSync(cacheDir, { recursive: true }); const work = mkdtempSync(join(cacheDir, 'render-'));
  try {
    const assPath = join(work, 'captions.ass'), plan = compileTimeline(p, assPath, options); writeFileSync(assPath, plan.ass);
    let speed = 0;
    const progress = (line: string) => { if (line.startsWith('speed=')) speed = parseFloat(line.slice(6)) || 0; if (line.startsWith('out_time_us=')) { const elapsed = +line.slice(12) / 1000; options.onProgress?.({ percent: Math.min(100, elapsed / plan.durationMs * 100), speed, etaSeconds: speed ? Math.max(0, plan.durationMs - elapsed) / 1000 / speed : 0 }); } };
    const temp = join(work, 'output.mp4'), chosen = options.preset === 'software' ? 'libx264' : await detectEncoder();
    const render = async (codec: string) => { const codecArgs = codec === 'libx264' ? ['-c:v', codec, '-preset', 'veryfast', '-crf', String(exportCrf(options))] : ['-c:v', codec]; await execute('ffmpeg', [...plan.args, ...codecArgs, '-c:a', 'aac', '-movflags', '+faststart', '-progress', 'pipe:1', temp], progress); };
    try { await render(chosen); } catch (error) { if (chosen === 'libx264') throw error; await render('libx264'); }
    const delivered=await deliverVideo(temp,work,deliveryOptions(options,output),plan.durationMs,percent=>options.onProgress?.({percent,speed:0,etaSeconds:0}));copyFileSync(delivered, output, options.overwrite ? 0 : 1); options.onProgress?.({ percent: 100, speed, etaSeconds: 0 }); return resolve(output);
  } finally { rmSync(work, { recursive: true, force: true }); }
}
export async function renderVision(p: Project, output: string, cacheDir: string, fromMs: number, toMs: number, cols = 1, count = 1): Promise<string> {
  const total = projectDuration(p);
  if (!Number.isSafeInteger(fromMs) || !Number.isSafeInteger(toMs) || fromMs < 0 || toMs < fromMs || fromMs >= total || toMs >= total || !Number.isSafeInteger(cols) || cols < 1 || cols > 12 || !Number.isSafeInteger(count) || count < 1 || count > 48) throw new Error('Invalid vision range or sheet size');
  if (existsSync(output)) throw new Error('Vision output already exists');
  mkdirSync(cacheDir, { recursive: true }); const work = mkdtempSync(join(cacheDir, 'vision-'));
  try {
    for (let i = 0; i < count; i++) {
      const timeMs = Math.round(fromMs + (toMs - fromMs) * i / Math.max(1, count - 1)), ass = join(work, `frame-${i}.ass`), plan = compileTimeline(p, ass, {}, timeMs); writeFileSync(ass, plan.ass);
      const frameArgs = plan.args.slice(0, -2); const audioMap = frameArgs.indexOf('[aout]'); frameArgs.splice(audioMap - 1, 2); const graphIndex = frameArgs.indexOf('-filter_complex') + 1;
      frameArgs[graphIndex] = frameArgs[graphIndex].replace('format=yuv420p[vout]', 'scale=480:-2,format=yuv420p[vout]').replace('[aout]', ',anullsink');
      await execute('ffmpeg', [...frameArgs, '-ss', sec(timeMs), '-frames:v', '1', '-an', join(work, `frame-${String(i).padStart(3, '0')}.png`)]);
    }
    const temp = join(work, 'sheet.png');
    await execute('ffmpeg', ['-v', 'error', '-framerate', '1', '-i', join(work, 'frame-%03d.png'), '-vf', `tile=${cols}x${Math.ceil(count / cols)}:nb_frames=${count}:padding=8:margin=8:color=black`, '-frames:v', '1', temp]);
    copyFileSync(temp, output, 1); return resolve(output);
  } finally { rmSync(work, { recursive: true, force: true }); }
}
