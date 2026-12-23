// scripts/lib/mcp_client.mjs — minimal Streamable HTTP MCP client for CLIs.
//
// Speaks the current MCP Streamable HTTP transport (/mcp):
//   POST initialize (captures Mcp-Session-Id)
//   POST notifications/initialized
//   POST tools/list | tools/call (parses JSON or SSE responses)
// Re-initializes once if the server answers 404 (session expired).
//
// URL convention: `url` is the server base path. The endpoint is `${url}/mcp`,
// unless `url` already ends in `/mcp/mcp`.
//   local: http://127.0.0.1:8090            -> http://127.0.0.1:8090/mcp
//   VPS:   http://104.105.201.108/mcp       -> http://104.105.201.108/mcp/mcp

const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

export function resolveMcpEndpoint(url) {
  const raw = String(url ?? '').trim();
  if (!raw) throw new Error('MCP URL is required');
  const trimmed = raw.replace(/\/+$/, '');
  if (/\/mcp\/mcp$/.test(trimmed)) return trimmed;
  return `${trimmed}/mcp`;
}

function parseSseBlock(block) {
  const dataLines = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).replace(/^ /, ''));
    }
  }
  if (dataLines.length === 0) return null;
  const raw = dataLines.join('\n').trim();
  if (!raw || raw === '[DONE]') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function readSseMessage(res, id, onNotification) {
  const matches = (msg) => {
    if (!msg || typeof msg !== 'object') return false;
    if (id === undefined) return msg.id === undefined && !msg.method;
    return msg.id === id;
  };
  const dispatch = (msg) => {
    if (!msg) return null;
    if (matches(msg)) return msg;
    if (msg.method && typeof onNotification === 'function') {
      try {
        onNotification(msg);
      } catch {
        // notification listeners are best-effort
      }
    }
    return null;
  };

  if (!res.body) {
    const text = (await res.text()).replace(/\r\n/g, '\n');
    for (const block of text.split('\n\n')) {
      const hit = dispatch(parseSseBlock(block));
      if (hit) return hit;
    }
    return null;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');
      let idx;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const hit = dispatch(parseSseBlock(block));
        if (hit) return hit;
      }
    }
    if (buffer.trim()) {
      const hit = dispatch(parseSseBlock(buffer));
      if (hit) return hit;
    }
    return null;
  } finally {
    try {
      await reader.cancel();
    } catch {
      // already closed
    }
  }
}

function extractText(result) {
  const content = Array.isArray(result?.content) ? result.content : [];
  const first = content.find((c) => c && c.type === 'text' && typeof c.text === 'string');
  return first?.text ?? '';
}

export function createMcpClient(options = {}) {
  const baseUrl = String(options.url ?? process.env.MCP_URL ?? 'http://127.0.0.1:8090').trim();
  const endpoint = options.endpoint ?? resolveMcpEndpoint(baseUrl);
  const token = String(options.token ?? process.env.MCP_HTTP_TOKEN ?? '').trim();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const protocolVersion = options.protocolVersion ?? DEFAULT_PROTOCOL_VERSION;
  const clientInfo = options.clientInfo ?? { name: 'frontier-studio-cli', version: '1.2.0' };
  const initTimeoutMs = options.initTimeoutMs ?? 30_000;
  const requestTimeoutMs = options.requestTimeoutMs ?? 0;
  const onNotification = options.onNotification;

  let sessionId = null;
  let initialized = false;
  let nextId = 1;

  function buildHeaders({ includeSession = true } = {}) {
    const h = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    };
    if (token) h.authorization = `Bearer ${token}`;
    if (includeSession && sessionId) h['mcp-session-id'] = sessionId;
    return h;
  }

  function signalFor(ms) {
    return ms && ms > 0 ? AbortSignal.timeout(ms) : undefined;
  }

  async function post(message, { timeoutMs = requestTimeoutMs, includeSession = true } = {}) {
    const signal = signalFor(timeoutMs);
    return fetchImpl(endpoint, {
      method: 'POST',
      headers: buildHeaders({ includeSession }),
      body: JSON.stringify(message),
      ...(signal ? { signal } : {}),
    });
  }

  function authError(status) {
    const err = new Error(`Unauthorized (HTTP ${status}) — set MCP_HTTP_TOKEN or pass --token`);
    err.status = status;
    return err;
  }

  async function readRpcResponse(res, id, timeoutMs) {
    const ctype = (res.headers.get('content-type') ?? '').toLowerCase();
    if (ctype.includes('text/event-stream')) {
      return readSseMessage(res, id, onNotification);
    }
    const text = await res.text();
    if (!text.trim()) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`MCP: unreadable JSON response (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
  }

  async function initialize() {
    const id = nextId++;
    const res = await post(
      {
        jsonrpc: '2.0',
        id,
        method: 'initialize',
        params: { protocolVersion, capabilities: {}, clientInfo },
      },
      { timeoutMs: initTimeoutMs, includeSession: false },
    );
    if (res.status === 401) throw authError(401);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`MCP initialize failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
    const sid = res.headers.get('mcp-session-id');
    if (sid) sessionId = sid;
    const msg = await readRpcResponse(res, id, initTimeoutMs);
    if (!msg) throw new Error('MCP initialize: empty response');
    if (msg.error) {
      throw new Error(`MCP initialize error: ${msg.error.message ?? JSON.stringify(msg.error)}`);
    }

    const notifRes = await post(
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { timeoutMs: initTimeoutMs },
    );
    if (notifRes.status === 401) throw authError(401);
    if (!notifRes.ok && notifRes.status !== 202 && notifRes.status !== 204) {
      const text = await notifRes.text().catch(() => '');
      throw new Error(`MCP notifications/initialized failed (HTTP ${notifRes.status}): ${text.slice(0, 200)}`);
    }
    try {
      await notifRes.text();
    } catch {
      // empty body
    }
    initialized = true;
    return msg.result;
  }

  async function request(method, params = {}, opts = {}) {
    if (!initialized) await initialize();
    const id = nextId++;
    const timeoutMs = opts.timeoutMs ?? requestTimeoutMs;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const res = await post({ jsonrpc: '2.0', id, method, params }, { timeoutMs });
      if (res.status === 401) throw authError(401);
      if (res.status === 404 && attempt === 0) {
        // Session expired on the server — re-initialize once and retry.
        try {
          await res.text();
        } catch {
          // drain
        }
        sessionId = null;
        initialized = false;
        await initialize();
        continue;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let parsedErr;
        try {
          parsedErr = JSON.parse(text);
        } catch {
          parsedErr = null;
        }
        if (parsedErr?.error) {
          const err = new Error(
            `MCP ${method} error ${parsedErr.error.code ?? ''}: ${parsedErr.error.message ?? JSON.stringify(parsedErr.error)}`,
          );
          err.rpcError = parsedErr.error;
          err.status = res.status;
          throw err;
        }
        const err = new Error(`MCP ${method} failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
        err.status = res.status;
        throw err;
      }
      const msg = await readRpcResponse(res, id, timeoutMs);
      if (!msg) throw new Error(`MCP ${method}: empty response`);
      if (msg.error) {
        const err = new Error(`MCP ${method} error ${msg.error.code ?? ''}: ${msg.error.message ?? JSON.stringify(msg.error)}`);
        err.rpcError = msg.error;
        throw err;
      }
      return msg.result;
    }
    throw new Error(`MCP ${method}: session retry exhausted`);
  }

  async function notify(method, params = {}) {
    if (!initialized) await initialize();
    const res = await post({ jsonrpc: '2.0', method, params }, { timeoutMs: initTimeoutMs });
    if (res.status === 401) throw authError(401);
    try {
      await res.text();
    } catch {
      // empty body
    }
    return res.ok || res.status === 202 || res.status === 204;
  }

  async function listTools() {
    const result = await request('tools/list', {});
    return Array.isArray(result?.tools) ? result.tools : [];
  }

  async function callToolResult(name, args = {}, opts = {}) {
    const params = {
      name,
      arguments: args,
      ...(opts.meta ? { _meta: opts.meta } : {}),
    };
    return request('tools/call', params, opts);
  }

  async function callTool(name, args = {}, opts = {}) {
    const result = await callToolResult(name, args, opts);
    if (result?.isError) {
      const text = extractText(result) || `tool ${name} failed`;
      const err = new Error(`${name}: ${text}`);
      err.isToolError = true;
      err.toolName = name;
      err.content = result.content;
      throw err;
    }
    const text = extractText(result);
    if (text) {
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    }
    if (result?.structuredContent !== undefined) return result.structuredContent;
    return text;
  }

  async function close() {
    const sid = sessionId;
    sessionId = null;
    initialized = false;
    if (!sid) return;
    const headers = { 'mcp-session-id': sid };
    if (token) headers.authorization = `Bearer ${token}`;
    try {
      await fetchImpl(endpoint, { method: 'DELETE', headers });
    } catch {
      // best-effort session teardown
    }
  }

  return {
    endpoint,
    baseUrl,
    initialize,
    request,
    notify,
    listTools,
    callToolResult,
    callTool,
    close,
    get sessionId() {
      return sessionId;
    },
  };
}
