// src/http.ts — HTTP & SSE transport server for remote MCP clients and static artifact streaming.
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat, readFile, readdir, writeFile, mkdir, rename, access, statfs } from 'node:fs/promises';
import { constants } from 'node:fs';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { extname, isAbsolute, relative, resolve, join } from 'node:path';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { buildServer } from './server.js';
import { studioPaths } from './store/paths.js';
import { filmShow, filmCreate, filmMetaOrThrow, assertId, type FilmMeta } from './store/film.js';
import { shotShow, shotCreate, shotUpdate, type ShotRecord } from './store/shot.js';
import { readJson } from './store/fs.js';
import { readJobs, updateJob, type VideoJobEntry } from './store/jobs.js';
import { generateFcpxmlString } from './tools/editor.js';
import { submitShotRender, jobEntryOrThrow, reconcileJobDownload, refundDeadJob } from './tools/video.js';
import { VultrLane } from './lanes/vultr.js';
import { loadConfig, assertSseTransportSecured, isLoopbackHost } from './config.js';
import { log, type LogFields } from './log.js';
import type { VideoQuality } from './lanes/video.js';
import { probeMedia } from './qa/critic.js';
import { StudioError } from './errors.js';
import { WebBridgeServer, getSharedBridgeQueue } from './bridge/web_bridge_server.js';
import { enrollCharacterVoice, validateShotTable } from './continuity/intelligence.js';
import { compileDirectorDeskScene } from './continuity/director_desk.js';
import { fetchRemoteApiSfx, loadSfxCatalog, resolveSfxWavPath, searchSfxCatalog, VIRAL_SFX_PACK_MAP } from './sfx/sfx_engine.js';
import { autoSpotClipSfx, calculateDynamicReframeTrack, computeDeadAirJumpCuts, executeClipRender, extractViralHookVariants, generateClipProductionPlan } from './clipping/pipeline.js';
import { resolveDeliverySidecar, recordDownload, redirectTarget } from './delivery/track.js';

const execFileAsync = promisify(execFileCb);

const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.json': 'application/json',
  '.jsonl': 'application/x-ndjson',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};

export interface HttpServerOptions {
  studioRoot: string;
  port?: number;
  host?: string;
  version?: string;
  /** Defaults to 'sse'; the fail-closed token guard keys off this transport. */
  transport?: 'stdio' | 'sse';
}

export interface StudioHttpServer {
  server: http.Server;
  port: number;
  host: string;
  close: () => Promise<void>;
}

export type ParsedRange = { start: number; end: number } | 'unsatisfiable' | null;

/**
 * Single-range parser (RFC 9110 §14): bounded, open-ended, and suffix forms,
 * clamped to the representation. Malformed/other-unit/multi-range headers
 * return null (Range ignored, full body served); unsatisfiable returns the
 * sentinel for a 416.
 */
export function parseRangeHeader(header: string | undefined, size: number): ParsedRange {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  if (size <= 0) return 'unsatisfiable';
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix <= 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(m[1]);
  if (start >= size) return 'unsatisfiable';
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  if (end < start) return 'unsatisfiable';
  return { start, end };
}

async function readBodyJson<T = any>(req: IncomingMessage, maxBytes = 33_554_432): Promise<T> {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    let overflow = false;
    req.on('data', (chunk) => {
      if (overflow) return;
      size += chunk.length;
      if (size > maxBytes) {
        overflow = true;
        reject(new Error(`request body exceeds ${maxBytes} bytes`));
        return;
      }
      raw += chunk.toString();
    });
    req.on('end', () => {
      if (overflow) return;
      try {
        resolve(raw ? JSON.parse(raw) : {} as T);
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function positiveIntEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createHttpServer(opts: HttpServerOptions): StudioHttpServer {
  assertSseTransportSecured({ mcpTransport: opts.transport ?? 'sse', host: opts.host ?? '127.0.0.1' });
  const root = resolve(opts.studioRoot);
  const version = opts.version || '1.2.0';
  const sessions = new Map<string, { transport: SSEServerTransport; mcpServer: McpServer }>();
  const streamableSessions = new Map<string, { transport: StreamableHTTPServerTransport; mcpServer: McpServer; lastActivity: number }>();
  const pendingStreamableTransports = new Set<StreamableHTTPServerTransport>();
  const httpToken = (process.env.MCP_HTTP_TOKEN ?? '').trim();
  // Bridge browser-forgery guards engage whenever a token is configured.
  const bridgeServer = new WebBridgeServer({ studioRoot: root, queue: getSharedBridgeQueue(root), strictBrowserGuards: Boolean(httpToken) });
  // Secure default: no cross-origin browser access unless an origin (or '*') is explicitly configured.
  const corsOrigins = (process.env.MCP_CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const maxBodyBytes = positiveIntEnv('MCP_MAX_BODY_BYTES', 33_554_432);
  const rateLimitPerMin = positiveIntEnv('MCP_RATE_LIMIT_PER_MIN', 120);
  const renderRateLimitPerMin = positiveIntEnv('MCP_RENDER_RATE_LIMIT_PER_MIN', 10);
  const sseMessagePath = (process.env.MCP_SSE_MESSAGE_PATH ?? '/messages').trim() || '/messages';
  const maxStreamableSessions = positiveIntEnv('MCP_MAX_STREAMABLE_SESSIONS', 100);
  const ttlMinutesRaw = Number(process.env.MCP_STREAMABLE_SESSION_TTL_MIN);
  const streamableSessionTtlMs = Number.isFinite(ttlMinutesRaw) && ttlMinutesRaw >= 0 ? Math.floor(ttlMinutesRaw * 60_000) : 30 * 60_000;
  const disableLegacySse = process.env.MCP_DISABLE_LEGACY_SSE === '1';
  const sweepStreamableSessions = (): void => {
    const now = Date.now();
    for (const [sid, entry] of streamableSessions) {
      if (now - entry.lastActivity > streamableSessionTtlMs) {
        log.info('mcp.session_expired', { idleMs: now - entry.lastActivity });
        streamableSessions.delete(sid);
        entry.mcpServer.close().catch(() => {});
        entry.transport.close().catch(() => {});
      }
    }
  };

  // Scanner-proof sampling for per-request rejection logs: first occurrence
  // plus every 100th, so an unauthenticated probe flood cannot fill the disk.
  const sampledLogCounts = new Map<string, number>();
  const logSampledWarn = (event: string, fields?: LogFields): void => {
    const n = (sampledLogCounts.get(event) ?? 0) + 1;
    sampledLogCounts.set(event, n);
    if (n === 1 || n % 100 === 0) log.warn(event, { ...fields, count: n });
  };

  // Readiness probes spawn ffmpeg/ffprobe with a hard timeout; results are
  // cached 5s AND the in-flight promise is memoized, so concurrent polls on
  // this unauthenticated route spawn at most one probe pair per window.
  // Response bodies carry booleans only — versions/free-space stay server-side.
  const minFreeBytes = positiveIntEnv('MCP_MIN_FREE_BYTES', 104_857_600);
  let readyCache: { at: number; status: number; body: Record<string, unknown> } | null = null;
  let readyInflight: Promise<{ status: number; body: Record<string, unknown> }> | null = null;
  const runReadinessChecks = async (): Promise<{ status: number; body: Record<string, unknown> }> => {
    const checks: Record<string, { ok: boolean }> = {
      ffmpeg: { ok: false },
      ffprobe: { ok: false },
      studioRoot: { ok: false },
      disk: { ok: false },
    };
    const probeBinary = async (binEnv: string, fallback: string, check: string): Promise<void> => {
      const bin = process.env[binEnv] || fallback;
      try {
        const { stdout } = await execFileAsync(bin, ['-hide_banner', '-version'], { timeout: 3000 });
        checks[check] = { ok: true };
        log.info('readyz.check_passed', { check, detail: String(stdout).split('\n')[0].slice(0, 80) });
      } catch (e) {
        log.warn('readyz.check_failed', { check, code: (e as { code?: unknown })?.code ?? 'unknown' });
      }
    };
    await probeBinary('FFMPEG_BIN', 'ffmpeg', 'ffmpeg');
    await probeBinary('FFPROBE_BIN', 'ffprobe', 'ffprobe');
    try {
      await access(root, constants.W_OK);
      checks.studioRoot = { ok: true };
    } catch (e) {
      log.warn('readyz.check_failed', { check: 'studioRoot', code: (e as { code?: unknown })?.code ?? 'unknown' });
    }
    try {
      const st = await statfs(root);
      const freeBytes = st.bavail * st.bsize;
      checks.disk = { ok: freeBytes >= minFreeBytes };
      if (!checks.disk.ok) log.warn('readyz.check_failed', { check: 'disk', freeBytes, minFreeBytes });
    } catch (e) {
      log.warn('readyz.check_failed', { check: 'disk', code: (e as { code?: unknown })?.code ?? 'unknown' });
    }
    const ready = Object.values(checks).every((c) => c.ok);
    return { status: ready ? 200 : 503, body: { status: ready ? 'ready' : 'not_ready', version, checks } };
  };

  const rateBuckets = new Map<string, { start: number; count: number }>();
  const allowRate = (key: string, limit: number): { ok: boolean; retryAfter: number } => {
    const now = Date.now();
    if (rateBuckets.size > 10_000) {
      for (const [k, b] of rateBuckets) {
        if (now - b.start >= 60_000) rateBuckets.delete(k);
      }
    }
    const bucket = rateBuckets.get(key);
    if (!bucket || now - bucket.start >= 60_000) {
      rateBuckets.set(key, { start: now, count: 1 });
      return { ok: true, retryAfter: 0 };
    }
    if (bucket.count >= limit) {
      return { ok: false, retryAfter: Math.ceil((60_000 - (now - bucket.start)) / 1000) };
    }
    bucket.count += 1;
    return { ok: true, retryAfter: 0 };
  };

  const dispatchRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // CORS: no cross-origin header unless MCP_CORS_ORIGINS lists the origin (or '*', explicitly).
    const requestOrigin = req.headers.origin;
    if (corsOrigins.includes('*')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    } else if (requestOrigin && corsOrigins.includes(requestOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Mcp-Token, Mcp-Session-Id, MCP-Protocol-Version');
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const readJsonBody = <T = any>(req: IncomingMessage): Promise<T> => readBodyJson<T>(req, maxBodyBytes);

    // Declared-size fast reject before any route reads the stream.
    const declaredLength = Number(req.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `request body exceeds ${maxBodyBytes} bytes` }));
      return;
    }

    const rateGuard = (category: string, limit: number): boolean => {
      const ip = req.socket.remoteAddress ?? 'unknown';
      const verdict = allowRate(`${ip}:${category}`, limit);
      if (!verdict.ok) {
        logSampledWarn('http.rate_limited', { category, retryAfterSeconds: verdict.retryAfter });
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': String(verdict.retryAfter) });
        res.end(JSON.stringify({ error: `rate limit exceeded (${limit}/min); retry in ${verdict.retryAfter}s` }));
        return false;
      }
      return true;
    };

    const hostHeader = req.headers.host || 'localhost';
    const rawUrl = req.url ?? '/';

    // Global traversal guard
    if (rawUrl.includes('..') || rawUrl.toLowerCase().includes('%2e%2e')) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden' }));
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, `http://${hostHeader}`);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request URL or Host header' }));
      return;
    }
    const pathname = parsedUrl.pathname;

    // Bearer-token gate (MCP_HTTP_TOKEN). Static pages, discovery and health stay
    // open; every data, media and MCP route requires the token. The Chrome bridge
    // is exempt only for loopback callers (the local extension); a remote caller
    // must present the token like every other route.
    if (httpToken) {
      const callerIsLoopback = isLoopbackHost(req.socket.remoteAddress);
      const exempt =
        pathname === '/health'
        || pathname === '/readyz'
        || pathname === '/'
        || pathname === '/api/info'
        || pathname === '/studio'
        || pathname === '/landing'
        || ((pathname === '/bridge' || pathname.startsWith('/bridge/')) && callerIsLoopback)
        || pathname.startsWith('/api/deliver/');
      if (!exempt) {
        const authHeader = String(req.headers.authorization ?? '');
        const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
        const altToken = String(req.headers['x-mcp-token'] ?? '').trim();
        const authorized =
          (bearer && tokenMatches(bearer, httpToken))
          || (altToken && tokenMatches(altToken, httpToken));
        if (!authorized) {
          logSampledWarn('http.auth_rejected', { method: req.method, path: pathname });
          res.writeHead(401, { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer realm="frontier-studio-mcp"' });
          res.end(JSON.stringify({ error: 'Unauthorized' }));
          return;
        }
      }
    }

    // Google AI Pro Browser Extension Bridge API (/bridge/*)
    // (JSON-POST + claim-header forgery guards live in the bridge handler itself,
    // so the standalone stdio bridge mount is covered too.)
    if (pathname === '/bridge' || pathname.startsWith('/bridge/')) {
      await bridgeServer.handleRequest(req, res);
      return;
    }

    // Web Director Console UI & Landing Page
    if (req.method === 'GET' && pathname === '/studio') {
      const consolePath = resolve(process.cwd(), 'web', 'studio.html');
      try {
        const content = await readFile(consolePath, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(content);
        return;
      } catch {}
    }

    if (req.method === 'GET' && pathname === '/landing') {
      const landingPath = resolve(process.cwd(), 'web', 'index.html');
      try {
        const content = await readFile(landingPath, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(content);
        return;
      } catch {}
    }

    const discoveryPayload = {
      service: 'frontier-studio-mcp',
      mode: 'hybrid-studio-and-mcp',
      version,
      endpoints: {
        studio_ui: '/studio',
        landing_ui: '/landing',
        sse: '/sse',
        messages: '/messages',
        mcp: '/mcp',
        health: '/health',
        ready: '/readyz',
        bridge_status: '/bridge/status',
        bridge_jobs: '/bridge/jobs',
        artifacts: '/artifacts/*',
        films: '/api/films',
        fcpxml: '/api/export/fcpxml',
      },
    };

    if (req.method === 'GET' && pathname === '/api/info') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(discoveryPayload));
      return;
    }

    // Content-negotiated Root: Browsers receive the Studio Console UI, headless/API clients receive MCP discovery JSON
    if (req.method === 'GET' && pathname === '/') {
      const accept = String(req.headers.accept ?? '');
      if (accept.includes('text/html')) {
        const consolePath = resolve(process.cwd(), 'web', 'studio.html');
        try {
          const content = await readFile(consolePath, 'utf8');
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(content);
          return;
        } catch {}
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(discoveryPayload));
      return;
    }

    // ── 1. Dynamic Projects List API ──────────────────────────────────────────
    if (req.method === 'GET' && pathname === '/api/films') {
      try {
        const paths = studioPaths(root);
        let filmDirs: string[] = [];
        try {
          filmDirs = await readdir(paths.filmsDir);
        } catch {}
        const films: FilmMeta[] = [];
        for (const dir of filmDirs) {
          try {
            films.push(await filmShow(paths, dir));
          } catch {}
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ films }));
        return;
      } catch (err: any) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    // ── 2. Create Film Project API ───────────────────────────────────────────
    if (req.method === 'POST' && pathname === '/api/films') {
      try {
        const body = await readJsonBody(req);
        const paths = studioPaths(root);
        const filmId = body.film_id || `film_${Date.now()}`;
        const meta = await filmCreate(paths, filmId, {
          title: body.title,
          logline: body.logline,
          budgetUsd: body.budget_usd ? Number(body.budget_usd) : undefined,
          targetRuntimeMin: body.target_runtime_min ? Number(body.target_runtime_min) : undefined,
        });
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ film: meta }));
        return;
      } catch (err: any) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    // ── 3. Dynamic Studio Film Data API ───────────────────────────────────────
    if (req.method === 'GET' && pathname === '/api/film') {
      try {
        const filmId = parsedUrl.searchParams.get('film_id') || 'film_heart_of_colossus';
        const paths = studioPaths(root);
        const meta = await filmShow(paths, filmId);
        const shotsDir = paths.shotsDir(filmId);
        let shotFiles: string[] = [];
        try {
          shotFiles = (await readdir(shotsDir)).filter((f) => f.endsWith('.json'));
        } catch {}
        const shots = [];
        for (const sf of shotFiles.sort()) {
          try {
            shots.push(await readJson(`${shotsDir}/${sf}`));
          } catch {}
        }

        // Discover characters and locations
        const charDir = paths.assetDir(filmId, 'characters', '');
        let characters: any[] = [];
        try {
          const cNames = await readdir(charDir.replace(/\/$/, ''));
          for (const cn of cNames) {
            characters.push({
              id: cn,
              sheetUrl: `/artifacts/films/${filmId}/assets/characters/${cn}/sheet.png`,
            });
          }
        } catch {}

        const locDir = paths.assetDir(filmId, 'locations', '');
        let locations: any[] = [];
        try {
          const lNames = await readdir(locDir.replace(/\/$/, ''));
          for (const ln of lNames) {
            locations.push({
              id: ln,
              plateUrl: `/artifacts/films/${filmId}/assets/locations/${ln}/plate.png`,
            });
          }
        } catch {}

        // Read jobs.json & ledger
        let jobs: any[] = [];
        try {
          jobs = await readJobs(paths, filmId);
        } catch {}

        let totalSpentUsd = 0;
        try {
          const ledgerRaw = await readFile(paths.ledgerPath(filmId), 'utf8');
          for (const line of ledgerRaw.split('\n')) {
            if (!line.trim()) continue;
            try {
              const entry = JSON.parse(line);
              if (entry.cost_usd && !entry.estimated) totalSpentUsd += entry.cost_usd;
            } catch {}
          }
        } catch {}

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          film: meta,
          shots,
          assets: { characters, locations },
          jobs,
          totalSpentUsd: Math.round(totalSpentUsd * 100) / 100,
        }));
        return;
      } catch (err: any) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    // ── 4. Create / Update Shot API ──────────────────────────────────────────
    // Routed through the store validators — never a raw file write. A payload that
    // the MCP shot_create/shot_update tools would refuse is refused here too, and
    // ids are asserted before any path is built from them.
    if (req.method === 'POST' && pathname === '/api/shots') {
      try {
        const body = await readJsonBody(req);
        const paths = studioPaths(root);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'JSON object body is required' }));
          return;
        }
        const filmId = body.film_id;
        const shotData = body.shot;
        if (typeof filmId !== 'string' || !filmId.trim() || !shotData || typeof shotData !== 'object' || Array.isArray(shotData) || typeof shotData.id !== 'string' || !shotData.id.trim()) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'film_id and shot.id (strings) are required' }));
          return;
        }
        if (shotData.durationS !== undefined && (typeof shotData.durationS !== 'number' || !Number.isFinite(shotData.durationS))) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'shot.durationS must be a number' }));
          return;
        }
        if (shotData.refs !== undefined && !Array.isArray(shotData.refs)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'shot.refs must be an array' }));
          return;
        }
        if (shotData.audioBlock !== undefined && (typeof shotData.audioBlock !== 'object' || shotData.audioBlock === null || Array.isArray(shotData.audioBlock))) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'shot.audioBlock must be an object' }));
          return;
        }
        assertId(filmId, 'film');
        assertId(shotData.id, 'shot');
        await filmMetaOrThrow(paths, filmId);

        let record: ShotRecord;
        let status = 201;
        try {
          const current = await shotShow(paths, filmId, shotData.id);
          // Whitelist patch — status/takes/unknown keys in the body never cross.
          // audioBlock merges per-key onto the stored block (an empty {} repost
          // must not wipe dialogue/SFX), mirroring the MCP patch layer.
          const patch: Partial<ShotRecord> = {};
          if (shotData.sequence !== undefined) patch.sequence = shotData.sequence;
          if (shotData.action !== undefined) patch.action = shotData.action;
          if (shotData.geoBlock !== undefined) patch.geoBlock = shotData.geoBlock;
          if (shotData.refs !== undefined) patch.refs = shotData.refs;
          if (shotData.camera !== undefined) patch.camera = shotData.camera;
          if (shotData.cinematics !== undefined) patch.cinematics = shotData.cinematics;
          if (shotData.aspectRatio !== undefined) patch.aspectRatio = shotData.aspectRatio;
          if (shotData.continuity !== undefined) patch.continuity = shotData.continuity;
          if (shotData.chainFromShotId !== undefined) patch.chainFromShotId = shotData.chainFromShotId;
          if (shotData.durationS !== undefined) patch.durationS = shotData.durationS;
          if (shotData.audioBlock !== undefined) patch.audioBlock = { ...current.audioBlock, ...shotData.audioBlock };
          record = await shotUpdate(paths, filmId, shotData.id, patch);
          status = 200;
        } catch (e) {
          if (!(e instanceof StudioError && e.code === 'NOT_FOUND')) throw e;
          record = await shotCreate(paths, filmId, {
            id: shotData.id,
            sequence: shotData.sequence,
            action: shotData.action,
            geoBlock: shotData.geoBlock,
            refs: shotData.refs,
            camera: shotData.camera,
            cinematics: shotData.cinematics,
            aspectRatio: shotData.aspectRatio,
            continuity: shotData.continuity,
            chainFromShotId: shotData.chainFromShotId,
            audioBlock: shotData.audioBlock ?? {},
            durationS: shotData.durationS,
          });
        }
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ shot: record }));
        return;
      } catch (err: any) {
        let statusCode = 500;
        let message = 'Internal error';
        if (err instanceof SyntaxError) {
          statusCode = 400;
          message = 'request body is not valid JSON';
        } else if (err instanceof StudioError && err.code === 'VALIDATION') {
          statusCode = 400;
          message = err.message;
        } else if (err instanceof StudioError && err.code === 'NOT_FOUND') {
          statusCode = 404;
          message = err.message;
        }
        res.writeHead(statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: message }));
        return;
      }
    }

    // ── 5. Real GPU Video Render Submission API ───────────────────────────────
    if (req.method === 'POST' && pathname === '/api/shots/render') {
      if (!rateGuard('render', renderRateLimitPerMin)) return;
      try {
        const body = await readJsonBody(req);
        const filmId = body.film_id || 'film_heart_of_colossus';
        const shotId = body.shot_id;
        const quality = (body.quality || 'standard') as VideoQuality;
        const aspectRatio = body.aspect_ratio || '16:9';

        if (!shotId) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'shot_id is required' }));
          return;
        }

        const paths = studioPaths(root);
        const shot = await shotShow(paths, filmId, shotId);
        const sub = await submitShotRender({
          studioRoot: root,
          paths,
          filmId,
          shot,
          quality,
          aspectRatio,
          tool: 'render_shot',
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status: 'submitted',
          jobId: sub.jobId,
          estimateUsd: sub.estimateUsd,
          durationS: sub.durationS,
        }));
        return;
      } catch (err: any) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    // ── 6. Live Job Status & Auto-Download Poller API ─────────────────────────
    if (req.method === 'POST' && pathname === '/api/jobs/poll') {
      if (!rateGuard('poll', rateLimitPerMin)) return;
      try {
        const body = await readJsonBody(req);
        const filmId = typeof body?.film_id === 'string' && body.film_id.trim() ? body.film_id.trim() : 'film_heart_of_colossus';
        const jobId = typeof body?.job_id === 'string' ? body.job_id.trim() : '';
        if (!jobId) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'job_id is required' }));
          return;
        }
        if (
          filmId.includes('..') || filmId.includes('/') || filmId.includes('\\')
          || jobId.includes('..') || jobId.includes('/') || jobId.includes('\\')
        ) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid film_id or job_id' }));
          return;
        }

        const paths = studioPaths(root);
        await filmMetaOrThrow(paths, filmId);
        await jobEntryOrThrow(paths, filmId, jobId);

        const cfg = loadConfig({ ...process.env, STUDIO_ROOT: process.env.STUDIO_ROOT || root });
        const apiKey = cfg.vultrApiKey || '';
        if (!apiKey) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'VULTR_INFERENCE_API_KEY is not set' }));
          return;
        }
        const lane = new VultrLane(apiKey);
        const jobStatus = await lane.status({ jobId });

        if (jobStatus.status === 'completed') {
          const artifact = await lane.result({ jobId });
          // Money-law order: settle provider charge BEFORE saving/probing MP4
          await reconcileJobDownload(paths, filmId, jobId, artifact.costUsd, 'http_job_poll');

          const rendersDir = join(paths.rendersDir(filmId), jobId);
          await mkdir(rendersDir, { recursive: true });
          const mp4Path = join(rendersDir, 'shot.mp4');
          await writeFile(mp4Path, artifact.data);

          const probe = await probeMedia(mp4Path);
          const isProbeValid =
            probe.exists &&
            probe.hasVideo &&
            probe.width > 0 &&
            probe.height > 0 &&
            probe.durationS > 0.05 &&
            !(probe.nbFrames > 0 && probe.nbFrames < 2);

          let ffmpegDecodeError: string | undefined;
          if (isProbeValid) {
            try {
              await execFileAsync('ffmpeg', ['-v', 'error', '-i', mp4Path, '-frames:v', '1', '-f', 'null', '-']);
            } catch (e: unknown) {
              ffmpegDecodeError = (e as { stderr?: string; message?: string }).stderr || (e as Error).message || 'ffmpeg_decode_error';
            }
          }

          if (!isProbeValid || ffmpegDecodeError) {
            await rename(mp4Path, join(rendersDir, 'shot.corrupt.mp4')).catch(() => {});
            await updateJob(paths, filmId, jobId, (j) => {
              const next: VideoJobEntry = {
                ...j,
                status: 'failed',
                error_verbatim: 'downloaded video failed ffprobe decode validation',
                actual_cost_usd: artifact.costUsd,
              };
              delete next.artifact_path;
              delete next.note;
              return next;
            });
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                status: 'failed',
                jobId,
                error: `downloaded video failed probeMedia/ffmpeg decode validation (${ffmpegDecodeError ?? probe.error ?? 'invalid video stream'})`,
              }),
            );
            return;
          }

          // Best-effort tail frame extraction for downstream continuous chaining
          await execFileAsync('ffmpeg', [
            '-y', '-sseof', '-0.1', '-i', mp4Path, '-frames:v', '1', '-q:v', '2', join(rendersDir, 'tail_frame.png'),
          ]).catch(() => {});

          const durationS = Number(probe.durationS.toFixed(2));
          const resolution = `${probe.width}x${probe.height}`;
          await updateJob(paths, filmId, jobId, (j) => {
            const next: VideoJobEntry = {
              ...j,
              status: 'completed',
              artifact_path: mp4Path,
              actual_cost_usd: artifact.costUsd,
              ...(artifact.realSeconds !== undefined ? { real_seconds: artifact.realSeconds } : {}),
              width: probe.width,
              height: probe.height,
              resolution,
              fps: probe.fps,
              duration_s: durationS,
              has_audio: probe.hasAudio,
            };
            delete next.note;
            delete next.error_verbatim;
            return next;
          });

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 'completed',
              progress: 100,
              jobId,
              videoUrl: `/artifacts/films/${filmId}/renders/${jobId}/shot.mp4`,
              costUsd: artifact.costUsd,
              duration: artifact.realSeconds || durationS,
              width: probe.width,
              height: probe.height,
              fps: probe.fps,
              resolution,
            }),
          );
          return;
        }

        let refundNote: string | undefined;
        if (
          jobStatus.status === 'failed'
          || jobStatus.status === 'cancelled'
          || jobStatus.status === 'expired'
        ) {
          refundNote = await refundDeadJob(paths, filmId, jobId, 'http_job_poll');
        }

        await updateJob(paths, filmId, jobId, (j) => {
          const next: VideoJobEntry = {
            ...j,
            status: jobStatus.status,
          };
          if (jobStatus.status === 'failed' && jobStatus.errorVerbatim !== undefined) {
            next.error_verbatim = jobStatus.errorVerbatim;
          } else {
            delete next.error_verbatim;
          }
          if (refundNote !== undefined) {
            next.note = refundNote;
          }
          return next;
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: jobStatus.status,
            progress: jobStatus.progress,
            jobId,
            ...(jobStatus.errorVerbatim !== undefined ? { error_verbatim: jobStatus.errorVerbatim } : {}),
            ...(refundNote !== undefined ? { note: refundNote } : {}),
          }),
        );
        return;
      } catch (err: any) {
        let status = 500;
        if (err instanceof SyntaxError) status = 400;
        else if (err instanceof StudioError) {
          if (err.code === 'VALIDATION') status = 400;
          else if (err.code === 'NOT_FOUND') status = 404;
          else if (err.code === 'AUTH') status = 401;
          else if (err.code === 'BUDGET') status = 402;
          else status = 502;
        }
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err?.message || 'Internal error' }));
        return;
      }
    }

    // ── 7. Dynamic FCPXML Timeline Export API ─────────────────────────────────
    if (req.method === 'GET' && pathname === '/api/export/fcpxml') {
      try {
        const filmId = parsedUrl.searchParams.get('film_id') || 'film_heart_of_colossus';
        const paths = studioPaths(root);
        const timelinesDir = join(paths.filmDir(filmId), 'timelines');
        await mkdir(timelinesDir, { recursive: true });
        const xmlContent = await generateFcpxmlString(paths, filmId);
        const xmlPath = join(timelinesDir, `${filmId}.fcpxml`);
        await writeFile(xmlPath, xmlContent, 'utf8');

        res.writeHead(200, {
          'Content-Type': 'application/xml',
          'Content-Disposition': `attachment; filename="${filmId}.fcpxml"`,
        });
        res.end(xmlContent);
        return;
      } catch (err: any) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    // ── 7b. Trending SFX Kit & API Routes ─────────────────────────────────────
    if (req.method === 'GET' && pathname === '/api/sfx/search') {
      try {
        const q = parsedUrl.searchParams.get('q') ?? undefined;
        const category = parsedUrl.searchParams.get('category') ?? undefined;
        const preset = parsedUrl.searchParams.get('preset') ?? undefined;
        const limit = Number(parsedUrl.searchParams.get('limit') || '24');
        const catalog = await loadSfxCatalog();
        const resSearch = await searchSfxCatalog({ query: q, category, viral_preset: preset, limit });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          categories: catalog.categories,
          viral_presets: VIRAL_SFX_PACK_MAP,
          total_matches: resSearch.total_matches,
          results: resSearch.results,
        }));
        return;
      } catch (err: any) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    if (req.method === 'GET' && pathname === '/api/sfx/wav') {
      try {
        const id = parsedUrl.searchParams.get('id') || '';
        const resolved = await resolveSfxWavPath(id, root);
        const st = await stat(resolved.filePath);
        const wavRange = parseRangeHeader(req.headers.range, st.size);
        if (wavRange === 'unsatisfiable') {
          res.writeHead(416, { 'Content-Range': `bytes */${st.size}`, 'Accept-Ranges': 'bytes' });
          res.end();
          return;
        }
        if (wavRange) {
          res.writeHead(206, {
            'Content-Type': 'audio/wav',
            'Content-Length': wavRange.end - wavRange.start + 1,
            'Content-Range': `bytes ${wavRange.start}-${wavRange.end}/${st.size}`,
            'Accept-Ranges': 'bytes',
          });
          createReadStream(resolved.filePath, { start: wavRange.start, end: wavRange.end }).pipe(res);
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'audio/wav',
          'Content-Length': st.size,
          'Accept-Ranges': 'bytes',
        });
        createReadStream(resolved.filePath).pipe(res);
        return;
      } catch (err: any) {
        const code = err instanceof StudioError && err.code === 'NOT_FOUND' ? 404 : 500;
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    if (req.method === 'POST' && pathname === '/api/sfx/fetch') {
      if (!rateGuard('sfx-fetch', rateLimitPerMin)) return;
      try {
        const body = await readJsonBody(req);
        const result = await fetchRemoteApiSfx({
          provider: body.provider === 'freesound' ? 'freesound' : 'elevenlabs',
          queryOrPrompt: String(body.query || body.prompt || ''),
          durationS: body.duration_s ? Number(body.duration_s) : undefined,
          studioRoot: root,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
        return;
      } catch (err: any) {
        const status = err instanceof StudioError && err.code === 'VALIDATION' ? 400 : 502;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    // ── 7c. Continuity Paper-Render & Voice Enrollment APIs ───────────────────
    if (req.method === 'POST' && pathname === '/api/continuity/validate-table') {
      try {
        const body = await readJsonBody(req);
        const audit = await validateShotTable(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(audit));
        return;
      } catch (err: any) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    if (req.method === 'POST' && pathname === '/api/continuity/voice-enroll') {
      try {
        const body = await readJsonBody(req);
        const resEnroll = await enrollCharacterVoice(studioPaths(root), body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(resEnroll));
        return;
      } catch (err: any) {
        res.writeHead(err instanceof StudioError && err.code === 'NOT_FOUND' ? 404 : 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    if (req.method === 'POST' && pathname === '/api/director-desk/compile') {
      try {
        const body = await readJsonBody(req);
        const compiled = compileDirectorDeskScene(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(compiled));
        return;
      } catch (err: any) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    // ── 7d. Clip Studio / VI APIs ─────────────────────────────────────────────
    if (req.method === 'POST' && (pathname === '/api/clipping/plan' || pathname === '/api/clipping/render')) {
      if (!rateGuard(pathname === '/api/clipping/render' ? 'clip-render' : 'clip-plan', rateLimitPerMin)) return;
      try {
        const body = await readJsonBody(req);
        const clipId = String(body.clip_id || `clip_${Date.now()}`);
        const startS = Number(body.start_s ?? 0);
        const endS = Number(body.end_s ?? 15);
        const words = Array.isArray(body.words) ? body.words : [];
        const srcPath = String(body.source_path || '');
        const srcW = Number(body.source_width ?? 1920);
        const srcH = Number(body.source_height ?? 1080);

        const reframe = calculateDynamicReframeTrack(body.face_coordinates || [], srcW, srcH);
        const hooks = extractViralHookVariants(words, String(body.title_hook || 'CLIP THAT'));
        const deadAir = computeDeadAirJumpCuts(words);
        const candidate = {
          clip_id: clipId,
          start_s: startS,
          end_s: endS,
          duration_s: Number((endS - startS).toFixed(3)),
          viral_score: 90,
          title_hook: String(body.title_hook || 'CLIP THAT'),
          reason: hooks[0]?.hook_text ?? 'viral highlight',
          speech_density: 0.85,
          audio_energy_db: -6,
          words,
        };
        const outDir = join(root, 'clips');
        const plan = generateClipProductionPlan(
          candidate,
          { source_id: clipId, local_path: srcPath, duration_s: endS, width: srcW, height: srcH, fps: 30 },
          reframe,
          outDir,
        );

        if (pathname === '/api/clipping/plan') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ plan, hook_variants: hooks, dead_air: deadAir }));
          return;
        }

        const sfxSpots = body.auto_sfx !== false ? await autoSpotClipSfx(candidate, root) : [];
        const rendered = await executeClipRender(plan, {
          burnCaptions: body.burn_captions !== false,
          sfxSpots,
          studioRoot: root,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ rendered, sfx_spots: sfxSpots, artifact_url: `/artifacts/clips/${clipId}.mp4` }));
        return;
      } catch (err: any) {
        const status = err instanceof StudioError && err.code === 'VALIDATION' ? 400 : 500;
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
        return;
      }
    }

    // ── 8a. Readiness Probe (dependencies + writable studio root) ─────────────
    if (req.method === 'GET' && pathname === '/readyz') {
      const now = Date.now();
      if (!readyCache || now - readyCache.at > 5000) {
        readyInflight ??= runReadinessChecks().finally(() => { readyInflight = null; });
        readyCache = { at: now, ...(await readyInflight) };
      }
      res.writeHead(readyCache.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(readyCache.body));
      return;
    }

    // ── 8. Health Check Probe ────────────────────────────────────────────────
    if (req.method === 'GET' && pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', version }));
      return;
    }

    // ── 9a. Streamable HTTP MCP Endpoint (/mcp) ───────────────────────────────
    // Current MCP transport: POST initializes a session (Mcp-Session-Id returned),
    // GET opens the server->client SSE stream, DELETE terminates the session.
    // The legacy /sse + /messages pair below remains for older clients.
    if (pathname === '/mcp') {
      if (!rateGuard('mcp-streamable', rateLimitPerMin)) return;
      // DNS-rebinding brake for tokenless binds: a public Host name resolving to
      // loopback makes a web page same-origin to this endpoint. Token-gated
      // deployments are already authenticated at the gate above.
      if (!httpToken) {
        const hostHeader = req.headers.host ?? '';
        const hostName = hostHeader.startsWith('[') ? hostHeader.slice(1, hostHeader.indexOf(']')) : hostHeader.split(':')[0];
        if (!isLoopbackHost(hostName)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Host header not allowed for tokenless loopback bind' }));
          return;
        }
      }
      const streamableSessionId = req.headers['mcp-session-id'];
      const headerSessionId = Array.isArray(streamableSessionId) ? streamableSessionId[0] : streamableSessionId;
      const sendMcpError = (status: number, code: number, message: string, id: unknown = null) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }));
      };
      try {
        if (req.method === 'GET' || req.method === 'DELETE') {
          const entry = headerSessionId ? streamableSessions.get(headerSessionId) : undefined;
          if (!entry) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'MCP session not found or expired' }));
            return;
          }
          entry.lastActivity = Date.now();
          await entry.transport.handleRequest(req, res);
          return;
        }
        if (req.method === 'POST') {
          // Read+parse first under our own byte law: servers are allocated only
          // for genuine initialize requests on known/new sessions.
          let parsedBody: unknown;
          try {
            parsedBody = await readBodyJson(req, maxBodyBytes);
          } catch (e) {
            if (e instanceof SyntaxError) {
              sendMcpError(400, -32700, 'Parse error');
              return;
            }
            if (e instanceof Error && e.message.includes('exceeds')) {
              sendMcpError(413, -32600, e.message);
              return;
            }
            throw e;
          }
          const isInitializeMessage = (b: unknown): boolean =>
            Array.isArray(b)
              ? b.some((m) => isInitializeMessage(m))
              : typeof b === 'object' && b !== null && (b as { method?: unknown }).method === 'initialize';
          let entry = headerSessionId ? streamableSessions.get(headerSessionId) : undefined;
          if (!entry && isInitializeMessage(parsedBody)) {
            sweepStreamableSessions();
            if (streamableSessions.size >= maxStreamableSessions) {
              log.warn('mcp.session_cap_hit', { cap: maxStreamableSessions, active: streamableSessions.size });
              sendMcpError(503, -32603, `streamable session cap reached (${maxStreamableSessions})`);
              return;
            }
            const mcpServer = buildServer({ studioRoot: root });
            const transport = new StreamableHTTPServerTransport({
              sessionIdGenerator: () => randomUUID(),
              maxRequestBodySize: maxBodyBytes,
              onsessioninitialized: (sid) => {
                pendingStreamableTransports.delete(transport);
                streamableSessions.set(sid, { transport, mcpServer, lastActivity: Date.now() });
              },
            });
            pendingStreamableTransports.add(transport);
            let closing = false;
            transport.onclose = () => {
              pendingStreamableTransports.delete(transport);
              const sid = transport.sessionId;
              if (sid) streamableSessions.delete(sid);
              if (!closing) {
                closing = true;
                mcpServer.close().catch(() => {});
              }
            };
            await mcpServer.connect(transport);
            entry = { transport, mcpServer, lastActivity: Date.now() };
          }
          if (!entry) {
            if (headerSessionId) {
              res.writeHead(404, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'MCP session not found or expired' }));
            } else {
              sendMcpError(400, -32000, 'Bad Request: Server not initialized');
            }
            return;
          }
          entry.lastActivity = Date.now();
          await entry.transport.handleRequest(req, res, parsedBody);
          return;
        }
        res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'GET, POST, DELETE' });
        res.end(JSON.stringify({ error: 'Method not allowed' }));
        return;
      } catch (err) {
        log.error('http.mcp_error', { message: (err as Error)?.message ?? String(err) });
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Internal error' }));
        } else if (!res.writableEnded) {
          try { res.end(); } catch { res.destroy(); }
        }
        return;
      }
    }

    // ── 9. SSE Handshake Endpoint (legacy) ────────────────────────────────────
    if (req.method === 'GET' && pathname === '/sse') {
      if (disableLegacySse) {
        res.writeHead(410, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Legacy SSE transport disabled (MCP_DISABLE_LEGACY_SSE=1); use /mcp streamable HTTP' }));
        return;
      }
      log.warn('sse.legacy_connected', { removal: 'planned-v2.0' });
      if (!rateGuard('sse', rateLimitPerMin)) return;
      try {
        const transport = new SSEServerTransport(sseMessagePath, res);
        const mcpServer = buildServer({ studioRoot: root });
        const sessionId = transport.sessionId;

        sessions.set(sessionId, { transport, mcpServer });

        let isClosing = false;
        transport.onclose = () => {
          sessions.delete(sessionId);
          if (!isClosing) {
            isClosing = true;
            mcpServer.close().catch(() => {});
          }
        };

        await mcpServer.connect(transport);
      } catch (err) {
        log.error('sse.connect_failed', { message: (err as Error)?.message ?? String(err) });
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Internal error' }));
        }
      }
      return;
    }

    // ── 10. Post Messages for Active SSE Sessions ─────────────────────────────
    if (req.method === 'POST' && pathname === '/messages') {
      if (disableLegacySse) {
        res.writeHead(410, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Legacy SSE transport disabled (MCP_DISABLE_LEGACY_SSE=1); use /mcp streamable HTTP' }));
        return;
      }
      if (!rateGuard('mcp-messages', rateLimitPerMin)) return;
      const sessionId = parsedUrl.searchParams.get('sessionId');
      if (!sessionId || !sessions.has(sessionId)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Session not found or expired' }));
        return;
      }
      const { transport } = sessions.get(sessionId)!;
      await transport.handlePostMessage(req, res);
      return;
    }

    // ── 11. Static Artifact Streaming ────────────────────────────────────────
    if (req.method === 'GET' && pathname.startsWith('/artifacts/')) {
      const rawRelPath = pathname.slice('/artifacts/'.length);
      const safeRelPath = rawRelPath.split('/').filter((seg) => seg && seg !== '.' && seg !== '..').join('/');
      const filePath = resolve(root, safeRelPath);

      const rel = relative(root, filePath);
      if (rel.startsWith('..') || isAbsolute(rel)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }

      try {
        const fileStat = await stat(filePath);
        if (!fileStat.isFile()) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Not a file' }));
          return;
        }

        const ext = extname(filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';

        const range = parseRangeHeader(req.headers.range, fileStat.size);
        if (range === 'unsatisfiable') {
          res.writeHead(416, {
            'Content-Range': `bytes */${fileStat.size}`,
            'Accept-Ranges': 'bytes',
          });
          res.end();
          return;
        }
        if (range) {
          res.writeHead(206, {
            'Content-Type': contentType,
            'Content-Length': range.end - range.start + 1,
            'Content-Range': `bytes ${range.start}-${range.end}/${fileStat.size}`,
            'Accept-Ranges': 'bytes',
          });
          createReadStream(filePath, { start: range.start, end: range.end }).pipe(res);
          return;
        }

        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': fileStat.size,
          'Accept-Ranges': 'bytes',
        });

        const stream = createReadStream(filePath);
        stream.pipe(res);
        return;
      } catch (err: any) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'File not found' }));
        return;
      }
    }

    // ── 12. Delivery link redirect (stamps downloaded_at, then 302s) ─────────
    if (req.method === 'GET' && pathname.startsWith('/api/deliver/')) {
      const rest = pathname.slice('/api/deliver/'.length);
      const segs = rest.split('/');
      if (segs.length !== 2) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'expected /api/deliver/<filmId>/<filename>' }));
        return;
      }
      const [filmId, filename] = segs.map((s) => decodeURIComponent(s));
      const sidecarPath = resolveDeliverySidecar(root, filmId, filename);
      if (!sidecarPath) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid delivery path' }));
        return;
      }
      const sidecar = await recordDownload(sidecarPath);
      if (!sidecar) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'delivery not found' }));
        return;
      }
      res.writeHead(302, { Location: redirectTarget(sidecar), 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    // Default 404
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  };

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    dispatchRequest(req, res).catch((err) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: (err as Error)?.message || 'Internal server error' }));
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  return {
    server,
    port: opts.port ?? 3000,
    host: opts.host ?? '127.0.0.1',
    close: async () => {
      for (const transport of pendingStreamableTransports) {
        try { await transport.close(); } catch {}
      }
      pendingStreamableTransports.clear();
      for (const { transport, mcpServer } of streamableSessions.values()) {
        try {
          await mcpServer.close();
          await transport.close();
        } catch {}
      }
      streamableSessions.clear();
      for (const { transport, mcpServer } of sessions.values()) {
        try {
          await mcpServer.close();
          await transport.close();
        } catch {}
      }
      sessions.clear();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeIdleConnections?.();
      });
    },
  };
}

export async function startHttpServer(opts: HttpServerOptions): Promise<StudioHttpServer> {
  const instance = createHttpServer(opts);
  return new Promise((resolve, reject) => {
    instance.server.listen(instance.port, instance.host, () => {
      const addr = instance.server.address();
      if (typeof addr === 'object' && addr !== null) {
        instance.port = addr.port;
      }
      resolve(instance);
    });
    instance.server.on('error', reject);
  });
}
