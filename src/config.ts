import { errValidation } from './errors.js';

export interface StudioConfig {
  studioRoot: string;
  geminiApiKey?: string;
  googleApplicationCredentials?: string;
  gcpProjectId?: string;
  vertexLocation: string;
  vultrApiKey?: string;
  elevenLabsApiKey?: string;
  freesoundApiKey?: string;
  syncLabsApiKey?: string;
  r2Configured: boolean;
  studioLive: boolean;
  mcpTransport: 'stdio' | 'sse';
  port: number;
  host: string;
}

/**
 * True only for literal loopback hosts/addresses: localhost, ::1, and strict
 * dotted-quad addresses in 127.0.0.0/8. Lookalikes (127.evil.com, 127.0.0.1.nip.io,
 * 127.999.0.1) are NOT loopback — a prefix check would let DNS decide the boundary.
 */
export function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/^::ffff:/, '').replace(/\.$/, '');
  if (normalized === 'localhost' || normalized === '::1') return true;
  const octets = normalized.split('.');
  return octets.length === 4
    && octets[0] === '127'
    && octets.every((o) => /^\d{1,3}$/.test(o) && Number(o) <= 255);
}

/**
 * Fail-closed boot guard for the remote SSE/HTTP transport: a non-loopback bind
 * without a bearer token would expose data, media, and billed-render routes to
 * anyone who can reach the port. Loopback binds, token-gated binds, and the
 * explicit MCP_ALLOW_UNAUTHENTICATED=1 opt-out (trusted authenticating proxy in
 * front) are the only sanctioned shapes. stdio never blocks.
 */
export function assertSseTransportSecured(
  cfg: Pick<StudioConfig, 'mcpTransport' | 'host'>,
  env: Record<string, string | undefined> = process.env,
): void {
  if (cfg.mcpTransport !== 'sse') return;
  // A token, when present at all, must meet the length floor on every bind —
  // loopback binds are still reachable from any local browser page, and a short
  // token must not silently defeat the explicit unauthenticated opt-out either.
  const token = env.MCP_HTTP_TOKEN?.trim() ?? '';
  if (token) {
    if (token.length < 16) {
      throw errValidation(
        `MCP_HTTP_TOKEN is too short (${token.length} chars; minimum 16)`,
        'generate a long random token (at least 16 characters) with: openssl rand -hex 32',
      );
    }
    return;
  }
  if (isLoopbackHost(cfg.host)) return;
  if (env.MCP_ALLOW_UNAUTHENTICATED === '1') return;
  throw errValidation(
    `refusing to start unauthenticated SSE transport on non-loopback host "${cfg.host}"`,
    'set MCP_HTTP_TOKEN to a long random bearer token (openssl rand -hex 32), bind HOST=127.0.0.1, or set MCP_ALLOW_UNAUTHENTICATED=1 only behind a trusted authenticating proxy',
  );
}

export function loadConfig(env: Record<string, string | undefined> = process.env): StudioConfig {
  const studioRoot = env.STUDIO_ROOT;
  if (!studioRoot) {
    throw errValidation('STUDIO_ROOT is not set', 'set the STUDIO_ROOT env var to your studio folder, then retry');
  }
  const transportEnv = (env.MCP_TRANSPORT || '').toLowerCase();
  const mcpTransport = transportEnv === 'sse' || transportEnv === 'http' ? 'sse' : 'stdio';
  const parsedPort = Number(env.PORT);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const host = env.HOST || '127.0.0.1';
  const r2Configured = Boolean(
    env.R2_ACCOUNT_ID?.trim() && env.R2_ACCESS_KEY_ID?.trim() && env.R2_SECRET_ACCESS_KEY?.trim(),
  );

  return {
    studioRoot,
    geminiApiKey: env.GEMINI_API_KEY || undefined,
    googleApplicationCredentials: env.GOOGLE_APPLICATION_CREDENTIALS || undefined,
    gcpProjectId: env.GCP_PROJECT_ID || undefined,
    vertexLocation: env.VERTEX_LOCATION || 'us-central1',
    vultrApiKey: env.VULTR_INFERENCE_API_KEY || undefined,
    elevenLabsApiKey: env.ELEVENLABS_API_KEY || undefined,
    freesoundApiKey: env.FREESOUND_API_KEY || undefined,
    syncLabsApiKey: env.SYNC_API_KEY || env.SYNCLABS_API_KEY || undefined,
    r2Configured,
    studioLive: env.STUDIO_LIVE === '1',
    mcpTransport,
    port,
    host,
  };
}
