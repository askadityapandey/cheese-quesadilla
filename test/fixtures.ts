import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute } from '../src/media/process.ts';
import { createProject, createClip } from '../src/schema.ts';
import type { Project } from '../src/schema.ts';
export async function fixture(): Promise<{ dir: string; path: string; project: Project; cleanup: () => void }> {
  const dir = mkdtempSync(join(tmpdir(), 'splice-test-')), path = join(dir, 'synthetic.mp4');
  await execute('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=4', '-f', 'lavfi', '-i', "aevalsrc=if(between(t\\,1\\,2)\\,0\\,0.4*sin(2*PI*440*t)):s=48000:d=4", '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-y', path]);
  const project = createProject('synthetic'); project.settings.width = 320; project.settings.height = 180; project.settings.fps = 24;
  project.assets.push({ id: 'a', path, kind: 'video', durationMs: 4000, width: 320, height: 180, fps: 24, hasAudio: true });
  project.clips.push(createClip('clip_1', project.assets[0]));
  project.captions.push({ id: 'cap_1', startMs: 0, endMs: 3500, text: 'SPLICE caption', style: 'bold-box', position: 'bottom' });
  return { dir, path, project, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
