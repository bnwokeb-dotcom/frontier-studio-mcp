import { describe, it, expect } from 'vitest';
import { createLogger } from '../src/log.js';

function captureStream() {
  const lines: string[] = [];
  return { lines, stream: { write(s: string) { lines.push(s); return true; } } };
}

describe('createLogger', () => {
  it('writes one JSON line per event with ts, level and event fields', () => {
    const { lines, stream } = captureStream();
    const log = createLogger(stream);
    log.info('server.boot', { port: 3000 });
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]);
    expect(parsed.level).toBe('info');
    expect(parsed.event).toBe('server.boot');
    expect(parsed.port).toBe(3000);
    expect(typeof parsed.ts).toBe('string');
    expect(Number.isNaN(Date.parse(parsed.ts))).toBe(false);
  });

  it('supports warn and error levels', () => {
    const { lines, stream } = captureStream();
    const log = createLogger(stream);
    log.warn('http.rate_limited', { retryAfter: 12 });
    log.error('http.mcp_error', { message: 'boom' });
    expect(JSON.parse(lines[0]).level).toBe('warn');
    expect(JSON.parse(lines[1]).level).toBe('error');
    expect(lines).toHaveLength(2);
  });

  it('redacts secret-looking keys at any depth, case-insensitively', () => {
    const { lines, stream } = captureStream();
    const log = createLogger(stream);
    log.info('test.event', {
      token: 'abc123',
      Authorization: 'Bearer xyz',
      nested: { apiKey: 'sk-1', password: 'hunter2', keep: 'visible' },
      list: [{ secret: 's3cr3t' }, { ok: true }],
    });
    const parsed = JSON.parse(lines[0]);
    expect(parsed.token).toBe('[redacted]');
    expect(parsed.Authorization).toBe('[redacted]');
    expect(parsed.nested.apiKey).toBe('[redacted]');
    expect(parsed.nested.password).toBe('[redacted]');
    expect(parsed.nested.keep).toBe('visible');
    expect(parsed.list[0].secret).toBe('[redacted]');
    expect(parsed.list[1].ok).toBe(true);
    expect(lines[0]).not.toContain('abc123');
    expect(lines[0]).not.toContain('hunter2');
  });

  it('redacts variant secret keys (spacing, cookie, session, pwd, bare auth)', () => {
    const { lines, stream } = captureStream();
    const log = createLogger(stream);
    log.info('test.event', {
      'api key': 'SPACEKEY',
      cookie: 'sess=abc',
      sessionId: 'sid-123',
      pwd: 'pw123',
      auth: 'Bearer zz',
      privateKey: '-----BEGIN',
    });
    const parsed = JSON.parse(lines[0]);
    expect(parsed['api key']).toBe('[redacted]');
    expect(parsed.cookie).toBe('[redacted]');
    expect(parsed.sessionId).toBe('[redacted]');
    expect(parsed.pwd).toBe('[redacted]');
    expect(parsed.auth).toBe('[redacted]');
    expect(parsed.privateKey).toBe('[redacted]');
    expect(lines[0]).not.toContain('SPACEKEY');
    expect(lines[0]).not.toContain('sid-123');
  });

  it('scrubs bearer tokens embedded in string values', () => {
    const { lines, stream } = captureStream();
    const log = createLogger(stream);
    log.info('test.event', { message: 'upstream replied 401 for Bearer abcdef123456' });
    expect(lines[0]).not.toContain('abcdef123456');
    expect(JSON.parse(lines[0]).message).toContain('[redacted]');
  });

  it('core record fields win over spoofed field names', () => {
    const { lines, stream } = captureStream();
    const log = createLogger(stream);
    log.info('real.event', { event: 'spoofed', level: 'error', ts: '1970-01-01T00:00:00.000Z' });
    const parsed = JSON.parse(lines[0]);
    expect(parsed.event).toBe('real.event');
    expect(parsed.level).toBe('info');
    expect(parsed.ts).not.toBe('1970-01-01T00:00:00.000Z');
  });

  it('keeps newline-bearing values on one physical line', () => {
    const { lines, stream } = captureStream();
    const log = createLogger(stream);
    log.info('test.event', { message: 'line1\n{"event":"forged"}' });
    expect(lines).toHaveLength(1);
    expect(lines[0].trim().split('\n')).toHaveLength(1);
    expect(JSON.parse(lines[0]).event).toBe('test.event');
  });

  it('serializes Error fields as name+message and survives throwing getters', () => {
    const { lines, stream } = captureStream();
    const log = createLogger(stream);
    const hostile: Record<string, unknown> = { ok: 'visible' };
    Object.defineProperty(hostile, 'boom', { enumerable: true, get() { throw new Error('getter kapow'); } });
    log.error('test.event', { err: new Error('kapow'), hostile });
    const parsed = JSON.parse(lines[0]);
    expect(parsed.err).toEqual({ name: 'Error', message: 'kapow' });
    expect(parsed.hostile.ok).toBe('visible');
    expect(lines[0]).toContain('boom');
  });

  it('drops lines while the stream is backpressured, resuming on drain', () => {
    let writes = 0;
    let drainCb: (() => void) | undefined;
    const stream = {
      write(_s: string) {
        writes++;
        return writes < 2; // second write signals backpressure
      },
      once(event: string, cb: () => void) {
        if (event === 'drain') drainCb = cb;
      },
    };
    const log = createLogger(stream);
    log.info('a.one');
    log.info('a.two');
    log.info('a.three'); // dropped: backpressured
    expect(writes).toBe(2);
    drainCb?.();
    log.info('a.four');
    expect(writes).toBe(3);
  });

  it('never throws on circular or odd field values', () => {
    const { lines, stream } = captureStream();
    const log = createLogger(stream);
    const circular: Record<string, unknown> = { name: 'loop' };
    circular.self = circular;
    expect(() => log.info('test.circular', { circular, n: 42n, u: undefined })).not.toThrow();
    const parsed = JSON.parse(lines[0]);
    expect(parsed.event).toBe('test.circular');
    expect(parsed.n).toBe('42');
  });
});
