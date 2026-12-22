// test/lanes/gcs.test.ts — shared gs:// URI parsing + download URL normalization.
import { describe, it, expect } from 'vitest';
import { parseGcsUri, encodeGcsObjectPath, gcsDownloadUrl, isValidGcsPrefix } from '../../src/lanes/gcs.js';

describe('gcs URI helpers', () => {
  it('parses bucket + object and rejects malformed URIs', () => {
    expect(parseGcsUri('gs://bucket/path/to/out.mp4')).toEqual({ bucket: 'bucket', object: 'path/to/out.mp4' });
    expect(parseGcsUri('gs://bucket')).toBeUndefined();
    expect(parseGcsUri('gs://bucket/')).toBeUndefined();
    expect(parseGcsUri('gs:///object.mp4')).toBeUndefined();
    expect(parseGcsUri('https://bucket/object.mp4')).toBeUndefined();
  });

  it('normalizes pre-encoded object paths without double-encoding', () => {
    expect(encodeGcsObjectPath('omni/out%201.mp4')).toBe('omni%2Fout%201.mp4');
    expect(encodeGcsObjectPath('omni/out 1.mp4')).toBe('omni%2Fout%201.mp4');
    expect(encodeGcsObjectPath('omni/bad%zz.mp4')).toBe('omni%2Fbad%25zz.mp4');
  });

  it('builds the GCS JSON API media download URL', () => {
    expect(gcsDownloadUrl('gs://toolzhub-studio-omni/omni/out%201.mp4')).toBe(
      'https://storage.googleapis.com/download/storage/v1/b/toolzhub-studio-omni/o/omni%2Fout%201.mp4?alt=media',
    );
    expect(gcsDownloadUrl('gs://bucket')).toBeUndefined();
  });

  it('validates a configured gs://bucket/prefix/ prefix', () => {
    expect(isValidGcsPrefix('gs://toolzhub-studio-omni/omni/')).toBe(true);
    expect(isValidGcsPrefix('gs://toolzhub-studio-omni/')).toBe(false);
    expect(isValidGcsPrefix('gs://toolzhub-studio-omni/omni')).toBe(false);
    expect(isValidGcsPrefix('https://toolzhub-studio-omni/omni/')).toBe(false);
  });
});
