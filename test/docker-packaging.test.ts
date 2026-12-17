import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('production container packaging', () => {
  it('includes the runtime catalogs used by sound search and continuity checks', async () => {
    const dockerfile = await readFile('Dockerfile', 'utf8');
    const runner = dockerfile.split('FROM node:20-alpine AS runner')[1];
    expect(runner).toMatch(/^COPY\s+data\s+\.\/data\s*$/m);
    await expect(readFile('data/sfx_kit_catalog.json', 'utf8')).resolves.toContain('sounds');
    await expect(readFile('data/direction_traps.json', 'utf8')).resolves.toBeTruthy();
  });
});
