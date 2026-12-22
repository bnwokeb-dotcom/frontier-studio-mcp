// src/storage/r2.ts — Cloudflare R2 Object Storage Adapter ($0 Egress Video Hosting)
// Connects VIDUXTOOL to Cloudflare R2 via native AWS Signature Version 4 (SigV4) HTTP PUT uploads.

import { createHash, createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { errAuth, errLaneDown, errNotFound, errValidation } from '../errors.js';

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicDomain?: string;
}

export type R2FetchLike = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: Uint8Array | Buffer | string;
  },
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

function encodeRfc3986(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function getR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucketName = process.env.R2_BUCKET_NAME?.trim() || 'viduxtool-renders';
  const publicDomain = process.env.R2_PUBLIC_DOMAIN?.trim() || undefined;

  if (!accountId || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicDomain,
  };
}

export function isR2Configured(): boolean {
  return getR2Config() !== null;
}

/**
 * Signs and uploads a local media file to Cloudflare R2 using AWS Signature Version 4 (S3-compatible PUT).
 */
export async function uploadToR2(
  localPath: string,
  r2Key: string,
  contentType: string = 'video/mp4',
  fetchFn: R2FetchLike = globalThis.fetch as unknown as R2FetchLike,
  link_ttl_seconds?: number,
): Promise<{
  url: string;
  key: string;
  sizeBytes: number;
  signed_url?: string;
  signed_expires_at?: string;
}> {
  const cfg = getR2Config();
  if (!cfg) {
    throw errAuth(
      'Cloudflare R2 credentials are not configured',
      'set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY',
    );
  }

  const cleanKey = r2Key.replace(/^\/+/, '');
  if (!cleanKey) {
    throw errValidation('r2Key is required', 'provide a non-empty R2 object key');
  }

  let fileBytes: Buffer;
  try {
    fileBytes = await readFile(localPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      throw errNotFound(
        `local file not found for R2 upload: ${localPath}`,
        'verify the artifact file exists on disk before calling uploadToR2',
      );
    }
    throw errValidation(
      `failed to read local file for R2 upload: ${(err as Error).message}`,
      'pass a valid readable file path',
    );
  }
  const cleanContentType = contentType.trim() || 'application/octet-stream';

  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const encodedKeySegments = cleanKey.split('/').map(encodeRfc3986).join('/');
  const canonicalUri = `/${encodeRfc3986(cfg.bucketName)}/${encodedKeySegments}`;
  const endpoint = `https://${host}${canonicalUri}`;

  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(fileBytes);

  const canonicalHeaders =
    `content-type:${cleanContentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, 'auto');
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  let res: Awaited<ReturnType<R2FetchLike>>;
  try {
    res = await fetchFn(endpoint, {
      method: 'PUT',
      headers: {
        'content-type': cleanContentType,
        host,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        authorization,
      },
      body: fileBytes,
    });
  } catch (err) {
    throw errLaneDown(
      `Cloudflare R2 upload network error: ${(err as Error).message}`,
      'check R2 endpoint connectivity and credentials',
    );
  }

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw errLaneDown(
      `Cloudflare R2 upload failed (${res.status}): ${errBody}`,
      'verify R2 bucket permissions and API token',
    );
  }

  const cleanDomain = cfg.publicDomain?.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const publicUrl = cleanDomain ? `https://${cleanDomain}/${encodedKeySegments}` : endpoint;

  const result: {
    url: string;
    key: string;
    sizeBytes: number;
    signed_url?: string;
    signed_expires_at?: string;
  } = {
    url: publicUrl,
    key: cleanKey,
    sizeBytes: fileBytes.length,
  };

  if (link_ttl_seconds !== undefined) {
    const expiresAt = new Date(Date.now() + link_ttl_seconds * 1000).toISOString();
    result.signed_url = presignR2GetUrl(cleanKey, link_ttl_seconds);
    result.signed_expires_at = expiresAt;
  }

  return result;
}

/**
 * Builds a presigned GET URL for an R2 object using SigV4 query-string
 * authentication. The URL is valid for `expiresInSeconds` (60..604800).
 *
 * The canonical query string is signed, so changing the expiry changes the
 * signature - that is required by SigV4 and is what makes the link expire.
 */
export function presignR2GetUrl(
  r2Key: string,
  expiresInSeconds: number,
  now: () => Date = () => new Date(),
): string {
  const cfg = getR2Config();
  if (!cfg) {
    throw errAuth(
      'Cloudflare R2 credentials are not configured',
      'set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY',
    );
  }
  if (!Number.isFinite(expiresInSeconds) || expiresInSeconds < 60 || expiresInSeconds > 604800) {
    throw errValidation('expiresInSeconds must be between 60 and 604800', 'pass an expiry within S3 range');
  }
  const cleanKey = r2Key.replace(/^\/+/, '');
  if (!cleanKey) {
    throw errValidation('r2Key is required', 'provide a non-empty R2 object key');
  }

  const amzDate = now().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const encodedKeySegments = cleanKey.split('/').map(encodeRfc3986).join('/');
  const canonicalUri = `/${encodeRfc3986(cfg.bucketName)}/${encodedKeySegments}`;
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;

  const canonicalQuery = [
    'X-Amz-Algorithm=AWS4-HMAC-SHA256',
    `X-Amz-Credential=${encodeRfc3986(cfg.accessKeyId)}/${credentialScope}`,
    `X-Amz-Date=${amzDate}`,
    `X-Amz-Expires=${Math.floor(expiresInSeconds)}`,
    'X-Amz-SignedHeaders=host',
  ].join('&');

  const canonicalRequest = ['GET', canonicalUri, canonicalQuery, `host:${host}\n`, 'host', ''].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, 'auto');
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const cleanDomain = cfg.publicDomain?.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const base = cleanDomain ? `https://${cleanDomain}` : `https://${host}`;
  return `${base}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/**
 * Deletes an R2 object with a SigV4-signed DELETE. Idempotent from the caller's
 * point of view: a 404 means the object is already gone and is treated as
 * success, so a sweeper can retry safely.
 */
export async function deleteR2Object(
  r2Key: string,
  fetchFn: R2FetchLike = globalThis.fetch as unknown as R2FetchLike,
): Promise<{ deleted: boolean; alreadyAbsent: boolean }> {
  const cfg = getR2Config();
  if (!cfg) {
    throw errAuth(
      'Cloudflare R2 credentials are not configured',
      'set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY',
    );
  }

  const cleanKey = r2Key.replace(/^\/+/, '');
  if (!cleanKey) {
    throw errValidation('r2Key is required', 'provide a non-empty R2 object key');
  }

  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const encodedKeySegments = cleanKey.split('/').map(encodeRfc3986).join('/');
  const canonicalUri = `/${encodeRfc3986(cfg.bucketName)}/${encodedKeySegments}`;
  const endpoint = `https://${host}${canonicalUri}`;

  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const emptyHash = sha256Hex('');

  const canonicalHeaders =
    `host:${host}\n` +
    `x-amz-content-sha256:${emptyHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'DELETE',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    emptyHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, 'auto');
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  let res: Awaited<ReturnType<R2FetchLike>>;
  try {
    res = await fetchFn(endpoint, {
      method: 'DELETE',
      headers: {
        host,
        'x-amz-content-sha256': emptyHash,
        'x-amz-date': amzDate,
        authorization,
      },
    });
  } catch (err) {
    throw errLaneDown(
      `Cloudflare R2 delete network error: ${(err as Error).message}`,
      'check R2 endpoint connectivity and credentials',
    );
  }

  if (res.status === 404) {
    return { deleted: false, alreadyAbsent: true };
  }
  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw errLaneDown(
      `Cloudflare R2 delete failed (${res.status}): ${errBody}`,
      'verify R2 bucket permissions and API token',
    );
  }
  return { deleted: true, alreadyAbsent: false };
}
