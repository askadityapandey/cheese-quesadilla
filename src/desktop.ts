import type {AudioDevice} from './media/recording.ts';
import {captionAppearance} from './captions.ts';
import type {CaptionFormat,CaptionAppearance} from './captions.ts';
import {captionPresets,saveCaptionPreset} from './presets.ts';
import { createTestApp } from 'tui';
import type { Frame } from 'tui';
import { Session } from './session.ts';
import { Playback } from './media/playback.ts';
import { AgentController } from './agent.ts';
import type { AgentHost, ActionArgs } from './agent.ts';
import type { Command } from './state.ts';
import { resolve, dirname, sep } from 'node:path';
import { existsSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { Recovery } from './recovery.ts';
import { reduceProject } from './state.ts';
import type { Project, Clip } from './schema.ts';
import { createProject, validateProject } from './schema.ts';
import {captionModelPath} from './media/transcription.ts';
import { recentProjects, rememberProject, settingsDir } from './projects.ts';
interface Request { id: number; action: string; path?: string; timeMs?: number; clipId?: string; clipIds?: string[]; trackId?: string; assetId?: string; command?: Command; args?: ActionArgs; overwrite?: boolean; discard?: boolean; name?: string; device?:string; seconds?:number; preview?:boolean; format?:CaptionFormat; groups?:string[]; captionId?:string; appearance?:CaptionAppearance; aspect?: string; fps?: number }
export class DesktopSession implements AgentHost {
  session: Session; playback: Playback; controller: AgentController;
  pending: (() => void) | null = null; pendingLabel = ''; approvalId = 0; drawAgent: ((frame: Frame) => void) | null = null;
  output: (message: object) => void; queue: Promise<void> = Promise.resolve(); jobs = 0; closed = false;
  detectedClipId = ''; detectedProject = ''; preparation: Promise<void> = Promise.resolve();
  recovery: Recovery; autosave: ReturnType<typeof setTimeout> | null = null; thumbnails = new Set<string>(); discardDraft = false;
  preparationStopped=false; preparing=false;
  captionProgress=0;
  exportProgress = 0; lastExport: Request | null = null;
  selectedClipIds: string[] = []; clipboard: Clip[] = []; clipboardProject: Project | null = null;
  audioDevices:AudioDevice[]=[];recording:{at:number;trackId:string;path?:string}|null=null;recordingDraft='';
  attributes:Clip|null=null;
  previewCommand: Command | null = null; previewBase: Project | null = null;
  refresh = () => {};
  checkpoint(): void { if (this.discardDraft) return; try { this.recovery.checkpoint(this.session); } catch (error) { this.session.status = `Recovery draft failed: ${error}`; } }
  prepare(): void { this.preparation = this.preparation.then(async() => {if(this.preparationStopped)return;this.preparing=true;this.redraw();try{await this.warm();}finally{this.preparing=false;this.redraw();}}).catch(error => { this.session.status = String(error); this.redraw(); }); }
  constructor(path: string, output: (message: object) => void) {
    this.session = new Session(path); this.output = output; this.recovery = new Recovery(this.session);
    if(!existsSync(path)&&this.session.path.toLowerCase().startsWith(resolve(settingsDir(),'drafts').toLowerCase()+sep))this.session.save();
    if(existsSync(path)) rememberProject(path,this.session.project.name);
    this.playback = new Playback(this.session, (pixels, width, height) => {
      if (!this.closed) this.output({ type: 'frame', width, height, rgba: Buffer.from(pixels).toString('base64') });
    }, () => this.redraw(), 3);
    this.controller = new AgentController(this); this.session.onChange = () => { if (this.autosave) clearTimeout(this.autosave); this.autosave = setTimeout(() => { this.autosave = null; this.checkpoint(); }, 250); this.redraw(); };
  }
  redraw = (): void => {
    if (this.closed) return; this.refresh();
    this.output({ type: 'state',audioDevices:this.audioDevices,micActive:this.session.engine.recordingActive(),recording:!!this.recording,captionPresets:captionPresets(),hasAttributes:!!this.attributes,captionProgress:this.captionProgress,captionModelReady:captionModelPath().length>0, selectedClipIds: this.selectedClipIds.filter(id=>this.session.project.clips.some(c=>c.id===id)), recentProjects: recentProjects(), preparingPreview:this.preparing, preparationStopped:this.preparationStopped, previewError: this.playback.error, recovery: this.recovery.pending ? { savedAt: this.recovery.pending.savedAt } : null, missingAssets: this.session.project.assets.filter(a => !existsSync(resolve(dirname(this.session.path), a.path))).map(a => ({ id: a.id, path: a.path })), exportProgress: this.exportProgress, canRetryExport: !!this.lastExport, timeline: this.session.snapshot(), engine: this.session.engine.name, compositedPreview: !!this.session.engine.compositedPreview, path: this.session.path, dirty: this.session.dirty, playing: this.playback.playing, canUndo: !!this.session.history.past.length, canRedo: !!this.session.history.future.length, jobs: this.controller.jobs, approval: this.pending ? { id: this.approvalId, label: this.pendingLabel } : null });
  };
  requestApproval(label: string, action: () => void): void {
    if (this.pending) throw new Error('Another request awaits approval');
    this.approvalId++; this.pendingLabel = label; this.pending = action; this.redraw();
  }
  async warm(): Promise<void> {
    await this.playback.requestFrame();
    for (const asset of [...this.session.project.assets]) {
      if (this.closed||this.preparationStopped) return;
      try {
        if (!existsSync(resolve(dirname(this.session.path), asset.path))) continue;
        if (asset.kind !== 'audio') {
          const key = `${asset.id}:${asset.path}`;
          if (!this.thumbnails.has(key)) {
            for (let index = 0; index < 3; index++) {
              if (this.closed||this.preparationStopped) return;
              const timeMs = Math.min(asset.durationMs - 1, Math.round(asset.durationMs * (index + .5) / 3));
              const pixels = await this.session.engine.extractFrameRgba(asset.path, timeMs, 128, 72);
              if (this.session.project.assets.find(a => a.id === asset.id)?.path !== asset.path) break;
              if (this.closed||this.preparationStopped) return;
              this.output({ type: 'thumbnail', key: `${asset.id}-${index}`, width: 128, height: 72, rgba: Buffer.from(pixels).toString('base64') });
            }
            this.thumbnails.add(key);
          }
        }
        let proxyPath = asset.proxyPath, peaks = asset.peaks;
        if (proxyPath && !existsSync(resolve(dirname(this.session.path), proxyPath))) proxyPath = undefined;
        if (asset.kind === 'video' && !proxyPath && (!this.session.engine.compositedPreview || (asset.width || 0) > 1280 || (asset.height || 0) > 1280)) proxyPath = await this.session.engine.buildProxy(asset.path, asset.durationMs, ratio => { this.session.status = `Background proxy ${Math.round(ratio * 100)}% / preview ready`; this.redraw(); });
        if(this.closed||this.preparationStopped)return;
        if(proxyPath&&proxyPath!==asset.proxyPath){this.session.history={...this.session.history,project:{...this.session.project,assets:this.session.project.assets.map(a=>a.id===asset.id&&a.path===asset.path?{...a,proxyPath}:a)}};this.redraw();await this.playback.requestFrame();}
        if (asset.hasAudio && !peaks){this.session.status='Building waveform in background';this.redraw();peaks = await this.session.engine.extractWaveform(asset.path);}
        if(this.closed||this.preparationStopped)return;
        this.session.history = { ...this.session.history, project: { ...this.session.project, assets: this.session.project.assets.map(a => a.id === asset.id && a.path === asset.path ? { ...a, proxyPath, peaks } : a) } };
      } catch (error) { if(this.closed||this.preparationStopped)return;this.session.status = String(error); }
    }
    if (!this.session.status.startsWith('Error:')) this.session.status = this.session.engine.name === 'kino' ? 'Kino GPU ready' : 'Ready'; this.redraw(); await this.playback.requestFrame();
  }
  async request(request: Request): Promise<void> {
    try {
      const s = this.session, action = request.action;
      if (action === 'snapshot') {}
      else if (action === 'edit') { this.previewCommand=null;this.previewBase=null;this.playback.preview(null); if (!request.command) throw new Error('Missing command'); const ids=new Set(s.project.clips.map(c=>c.id));s.edit({ ...request.command, origin: 'human' });if(['DUPLICATE_CLIPS','PASTE_CLIPS','DETACH_AUDIO'].includes(request.command.type)){this.selectedClipIds=s.project.clips.filter(c=>!ids.has(c.id)).map(c=>c.id);if(this.selectedClipIds.length)s.selectedClipId=this.selectedClipIds[0];} this.playback.seek(s.playheadMs); }
      else if (action === 'preview_edit') {
        const cmd=request.command;
        if(!cmd || !['UPDATE_CLIP_PROPS','UPDATE_CAPTION'].includes(cmd.type))throw new Error('Invalid layer preview');
        if(this.previewBase&&this.previewBase!==s.project)throw new Error('Timeline changed during drag; try again');
        this.previewBase=s.project;this.previewCommand=cmd;
        const project=reduceProject(s.project,cmd as Exclude<Command,{type:'UNDO'|'REDO'|'ACCEPT_AGENT_BATCH'|'REJECT_AGENT_BATCH'}>);
        if(this.playback.playing)this.playback.pause();this.playback.preview(project);
      }
      else if(action==='commit_preview') {
        const cmd=this.previewCommand,base=this.previewBase;this.previewCommand=null;this.previewBase=null;this.playback.preview(null);
        if(base&&base!==s.project)throw new Error('Timeline changed during drag; try again');if(cmd)s.edit({...cmd,origin:'human'});this.playback.seek(s.playheadMs);
      }
      else if(action==='cancel_preview'){this.previewCommand=null;this.previewBase=null;this.playback.preview(null);}
      else if(action==='copy'){this.clipboard=s.project.clips.filter(c=>(request.clipIds||(this.selectedClipIds.length?this.selectedClipIds:[s.selectedClipId])).includes(c.id));this.clipboardProject=s.project;s.status=`Copied ${this.clipboard.length} clip(s)`;}
      else if(action==='paste'){
        if(!this.clipboard.length)throw new Error('Copy clips first');if(this.clipboardProject?.assets.some(a=>!s.project.assets.some(b=>a.id===b.id)))throw new Error('Clipboard belongs to another project');
        const ids=new Set(s.project.clips.map(c=>c.id));s.edit({type:'PASTE_CLIPS',clips:this.clipboard,timeMs:s.playheadMs,origin:'human'});this.selectedClipIds=s.project.clips.filter(c=>!ids.has(c.id)).map(c=>c.id);if(this.selectedClipIds.length)s.selectedClipId=this.selectedClipIds[0];this.playback.seek(s.playheadMs);
      }
      else if(action==='audio_devices'){this.audioDevices=await s.engine.audioDevices();if(!this.audioDevices.length)s.status='No microphone found';}
      else if(action==='start_recording'){
        if(s.engine.recordingActive())throw new Error('A recording is already active');const track=s.project.tracks.find(t=>t.id===request.trackId);if(!track||track.kind!=='audio'||track.locked)throw new Error('Choose an unlocked audio track');if(request.path&&existsSync(request.path))throw new Error('Choose a new voiceover filename');
        s.recordingTarget(s.playheadMs,track.id,request.path);this.playback.pause();const recordingProject=s.project;if(request.preview!==false){for(const c of s.project.clips.filter(c=>c.speedRamp?.length||c.ducking))await this.playback.prepareClipAudio(s.project,c.id);}if(s.project!==recordingProject)throw new Error('Timeline changed while preparing recording');s.recordingTarget(s.playheadMs,track.id,request.path);s.engine.startRecording(request.device||'',request.seconds||3600);this.recording={at:s.playheadMs,trackId:track.id,path:request.path};this.recordingDraft='';s.status='Recording microphone';if(request.preview!==false&&!this.playback.playing)this.playback.play();
      }
      else if(action==='stop_recording'){
        this.playback.pause();if(!this.recording){await s.engine.stopRecording();s.status='Finishing recording';}else{this.recordingDraft=this.recordingDraft||await s.engine.stopRecording();await s.addRecording(this.recordingDraft,this.recording.at,this.recording.trackId,request.path||this.recording.path,'human');this.recording=null;this.recordingDraft='';s.status='Voiceover added';this.playback.seek(s.playheadMs);this.prepare();}
      }
      else if(action==='cancel_recording'){await s.engine.cancelRecording();this.recording=null;this.recordingDraft='';s.status='Recording cancelled';}
      else if(action==='copy_attributes'){
        const c=s.project.clips.find(c=>c.id===(request.clipId||s.selectedClipId));if(!c)throw new Error('Select a source clip');this.attributes=JSON.parse(JSON.stringify(c));s.status='Attributes copied';
      }
      else if(action==='paste_attributes'){
        if(!this.attributes)throw new Error('Copy attributes from a clip first');s.edit({type:'PASTE_ATTRIBUTES',source:this.attributes,clipIds:request.clipIds||this.selectedClipIds,groups:request.groups||['transform','animation','colour','audio'],origin:'human'});this.playback.seek(s.playheadMs);
      }
      else if(action==='export_captions'){
        if(!request.path)throw new Error('Choose a caption output file');s.exportCaptions(request.path,request.format||'srt',!!request.overwrite);s.status='Captions exported';
      }
      else if(action==='save_caption_preset'){
        const c=s.project.captions.find(c=>c.id===request.captionId),props=request.appearance||(c?captionAppearance(c):null);if(!props)throw new Error('Select a caption to save its appearance');saveCaptionPreset(request.name||'My captions',props);s.status='Caption preset saved';
      }
      else if(action==='apply_caption_preset'){
        const p=captionPresets().find(p=>p.name===request.name);if(!p)throw new Error('Caption preset not found');s.edit({type:'STYLE_CAPTIONS',props:p.props,origin:'human'});this.playback.seek(s.playheadMs);
      }
      else if(action==='new_project') {
        if(!request.path)throw new Error('Choose a project save location');
        const project=createProject(request.name?.trim()||'Untitled');project.settings.fps=request.fps||30;project.settings.autoAspect=request.aspect==='auto';
        if(request.aspect==='9:16'){project.settings.aspect='9:16';project.settings.width=1080;project.settings.height=1920;}validateProject(project);
        mkdirSync(dirname(resolve(request.path)),{recursive:true});writeFileSync(resolve(request.path),JSON.stringify(project,null,2)+'\n',{flag:'wx'});rememberProject(request.path,project.name);this.output({type:'open_project',path:resolve(request.path)});
      }
      else if (action === 'seek') this.playback.seek(request.timeMs ?? 0);
      else if (action === 'retry_preview') this.playback.seek(s.playheadMs);
      else if (action === 'play') this.playback.toggle();
      else if (action === 'select') { this.selectedClipIds=request.clipIds || (request.clipId?[request.clipId]:[]); s.selectedClipId = request.clipId || ''; const c = s.project.clips.find(c => c.id === s.selectedClipId); if (c) s.selectedTrackId = c.trackId; }
      else if (action === 'save') { const oldDraft = this.recovery.path(s); s.save(request.path || s.path); this.recovery.discard(s); if (oldDraft !== this.recovery.path(s)) { rmSync(oldDraft, { force: true }); } rememberProject(s.path,s.project.name); s.status = 'Project saved'; }
      else if (action === 'import') { if (!request.path) throw new Error('Missing media path'); await s.import(request.path, request.trackId); this.playback.seek(s.playheadMs); this.prepare(); }
      else if (action === 'relink') { if (!request.path || !request.assetId) throw new Error('Choose a replacement media file'); await s.relink(request.assetId, request.path); this.thumbnails.clear(); this.playback.seek(s.playheadMs); this.prepare(); }
      else if (action === 'recover') { this.recovery.restore(s); this.checkpoint(); this.playback.seek(s.playheadMs); this.prepare(); s.status = 'Draft restored. Save to keep these edits.'; }
      else if (action === 'discard_recovery') this.recovery.discard(s);
      else if(action==='auto_caption'){this.captionProgress=0;this.controller.job('auto_caption',async()=>{const count=await s.autoCaption(request.clipId||s.selectedClipId,request.args?.language||'auto',percent=>{this.captionProgress=percent;s.status=`Generating captions ${Math.round(percent)}%`;this.redraw();});this.playback.seek(s.playheadMs);return `${count} captions added`;});}
      else if(action==='cancel_captions'){s.engine.cancelTranscription?.();}
      else if(action==='cancel_export'){if(!this.controller.jobs.some(j=>j.action==='export_video'&&j.status==='running'))throw new Error('No export is running');if(!s.engine.cancelExport)throw new Error('This engine does not support cancellation');await s.engine.cancelExport();s.status='Export cancelled';}
      else if(action==='cancel_preparation'){this.preparationStopped=true;s.engine.cancelPreparation?.();s.status='Preview preparation paused';}
      else if(action==='prepare_preview'){this.preparationStopped=false;this.prepare();}
      else if (action === 'retry_export') { if (!this.lastExport) throw new Error('No export to retry'); await this.request({ ...this.lastExport, id: request.id }); return; }
      else if (action === 'detect') { const before = JSON.stringify(s.project), clipId = request.clipId || s.selectedClipId; await s.detect(clipId, request.args?.noiseDb, request.args?.minDurationMs); if (before !== JSON.stringify(s.project)) { s.silences = []; throw new Error('Timeline changed during detection; retry'); } this.detectedClipId = clipId; this.detectedProject = before; }
      else if (action === 'apply_cuts') { if ((request.clipId || s.selectedClipId) !== this.detectedClipId || JSON.stringify(s.project) !== this.detectedProject) throw new Error('Select the analyzed clip and run silence detection again'); s.edit({ type: 'APPLY_SILENCE_CUTS', clipId: this.detectedClipId, spans: s.silences, origin: 'human' }); s.silences = []; this.detectedClipId = ''; }
      else if (action === 'approve' || action === 'deny') {
        if (request.timeMs !== this.approvalId || !this.pending) throw new Error('Approval request is no longer active');
        const pending = this.pending; this.pending = null; this.pendingLabel = ''; if (action === 'approve') pending();
      }
      else if (action === 'export') {
        if (this.controller.jobs.some(j => j.action === 'export_video' && j.status === 'running')) throw new Error('An export is already running');
        if (!request.path) throw new Error('Missing output path'); this.lastExport = { ...request }; this.exportProgress = 0; const path = resolve(request.path), project = s.project;
        this.controller.job('export_video', async () => s.engine.exportTimeline(project, path, { format:request.args?.container,codec:request.args?.codec,videoBitrateMbps:request.args?.videoBitrateMbps,audio:request.args?.audio,audioBitrateKbps:request.args?.audioBitrateKbps,sampleRate:request.args?.sampleRate,aspect: request.args?.aspect, preset: request.args?.preset,resolution:request.args?.resolution,fps:request.args?.fps,quality:request.args?.quality, overwrite: request.overwrite, onProgress: p => { this.exportProgress = p.percent; s.status = `Export ${p.percent.toFixed(1)}% · ${p.speed.toFixed(1)}x · ETA ${Math.ceil(p.etaSeconds)}s`; this.redraw(); } }));
      }
      else if (action === 'close') { if (request.discard) this.recovery.discard(s); this.dispose(!request.discard); await s.engine.dispose?.(); this.output({ type: 'response', id: request.id, ok: true }); return; }
      else throw new Error(`Unknown desktop action: ${action}`);
      this.redraw(); this.output({ type: 'response', id: request.id, ok: true });
    } catch (error) { this.session.status = String(error); this.redraw(); this.output({ type: 'response', id: request.id, ok: false, error: String(error) }); }
  }
  dispose(preserveDraft = true): void { if (!preserveDraft) this.discardDraft = true; if (this.autosave) clearTimeout(this.autosave); this.autosave = null; this.session.engine.cancelPreparation?.();this.session.engine.cancelTranscription?.();this.session.engine.cancelRecording().catch(()=>{}); if (preserveDraft) this.checkpoint(); this.playback.dispose(); this.closed = true; }
}
export function runDesktopBackend(path: string): void {
  const desktop = new DesktopSession(path, message => process.stdout.write(JSON.stringify(message) + '\n'));
  // Register the existing tui/agent session primitive, with no terminal/UI rendering.
  const app = createTestApp({ columns: 1, rows: 1, view: frame => desktop.controller.draw(frame) });
  desktop.refresh = () => { app.frame.redraw(); app.settle(); };
  const server = desktop.controller.server(); server.listen(app);
  desktop.redraw(); desktop.playback.requestFrame(); desktop.prepare();
  let buffer = '';
  process.stdin.on('data', (chunk: Uint8Array) => {
    buffer += Buffer.from(chunk).toString('utf8'); const lines = buffer.split('\n'); buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      desktop.queue = desktop.queue.then(async () => {
        let request: Request;
        try { request = JSON.parse(line) as Request; if (!request || typeof request !== 'object' || !Number.isSafeInteger(request.id) || typeof request.action !== 'string') throw new Error('Invalid request'); } catch { desktop.output({ type: 'response', id: 0, ok: false, error: 'Invalid JSON' }); return; }
        await desktop.request(request);
        if (desktop.closed) { server.close(); process.exit(0); }
      });
    }
  });
  process.stdin.on('end', () => { desktop.dispose(); desktop.session.engine.dispose?.().finally(() => { server.close(); process.exit(0); }); if (!desktop.session.engine.dispose) { server.close(); process.exit(0); } });
}
