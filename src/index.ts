import type {CaptionFormat} from './captions.ts';
import {captionAppearance} from './captions.ts';
import {saveCaptionPreset,captionPresets} from './presets.ts';
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import type { Command } from './state.ts';
import { validateProject, createProject } from './schema.ts';
import { Session } from './session.ts';
import { createRenderEngine } from './media/factory.ts';
import { disposeKinoEngines } from './media/kino-rpc.ts';
import { runStudio } from './ui/app.ts';
import { AgentController } from './agent.ts';
import { spliceAgentServer } from './agent-transport.ts';
import { runDesktopBackend } from './desktop.ts';
const help = `SPLICE / Cheese Quesadilla — local-first video editor
Usage: splice <command> <project.splice.json> [options]
  new <project> --name <name> [--aspect auto|16:9|9:16] [--fps 30]
  inspect, import <media|srt> [--track V1|V2|A1|T1], split --at <ms>
  add-clip --asset <id> --track <id> [--at <ms>]
  delete|ripple-delete --clip <id>, move --clip <id> --at <ms>
  duplicate --clips <ids>, detach-audio --clip <id> [--track A1]
  trim --clip <id> [--in <source-ms>] [--out <source-ms>]
  effects --clip <id> --props '<JSON>', edit --command '<core-command-JSON>'
  paste-attributes --from <clip> --clips <ids> [--groups transform,animation,colour,audio]
  marker add|delete|list <project> [--at <ms>] [--label <name>] [--id <id>]
  caption add|update|delete <project> --start <ms> --end <ms> --text <text> [--id <id>]
  caption auto <project> --clip <id> [--language en|auto]
  caption find <project> [--query <words>]
  caption export <project> -o <file> [--format srt|vtt|txt] [--overwrite]
  caption style <project> --props '<appearance-JSON>' [--ids <caption-ids>]
  caption preset-save <project> --id <caption> --name <name>; caption presets <project>
  animation --clip <id>|--caption <id> [--enter rise] [--exit fade] [--in-ms 320] [--out-ms 220]
  speed-ramp --clip <id> --points '[{"at":0,"speed":1},{"at":1,"speed":2}]'
  audio-devices; record --device <name> --seconds <n> [--at <ms>] [--track A1] [-o <new.wav>]
  jumpcut [--dry-run] [--noise-db -32] [--min-ms 350], undo, redo
  export -o <out.mp4> [--aspect 16:9|9:16] [--resolution 720|1080|2160]
    [--format mp4|mov|mkv|webm] [--codec h264|hevc|vp9] [--video-mbps 12]
    [--no-audio] [--audio-kbps 192] [--sample-rate 48000]
    [--fps 30] [--quality small|standard|high] [--encoder auto|software] [--overwrite]
  frame --at <ms> -o <out.png>, contact-sheet --from <ms> --to <ms> --cols 4 -o <sheet.png>
Options: --json, --origin agent|human (CLI edits default to agent), --cache-dir <path>.
Studio: splice <project|media> [--agent]. MCP bridge: splice mcp`;
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (!args.length || args.includes('--help')) { console.log(help); return; }
  if (args[0] === 'mcp') { spliceAgentServer(() => false).serve(); return; }
  if (args[0] === '--desktop-backend') { runDesktopBackend(args[1] || 'project.splice.json'); return; }
  const option = (name: string, fallback = ''): string => { const i = args.indexOf(name); if (i < 0) return fallback; if (i + 1 >= args.length) throw new Error(`Missing value for ${name}`); return args[i + 1]; };
  const number = (name: string, fallback = 0): number => { const n = Number(option(name, String(fallback))); if (!Number.isFinite(n)) throw new Error(`Invalid ${name}`); return n; };
  const required = (name: string): string => { const v = option(name); if (!v) throw new Error(`Required ${name}`); return v; };
  if(args[0]==='new'){
    if(!args[1])throw new Error('Missing project path');const p=createProject(option('--name','Untitled')),aspect=option('--aspect','auto');
    if(!['auto','16:9','9:16'].includes(aspect))throw new Error('Invalid aspect');p.settings.autoAspect=aspect==='auto';if(aspect==='9:16'){p.settings.aspect='9:16';p.settings.width=1080;p.settings.height=1920;}p.settings.fps=number('--fps',30);validateProject(p);const path=resolve(args[1]);mkdirSync(dirname(path),{recursive:true});writeFileSync(path,JSON.stringify(p,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({ok:true,path,project:p}));return;
  }
  if (args[0] === '--new') { if (!args[1]) throw new Error('Missing path'); writeFileSync(args[1], JSON.stringify(createProject(), null, 2) + '\n', { flag: 'wx' }); return; }
  if (args.includes('--export')) { const path = args[0], s = new Session(path, createRenderEngine(path, option('--cache-dir') || undefined)); if (!existsSync(path)) throw new Error('Project does not exist'); const outputPath = await s.engine.exportTimeline(s.project, resolve(required('--export')), { overwrite: args.includes('--overwrite') }); console.log(JSON.stringify({ ok: true, outputPath })); return; }
  if (!['animation','speed-ramp','audio-devices','record','marker','paste-attributes','edit', 'duplicate', 'detach-audio', 'inspect', '--check', 'import', 'split', 'add-clip', 'ripple-delete', 'delete', 'move', 'trim', 'effects', 'jumpcut', 'caption', 'undo', 'redo', 'export', 'frame', 'contact-sheet'].includes(args[0])) {
    const path = args[0].endsWith('.json') ? args[0] : resolve('project.splice.json'); const studioSession = new Session(path, createRenderEngine(path, option('--cache-dir') || undefined)); if (!args[0].endsWith('.json')) await studioSession.import(args[0]); await runStudio(studioSession, args.includes('--agent') ? studio => new AgentController(studio).server() : undefined); process.exit(process.exitCode || 0);
  }
  let command = args[0], projectPath = ['caption','marker'].includes(command) ? args[2] : args[1];
  if (command === '--check') command = 'inspect';
  if (!projectPath) throw new Error('Missing project path');
  if (command !== 'import' && !existsSync(projectPath)) throw new Error('Project does not exist');
  const session = new Session(projectPath, createRenderEngine(projectPath, option('--cache-dir') || undefined));
  const origin = option('--origin', 'agent'); if (origin !== 'agent' && origin !== 'human') throw new Error('Invalid origin'); session.defaultOrigin = origin;
  let mutate = false, result: object = {};
  if(command==='audio-devices')result={devices:await session.engine.audioDevices()};
  else if(command==='record'){const at=number('--at'),track=option('--track','A1'),seconds=number('--seconds');session.recordingTarget(at,track,option('-o')||undefined);if(seconds<=0||seconds>3600)throw new Error('Use --seconds between 1 and 3600');const raw=await session.engine.recordAudio(required('--device'),seconds);result={outputPath:await session.addRecording(raw,at,track,option('-o')||undefined)};mutate=true;}
  else if(command==='animation'){const animation={enter:option('--enter','rise'),exit:option('--exit','fade'),inMs:number('--in-ms',320),outMs:number('--out-ms',220)};if(args.includes('--caption'))session.edit({type:'UPDATE_CAPTION',id:required('--caption'),props:{animation}} as Command);else session.edit({type:'UPDATE_CLIP_PROPS',clipId:required('--clip'),props:{animation}} as Command);mutate=true;}
  else if(command==='speed-ramp'){session.edit({type:'SET_SPEED_RAMP',clipId:required('--clip'),points:JSON.parse(required('--points'))});mutate=true;}
  else if(command==='marker'){
    const action=args[1];if(action==='list')result={markers:session.project.markers||[]};else if(action==='delete'){session.edit({type:'DELETE_MARKER',id:required('--id')});mutate=true;}else if(action==='add'){let next=1;while((session.project.markers||[]).some(m=>m.id===`marker_${next}`))next++;session.edit({type:'UPSERT_MARKER',marker:{id:option('--id',`marker_${next}`),timeMs:number('--at'),label:option('--label','Marker')}});mutate=true;}else throw new Error('Unknown marker action');
  }
  else if(command==='paste-attributes'){const source=session.project.clips.find(c=>c.id===required('--from'));if(!source)throw new Error('Unknown attribute source');session.edit({type:'PASTE_ATTRIBUTES',source,clipIds:required('--clips').split(','),groups:option('--groups','transform,animation,colour,audio').split(',')});mutate=true;}
  else if(command==='edit'){session.edit({...JSON.parse(required('--command')) as Command,origin});mutate=true;}
  else if(command==='duplicate'){session.edit({type:'DUPLICATE_CLIPS',clipIds:required('--clips').split(','),timeMs:args.includes('--at')?number('--at'):undefined});mutate=true;}
  else if(command==='detach-audio'){session.edit({type:'DETACH_AUDIO',clipId:required('--clip'),trackId:option('--track','A1')});mutate=true;}
  else if (command === 'inspect') result = session.snapshot();
  else if (command === 'import') { if (!args[2]) throw new Error('Missing media path'); await session.import(args[2], option('--track') || undefined); mutate = true; }
  else if (command === 'split') { session.edit({ type: 'SPLIT_AT_PLAYHEAD', timeMs: number('--at'), trackId: option('--track') || undefined }); mutate = true; }
  else if (command === 'add-clip') { session.edit({ type: 'ADD_CLIP', assetId: required('--asset'), trackId: option('--track', 'V1'), timelineStartMs: number('--at'), sourceInMs: number('--in'), sourceOutMs: args.includes('--out') ? number('--out') : undefined }); mutate = true; }
  else if (command === 'ripple-delete' || command === 'delete') { session.edit({ type: command === 'delete' ? 'DELETE_CLIP' : 'RIPPLE_DELETE', clipId: required('--clip') }); mutate = true; }
  else if (command === 'move') { session.edit({ type: 'MOVE_CLIP', clipId: required('--clip'), timeMs: number('--at'), trackId: option('--track') || undefined }); mutate = true; }
  else if (command === 'trim') { if (args.includes('--in')) session.edit({ type: 'TRIM_IN', clipId: required('--clip'), sourceMs: number('--in') }); if (args.includes('--out')) session.edit({ type: 'TRIM_OUT', clipId: required('--clip'), sourceMs: number('--out') }); mutate = true; }
  else if (command === 'effects') { session.edit({ type: 'UPDATE_CLIP_PROPS', clipId: required('--clip'), props: JSON.parse(required('--props')) }); mutate = true; }
  else if (command === 'jumpcut') { const clipId = option('--clip', session.selectedClipId), spans = await session.detect(clipId, number('--noise-db', -32), number('--min-ms', 350)); result = { spans }; if (!args.includes('--dry-run')) { session.edit({ type: 'APPLY_SILENCE_CUTS', clipId, spans }); mutate = true; } }
  else if (command === 'caption') {
    const action = args[1], id = option('--id', `cap_${session.project.captions.length + 1}`);
    if(action==='find'){result={captions:session.searchCaptions(option('--query'))};}
    else if(action==='export'){result={outputPath:session.exportCaptions(required('-o'),option('--format','srt') as CaptionFormat,args.includes('--overwrite'))};}
    else if(action==='presets'){result={presets:captionPresets()};}
    else if(action==='preset-save'){const c=session.project.captions.find(c=>c.id===required('--id'));if(!c)throw new Error('Unknown caption');saveCaptionPreset(required('--name'),captionAppearance(c));result={presets:captionPresets()};}
    else if(action==='style'){session.edit({type:'STYLE_CAPTIONS',ids:args.includes('--ids')?required('--ids').split(','):undefined,props:JSON.parse(required('--props'))});mutate=true;}
    else if(action==='auto'){result={captionsAdded:await session.autoCaption(option('--clip',session.selectedClipId),option('--language','auto'))};}
    else if (action === 'delete') session.edit({ type: 'DELETE_CAPTION', id: required('--id') });
    else { const caption = { id, startMs: number('--start'), endMs: number('--end'), text: required('--text'), style: option('--style', 'bold-box') as 'bold-box', position: option('--position', 'bottom') as 'bottom',x:args.includes('--x')?number('--x'):undefined,y:args.includes('--y')?number('--y'):undefined,fontSize:args.includes('--font-size')?number('--font-size'):undefined,maxWidth:args.includes('--width')?number('--width'):undefined }; if (action === 'update') session.edit({ type: 'UPDATE_CAPTION', id: required('--id'), props: { startMs: caption.startMs, endMs: caption.endMs, text: caption.text, style: caption.style, position: caption.position,x:caption.x,y:caption.y,fontSize:caption.fontSize,maxWidth:caption.maxWidth } }); else if (action === 'add') session.edit({ type: 'ADD_CAPTION', caption }); else throw new Error('Unknown caption command'); mutate = true; } if(['auto','delete'].includes(action))mutate=true;
  } else if (command === 'undo' || command === 'redo') { session.edit({ type: command === 'undo' ? 'UNDO' : 'REDO' }); mutate = true; }
  else if (command === 'export') { const aspect = option('--aspect'); if (aspect && aspect !== '16:9' && aspect !== '9:16') throw new Error('Invalid aspect'); result = { outputPath: await session.engine.exportTimeline(session.project, resolve(required('-o')), { format:args.includes('--format')?option('--format') as 'mp4':undefined,codec:args.includes('--codec')?option('--codec') as 'h264':undefined,videoBitrateMbps:args.includes('--video-mbps')?number('--video-mbps'):undefined,audio:!args.includes('--no-audio'),audioBitrateKbps:args.includes('--audio-kbps')?number('--audio-kbps'):undefined,sampleRate:args.includes('--sample-rate')?number('--sample-rate'):undefined,aspect: aspect === '9:16' ? '9:16' : aspect === '16:9' ? '16:9' : undefined, resolution:args.includes('--resolution')?number('--resolution'):undefined,fps:args.includes('--fps')?number('--fps'):undefined,quality:option('--quality','high') as 'high',preset:option('--encoder','auto') as 'auto',overwrite: args.includes('--overwrite') }) }; }
  else if (command === 'frame') result = { outputPath: await session.engine.grabFrame(session.project, resolve(required('-o')), number('--at')) };
  else if (command === 'contact-sheet') result = { outputPath: await session.engine.extractContactSheet(session.project, resolve(required('-o')), number('--from'), number('--to'), number('--cols', 4), number('--count', 8)) };
  else throw new Error(`Unknown command: ${command}`);
  if (mutate) session.save();
  const output = { ok: true, command, ...result, ...(mutate ? { timeline: session.snapshot() } : {}) };
  console.log(JSON.stringify(output, null, args.includes('--json') ? undefined : 2));
}
main().catch((error: Error) => { if (process.argv.includes('--json')) console.log(JSON.stringify({ ok: false, error: error.message })); else console.error(error.message); process.exitCode = 1; }).finally(async () => { if (process.argv[2] !== '--desktop-backend' && process.argv[2] !== 'mcp') await disposeKinoEngines(); });

