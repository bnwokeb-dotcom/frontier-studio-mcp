import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { presignR2GetUrl } from '../../src/storage/r2.js';

const ENV_KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'R2_PUBLIC_DOMAIN'] as const;

describe('presignR2GetUrl', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    process.env.R2_ACCOUNT_ID = 'acct123';
    process.env.R2_ACCESS_KEY_ID = 'AKIAEXAMPLE';
    process.env.R2_SECRET_ACCESS_KEY = 'secret-example';
    process.env.R2_BUCKET_NAME = 'renders';
    delete process.env.R2_PUBLIC_DOMAIN;
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('returns a SigV4 query-signed URL with the requested expiry', () => {
    const fixed = new Date('2026-12-22T12:00:00.000Z');
    const url = presignR2GetUrl('deliver/channel-1/master.mp4', 3600, () => fixed);
    const parsed = new URL(url);

    expect(parsed.host).toBe('acct123.r2.cloudflarestorage.com');
    expect(parsed.pathname).toBe('/renders/deliver/channel-1/master.mp4');
    expect(parsed.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(parsed.searchParams.get('X-Amz-Expires')).toBe('3600');
    expect(parsed.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(parsed.searchParams.get('X-Amz-Credential')).toContain('AKIAEXAMPLE/20261222/auto/s3/aws4_request');
    expect(parsed.searchParams.get('X-Amz-Date')).toBe('20261222T120000Z');
    expect(parsed.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes the expiry param when the expiry changes', () => {
    const fixed = new Date('2026-12-22T12:00:00.000Z');
    const a = new URL(presignR2GetUrl('k.mp4', 60, () => fixed)).searchParams.get('X-Amz-Expires');
    const b = new URL(presignR2GetUrl('k.mp4', 3600, () => fixed)).searchParams.get('X-Amz-Expires');
    expect(a).toBe('60');
    expect(b).toBe('3600');
  });

  it('rejects an expiry outside the S3 accepted range', () => {
    expect(() => presignR2GetUrl('k.mp4', 0)).toThrow();
    expect(() => presignR2GetUrl('k.mp4', 604801)).toThrow();
  });

  it('rejects an empty key', () => {
    expect(() => presignR2GetUrl('', 60)).toThrow();
  });

  it('throws when R2 is not configured', () => {
    delete process.env.R2_ACCOUNT_ID;
    expect(() => presignR2GetUrl('k.mp4', 60)).toThrow(/not configured/i);
  });
});
