import {tempoFilters,speechSpans,duckExpression,audioFingerprint} from './audio-effects.ts';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, realpathSync, copyFileSync,readFileSync,writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { FfmpegRenderEngine } from './engine.ts';
import { KinoRpc } from './kino-rpc.ts';
import type { KinoResult } from './kino-rpc.ts';
import { kinoTimeline } from './kino-timeline.ts';
import { execute } from './process.ts';
import { projectDuration,duration } from '../schema.ts';
import type { Project } from '../schema.ts';
import type { ExportOptions } from './renderer.ts';
import {exportProject, exportCrf} from './renderer.ts';
import {TaskToken} from './tasks.ts';
import {deliveryOptions,needsDelivery,deliverVideo} from './delivery.ts';
import {PreviewProxies} from './preview-proxies.ts';
import {sourceAt} from '../timing.ts';
export class KinoRenderEngine extends FfmpegRenderEngine {
  name = 'kino'; compositedPreview = true;
  preview = new KinoRpc(); renderer = new KinoRpc(); software = new KinoRpc('libx264');
  previewProxies=new PreviewProxies();
  lastExport: KinoResult | null = null; exportToken:TaskToken|null=null; exportStop:Promise<unknown>|null=null; exporting=false;
  async cancelExport():Promise<void>{this.exportToken?.cancel();this.exportStop=Promise.all([this.renderer.cancel(),this.software.cancel()]);await this.exportStop;}
  frameProject: Project | null = null; frameSignature = ''; frameCache = new Map<string, Uint8Array>();
  async renderProjectFrame(project: Project, timeMs: number, width: number, height: number): Promise<Uint8Array> {
    const signature = JSON.stringify([this.projectPath, project.settings, project.assets.map(a => [a.id,a.path,a.proxyPath,a.kind,a.durationMs]), project.tracks, project.clips, project.captions]);
    if (this.frameProject !== project || this.frameSignature !== signature) { this.frameCache.clear(); this.frameProject = project; this.frameSignature = signature; }
    const at = Math.round(Math.max(0, timeMs)), key = `${at}:${width}:${height}`;
    const cached = this.frameCache.get(key); if (cached) { this.frameCache.delete(key); this.frameCache.set(key, cached); return cached; }
    const previewProject = { ...project, assets: project.assets.map(a => a.proxyPath && existsSync(this.mediaPath(a.proxyPath)) ? { ...a, path: a.proxyPath } : a) };
    const timeline = kinoTimeline(previewProject, this.projectPath);let warmSource='',warmAt=0,warmLength=0,warmFps=30;
    for(const c of project.clips){const clip=timeline.clips.find(v=>v.id===c.id);if(!clip||timeMs<c.timelineStartMs||timeMs>=c.timelineStartMs+duration(c))continue;const a=project.assets.find(a=>a.id===c.assetId)!;if(a.kind!=='video'||((a.width||0)<=1280&&(a.height||0)<=1280)||a.proxyPath&&existsSync(this.mediaPath(a.proxyPath)))continue;
      const source=Math.floor(sourceAt(c,at-c.timelineStartMs)),path=this.mediaPath(a.path),fps=a.fps||project.settings.fps,segment=this.previewProxies.cached(path,source,a.durationMs,fps,this.cacheDir);
      if(segment){const base=timeline.assets.find(a=>a.id===clip.assetId)!;let id=`__preview_${c.id}`;while(timeline.assets.some(a=>a.id===id))id='_'+id;timeline.assets.push({...base,id,path:segment.path,sourceOffsetMs:segment.startMs});clip.assetId=id;}
      const wanted=segment?source>=segment.endMs-1500&&segment.endMs<a.durationMs?segment.endMs:-1:source;
      if(wanted>=0&&!warmSource){warmSource=path;warmAt=wanted;warmLength=a.durationMs;warmFps=fps;}
    }
    let scale = width / timeline.canvas.width;
    if (scale > 2 || Math.round(timeline.canvas.height * scale) !== height) { timeline.canvas.width = width; timeline.canvas.height = height; scale = 1; }
    const frame = await this.preview.call('frame.render', { timeline, atMs: at, scale, format: 'rgba' });
    if (frame.width !== width || frame.height !== height || !frame.rgbaBase64) throw new Error('Kino returned unexpected preview dimensions');
    const pixels = Buffer.from(frame.rgbaBase64, 'base64'); if (pixels.length !== width * height * 4) throw new Error('Kino returned an incomplete RGBA frame');
    if(warmSource&&this.previewProxies.pending.size===0)this.previewProxies.get(warmSource,warmAt,warmLength,warmFps,this.cacheDir).then(()=>this.frameCache.clear()).catch(()=>{});
    if (this.frameProject === project && this.frameSignature === signature) { this.frameCache.set(key, pixels); while (this.frameCache.size > 32) this.frameCache.delete(this.frameCache.keys().next().value!); } return pixels;
  }
  async prepareAudio(project: Project,token?:TaskToken): Promise<Map<string, string>> {
    const paths = new Map<string, string>(), cacheDir = this.cacheDir; mkdirSync(cacheDir, { recursive: true });
    for (const c of project.clips) {
      token?.check();
      const asset = project.assets.find(a => a.id === c.assetId)!; if (!asset.hasAudio || c.audioDetached || c.volume <= 0 || project.tracks.find(t => t.id === c.trackId)!.muted) continue;
      const length=duration(c),fadeIn=Math.min(length,Math.max(c.audioFadeInMs||0,c.transitionIn.type==='dissolve'?c.transitionIn.durationMs:0)),fadeOut=Math.min(length,Math.max(c.audioFadeOutMs||0,...project.clips.filter(o=>o.trackId===c.trackId&&o.id!==c.id&&o.transitionIn.type==='dissolve'&&o.timelineStartMs<c.timelineStartMs+duration(c)&&o.timelineStartMs>c.timelineStartMs).map(o=>o.transitionIn.durationMs)));
      const source = this.mediaPath(asset.path), stat = statSync(source);
      const key = createHash('sha256').update(JSON.stringify(["audio-ramp-v2",source, stat.size, stat.mtimeMs, c.sourceInMs, c.sourceOutMs, c.speed,c.speedRamp, c.normalizeLufs, project.settings.loudnessTargetLufs, fadeIn, fadeOut])).digest('hex').slice(0, 24), path = join(cacheDir, `${key}.audio.wav`);
      if (!existsSync(path)) {
        const work = mkdtempSync(join(cacheDir, 'audio-'));
        try {
          const filters = ['asetpts=PTS-STARTPTS',...tempoFilters(c,work)];
          if (c.normalizeLufs) filters.push(`loudnorm=I=${project.settings.loudnessTargetLufs}:TP=-1.5:LRA=11`);
          if (fadeIn) filters.push(`afade=t=in:st=0:d=${fadeIn/1000}`);
          if (fadeOut) filters.push(`afade=t=out:st=${Math.max(0,duration(c)-fadeOut)/1000}:d=${fadeOut/1000}`);
          filters.push('apad',`atrim=duration=${duration(c)/1000}`);
          const temp = join(work, 'audio.wav');
          await execute('ffmpeg', ['-v', 'error', '-y', '-ss', String(c.sourceInMs / 1000), '-t', String((c.sourceOutMs - c.sourceInMs) / 1000), '-i', source, '-vn', '-af', filters.join(','), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_f32le', temp],undefined,token); if(!existsSync(path))renameSync(temp,path);
        } finally { rmSync(work, { recursive: true, force: true }); }
      }
      paths.set(c.id, path);
    }
    const base=new Map(paths);
    for(const c of project.clips){const d=c.ducking,input=base.get(c.id);if(!d||!input)continue;token?.check();const spans=[];
      for(const voice of project.clips.filter(v=>v.trackId===d.trackId)){const path=base.get(voice.id);if(!path||voice.volume<=0)continue;const threshold=d.noiseDb-20*Math.log10(voice.volume);if(threshold>=0)continue;const stat=statSync(path),key=audioFingerprint([path,stat.size,stat.mtimeMs,d.noiseDb,d.minSilenceMs,voice.volume]),file=join(cacheDir,`${key}.silences.json`);let silence;
        if(existsSync(file)){silence=JSON.parse(readFileSync(file,'utf8')) as {startMs:number;endMs:number}[];}else{silence=await this.detectSilences(path,duration(voice),threshold,d.minSilenceMs);writeFileSync(file,JSON.stringify(silence));}token?.check();
        for(const part of speechSpans(silence,duration(voice))){const startMs=voice.timelineStartMs+part.startMs-c.timelineStartMs,endMs=voice.timelineStartMs+part.endMs-c.timelineStartMs;if(endMs>0&&startMs<duration(c))spans.push({startMs:Math.max(0,startMs),endMs:Math.min(duration(c),endMs)});}
      }
      const expression=duckExpression(spans,d.amountDb,d.attackMs,d.releaseMs),stat=statSync(input),key=audioFingerprint([input,stat.mtimeMs,expression]),path=join(cacheDir,`${key}.ducked.wav`);
      if(!existsSync(path)){const work=mkdtempSync(join(cacheDir,'duck-'));try{const script=join(work,'duck.filter');writeFileSync(script,`volume='${expression}':eval=frame`);const temp=join(work,'audio.wav');await execute('ffmpeg',['-v','error','-y','-i',input,'-filter_script:a',script,'-c:a','pcm_f32le',temp],undefined,token);if(!existsSync(path))renameSync(temp,path);}finally{rmSync(work,{recursive:true,force:true,maxRetries:10,retryDelay:100});}}paths.set(c.id,path);
    }
    return paths;
  }
  audioToken=new TaskToken();audioProject:Project|null=null;audioPreparation:Promise<Map<string,string>>|null=null;
  async previewAudio(project:Project,clipId:string):Promise<string>{const c=project.clips.find(c=>c.id===clipId);if(!c?.speedRamp?.length&&!c?.ducking)return '';if(this.audioProject!==project||!this.audioPreparation){this.audioProject=project;if(this.audioToken.cancelled)this.audioToken=new TaskToken();this.audioPreparation=this.prepareAudio(project,this.audioToken).catch(error=>{this.audioPreparation=null;throw error;});}return (await this.audioPreparation).get(clipId)||'';}
  async exportTimeline(project: Project, output: string, options: ExportOptions = {}): Promise<string> {
    if(this.exporting)throw new Error('An export is already running');
    const delivery=deliveryOptions(options,output),converting=needsDelivery(delivery);project=this.materialize(exportProject(project,{...options,...delivery}));const cacheDir=this.cacheDir;
    output=resolve(output);if(existsSync(output)&&!options.overwrite)throw new Error('Output exists; explicit overwrite required');
    if(projectDuration(project)<=0)throw new Error('Timeline is empty');
    const target=existsSync(output)?realpathSync(output):output;
    for(const a of project.assets){const source=this.mediaPath(a.path),canonical=existsSync(source)?realpathSync(source):source;if(canonical.toLowerCase()===target.toLowerCase())throw new Error('Output cannot overwrite a source asset');}
    mkdirSync(cacheDir,{recursive:true});const work=mkdtempSync(join(cacheDir,'export-')),rendered=join(work,'verified.mp4'),token=new TaskToken();this.exportToken=token;this.exportStop=null;this.exporting=true;
    try{
      const audio=await this.prepareAudio(project,token);token.check();const timeline=kinoTimeline(project,this.projectPath,audio);
      mkdirSync(dirname(output),{recursive:true});const start=performance.now(),rpc=options.preset==='software'||delivery.codec!=='h264'||delivery.videoBitrateMbps!==undefined?this.software:this.renderer;
      const report=await rpc.call('render.start',{timeline,outputPath:rendered,cacheDir:join(cacheDir,'kino'),crf:converting&&(delivery.codec!=='h264'||delivery.videoBitrateMbps!==undefined)?12:exportCrf(options)},fraction=>{const elapsed=(performance.now()-start)/1000;options.onProgress?.({percent:fraction*(converting?80:100),speed:elapsed?projectDuration(project)/1000*fraction/elapsed:0,etaSeconds:fraction?elapsed*(1-fraction)/fraction:0});});
      const delivered=await deliverVideo(rendered,work,delivery,projectDuration(project),percent=>options.onProgress?.({percent:80+percent*.2,speed:0,etaSeconds:0}),token);token.check();copyFileSync(delivered,output,options.overwrite?0:1);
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
  async dispose(): Promise<void> { this.audioToken.cancel();this.cancelPreparation();this.cancelTranscription();await this.previewProxies.close();await this.cancelRecording();await this.cancelExport(); await Promise.all([this.preview.close(), this.renderer.close(), this.software.close()]); }
}
