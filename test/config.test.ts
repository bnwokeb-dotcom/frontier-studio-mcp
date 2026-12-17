import { describe, it, expect } from 'vitest';
import { loadConfig } from '../src/config.js';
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

describe('HTTP listener defaults', () => {
  it('binds to loopback unless a host is explicitly provided', () => {
    expect(createHttpServer({ studioRoot: '/studio' }).host).toBe('127.0.0.1');
    expect(createHttpServer({ studioRoot: '/studio', host: '0.0.0.0' }).host).toBe('0.0.0.0');
  });
});
