import { spawn } from 'node:child_process';
export interface ProcessResult { stdout: Buffer; stderr: string }
export function execute(file: string, args: string[], onLine?: (line: string) => void): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const cleanup = () => { child.kill(); }; process.once('exit', cleanup);
    const chunks: Buffer[] = []; let stderr = '', pending = '';
    child.stdout!.on('data', (data: Buffer) => { chunks.push(data); if (onLine) { pending += data.toString(); const lines = pending.split('\n'); pending = lines.pop() || ''; for (const line of lines) onLine(line.trim()); } });
    child.stderr!.on('data', (data: Buffer) => { stderr = (stderr + data.toString()).slice(-1000000); });
    child.on('error', reject);
    child.on('close', (code: number | null) => { process.off('exit', cleanup); if (code === 0) resolve({ stdout: Buffer.concat(chunks), stderr }); else reject(new Error(`${file} exited ${code}: ${stderr.slice(-6000)}`)); });
  });
}
