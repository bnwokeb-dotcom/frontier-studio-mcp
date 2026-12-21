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

  it('requires MCP_HTTP_TOKEN in compose with a quoted env entry that YAML parses as one string', async () => {
    const compose = await readFile('docker-compose.yml', 'utf8');
    // Unquoted `: ` inside the ${:?} message would parse the entry as a mapping.
    expect(compose).toContain('"MCP_HTTP_TOKEN=${MCP_HTTP_TOKEN:?MCP_HTTP_TOKEN is required (openssl rand -hex 32)}"');
    expect(compose).not.toMatch(/^\s+-\s+MCP_HTTP_TOKEN=\$\{[^"]*:\s/m);
  });
});
