import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
export interface RecentProject { path: string; name: string; updatedAt: string }
export function settingsDir(): string { return process.env.CQ_SETTINGS_DIR || join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'cheese-quesadilla'); }
export function recentProjects(): RecentProject[] { try { const data=JSON.parse(readFileSync(join(settingsDir(),'recent.json'),'utf8')) as RecentProject[]; return Array.isArray(data)?data.filter(v=>typeof v.path==='string'&&typeof v.name==='string'&&existsSync(v.path)).slice(0,12):[]; } catch { return []; } }
export function rememberProject(path: string, name: string): void {
  mkdirSync(settingsDir(),{recursive:true});const file=join(settingsDir(),'recent.json'), full=resolve(path);
  const items=[{path:full,name,updatedAt:new Date().toISOString()},...recentProjects().filter(p=>p.path.toLowerCase()!==full.toLowerCase())].slice(0,12);
  writeFileSync(file+'.tmp',JSON.stringify(items));renameSync(file+'.tmp',file);
}
