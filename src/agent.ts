import type {CaptionFormat} from './captions.ts';
import { definePrimitive } from 'tui';
import type { Frame, PrimitiveContext, RootProps } from 'tui';
import { createAgent } from 'tui/agent';
import { spliceAgentServer } from './agent-transport.ts';
import type { AgentAction, AgentApp } from 'tui/agent';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Session } from './session.ts';
import type { Command } from './state.ts';
import type { Clip, Caption } from './schema.ts';
export interface ActionArgs {
  animation?:Clip['animation'];speedRamp?:Clip['speedRamp'];mask?:Clip['mask'];chromaKey?:Clip['chromaKey'];ducking?:Clip['ducking'];
  container?:'mp4'|'mov'|'mkv'|'webm';codec?:'h264'|'hevc'|'vp9';videoBitrateMbps?:number;audio?:boolean;audioBitrateKbps?:number;sampleRate?:number;device?:string;seconds?:number;query?:string;format?:CaptionFormat;colour?:Clip['colour'];label?:string;
  language?:string; command?:Command; resolution?:number; fps?:number; quality?:'small'|'standard'|'high';
  fit?:Clip['fit']; transform?:Clip['transform']; keyframes?:Clip['keyframes']; audioFadeInMs?:number; audioFadeOutMs?:number; audioDetached?:boolean; x?:number;y?:number;fontSize?:number;maxWidth?:number;
  timeMs?: number; assetId?: string; trackId?: string; timelineStartMs?: number; sourceInMs?: number; sourceOutMs?: number; clipId?: string;
  speed?: number; volume?: number; normalizeLufs?: boolean; zoom?: Clip['zoom']; overlay?: Clip['overlay']; transitionIn?: Clip['transitionIn']; fadeOutMs?: number;
  noiseDb?: number; minDurationMs?: number; id?: string; startMs?: number; endMs?: number; text?: string; style?: Caption['style']; position?: Caption['position'];
  path?: string; outputPath?: string; aspect?: '16:9' | '9:16'; preset?: 'auto' | 'software'; fromMs?: number; toMs?: number; cols?: number; count?: number;
}
const names = ['record_voiceover','cancel_recording','find_captions','export_captions','auto_caption','edit_timeline','seek', 'add_clip', 'split_at', 'ripple_delete', 'trim_clip', 'set_clip_effects', 'detect_silences', 'apply_jump_cuts', 'upsert_caption', 'undo', 'redo', 'save_project', 'export_video', 'grab_frame', 'render_contact_sheet'];
interface Job { id: number; action: string; status: string; result: string }
export interface AgentHost {
  session: Session;
  playback: { seek: (timeMs: number) => void; requestFrame: () => Promise<void> };
  pending: (() => void) | null;
  drawAgent: ((frame: Frame) => void) | null;
  requestApproval: (label: string, action: () => void) => void;
  redraw: () => void;
}
export class AgentController {
  captionQuery:string|null=null;
  get captionMatches():Caption[]{return this.captionQuery===null?[]:this.studio.session.searchCaptions(this.captionQuery);}
  studio: AgentHost; jobs: Job[] = []; pendingJobs: Promise<void>[] = [];
  constructor(studio: AgentHost) { this.studio = studio; studio.drawAgent = frame => this.draw(frame); }
  parse(args: readonly string[]): ActionArgs { if (args.length > 1) throw new Error('Pass one JSON object in args'); const parsed = JSON.parse(args[0] || '{}'); if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('Action arguments must be an object'); return parsed as ActionArgs; }
  allow(action: AgentAction): boolean {
    if (action.ref !== 'session' || !names.includes(action.action)) return false;
    try {
      const args = this.parse(action.args), target = args.path || this.studio.session.path;
      if (['record_voiceover','export_video','export_captions'].includes(action.action) || (action.action === 'save_project' && existsSync(target))) {
        this.studio.requestApproval(`${action.action}: ${args.outputPath || target}`, () => { const error = this.perform(action.action, args); if (error) throw new Error(error); }); return false;
      }
      return true;
    } catch (error) { this.studio.session.status = String(error); this.studio.redraw(); return false; }
  }
  async idle(): Promise<void> { await Promise.all(this.pendingJobs); }
  job(action: string, work: () => Promise<string>): void {
    const job: Job = { id: this.jobs.length + 1, action, status: 'running', result: '' }; this.jobs.push(job); this.studio.session.status = `${action} running`;
    const promise = work().then(result => { job.status = 'complete'; job.result = result; this.studio.session.status = `${action} complete`; }).catch((error: Error) => { job.status = error.message==='Cancelled'?'cancelled':'failed'; job.result = error.message; this.studio.session.status = error.message; }).finally(() => this.studio.redraw()); this.pendingJobs.push(promise);
  }
  perform(action: string, args: ActionArgs): string {
    const studio = this.studio, s = studio.session;
    const string = (v: string | undefined, field: string): string => { if (!v) throw new Error(`Required ${field}`); return v; };
    const ms = (v: number | undefined, field: string): number => { if (!Number.isSafeInteger(v) || v! < 0) throw new Error(`Invalid ${field}`); return v!; };
    const history = s.history;
    try {
      if(action==='record_voiceover'){const device=string(args.device,'device'),seconds=args.seconds;if(!seconds||seconds<=0||seconds>3600)throw new Error('Recording needs 1–3600 seconds');const at=args.timeMs??s.playheadMs,track=args.trackId||'A1';s.recordingTarget(at,track,args.outputPath);this.job(action,async()=>{const raw=await s.engine.recordAudio(device,seconds);return s.addRecording(raw,at,track,args.outputPath,'agent');});}
      else if(action==='cancel_recording'){s.engine.cancelRecording().catch(()=>{});}
      else if(action==='find_captions'){this.captionQuery=args.query||'';s.status=`Found ${this.captionMatches.length} matching captions`;}
      else if(action==='export_captions'){s.exportCaptions(string(args.outputPath,'outputPath'),args.format||'srt',true);}
      else if(action==='edit_timeline'){if(!args.command)throw new Error('Missing command');s.edit({...args.command,origin:'agent'});}
      else if (action === 'seek') studio.playback.seek(ms(args.timeMs, 'timeMs'));
      else if (action === 'add_clip') s.edit({ type: 'ADD_CLIP', assetId: string(args.assetId, 'assetId'), trackId: string(args.trackId, 'trackId'), timelineStartMs: args.timelineStartMs ?? s.playheadMs, sourceInMs: args.sourceInMs, sourceOutMs: args.sourceOutMs, origin: 'agent' });
      else if (action === 'split_at') s.edit({ type: 'SPLIT_AT_PLAYHEAD', timeMs: ms(args.timeMs, 'timeMs'), trackId: args.trackId, origin: 'agent' });
      else if (action === 'ripple_delete') s.edit({ type: 'RIPPLE_DELETE', clipId: string(args.clipId, 'clipId'), origin: 'agent' });
      else if (action === 'trim_clip') { const id = string(args.clipId, 'clipId'); if (args.sourceInMs !== undefined) s.edit({ type: 'TRIM_IN', clipId: id, sourceMs: ms(args.sourceInMs, 'sourceInMs'), origin: 'agent' }); if (args.sourceOutMs !== undefined) s.edit({ type: 'TRIM_OUT', clipId: id, sourceMs: ms(args.sourceOutMs, 'sourceOutMs'), origin: 'agent' }); }
      else if (action === 'set_clip_effects') { const props: Partial<Clip> = {};if(args.animation)props.animation=args.animation;if(args.speedRamp)props.speedRamp=args.speedRamp;if(args.mask)props.mask=args.mask;if(args.chromaKey)props.chromaKey=args.chromaKey;if(args.ducking)props.ducking=args.ducking;if(args.colour)props.colour=args.colour;if(args.label!==undefined)props.label=args.label; if (args.speed !== undefined) props.speed = args.speed; if (args.volume !== undefined) props.volume = args.volume; if (args.normalizeLufs !== undefined) props.normalizeLufs = args.normalizeLufs; if (args.zoom) props.zoom = args.zoom; if (args.overlay) props.overlay = args.overlay; if (args.transitionIn) props.transitionIn = args.transitionIn; if (args.fadeOutMs !== undefined) props.fadeOutMs = args.fadeOutMs; if(args.fit!==undefined)props.fit=args.fit;if(args.transform)props.transform=args.transform;if(args.keyframes)props.keyframes=args.keyframes;if(args.audioFadeInMs!==undefined)props.audioFadeInMs=args.audioFadeInMs;if(args.audioFadeOutMs!==undefined)props.audioFadeOutMs=args.audioFadeOutMs;if(args.audioDetached!==undefined)props.audioDetached=args.audioDetached; s.edit({ type: 'UPDATE_CLIP_PROPS', clipId: string(args.clipId, 'clipId'), props, origin: 'agent' }); }
      else if (action === 'upsert_caption') {
        let id = args.id || ''; if (!id) { let n = 1; while (s.project.captions.some(c => c.id === `cap_${n}`)) n++; id = `cap_${n}`; }
        const caption: Caption = { id, startMs: ms(args.startMs, 'startMs'), endMs: ms(args.endMs, 'endMs'), text: string(args.text, 'text'), style: args.style || 'bold-box', position: args.position || 'bottom',x:args.x,y:args.y,fontSize:args.fontSize,maxWidth:args.maxWidth,animation:args.animation };
        if (s.project.captions.some(c => c.id === id)) s.edit({ type: 'UPDATE_CAPTION', id, props: { startMs: caption.startMs, endMs: caption.endMs, text: caption.text, style: caption.style, position: caption.position,x:caption.x,y:caption.y,fontSize:caption.fontSize,maxWidth:caption.maxWidth,animation:caption.animation }, origin: 'agent' }); else s.edit({ type: 'ADD_CAPTION', caption, origin: 'agent' });
      } else if (action === 'undo' || action === 'redo') s.edit({ type: action === 'undo' ? 'UNDO' : 'REDO', origin: 'agent' });
      else if(action==='auto_caption'){const clipId=args.clipId||s.selectedClipId;this.job('auto_caption',async()=>`${await s.autoCaption(clipId,args.language||'auto',percent=>{s.status=`Generating captions ${Math.round(percent)}%`;studio.redraw();},'agent')} captions added`);}
      else if (action === 'detect_silences') { const asset = s.project.assets.find(a => a.id === args.assetId); if (!asset || !asset.hasAudio) throw new Error('Unknown asset or no audio'); this.job(action, async () => { s.silences = await s.engine.detectSilences(asset.path, asset.durationMs, args.noiseDb, args.minDurationMs); return JSON.stringify(s.silences); }); }
      else if (action === 'apply_jump_cuts') { const id = args.clipId || s.selectedClipId; this.job(action, async () => { const before = JSON.stringify(s.project), spans = await s.detect(id, args.noiseDb, args.minDurationMs); if (JSON.stringify(s.project) !== before) throw new Error('Timeline changed during silence detection; retry'); s.edit({ type: 'APPLY_SILENCE_CUTS', clipId: id, spans, origin: 'agent' }); return JSON.stringify(spans); }); }
      else if (action === 'save_project') s.save(args.path || s.path);
      else if (action === 'export_video') { const path = resolve(string(args.outputPath, 'outputPath')), project = s.project; this.job(action, async () => s.engine.exportTimeline(project, path, { format:args.container,codec:args.codec,videoBitrateMbps:args.videoBitrateMbps,audio:args.audio,audioBitrateKbps:args.audioBitrateKbps,sampleRate:args.sampleRate,aspect: args.aspect, preset: args.preset,resolution:args.resolution,fps:args.fps,quality:args.quality, overwrite: true, onProgress: p => { s.status = `Export ${p.percent.toFixed(1)}% ${p.speed.toFixed(1)}x ETA ${Math.ceil(p.etaSeconds)}s`; studio.redraw(); } })); }
      else if (action === 'grab_frame') { const time = ms(args.timeMs, 'timeMs'), path = resolve(string(args.outputPath, 'outputPath')), project = s.project; this.job(action, async () => s.engine.grabFrame(project, path, time)); }
      else if (action === 'render_contact_sheet') { const from = ms(args.fromMs, 'fromMs'), to = ms(args.toMs, 'toMs'), path = resolve(string(args.outputPath, 'outputPath')), project = s.project; this.job(action, async () => s.engine.extractContactSheet(project, path, from, to, args.cols, args.count)); }
      else throw new Error('Unknown action');
      studio.redraw(); if (!['find_captions','export_captions','seek', 'export_video', 'grab_frame', 'render_contact_sheet', 'save_project', 'detect_silences', 'apply_jump_cuts'].includes(action)) studio.playback.requestFrame(); return '';
    } catch (error) { s.history = history; s.dirty = s.contentJson !== s.savedJson; studio.redraw(); return String(error); }
  }
  draw(frame: Frame): void {
    const actions: Record<string, (args: readonly string[]) => string> = {};
    for (const name of names) actions[name] = args => { try { return this.perform(name, this.parse(args)); } catch (error) { return String(error); } };
    SessionAgent.Root(frame, { id: 'session', label: 'SPLICE session', captionMatches:JSON.stringify(this.captionMatches), timeline: JSON.stringify(this.studio.session.snapshot()), diff: this.studio.session.history.lastAgentBatch, jobs: JSON.stringify(this.jobs), approval: !!this.studio.pending, actions }, () => {});
  }
  server() { return spliceAgentServer(action => this.allow(action)); }
  connect(app: AgentApp) { return createAgent(app, { allow: action => this.allow(action) }); }
}
interface SessionAgentProps extends RootProps { captionMatches:string; timeline: string; diff: string[]; jobs: string; approval: boolean; actions: Record<string, (args: readonly string[]) => string> }
const SessionAgent = definePrimitive({ name: 'splice-session', state: (_context: PrimitiveContext<SessionAgentProps>) => ({}), api: () => ({}), agent: root => {
  return { state: { captionMatches:root.props.captionMatches, timeline: root.props.timeline, lastAgentBatch: root.props.diff, jobs: root.props.jobs, approvalPending: root.props.approval }, items: [], actions: root.props.actions };
}, slots: (_slot, Root) => ({ Root }) });
