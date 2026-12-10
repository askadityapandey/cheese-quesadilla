import { FfmpegRenderEngine } from './engine.ts';
import { KinoRenderEngine } from './kino-engine.ts';
import type { RenderEngine } from './engine.ts';
export function createRenderEngine(projectPath: string, cacheDir?: string): RenderEngine { return process.env.SPLICE_RENDER_ENGINE === 'ffmpeg' ? new FfmpegRenderEngine(projectPath, cacheDir) : new KinoRenderEngine(projectPath, cacheDir); }
