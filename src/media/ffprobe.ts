import { execute } from './process.ts';
import type { Asset } from '../schema.ts';
interface ProbeStream { codec_type: string; codec_name: string; width?: number; height?: number; avg_frame_rate?: string; duration?: string; tags?: {rotate?:string}; side_data_list?: {rotation?:number}[] }
interface ProbeOutput { format: { duration?: string }; streams: ProbeStream[] }
export interface MediaInfo { kind: Asset['kind']; durationMs: number; width: number; height: number; fps: number; hasAudio: boolean; codecs: string[]; audioStreams: number }
export async function probe(path: string): Promise<MediaInfo> {
  const result = await execute('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', path]);
  const data = JSON.parse(result.stdout.toString()) as ProbeOutput;
  const video = data.streams.find(s => s.codec_type === 'video'), audio = data.streams.filter(s => s.codec_type === 'audio');
  if (!video && !audio.length) throw new Error('No supported video or audio stream');
  const parts = (video?.avg_frame_rate || '0/1').split('/').map(Number), fps = parts[1] ? parts[0] / parts[1] : 0;
  const image = !!video && ['png', 'mjpeg', 'webp', 'bmp', 'tiff'].includes(video.codec_name) && !data.format.duration;
  const durationMs = image ? 5000 : Math.round(Number(data.format.duration || video?.duration || audio[0]?.duration || 0) * 1000);
  if (!Number.isFinite(durationMs) || durationMs <= 0) throw new Error('Media has no finite duration');
  const rotation=video?.side_data_list?.find(d=>d.rotation!==undefined)?.rotation ?? Number(video?.tags?.rotate||0), rotated=Math.abs(Math.round(rotation))%180===90;
  return { kind: image ? 'image' : video ? 'video' : 'audio', durationMs, width: (rotated?video?.height:video?.width) || 0, height: (rotated?video?.width:video?.height) || 0, fps, hasAudio: audio.length > 0, codecs: data.streams.map(s => s.codec_name), audioStreams: audio.length };
}
