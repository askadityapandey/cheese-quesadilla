import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KinoTimeline } from './kino-timeline.ts';
import { terminateTree } from './tasks.ts';
import { mediaEnvironment } from './binaries.ts';
export interface KinoResult { width?: number; height?: number; rgbaBase64?: string; outputPath?: string; renderMs?: number; name?: string; version?: string; backend?: string; selectedEncoder?: string; chunksCached?: number; chunksRendered?: number }
interface Reply { id?: number; result?: KinoResult; error?: { message: string; data?: { message?: string } }; method?: string; params?: { requestId?: number; progress?: { fraction?: number; stage?: string } } }
interface Params { timeline?: KinoTimeline; atMs?: number; scale?: number; hud?: boolean; format?: string; outputPath?: string; fromMs?: number; toMs?: number; count?: number; cols?: number; baseDir?: string; cacheDir?: string; crf?:number }
interface Pending { resolve: (value: KinoResult) => void; reject: (error: Error) => void; progress?: (fraction: number) => void }
const clients = new Set<KinoRpc>();
export function kinoBinary(): string {
  if (process.env.SPLICE_KINO) return resolve(process.env.SPLICE_KINO);
  const name = process.platform === 'win32' ? 'kino.exe' : 'kino';
  const sibling = join(dirname(process.execPath), name);
  if (existsSync(sibling)) return sibling;
  const local = resolve(dirname(fileURLToPath(import.meta.url)), '../../dist', name);
  if (existsSync(local)) return local;
  throw new Error('Kino executable missing. Run npm run build:kino, or place kino.exe beside splice-engine.exe.');
}
export class KinoRpc {
  child: ChildProcess | null = null; pending = new Map<number, Pending>(); nextId = 0; bytes = Buffer.alloc(0); stderr = ''; encoder: string;
  constructor(encoder = 'auto') { this.encoder = encoder; clients.add(this); }
  start(): void {
    if (this.child) return;
    const child = spawn(kinoBinary(), ['--encoder', this.encoder, 'serve'], { windowsHide: true, detached:process.platform!=='win32',env:mediaEnvironment(), stdio: ['pipe', 'pipe', 'pipe'] }); this.child = child; this.bytes = Buffer.alloc(0); this.stderr = '';
    child.stdout!.on('data', (data: Buffer) => {
      this.bytes = Buffer.concat([this.bytes, data]); let end = this.bytes.indexOf(10);
      while (end >= 0) {
        const line = this.bytes.subarray(0, end).toString('utf8'); this.bytes = this.bytes.subarray(end + 1); end = this.bytes.indexOf(10);
        if (!line.trim()) continue;
        try {
          const reply = JSON.parse(line) as Reply;
          if (reply.method === 'render.progress') { const id = reply.params?.requestId, fraction = reply.params?.progress?.fraction; if (id !== undefined && fraction !== undefined) this.pending.get(id)?.progress?.(fraction); continue; }
          if (reply.id === undefined) continue; const p = this.pending.get(reply.id); if (!p) continue; this.pending.delete(reply.id);
          if (reply.error) p.reject(new Error(`Kino: ${reply.error.message}${reply.error.data?.message ? ': ' + reply.error.data.message : ''}`));
          else if (reply.result) p.resolve(reply.result); else p.reject(new Error('Kino returned no result'));
        } catch (error) { this.fail(new Error(`Invalid Kino response: ${String(error)}`)); child.kill(); }
      }
    });
    child.stderr!.on('data', (data: Buffer) => { this.stderr = (this.stderr + data.toString('utf8')).slice(-6000); });
    child.stdin!.on('error', (error: Error) => this.fail(error));
    child.on('error', (error: Error) => { this.fail(error); if (this.child === child) this.child = null; });
    child.on('close', (code: number | null) => { if (this.child === child) { this.child = null; this.fail(new Error(`Kino exited ${code}: ${this.stderr}`)); } });
  }
  fail(error: Error): void { for (const p of this.pending.values()) p.reject(error); this.pending.clear(); }
  async cancel():Promise<void>{const child=this.child;if(!child)return;this.child=null;this.fail(new Error('Cancelled'));await terminateTree(child);}
  call(method: string, params: Params, progress?: (fraction: number) => void): Promise<KinoResult> {
    this.start(); const id = ++this.nextId;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject, progress }); this.child!.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  }
  async close(): Promise<void> {
    const child = this.child; if (!child) return; this.child = null; this.fail(new Error('Kino session closed'));
    await new Promise<void>(done => { const timer = setTimeout(() => { terminateTree(child).finally(done); }, 2000); child.once('close', () => { clearTimeout(timer); done(); }); child.stdin!.end(); });
  }
}
export async function disposeKinoEngines(): Promise<void> { await Promise.all([...clients].map(c => c.close())); }
process.once('exit', () => { for (const c of clients) c.child?.kill(); });
