import {settingsDir} from './projects.ts';
import {copyFileSync} from 'node:fs';
import {captionDocument,findCaptions} from './captions.ts';
import type {CaptionFormat} from './captions.ts';
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, statSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, basename, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, validateProject, projectDuration, duration } from './schema.ts';
import type { Project, Span } from './schema.ts';
import { createHistory, dispatch } from './state.ts';
import type { Command, History } from './state.ts';
import { createRenderEngine } from './media/factory.ts';
import type { RenderEngine } from './media/engine.ts';
// Derived preview data is not an edit and must not make Undo leave a project dirty.
export function projectFingerprint(p: Project): string { return JSON.stringify({ ...p, assets: p.assets.map(a => ({ id: a.id, path: a.path, kind: a.kind, durationMs: a.durationMs, width: a.width, height: a.height, fps: a.fps, hasAudio: a.hasAudio })) }); }
export class Session {
  path: string; history: History; engine: RenderEngine; playheadMs = 0; selectedClipId = ''; selectedTrackId = 'V1'; silences: Span[] = []; status = 'Ready'; dirty = false; savedJson = ''; defaultOrigin: 'human' | 'agent' = 'human';
  constructor(path: string, engine?: RenderEngine) {
    this.path = resolve(path); this.engine = engine || createRenderEngine(path);
    this.history = createHistory(existsSync(path) ? validateProject(JSON.parse(readFileSync(path, 'utf8'))) : createProject(basename(path, '.splice.json')));
    this.savedJson = this.contentJson;
    const journal = join(this.engine.cacheDir, 'history.json');
    if (existsSync(journal)) {
      try {
        const data = JSON.parse(readFileSync(journal, 'utf8')) as { projectJson: string; history: History; playheadMs: number };
        if (data.projectJson === this.savedJson || projectFingerprint(validateProject(JSON.parse(data.projectJson))) === this.savedJson) {
          for (const p of [...data.history.past, ...data.history.future]) validateProject(p);
          if (data.history.agentBaseline) validateProject(data.history.agentBaseline);
          this.history = { ...createHistory(this.history.project), past: data.history.past.slice(-200), future: data.history.future.slice(0, 200), lastAgentBatch: data.history.lastAgentBatch || [], agentBaseline: data.history.agentBaseline || null, humanSinceAgent: data.history.humanSinceAgent || [], commands: data.history.commands || [] };
          this.playheadMs = Math.max(0, Math.min(projectDuration(this.project), data.playheadMs || 0));
        }
      } catch {}
    }
    this.selectedClipId = this.project.clips[0]?.id || '';
  }
  get project(): Project { return this.history.project; }
  get contentJson(): string { return projectFingerprint(this.project); }
  onChange = () => {};
  edit(cmd: Command): void { this.history = dispatch(this.history, { ...cmd, origin: cmd.origin || this.defaultOrigin }); this.dirty = this.contentJson !== this.savedJson; if (!this.project.clips.some(c => c.id === this.selectedClipId)) this.selectedClipId = this.project.clips[0]?.id || ''; this.onChange(); }
  seek(timeMs: number): void { if (!Number.isFinite(timeMs)) throw new Error('Invalid seek time'); this.playheadMs = Math.round(Math.max(0, Math.min(projectDuration(this.project), timeMs))); }
  save(path = this.path): void {
    const target = resolve(path), temp = target + '.splice-writing'; mkdirSync(dirname(target), { recursive: true });
    if (target !== this.path) {
      const rebase = (p: Project): Project => ({ ...p, assets: p.assets.map(a => ({ ...a, path: relative(dirname(target), resolve(dirname(this.path), a.path)).replace(/\\/g, '/') })) });
      this.history = { ...this.history, project: rebase(this.project), past: this.history.past.map(rebase), future: this.history.future.map(rebase), agentBaseline: this.history.agentBaseline ? rebase(this.history.agentBaseline) : null };
      this.engine.rebase?.(target);
    }
    writeFileSync(temp, JSON.stringify(this.project, null, 2) + '\n'); renameSync(temp, target); this.path = target;
    this.savedJson = this.contentJson; this.dirty = false;
    mkdirSync(this.engine.cacheDir, { recursive: true }); const journal = join(this.engine.cacheDir, 'history.json');
    writeFileSync(journal + '.tmp', JSON.stringify({ projectJson: JSON.stringify(this.project), history: this.history, playheadMs: this.playheadMs })); renameSync(journal + '.tmp', journal);
  }
  async import(path: string, track?: string): Promise<void> {
    const full = resolve(path);
    if (full.toLowerCase().endsWith('.srt')) { this.edit({ type: 'IMPORT_SRT', text: readFileSync(full, 'utf8') }); return; }
    const info = await this.engine.probe(full), stat = statSync(full), id = 'asset_' + createHash('sha256').update(full + ':' + stat.size + ':' + stat.mtimeMs).digest('hex').slice(0, 12);
    const asset = this.project.assets.find(a => a.id === id);
    if (!asset) { const imported = { id, path: relative(dirname(this.path), full).replace(/\\/g, '/'), kind: info.kind, durationMs: info.durationMs, width: info.width, height: info.height, fps: info.fps, hasAudio: info.hasAudio }; const wasEmpty = !this.project.clips.length; this.edit({ type: 'IMPORT_ASSET', asset: imported }); if (wasEmpty && track && track !== (info.kind === 'audio' ? 'A1' : 'V1')) this.edit({ type: 'MOVE_CLIP', clipId: this.project.clips[0].id, trackId: track, timeMs: 0 }); else if (!wasEmpty) this.edit({ type: 'ADD_CLIP', assetId: id, trackId: track || (info.kind === 'audio' ? 'A1' : 'V1') }); }
    else this.edit({ type: 'ADD_CLIP', assetId: id, trackId: track || (asset.kind === 'audio' ? 'A1' : 'V1') });
  }
  async detect(clipId = this.selectedClipId, noiseDb = -32, minMs = 350): Promise<Span[]> {
    const c = this.project.clips.find(c => c.id === clipId); if (!c) throw new Error('Select a clip for silence detection'); const a = this.project.assets.find(a => a.id === c.assetId)!;
    if (!a.hasAudio) throw new Error('Selected clip has no audio');
    const spans = await this.engine.detectSilences(a.path, a.durationMs, noiseDb, minMs);
    this.silences = spans.map(s => ({ startMs: Math.max(c.sourceInMs, s.startMs), endMs: Math.min(c.sourceOutMs, s.endMs) })).filter(s => s.endMs > s.startMs); return this.silences;
  }
  async relink(assetId: string, path: string): Promise<void> {
    const original = this.project.assets.find(a => a.id === assetId); if (!original) throw new Error('Unknown asset');
    const full = resolve(path), info = await this.engine.probe(full);
    this.edit({ type: 'RELINK_ASSET', asset: { id: assetId, path: relative(dirname(this.path), full).replace(/\\/g, '/'), kind: info.kind, durationMs: info.durationMs, width: info.width, height: info.height, fps: info.fps, hasAudio: info.hasAudio } });
  }
  async autoCaption(clipId=this.selectedClipId,language='auto',onProgress?:(percent:number)=>void,origin:'human'|'agent'=this.defaultOrigin):Promise<number>{
    if(this.project.tracks.find(t=>t.id==='T1')?.locked)throw new Error('Caption track is locked');
    const clip=this.project.clips.find(c=>c.id===clipId);if(!clip)throw new Error('Select a clip for captions');const asset=this.project.assets.find(a=>a.id===clip.assetId)!;if(!asset.hasAudio)throw new Error('This clip has no speech audio');
    const descriptor=()=>{const c=this.project.clips.find(c=>c.id===clipId),a=this.project.assets.find(a=>a.id===c?.assetId);return c&&a?JSON.stringify([resolve(dirname(this.path),a.path),c.sourceInMs,c.sourceOutMs,c.speed,c.speedRamp,c.timelineStartMs]):'';};
    const before=descriptor(),ramped=clip.speedRamp?.length?await this.engine.previewAudio?.(this.project,clip.id):'',segments=await this.engine.transcribe(ramped||asset.path,{sourceInMs:ramped?0:clip.sourceInMs,sourceOutMs:ramped?duration(clip):clip.sourceOutMs,speed:ramped?1:clip.speed,language,onProgress});if(before!==descriptor())throw new Error('The clip changed while generating captions; retry');
    if(this.project.tracks.find(t=>t.id==='T1')?.locked)throw new Error('Caption track was locked while generating captions');
    const ids=new Set(this.project.captions.map(c=>c.id)),captions=[];let next=1;
    for(const segment of segments){while(ids.has(`cap_auto_${next}`))next++;const id=`cap_auto_${next++}`;ids.add(id);const startMs=clip.timelineStartMs+Math.max(0,Math.min(duration(clip),segment.startMs)),endMs=clip.timelineStartMs+Math.max(0,Math.min(duration(clip),segment.endMs));if(endMs>startMs)captions.push({...segment,id,startMs,endMs});}
    if(captions.length)this.edit({type:'ADD_CAPTIONS',captions,origin});return captions.length;
  }
  recordingTarget(at:number,trackId:string,output?:string):void{if(!Number.isSafeInteger(at)||at<0)throw new Error('Invalid recording start');const track=this.project.tracks.find(t=>t.id===trackId);if(!track||track.kind!=='audio'||track.locked)throw new Error('Choose an unlocked audio track');if(this.project.clips.some(c=>c.trackId===trackId&&c.timelineStartMs+duration(c)>at))throw new Error('Choose an empty audio track after the recording start');if(output&&existsSync(resolve(output)))throw new Error('Choose a new voiceover filename');}
  async addRecording(raw:string,at:number,trackId:string,output?:string,origin:'human'|'agent'=this.defaultOrigin):Promise<string>{
    this.recordingTarget(at,trackId,output);
    const destination=resolve(output||join(settingsDir(),'recordings',`voiceover-${Date.now()}.wav`));if(existsSync(destination))throw new Error('Choose a new voiceover filename');
    const track=this.project.tracks.find(t=>t.id===trackId);if(!track||track.kind!=='audio'||track.locked)throw new Error('Choose an unlocked audio track');
    const info=await this.engine.probe(raw);if(!info.hasAudio||info.durationMs<=0)throw new Error('Recording is empty; record for longer');mkdirSync(dirname(destination),{recursive:true});copyFileSync(raw,destination,1);const id=`voice_${Date.now()}`,asset={id,path:relative(dirname(this.path),destination).replace(/\\/g,'/'),kind:info.kind,durationMs:info.durationMs,hasAudio:true};
    this.edit({type:'BATCH',commands:[{type:'IMPORT_ASSET',asset,autoAdd:false},{type:'ADD_CLIP',assetId:id,trackId,timelineStartMs:at}],origin});return destination;
  }
  searchCaptions(query=''){return findCaptions(this.project,query);}
  exportCaptions(output:string,format:CaptionFormat,overwrite=false):string{
    const path=resolve(output),target=existsSync(path)?realpathSync(path):path;
    for(const source of [this.path,...this.project.assets.map(a=>resolve(dirname(this.path),a.path))]){
      const canonical=existsSync(source)?realpathSync(source):source;if(canonical.toLowerCase()===target.toLowerCase())throw new Error('Caption export cannot overwrite a project or source asset');
    }
    const text=captionDocument(this.project,format);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,text,{flag:overwrite?'w':'wx'});return path;
  }
  snapshot(): object {
    return { version: 1, name: this.project.name, engine: this.engine.name || 'custom', settings: this.project.settings, playheadMs: this.playheadMs, selectedClipId: this.selectedClipId, selectedTrackId: this.selectedTrackId, durationMs: projectDuration(this.project), assets: this.project.assets, tracks: this.project.tracks, clips: this.project.clips.map(c => ({ ...c, durationMs: duration(c) })), captions: this.project.captions, markers:this.project.markers||[], lastAgentBatch: this.history.lastAgentBatch, hasAgentBatch:this.history.agentBaseline!==null, silences: this.silences, status: this.status, warnings: this.project.assets.filter(a => !existsSync(resolve(dirname(this.path), a.path))).map(a => `Missing asset: ${a.path}`) };
  }
}
