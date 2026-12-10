import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve, join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
test('real MCP stdio bridge connects to live tui/agent session and edits it', { timeout: 60000 }, async t => {
  // Discovery chooses the latest running session. Give this fixture its own
  // OS-temp namespace so it cannot edit another parallel test or the user's UI.
  const isolated = mkdtempSync(join(tmpdir(), 'cq-mcp-test-')), env = { ...process.env, TEMP: isolated, TMP: isolated, TMPDIR: isolated };
  const host = spawn(process.execPath, [resolve('tools/agent-host.ts')], { windowsHide: true, stdio: 'pipe', env }); let errors = ''; host.stderr.on('data', b => { errors += b.toString(); });
  let bridge: ReturnType<typeof spawn> | null = null;
  t.after(() => { bridge?.kill(); host.kill(); });
  try {
    await new Promise<void>((done, fail) => { host.stdout.on('data', b => { if (b.toString().includes('READY')) done(); }); host.on('error', fail); host.on('exit', code => fail(new Error(`Host exited ${code}: ${errors}`))); });
    bridge = spawn(process.env.SPLICE_BIN || process.execPath, [...(process.env.SPLICE_BIN ? [] : [resolve('src/index.ts')]), 'mcp'], { windowsHide: true, stdio: 'pipe', env });
    const replies = new Map<number, (value: any) => void>(); let buffer = '';
    bridge.stdout!.on('data', b => { buffer += b.toString(); const lines = buffer.split('\n'); buffer = lines.pop() || ''; for (const line of lines) { if (!line.trim()) continue; const r = JSON.parse(line); replies.get(r.id)?.(r); } });
    let bridgeErrors = ''; bridge.stderr!.on('data', b => { bridgeErrors += b.toString(); });
    const call = (id: number, method: string, params: object) => new Promise<any>((done, fail) => { const timer = setTimeout(() => fail(new Error(`MCP request ${method} timed out: ${bridgeErrors}`)), 15000); replies.set(id, value => { clearTimeout(timer); done(value); }); bridge!.once('exit', code => { clearTimeout(timer); fail(new Error(`MCP exited ${code}: ${bridgeErrors}`)); }); bridge!.stdin!.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    const init = await call(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } }); assert.ok(init.result);
    const snapshot = await call(2, 'tools/call', { name: 'snapshot', arguments: {} }); assert.equal(snapshot.result.isError, false, JSON.stringify(snapshot) + errors); assert.match(snapshot.result.content[0].text, /Transport fixture/); const state = JSON.parse(snapshot.result.content[0].text); assert.ok(state.components.some((c: any) => c.ref === 'session'));
    const action = await call(3, 'tools/call', { name: 'act', arguments: { steps: [{ ref: 'session', action: 'split_at', args: ['{"timeMs":2000}'] }] } }); assert.equal(JSON.parse(action.result.content[0].text).ok, true);
    const denied = await call(4, 'tools/call', { name: 'act', arguments: { steps: [{ ref: 'session', action: 'export_video', args: ['{"outputPath":"never-created.mp4"}'] }] } }); assert.equal(JSON.parse(denied.result.content[0].text).ok, false);
  } finally { bridge?.kill(); host.stdin.write('stop'); host.kill(); rmSync(isolated, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
