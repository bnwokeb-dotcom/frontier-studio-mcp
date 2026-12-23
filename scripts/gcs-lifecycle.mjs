// scripts/gcs-lifecycle.mjs — apply a GCS bucket lifecycle rule for Omni renders.
//
// Omni video delivery with delivery=uri writes finished renders to
// gs://<bucket>/omni/...; without a lifecycle rule the bucket grows forever.
// This script PATCHes the bucket's lifecycle config and verifies it with GET.
//
// Usage:
//   node scripts/gcs-lifecycle.mjs [--bucket <name>] [--age-days 7]
//        [--prefix omni/] [--credentials <adc.json>] [--dry-run]
//
// Env (never printed):
//   GOOGLE_APPLICATION_CREDENTIALS  path to ADC JSON (authorized_user or service_account)
//   OMNI_GCS_URI                    fallback gs://<bucket>/<prefix> when --bucket omitted
//
// Logs go to stderr; the resulting lifecycle JSON goes to stdout.

import { readFile } from 'node:fs/promises';
import { createSign } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

const STORAGE_API = 'https://storage.googleapis.com/storage/v1';

function log(message) {
  console.error(`[gcs-lifecycle] ${message}`);
}

function fail(message, code = 2) {
  console.error(`[gcs-lifecycle] ERROR: ${message}`);
  process.exit(code);
}

function defaultCredentialsPath() {
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
    return process.env.GOOGLE_APPLICATION_CREDENTIALS.trim();
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
    return join(appData, 'gcloud', 'application_default_credentials.json');
  }
  return join(homedir(), '.config', 'gcloud', 'application_default_credentials.json');
}

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Refresh an access token from an ADC JSON file (authorized_user or service_account). */
export async function getAdcAccessToken({ credentialsPath, fetchImpl = fetch, now = () => Math.floor(Date.now() / 1000) } = {}) {
  const path = credentialsPath || defaultCredentialsPath();
  let creds;
  try {
    creds = JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    throw new Error(`cannot read ADC credentials at ${path}: ${e.message}`);
  }

  if (creds.type === 'authorized_user') {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: creds.client_id,
      client_secret: creds.client_secret,
      refresh_token: creds.refresh_token,
    });
    const res = await fetchImpl(creds.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`ADC token refresh failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
    const json = await res.json();
    if (!json.access_token) throw new Error('ADC token refresh returned no access_token');
    return { accessToken: json.access_token, expiresIn: json.expires_in ?? null };
  }

  if (creds.type === 'service_account') {
    const tokenUri = creds.token_uri || 'https://oauth2.googleapis.com/token';
    const iat = now();
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claim = base64url(
      JSON.stringify({
        iss: creds.client_email,
        scope: 'https://www.googleapis.com/auth/devstorage.read_write',
        aud: tokenUri,
        iat,
        exp: iat + 3600,
      }),
    );
    const unsigned = `${header}.${claim}`;
    const signer = createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const signature = signer.sign(creds.private_key).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const assertion = `${unsigned}.${signature}`;
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    });
    const res = await fetchImpl(tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`ADC service-account token exchange failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }
    const json = await res.json();
    if (!json.access_token) throw new Error('ADC service-account token exchange returned no access_token');
    return { accessToken: json.access_token, expiresIn: json.expires_in ?? null };
  }

  throw new Error(`unsupported ADC credentials type: ${creds.type ?? 'unknown'}`);
}

export function buildLifecycleRule({ ageDays = 7, prefix = 'omni/' } = {}) {
  return {
    lifecycle: {
      rule: [
        {
          action: { type: 'Delete' },
          condition: { age: ageDays, matchesPrefix: [prefix] },
        },
      ],
    },
  };
}

/**
 * Apply (PATCH) and verify (GET) the bucket lifecycle rule.
 * Injectable fetchImpl/getToken make this unit-testable without network/ADC.
 */
export async function setBucketLifecycle({
  bucket,
  ageDays = 7,
  prefix = 'omni/',
  fetchImpl = fetch,
  getToken = () => getAdcAccessToken({ fetchImpl }),
  dryRun = false,
  apiBase = STORAGE_API,
} = {}) {
  if (!bucket) throw new Error('bucket is required');
  if (!Number.isInteger(ageDays) || ageDays < 1) throw new Error('ageDays must be an integer >= 1');
  const payload = buildLifecycleRule({ ageDays, prefix });
  const url = `${apiBase}/b/${encodeURIComponent(bucket)}?fields=lifecycle`;

  if (dryRun) {
    return { ok: true, dry_run: true, bucket, url, body: payload };
  }

  const token = typeof getToken === 'function' ? await getToken() : getToken;
  const accessToken = typeof token === 'string' ? token : token?.accessToken;
  if (!accessToken) throw new Error('no access token available');

  const headers = {
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json',
  };

  const patchRes = await fetchImpl(url, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(payload),
  });
  if (!patchRes.ok) {
    const text = await patchRes.text().catch(() => '');
    throw new Error(`GCS lifecycle PATCH failed (HTTP ${patchRes.status}): ${text.slice(0, 300)}`);
  }
  await patchRes.text().catch(() => '');

  const getRes = await fetchImpl(url, { method: 'GET', headers: { authorization: headers.authorization } });
  if (!getRes.ok) {
    const text = await getRes.text().catch(() => '');
    throw new Error(`GCS lifecycle GET verify failed (HTTP ${getRes.status}): ${text.slice(0, 300)}`);
  }
  const verified = await getRes.json();
  return { ok: true, bucket, url, body: payload, lifecycle: verified.lifecycle ?? null };
}

function parseGcsUri(uri) {
  const m = /^gs:\/\/([^/]+)\/?(.*)$/.exec(String(uri ?? '').trim());
  if (!m) return null;
  return { bucket: m[1], prefix: m[2] || 'omni/' };
}

async function main() {
  const args = process.argv.slice(2);
  const opts = {
    bucket: null,
    ageDays: 7,
    prefix: null,
    credentials: null,
    dryRun: false,
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const next = () => {
      const v = args[++i];
      if (v === undefined) fail(`${a} requires a value`);
      return v;
    };
    if (a === '--bucket') opts.bucket = next();
    else if (a === '--age-days') opts.ageDays = Number(next());
    else if (a === '--prefix') opts.prefix = next();
    else if (a === '--credentials') opts.credentials = next();
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/gcs-lifecycle.mjs [--bucket <name>] [--age-days 7] [--prefix omni/] [--credentials <adc.json>] [--dry-run]');
      return;
    } else fail(`unknown argument: ${a}`);
  }

  const fromUri = parseGcsUri(process.env.OMNI_GCS_URI);
  const bucket = opts.bucket || fromUri?.bucket;
  const prefix = opts.prefix ?? fromUri?.prefix ?? 'omni/';
  if (!bucket) fail('--bucket is required (or set OMNI_GCS_URI=gs://<bucket>/omni/)');
  if (!Number.isInteger(opts.ageDays) || opts.ageDays < 1) fail('--age-days must be an integer >= 1');

  log(`bucket ${bucket} prefix ${prefix} age ${opts.ageDays}d${opts.dryRun ? ' (dry-run)' : ''}`);
  const result = await setBucketLifecycle({
    bucket,
    ageDays: opts.ageDays,
    prefix,
    dryRun: opts.dryRun,
    getToken: () => getAdcAccessToken({ credentialsPath: opts.credentials ?? undefined }),
  });
  console.log(JSON.stringify(result, null, 2));
}

const isMain = process.argv[1] && /gcs-lifecycle\.mjs$/i.test(process.argv[1].replace(/\\/g, '/'));
if (isMain) {
  main().catch((e) => fail(e?.message ?? String(e), 1));
}
