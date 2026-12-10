import { tmpdir } from 'node:os';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fixture } from './fixtures.ts';

process.env.CQ_SETTINGS_DIR = join(tmpdir(), `cq-settings-test-${process.pid}`);

test('desktop process restores a crash draft, relinks missing video, emits thumbnails and saves recovery', { timeout: 90000 }, async () => {
  const f = await fixture(), path = join(f.dir, 'recovery.splice.json'); f.project.assets[0].path = 'missing.mp4'; writeFileSync(path, JSON.stringify(f.project));
  const connect = () => {
    const binary = process.env.SPLICE_BIN, child = binary ? spawn(resolve(binary), ['--desktop-backend', path], { windowsHide: true }) : spawn(process.execPath, [resolve('src/index.ts'), '--desktop-backend', path], { windowsHide: true });
    let buffer = '', stderr = '', id = 0; const messages: any[] = [], exited = new Promise<number|null>(r => child.once('exit', r));
    child.stdout.on('data', chunk => { buffer += chunk; const lines = buffer.split('\n'); buffer = lines.pop()!; for (const line of lines) if (line.trim()) messages.push(JSON.parse(line)); }); child.stderr.on('data', c => stderr += c);
    const wait = async (predicate: () => boolean) => { const begin = Date.now(); while (!predicate()) { if (child.exitCode !== null || Date.now()-begin > 35000) throw new Error(`Desktop recovery timeout/exit: ${stderr}`); await new Promise(r => setTimeout(r, 20)); } };
    const request = async (value: object) => { const requestId = ++id; child.stdin.write(JSON.stringify({ ...value, id: requestId })+'\n'); await wait(() => messages.some(m => m.id === requestId)); const response=messages.find(m => m.id===requestId); assert.equal(response.ok,true,response.error); };
    return { child, messages, exited, wait, request };
  };
  let connection = connect();
  try {
    await connection.wait(() => connection.messages.some(m => m.type === 'state'));
    await connection.request({ action: 'edit', command: { type: 'ADD_CAPTION', caption: { id: 'recover_me', startMs: 0, endMs: 2000, text: 'Recovered edit', style: 'minimal', position: 'top' } } });
    connection.child.stdin.write(JSON.stringify({ id: 99, action: 'close' })+'\n'); assert.equal(await connection.exited,0);
    assert.equal(JSON.parse(readFileSync(path,'utf8')).captions.length,1);
    connection = connect(); await connection.wait(() => connection.messages.some(m => m.recovery));
    await connection.request({ action: 'recover' }); assert.equal(connection.messages.findLast(m => m.type==='state').timeline.captions.length,2);
    await connection.request({ action: 'relink', assetId: 'a', path: f.path });
    await connection.wait(() => connection.messages.filter(m => m.type==='thumbnail').length >= 3);
    const thumbnails=connection.messages.filter(m => m.type==='thumbnail'); assert.equal(thumbnails[0].width,128); assert.equal(Buffer.from(thumbnails[0].rgba,'base64').length,128*72*4);
    assert.equal(connection.messages.findLast(m => m.type==='state').missingAssets.length,0);
    await connection.request({ action:'save' }); const saved=JSON.parse(readFileSync(path,'utf8')); assert.equal(saved.captions.length,2); assert.equal(saved.clips[0].sourceOutMs,4000); assert.equal(saved.assets[0].path,'synthetic.mp4');
    connection.child.stdin.write(JSON.stringify({ id:100, action:'close', discard:true })+'\n'); assert.equal(await connection.exited,0);
  } finally { connection.child.kill(); f.cleanup(); }
});
