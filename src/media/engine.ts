import {AudioRecorder} from './recording.ts';
import type {AudioDevice} from './recording.ts';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { statSync } from 'node:fs';
import { probe } from './ffprobe.ts';
import type { MediaInfo } from './ffprobe.ts';
import { buildProxy, FrameCache, streamFrames } from './proxy.ts';
import { detectSilences, extractWaveform } from './waveform.ts';
import { exportTimeline, renderVision } from './renderer.ts';
import type { ExportOptions } from './renderer.ts';
import type { Project, Span, Caption } from '../schema.ts';
import { TaskToken } from './tasks.ts';
import {transcribe} from './transcription.ts';
import type {TranscriptionOptions} from './transcription.ts';
export interface RenderEngine {
  name?: string;
  compositedPreview?: boolean;
  renderProjectFrame?: (project: Project, timeMs: number, width: number, height: number) => Promise<Uint8Array>;
  dispose?: () => Promise<void>;
  rebase?: (projectPath: string) => void;
  cancelExport?: ()=>Promise<void>;
  cancelPreparation?: ()=>void;
  cancelTranscription?: ()=>void;
  recordingActive():boolean;recordAudio(device:string,seconds:number):Promise<string>;audioDevices():Promise<AudioDevice[]>;startRecording(device:string,seconds?:number):void;stopRecording():Promise<string>;cancelRecording():Promise<void>;previewAudio?(project:Project,clipId:string):Promise<string>;
  transcribe(path:string,options:TranscriptionOptions):Promise<Caption[]>;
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
  recorder=new AudioRecorder();recordingActive(){return !!this.recorder.child;}async recordAudio(device:string,seconds:number){this.recorder.start(this.cacheDir,device,seconds);return await this.recorder.done!;}audioDevices(){return this.recorder.devices();}startRecording(device:string,seconds=3600){this.recorder.start(this.cacheDir,device,seconds);}stopRecording(){return this.recorder.stop();}cancelRecording(){return this.recorder.cancel();}
  name = 'ffmpeg'; compositedPreview = false;
  cacheDir: string; frames = new FrameCache(); projectPath: string; cacheOverride?: string;
  preparationToken=new TaskToken();
  speechToken:TaskToken|null=null;
  cancelTranscription():void{this.speechToken?.cancel();}
  async transcribe(path:string,options:TranscriptionOptions):Promise<Caption[]>{if(this.speechToken)throw new Error('Caption generation is already running');const token=new TaskToken();this.speechToken=token;try{return await transcribe(this.mediaPath(path),this.cacheDir,options,token);}finally{this.speechToken=null;}}
  cancelPreparation():void{this.preparationToken.cancel();}
  constructor(projectPath: string, cacheDir?: string) { this.projectPath = resolve(projectPath); this.cacheOverride = cacheDir; this.cacheDir = projectCacheDir(projectPath, cacheDir); }
  rebase(projectPath: string): void { this.projectPath = resolve(projectPath); this.cacheDir = projectCacheDir(projectPath, this.cacheOverride); }
  mediaPath(path: string): string { return resolve(dirname(this.projectPath), path); }
  materialize(project: Project): Project { return { ...project, assets: project.assets.map(a => ({ ...a, path: this.mediaPath(a.path) })) }; }
  probe(path: string): Promise<MediaInfo> { return probe(this.mediaPath(path)); }
  async buildProxy(path: string, durationMs: number, progress?: (ratio: number) => void): Promise<string> { if(this.preparationToken.cancelled)this.preparationToken=new TaskToken();const token=this.preparationToken; const full = this.mediaPath(path), stat = statSync(full), hash = createHash('sha256').update('v2:' + full + ':' + durationMs + ':' + stat.size + ':' + stat.mtimeMs).digest('hex').slice(0, 24); const info = await probe(full);token.check(); return buildProxy(full, join(this.cacheDir, `${hash}.proxy.mp4`), durationMs, progress, Math.min(60, info.fps || 30),token); }
  extractFrameRgba(path: string, timeMs: number, width: number, height: number): Promise<Uint8Array> { return this.frames.extract(this.mediaPath(path), timeMs, width, height); }
  streamFrames(path: string, sourceMs: number, sourceEndMs: number, speed: number, width: number, height: number, onFrame: (pixels: Uint8Array) => void): () => void { return streamFrames(this.mediaPath(path), sourceMs, sourceEndMs, speed, width, height, onFrame); }
  extractWaveform(path: string, buckets?: number): Promise<number[]> { return extractWaveform(this.mediaPath(path), buckets); }
  detectSilences(path: string, durationMs: number, noiseDb?: number, minDurationMs?: number): Promise<Span[]> { return detectSilences(this.mediaPath(path), durationMs, noiseDb, minDurationMs); }
  exportTimeline(project: Project, output: string, options?: ExportOptions): Promise<string> { return exportTimeline(this.materialize(project), output, this.cacheDir, options); }
  grabFrame(project: Project, output: string, timeMs: number): Promise<string> { return renderVision(this.materialize(project), output, this.cacheDir, timeMs, timeMs); }
  extractContactSheet(project: Project, output: string, fromMs: number, toMs: number, cols = 4, count = 8): Promise<string> { return renderVision(this.materialize(project), output, this.cacheDir, fromMs, toMs, cols, count); }
}
