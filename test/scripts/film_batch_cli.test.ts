// test/scripts/film_batch_cli.test.ts — CLI dry-run + fake MCP server end-to-end.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile as execFileCb } from 'node:child_process';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { normalizeShotRow } from '../../scripts/film-pipeline.mjs';

const execFile = promisify(execFileCb);
const REPO = process.cwd();
const NODE = process.execPath;

function readBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => (raw += c.toString()));
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

describe('film-batch CLI', () => {
  let server: Server;
  let baseUrl: string;
  let nextSummary: Record<string, unknown> = {};

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      if (req.method === 'DELETE') {
        res.writeHead(200);
        res.end();
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405);
        res.end();
        return;
      }
      const body = await readBody(req);
      if (body.method === 'initialize') {
        res.setHeader('mcp-session-id', 'cli-sess');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '0' } },
          }),
        );
        return;
      }
      if (body.method === 'notifications/initialized') {
        res.writeHead(202);
        res.end();
        return;
      }
      if (body.method === 'tools/call') {
        const name = body.params?.name;
        const payload = name === 'render_batch' ? nextSummary : { ok: true, output_rough_cut: '/data/studio/films/f/renders/rough_cut.mp4' };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { content: [{ type: 'text', text: JSON.stringify(payload) }] },
          }),
        );
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('no address');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('prints a dry-run plan without touching the network', async () => {
    const { stdout } = await execFile(NODE, [
      join(REPO, 'scripts', 'film-batch.mjs'),
      '--film-id',
      'demo_film',
      '--shots',
      's01,s02',
      '--concurrency',
      '3',
      '--max-retakes',
      '1',
      '--assemble',
      '--dry-run',
    ]);
    const plan = JSON.parse(stdout);
    expect(plan.mode).toBe('dry-run');
    expect(plan.film_id).toBe('demo_film');
    expect(plan.tool).toBe('render_batch');
    expect(plan.arguments).toMatchObject({
      film_id: 'demo_film',
      lane: 'omni',
      quality: 'standard',
      concurrency: 3,
      max_retakes: 1,
      shot_ids: ['s01', 's02'],
    });
    expect(plan.assemble).toEqual({ film_id: 'demo_film', apply: true });
  });

  it('calls render_batch over Streamable HTTP and prints the summary', async () => {
    nextSummary = { film_id: 'demo_film', total: 2, submitted: 2, completed: 2, failed: 0, rejected: 0, skipped: 0, total_cost_usd: 0.6, budget_exceeded: false };
    const { stdout, stderr } = await execFile(NODE, [
      join(REPO, 'scripts', 'film-batch.mjs'),
      '--url',
      baseUrl,
      '--token',
      'tok-cli',
      '--film-id',
      'demo_film',
      '--concurrency',
      '2',
    ]);
    const out = JSON.parse(stdout);
    expect(out.completed).toBe(2);
    expect(out.total_cost_usd).toBeCloseTo(0.6, 6);
    expect(stderr).toContain('[film-batch] endpoint');
    expect(stderr).not.toContain('tok-cli');
  });

  it('exits 1 when shots fail unless --allow-partial is passed', async () => {
    nextSummary = { film_id: 'demo_film', total: 1, submitted: 1, completed: 0, failed: 1, rejected: 0, skipped: 0, total_cost_usd: 0, budget_exceeded: false };
    await expect(
      execFile(NODE, [join(REPO, 'scripts', 'film-batch.mjs'), '--url', baseUrl, '--film-id', 'demo_film']),
    ).rejects.toMatchObject({ code: 1 });

    const { stdout } = await execFile(NODE, [
      join(REPO, 'scripts', 'film-batch.mjs'),
      '--url',
      baseUrl,
      '--film-id',
      'demo_film',
      '--allow-partial',
    ]);
    expect(JSON.parse(stdout).failed).toBe(1);
  });

  it('film-pipeline dry-run includes optional render and assemble stages', async () => {
    const { stdout } = await execFile(NODE, [
      join(REPO, 'scripts', 'film-pipeline.mjs'),
      '--film-id',
      'demo_film',
      '--title',
      'Demo',
      '--logline',
      'A test.',
      '--deliver-channel',
      'chan_1',
      '--budget-usd',
      '25',
      '--render',
      '--concurrency',
      '4',
      '--dry-run',
    ]);
    const plan = JSON.parse(stdout);
    expect(plan.mode).toBe('dry-run');
    expect(plan.stages).toContain('render_batch');
    expect(plan.stages).toContain('film_assemble');
    expect(plan.render).toMatchObject({ film_id: 'demo_film', lane: 'omni', quality: 'standard', concurrency: 4 });
  });

  it('normalizes camelCase shot rows to snake_case', () => {
    expect(
      normalizeShotRow({
        id: 'sh_1',
        sequence: 'seq_01',
        action: 'beat',
        geoBlock: 'g',
        durationS: 4,
        chainFromShotId: 'sh_0',
        audioBlock: { dialogue: [] },
        aspectRatio: '16:9',
      }),
    ).toEqual({
      id: 'sh_1',
      sequence: 'seq_01',
      action: 'beat',
      geo_block: 'g',
      duration_s: 4,
      chain_from_shot_id: 'sh_0',
      audio_block: { dialogue: [] },
      aspect_ratio: '16:9',
    });
  });
});
