import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, realpathSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { FfmpegRenderEngine } from './engine.ts';
import { KinoRpc } from './kino-rpc.ts';
import type { KinoResult } from './kino-rpc.ts';
import { kinoTimeline } from './kino-timeline.ts';
import { execute } from './process.ts';
import { projectDuration } from '../schema.ts';
import type { Project } from '../schema.ts';
import type { ExportOptions } from './renderer.ts';
import {exportProject, exportCrf} from './renderer.ts';
import {TaskToken} from './tasks.ts';
export class KinoRenderEngine extends FfmpegRenderEngine {
  name = 'kino'; compositedPreview = true;
  preview = new KinoRpc(); renderer = new KinoRpc(); software = new KinoRpc('libx264');
  lastExport: KinoResult | null = null; exportToken:TaskToken|null=null; exportStop:Promise<unknown>|null=null; exporting=false;
  async cancelExport():Promise<void>{this.exportToken?.cancel();this.exportStop=Promise.all([this.renderer.cancel(),this.software.cancel()]);await this.exportStop;}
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
  async prepareAudio(project: Project,token?:TaskToken): Promise<Map<string, string>> {
    const paths = new Map<string, string>(), cacheDir = this.cacheDir; mkdirSync(cacheDir, { recursive: true });
    for (const c of project.clips) {
      token?.check();
      const asset = project.assets.find(a => a.id === c.assetId)!; if (!asset.hasAudio || c.audioDetached || c.volume <= 0 || project.tracks.find(t => t.id === c.trackId)!.muted) continue;
      const length=(c.sourceOutMs-c.sourceInMs)/c.speed,fadeIn=Math.min(length,Math.max(c.audioFadeInMs||0,c.transitionIn.type==='dissolve'?c.transitionIn.durationMs:0)),fadeOut=Math.min(length,Math.max(c.audioFadeOutMs||0,...project.clips.filter(o=>o.trackId===c.trackId&&o.id!==c.id&&o.transitionIn.type==='dissolve'&&o.timelineStartMs<c.timelineStartMs+(c.sourceOutMs-c.sourceInMs)/c.speed&&o.timelineStartMs>c.timelineStartMs).map(o=>o.transitionIn.durationMs)));
      const source = this.mediaPath(asset.path), stat = statSync(source);
      const key = createHash('sha256').update(JSON.stringify([source, stat.size, stat.mtimeMs, c.sourceInMs, c.sourceOutMs, c.speed, c.normalizeLufs, project.settings.loudnessTargetLufs, fadeIn, fadeOut])).digest('hex').slice(0, 24), path = join(cacheDir, `${key}.audio.wav`);
      if (!existsSync(path)) {
        const work = mkdtempSync(join(cacheDir, 'audio-'));
        try {
          const filters = ['asetpts=PTS-STARTPTS']; let speed = c.speed;
          while (speed < .5) { filters.push('atempo=0.5'); speed *= 2; } while (speed > 2) { filters.push('atempo=2'); speed /= 2; } filters.push(`atempo=${speed}`);
          if (c.normalizeLufs) filters.push(`loudnorm=I=${project.settings.loudnessTargetLufs}:TP=-1.5:LRA=11`);
          if (fadeIn) filters.push(`afade=t=in:st=0:d=${fadeIn/1000}`);
          if (fadeOut) filters.push(`afade=t=out:st=${Math.max(0,(c.sourceOutMs-c.sourceInMs)/c.speed-fadeOut)/1000}:d=${fadeOut/1000}`);
          const temp = join(work, 'audio.wav');
          await execute('ffmpeg', ['-v', 'error', '-y', '-ss', String(c.sourceInMs / 1000), '-t', String((c.sourceOutMs - c.sourceInMs) / 1000), '-i', source, '-vn', '-af', filters.join(','), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_f32le', temp],undefined,token); renameSync(temp, path);
        } finally { rmSync(work, { recursive: true, force: true }); }
      }
      paths.set(c.id, path);
    }
    return paths;
  }
  async exportTimeline(project: Project, output: string, options: ExportOptions = {}): Promise<string> {
    if(this.exporting)throw new Error('An export is already running');
    project=this.materialize(exportProject(project,options));const cacheDir=this.cacheDir;
    output=resolve(output);if(existsSync(output)&&!options.overwrite)throw new Error('Output exists; explicit overwrite required');
    if(projectDuration(project)<=0)throw new Error('Timeline is empty');
    const target=existsSync(output)?realpathSync(output):output;
    for(const a of project.assets){const source=this.mediaPath(a.path),canonical=existsSync(source)?realpathSync(source):source;if(canonical.toLowerCase()===target.toLowerCase())throw new Error('Output cannot overwrite a source asset');}
    mkdirSync(cacheDir,{recursive:true});const work=mkdtempSync(join(cacheDir,'export-')),rendered=join(work,'verified.mp4'),token=new TaskToken();this.exportToken=token;this.exportStop=null;this.exporting=true;
    try{
      const audio=await this.prepareAudio(project,token);token.check();const timeline=kinoTimeline(project,this.projectPath,audio);
      mkdirSync(dirname(output),{recursive:true});const start=performance.now(),rpc=options.preset==='software'?this.software:this.renderer;
      const report=await rpc.call('render.start',{timeline,outputPath:rendered,cacheDir:join(cacheDir,'kino'),crf:exportCrf(options)},fraction=>{const elapsed=(performance.now()-start)/1000;options.onProgress?.({percent:fraction*100,speed:elapsed?projectDuration(project)/1000*fraction/elapsed:0,etaSeconds:fraction?elapsed*(1-fraction)/fraction:0});});
      token.check();copyFileSync(rendered,output,options.overwrite?0:1);
      this.lastExport={...report,outputPath:output};options.onProgress?.({percent:100,speed:projectDuration(project)/Math.max(1,performance.now()-start),etaSeconds:0});return output;
    }finally{if(this.exportStop)await this.exportStop;this.exporting=false;this.exportToken=null;rmSync(work,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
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
  async dispose(): Promise<void> { this.cancelPreparation();this.cancelTranscription();await this.cancelExport(); await Promise.all([this.preview.close(), this.renderer.close(), this.software.close()]); }
}
