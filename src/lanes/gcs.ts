// src/lanes/gcs.ts — shared gs:// URI parsing + GCS JSON API download URL.
//
// Both Omni and Vertex video lanes download rendered mp4s from GCS. The URI
// returned by the API may already be percent-encoded (out%201.mp4); encoding
// it again yields %2520 and a 404. Normalize decode → encode once here.

export interface GcsLocation {
  bucket: string;
  object: string;
}

/** Parse a gs://bucket/object URI. Returns undefined for malformed URIs
 *  (missing bucket or object, non-gs scheme). */
export function parseGcsUri(uri: string): GcsLocation | undefined {
  if (!uri.startsWith('gs://')) return undefined;
  const rest = uri.slice('gs://'.length);
  const slash = rest.indexOf('/');
  if (slash <= 0 || slash === rest.length - 1) return undefined;
  const bucket = rest.slice(0, slash);
  const object = rest.slice(slash + 1);
  if (!bucket || !object) return undefined;
  return { bucket, object };
}

/** Encode an object path for the GCS JSON API path segment, normalizing any
 *  pre-existing percent-encoding so %20 is not double-encoded to %2520. */
export function encodeGcsObjectPath(object: string): string {
  let decoded = object;
  try {
    decoded = decodeURIComponent(object);
  } catch {
    // Malformed percent sequence — encode the raw string as-is.
  }
  return encodeURIComponent(decoded);
}

/** Build the authenticated GCS JSON API media download URL for a gs:// URI. */
export function gcsDownloadUrl(uri: string): string | undefined {
  const loc = parseGcsUri(uri);
  if (!loc) return undefined;
  return `https://storage.googleapis.com/download/storage/v1/b/${encodeURIComponent(loc.bucket)}/o/${encodeGcsObjectPath(loc.object)}?alt=media`;
}

/** True when a configured OMNI_GCS_URI is a valid gs://bucket/prefix/ prefix. */
export function isValidGcsPrefix(uri: string): boolean {
  return /^gs:\/\/[^/]+\/.+\/$/.test(uri);
}
