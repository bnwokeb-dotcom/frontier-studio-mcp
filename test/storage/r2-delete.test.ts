// test/storage/r2-delete.test.ts — SigV4 DELETE object + idempotent 404.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { deleteR2Object, type R2FetchLike } from '../../src/storage/r2.js';

const ENV_KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'R2_PUBLIC_DOMAIN'] as const;

describe('deleteR2Object', () => {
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

  it('sends a SigV4-signed DELETE and reports deleted', async () => {
    const calls: Array<{ url: string; init?: { method?: string; headers?: Record<string, string> } }> = [];
    const fetchFn: R2FetchLike = async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 204, text: async () => '' };
    };
    const res = await deleteR2Object('/deliver/channel-1/clip.mp4', fetchFn);
    expect(res).toEqual({ deleted: true, alreadyAbsent: false });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://acct123.r2.cloudflarestorage.com/renders/deliver/channel-1/clip.mp4');
    expect(calls[0].init?.method).toBe('DELETE');
    const headers = calls[0].init?.headers ?? {};
    expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(headers['x-amz-content-sha256']).toBe(createHash('sha256').update('').digest('hex'));
    expect(headers['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/);
  });

  it('treats 404 as already absent (idempotent)', async () => {
    const fetchFn: R2FetchLike = async () => ({ ok: false, status: 404, text: async () => 'NoSuchKey' });
    expect(await deleteR2Object('deliver/x.mp4', fetchFn)).toEqual({ deleted: false, alreadyAbsent: true });
  });

  it('throws LANE_DOWN on non-404 failure and AUTH when unconfigured', async () => {
    const fetchFn: R2FetchLike = async () => ({ ok: false, status: 500, text: async () => 'oops' });
    await expect(deleteR2Object('deliver/x.mp4', fetchFn)).rejects.toMatchObject({ code: 'LANE_DOWN' });
    delete process.env.R2_ACCOUNT_ID;
    await expect(deleteR2Object('deliver/x.mp4', fetchFn)).rejects.toMatchObject({ code: 'AUTH' });
  });

  it('throws VALIDATION on an empty key', async () => {
    const fetchFn: R2FetchLike = async () => ({ ok: true, status: 204, text: async () => '' });
    await expect(deleteR2Object('///', fetchFn)).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});
