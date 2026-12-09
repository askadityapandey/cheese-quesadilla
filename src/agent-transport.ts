import { createServer, createConnection } from 'node:net';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { createAgent, agentTools, agentServer } from 'tui/agent';
import type { AgentAction, AgentStep, AgentApp } from 'tui/agent';
import type { AppAgent } from 'tui';
interface Request { token: string; tool: string; input: { steps?: AgentStep[] } }
interface Message { id?: number | string; method?: string; params?: { protocolVersion?: string; name?: string; arguments?: { steps?: AgentStep[] } } }
interface Discovery { port: number; token: string }
const directory = () => { const path = join(tmpdir(), 'splice-mcp'); mkdirSync(path, { recursive: true, mode: 0o700 }); return path; };
async function ask(tool: string, input: { steps?: AgentStep[] }): Promise<string> {
  const files = readdirSync(directory()).filter(f => f.endsWith('.json')).map(f => join(directory(), f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  for (const file of files) {
    try {
      const info = JSON.parse(readFileSync(file, 'utf8')) as Discovery;
      if (!Number.isInteger(info.port) || info.port < 1 || info.port > 65535 || typeof info.token !== 'string') continue;
      const answer = await new Promise<string>(done => {
        const socket = createConnection({ host: '127.0.0.1', port: info.port }); let buffer = '', settled = false;
        const finish = (value: string) => { if (settled) return; settled = true; clearTimeout(timer); socket.destroy(); done(value); };
        const timer = setTimeout(() => finish(''), 3000);
        socket.on('error', () => finish('')); socket.on('data', (chunk: Buffer) => { buffer += chunk.toString('utf8'); const index = buffer.indexOf('\n'); if (index >= 0) finish(buffer.slice(0, index)); });
        socket.on('connect', () => socket.write(JSON.stringify({ token: info.token, tool, input }) + '\n'));
      });
      if (answer) return answer;
    } catch {}
  }
  return '';
}
function serve(): void {
  const send = (id: number | string | null, result: object) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
  const fail = (id: number | string | null, code: number, message: string) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n');
  const handle = async (line: string) => {
    let message: Message; try { message = JSON.parse(line) as Message; } catch { fail(null, -32700, 'Invalid JSON'); return; }
    if (message.id === undefined || message.id === null) return; const id = message.id;
    if (message.method === 'initialize') send(id, { protocolVersion: message.params?.protocolVersion || '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'splice', version: '0.1.0' } });
    else if (message.method === 'ping') send(id, {});
    else if (message.method === 'tools/list') send(id, { tools: agentTools });
    else if (message.method === 'tools/call') { const tool = message.params?.name || ''; if (tool !== 'snapshot' && tool !== 'act') { fail(id, -32602, 'Unknown tool'); return; } const answer = await ask(tool, message.params?.arguments || {}); send(id, { content: [{ type: 'text', text: answer || 'SPLICE is not running with --agent.' }], isError: !answer }); }
    else fail(id, -32601, 'Unknown method');
  };
  let buffer = ''; process.stdin.on('data', (chunk: Uint8Array) => { buffer += Buffer.from(chunk).toString('utf8'); const lines = buffer.split('\n'); buffer = lines.pop() || ''; for (const line of lines) if (line.trim()) handle(line).catch((e: Error) => fail(null, -32603, e.message)); });
}
export function spliceAgentServer(allow: (action: AgentAction) => boolean): AppAgent & { close: () => void } {
  if (process.platform !== 'win32') return { ...agentServer({ name: 'splice', allow }), close: () => {} };
  let cleanup = () => {};
  return {
    close: () => cleanup(),
    serve: () => { if (process.argv[2] !== 'mcp') return false; serve(); return true; },
    listen: (app: AgentApp) => {
      const agent = createAgent(app, { allow }), token = randomBytes(32).toString('hex'), marker = join(directory(), `${process.pid}.json`);
      const server = createServer(socket => {
        let buffer = ''; socket.on('data', (chunk: Buffer) => {
          buffer += chunk.toString('utf8'); if (buffer.length > 1000000) { socket.destroy(); return; } const index = buffer.indexOf('\n'); if (index < 0) return;
          try { const request = JSON.parse(buffer.slice(0, index)) as Request; buffer = buffer.slice(index + 1); if (request.token !== token) { socket.end('{"error":"Unauthorized"}\n'); return; } if (request.tool !== 'snapshot' && request.tool !== 'act') throw new Error('Unknown tool'); const result = request.tool === 'snapshot' ? agent.snapshot() : agent.act({ steps: request.input.steps || [] }); socket.end(JSON.stringify(result) + '\n'); } catch (error) { socket.end(JSON.stringify({ error: String(error) }) + '\n'); }
        }); socket.on('error', () => {});
      });
      server.on('error', (error: Error) => { process.stderr.write(`SPLICE MCP: ${error.message}\n`); });
      server.listen(0, '127.0.0.1', () => { const address = server.address(); if (address && typeof address === 'object') writeFileSync(marker, JSON.stringify({ port: address.port, token }), { mode: 0o600 }); });
      cleanup = () => { server.close(); try { unlinkSync(marker); } catch {} }; process.on('exit', cleanup);
    },
  };
}
