// test/scripts/mcp_client.test.ts — Streamable HTTP MCP client handshake/SSE/session tests.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createMcpClient, resolveMcpEndpoint } from '../../scripts/lib/mcp_client.mjs';

function readBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => (raw += c.toString()));
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sse(res: ServerResponse, messages: unknown[]): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  for (const m of messages) res.write(`event: message\ndata: ${JSON.stringify(m)}\n\n`);
  res.end();
}

describe('mcp_client', () => {
  let server: Server;
  let baseUrl: string;
  let sessions: Set<string>;
  let initCount: number;
  let expireCount: number;
  let lastAuthHeader: string | undefined;

  beforeAll(async () => {
    sessions = new Set();
    initCount = 0;
    expireCount = 0;
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/mcp') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
        return;
      }
      if (req.method === 'DELETE') {
        const sid = req.headers['mcp-session-id'];
        if (typeof sid === 'string') sessions.delete(sid);
        res.writeHead(200);
        res.end();
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405);
        res.end();
        return;
      }
      const body = await readBody(req);
      lastAuthHeader = req.headers.authorization;
      if (body.method === 'initialize') {
        initCount += 1;
        const sid = `sess-${initCount}`;
        sessions.add(sid);
        res.setHeader('mcp-session-id', sid);
        sse(res, [
          {
            jsonrpc: '2.0',
            id: body.id,
            result: {
              protocolVersion: '2025-03-26',
              capabilities: { tools: {} },
              serverInfo: { name: 'fake', version: '0' },
            },
          },
        ]);
        return;
      }
      if (body.method === 'notifications/initialized') {
        res.writeHead(202);
        res.end();
        return;
      }
      const sid = req.headers['mcp-session-id'];
      if (typeof sid !== 'string' || !sessions.has(sid)) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'MCP session not found or expired' }));
        return;
      }
      if (body.method === 'tools/list') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { tools: [{ name: 'echo', description: 'echo', inputSchema: { type: 'object' } }] },
          }),
        );
        return;
      }
      if (body.method === 'tools/call') {
        const name = body.params?.name;
        const args = body.params?.arguments ?? {};
        if (name === 'auth') {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: 'unauthorized' }));
          return;
        }
        if (name === 'expire') {
          expireCount += 1;
          if (expireCount === 1) {
            sessions.delete(sid);
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'MCP session not found or expired' }));
            return;
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: { content: [{ type: 'text', text: JSON.stringify({ recovered: true }) }] },
            }),
          );
          return;
        }
        if (name === 'sse') {
          sse(res, [
            {
              jsonrpc: '2.0',
              method: 'notifications/progress',
              params: { progress: 1, total: 2, message: 'halfway' },
            },
            {
              jsonrpc: '2.0',
              id: body.id,
              result: { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] },
            },
          ]);
          return;
        }
        if (name === 'fail') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: { isError: true, content: [{ type: 'text', text: 'boom from tool' }] },
            }),
          );
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { content: [{ type: 'text', text: JSON.stringify({ echo: args }) }] },
          }),
        );
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('no address');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    lastAuthHeader = undefined;
  });

  it('resolves local, VPS-prefixed, and full endpoints', () => {
    expect(resolveMcpEndpoint('http://127.0.0.1:8090')).toBe('http://127.0.0.1:8090/mcp');
    expect(resolveMcpEndpoint('http://127.0.0.1:8090/')).toBe('http://127.0.0.1:8090/mcp');
    expect(resolveMcpEndpoint('http://104.105.201.108/mcp')).toBe('http://104.105.201.108/mcp/mcp');
    expect(resolveMcpEndpoint('http://104.105.201.108/mcp/')).toBe('http://104.105.201.108/mcp/mcp');
    expect(resolveMcpEndpoint('http://104.105.201.108/mcp/mcp')).toBe('http://104.105.201.108/mcp/mcp');
  });

  it('initializes a session with bearer auth, lists tools, and parses JSON tool output', async () => {
    const client = createMcpClient({ url: baseUrl, token: 'tok-123' });
    try {
      const init = await client.initialize();
      expect(init.serverInfo.name).toBe('fake');
      expect(client.sessionId).toMatch(/^sess-/);
      expect(lastAuthHeader).toBe('Bearer tok-123');

      const tools = await client.listTools();
      expect(tools.map((t: any) => t.name)).toContain('echo');

      const out = await client.callTool('echo', { hello: 'world' });
      expect(out).toEqual({ echo: { hello: 'world' } });
    } finally {
      await client.close();
    }
  });

  it('parses SSE tool responses and forwards progress notifications', async () => {
    const seen: unknown[] = [];
    const client = createMcpClient({ url: baseUrl, onNotification: (n) => seen.push(n) });
    try {
      const out = await client.callTool('sse', {});
      expect(out).toEqual({ ok: true });
      expect(seen).toHaveLength(1);
      expect((seen[0] as any).method).toBe('notifications/progress');
      expect((seen[0] as any).params.message).toBe('halfway');
    } finally {
      await client.close();
    }
  });

  it('re-initializes once and retries when the session expires (404)', async () => {
    const client = createMcpClient({ url: baseUrl });
    try {
      await client.initialize();
      const beforeInit = initCount;
      const out = await client.callTool('expire', {});
      expect(out).toEqual({ recovered: true });
      expect(initCount).toBe(beforeInit + 1);
    } finally {
      await client.close();
    }
  });

  it('throws a clear auth error on 401', async () => {
    const client = createMcpClient({ url: baseUrl });
    try {
      await expect(client.callTool('auth', {})).rejects.toMatchObject({ status: 401 });
      await expect(client.callTool('auth', {})).rejects.toThrow(/Unauthorized/);
    } finally {
      await client.close();
    }
  });

  it('surfaces tool isError payloads with isToolError', async () => {
    const client = createMcpClient({ url: baseUrl });
    try {
      await expect(client.callTool('fail', {})).rejects.toMatchObject({
        isToolError: true,
        toolName: 'fail',
      });
      await expect(client.callTool('fail', {})).rejects.toThrow(/boom from tool/);
    } finally {
      await client.close();
    }
  });
});
