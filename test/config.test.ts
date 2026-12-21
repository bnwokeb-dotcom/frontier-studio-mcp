import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadConfig, isLoopbackHost, assertSseTransportSecured } from '../src/config.js';
import { StudioError } from '../src/errors.js';
import { createHttpServer } from '../src/http.js';

describe('loadConfig', () => {
  it('loads studioRoot and flags from env', () => {
    const cfg = loadConfig({
      STUDIO_ROOT: 'C:/tmp/studio',
      GEMINI_API_KEY: 'k1',
      VULTR_INFERENCE_API_KEY: 'vk1',
      STUDIO_LIVE: '1',
    });
    expect(cfg.studioRoot).toBe('C:/tmp/studio');
    expect(cfg.geminiApiKey).toBe('k1');
    expect(cfg.vultrApiKey).toBe('vk1');
    expect(cfg.studioLive).toBe(true);
    expect(cfg.mcpTransport).toBe('stdio');
    expect(cfg.port).toBe(3000);
    expect(cfg.host).toBe('127.0.0.1');
  });

  it('parses custom MCP_TRANSPORT, PORT, and HOST', () => {
    const cfg = loadConfig({
      STUDIO_ROOT: '/studio',
      MCP_TRANSPORT: 'sse',
      PORT: '8080',
      HOST: '0.0.0.0',
    });
    expect(cfg.mcpTransport).toBe('sse');
    expect(cfg.port).toBe(8080);
    expect(cfg.host).toBe('0.0.0.0');
  });
  it('refuses to start without STUDIO_ROOT, naming the fix', () => {
    expect(() => loadConfig({})).toThrow(StudioError);
    try {
      loadConfig({});
    } catch (e) {
      const err = e as StudioError;
      expect(err.code).toBe('VALIDATION');
      expect(err.nextAction).toMatch(/STUDIO_ROOT/);
    }
  });
});

describe('loopback detection', () => {
  it('treats loopback hosts as local', () => {
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('127.5.0.1')).toBe(true);
    expect(isLoopbackHost('localhost')).toBe(true);
    expect(isLoopbackHost('::1')).toBe(true);
    expect(isLoopbackHost('[::1]')).toBe(true);
  });

  it('treats wildcard and public hosts as remote', () => {
    expect(isLoopbackHost('0.0.0.0')).toBe(false);
    expect(isLoopbackHost('192.168.1.10')).toBe(false);
    expect(isLoopbackHost('studio.example.com')).toBe(false);
    expect(isLoopbackHost('')).toBe(false);
  });

  it('rejects loopback lookalikes that are not literal loopback addresses', () => {
    expect(isLoopbackHost('127.evil.com')).toBe(false);
    expect(isLoopbackHost('127.0.0.1.nip.io')).toBe(false);
    expect(isLoopbackHost('127.999.0.1')).toBe(false);
    expect(isLoopbackHost('localhost.evil.com')).toBe(false);
    expect(isLoopbackHost('127.')).toBe(false);
    expect(isLoopbackHost('127.0.0.1:3000')).toBe(false);
    expect(isLoopbackHost('0x7f000001')).toBe(false);
  });

  it('accepts canonical loopback spellings', () => {
    expect(isLoopbackHost('localhost.')).toBe(true);
    expect(isLoopbackHost('LOCALHOST')).toBe(true);
    expect(isLoopbackHost('::ffff:127.0.0.1')).toBe(true);
  });
});

describe('assertSseTransportSecured', () => {
  const base = { mcpTransport: 'sse' as const, host: '0.0.0.0' };

  it('refuses a non-loopback SSE bind with no token and no opt-out', () => {
    expect(() => assertSseTransportSecured(base, {})).toThrow(StudioError);
    try {
      assertSseTransportSecured(base, {});
    } catch (e) {
      expect((e as StudioError).nextAction).toMatch(/MCP_HTTP_TOKEN/);
    }
  });

  it('allows a loopback SSE bind without a token', () => {
    expect(() => assertSseTransportSecured({ mcpTransport: 'sse', host: '127.0.0.1' }, {})).not.toThrow();
  });

  it('allows a non-loopback SSE bind when a token is set', () => {
    expect(() => assertSseTransportSecured(base, { MCP_HTTP_TOKEN: 'test-token-1234567890' })).not.toThrow();
  });

  it('refuses a trivially short token, naming the minimum length', () => {
    expect(() => assertSseTransportSecured(base, { MCP_HTTP_TOKEN: 'abc' })).toThrow(StudioError);
    try {
      assertSseTransportSecured(base, { MCP_HTTP_TOKEN: 'abc' });
    } catch (e) {
      expect((e as StudioError).nextAction).toMatch(/16/);
    }
    expect(() => assertSseTransportSecured(base, { MCP_HTTP_TOKEN: '   ' })).toThrow(StudioError);
  });

  it('enforces the token minimum whenever a token is present, loopback or opt-out notwithstanding', () => {
    expect(() => assertSseTransportSecured({ mcpTransport: 'sse', host: '127.0.0.1' }, { MCP_HTTP_TOKEN: 'abc' })).toThrow(StudioError);
    expect(() => assertSseTransportSecured(base, { MCP_HTTP_TOKEN: 'abc', MCP_ALLOW_UNAUTHENTICATED: '1' })).toThrow(StudioError);
  });

  it('allows a non-loopback SSE bind under the explicit unauthenticated opt-out', () => {
    expect(() => assertSseTransportSecured(base, { MCP_ALLOW_UNAUTHENTICATED: '1' })).not.toThrow();
  });

  it('never blocks stdio transport', () => {
    expect(() => assertSseTransportSecured({ mcpTransport: 'stdio', host: '0.0.0.0' }, {})).not.toThrow();
  });
});

describe('HTTP listener defaults', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('binds to loopback unless a host is explicitly provided', () => {
    expect(createHttpServer({ studioRoot: '/studio' }).host).toBe('127.0.0.1');
    vi.stubEnv('MCP_ALLOW_UNAUTHENTICATED', '1');
    expect(createHttpServer({ studioRoot: '/studio', host: '0.0.0.0' }).host).toBe('0.0.0.0');
  });

  it('refuses a non-loopback createHttpServer without token or opt-out', () => {
    vi.stubEnv('MCP_HTTP_TOKEN', '');
    vi.stubEnv('MCP_ALLOW_UNAUTHENTICATED', '');
    expect(() => createHttpServer({ studioRoot: '/studio', host: '0.0.0.0' })).toThrow(StudioError);
  });
});
