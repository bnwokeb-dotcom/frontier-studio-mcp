// test/scripts/gcs_lifecycle.test.ts — GCS lifecycle PATCH/verify + ADC token refresh.
import { describe, it, expect } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildLifecycleRule,
  getAdcAccessToken,
  setBucketLifecycle,
} from '../../scripts/gcs-lifecycle.mjs';

describe('gcs-lifecycle', () => {
  it('builds the Delete rule for the omni/ prefix', () => {
    expect(buildLifecycleRule({ ageDays: 7, prefix: 'omni/' })).toEqual({
      lifecycle: {
        rule: [
          {
            action: { type: 'Delete' },
            condition: { age: 7, matchesPrefix: ['omni/'] },
          },
        ],
      },
    });
  });

  it('PATCHes the bucket lifecycle and verifies with GET', async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];
    const fakeFetch = async (url: string, init: any = {}) => {
      calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
      if ((init.method ?? 'GET') === 'PATCH') {
        return new Response(JSON.stringify({ lifecycle: JSON.parse(init.body).lifecycle }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          lifecycle: { rule: [{ action: { type: 'Delete' }, condition: { age: 7, matchesPrefix: ['omni/'] } }] },
        }),
        { status: 200 },
      );
    };
    const res = await setBucketLifecycle({
      bucket: 'toolzhub-studio-omni',
      ageDays: 7,
      prefix: 'omni/',
      fetchImpl: fakeFetch as typeof fetch,
      getToken: async () => ({ accessToken: 'tok-abc' }),
    });
    expect(res.ok).toBe(true);
    expect(res.bucket).toBe('toolzhub-studio-omni');
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe('https://storage.googleapis.com/storage/v1/b/toolzhub-studio-omni?fields=lifecycle');
    expect(calls[0].method).toBe('PATCH');
    expect(calls[0].headers.authorization).toBe('Bearer tok-abc');
    expect(JSON.parse(calls[0].body!)).toEqual(buildLifecycleRule({ ageDays: 7, prefix: 'omni/' }));
    expect(calls[1].method).toBe('GET');
    expect((res.lifecycle as any).rule[0].condition.age).toBe(7);
  });

  it('dry-run does not call fetch or token refresh', async () => {
    let fetched = 0;
    let tokenCalls = 0;
    const res = await setBucketLifecycle({
      bucket: 'b',
      dryRun: true,
      fetchImpl: (async () => {
        fetched += 1;
        return new Response('{}');
      }) as typeof fetch,
      getToken: async () => {
        tokenCalls += 1;
        return { accessToken: 'x' };
      },
    });
    expect(res).toMatchObject({ ok: true, dry_run: true, bucket: 'b' });
    expect(fetched).toBe(0);
    expect(tokenCalls).toBe(0);
  });

  it('refreshes an authorized_user ADC token from the credential file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fsm-adc-'));
    try {
      const credPath = join(dir, 'adc.json');
      await writeFile(
        credPath,
        JSON.stringify({
          type: 'authorized_user',
          client_id: 'cid',
          client_secret: 'csecret',
          refresh_token: 'rtok',
          token_uri: 'https://oauth2.googleapis.com/token',
        }),
      );
      let seenUrl = '';
      let seenBody = '';
      const fakeFetch = async (url: string, init: any = {}) => {
        seenUrl = url;
        seenBody = String(init.body ?? '');
        return new Response(JSON.stringify({ access_token: 'fresh-token', expires_in: 3599 }), { status: 200 });
      };
      const tok = await getAdcAccessToken({ credentialsPath: credPath, fetchImpl: fakeFetch as typeof fetch });
      expect(tok.accessToken).toBe('fresh-token');
      expect(tok.expiresIn).toBe(3599);
      expect(seenUrl).toBe('https://oauth2.googleapis.com/token');
      expect(seenBody).toContain('grant_type=refresh_token');
      expect(seenBody).toContain('refresh_token=rtok');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('throws a readable error when ADC file is missing', async () => {
    await expect(
      getAdcAccessToken({ credentialsPath: join(tmpdir(), 'definitely-missing-adc.json') }),
    ).rejects.toThrow(/cannot read ADC credentials/);
  });
});
