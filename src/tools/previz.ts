// src/tools/previz.ts — Blender previz tools over the GCS job queue.
// Management model (operator-confirmed topology): Colab T4 renders previz
// (VPS has no GPU), file-based handoff via gs://adlab-render-jobs,
// MCP on the VPS submits/fetches and verifies outputs. No live sockets.
import { z } from 'zod';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { studioPaths } from '../store/paths.js';
import { initStudio, getActiveFilm } from '../store/studio.js';
import { filmMetaOrThrow } from '../store/film.js';
import { shotShow } from '../store/shot.js';
import { writeJsonAtomic } from '../store/fs.js';
import { loadAuthorizedUserCreds, refreshAdcAccessToken } from '../lanes/adc.js';
import { errAuth, errLaneDown, errNotFound, errValidation } from '../errors.js';
import { probeMedia } from '../qa/critic.js';
import { buildPrevizRequest, PREVIZ_MOVES } from '../previz/queue.js';
import { guard, out } from './registry.js';

function bucketName(): string {
  return process.env.PREVIZ_BUCKET?.trim() || 'adlab-render-jobs';
}

async function storageToken(): Promise<string> {
  const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (!credsPath) {
    throw errAuth('GOOGLE_APPLICATION_CREDENTIALS is not set', 'point it at the ADC authorized_user file for the GCS previz queue');
  }
  const creds = await loadAuthorizedUserCreds(credsPath);
  const tok = await refreshAdcAccessToken(creds, fetch as never);
  return tok.access_token;
}

async function storageFetch(path: string, init?: { method?: string; body?: string; contentType?: string }): Promise<{ ok: boolean; status: number; text: string; buffer?: Buffer }> {
  const token = await storageToken();
  const res = await fetch(`https://storage.googleapis.com${path}`, {
    method: init?.method ?? 'GET',
    headers: { authorization: `Bearer ${token}`, ...(init?.contentType ? { 'content-type': init.contentType } : {}) },
    body: init?.body,
  });
  if (path.includes('/download/')) {
    const buf = res.ok && typeof (res as { arrayBuffer?: unknown }).arrayBuffer === 'function'
      ? Buffer.from(await (res as { arrayBuffer(): Promise<ArrayBuffer> }).arrayBuffer())
      : undefined;
    return { ok: res.ok, status: res.status, text: '', buffer: buf };
  }
  return { ok: res.ok, status: res.status, text: await res.text() };
}

export function registerPrevizTools(server: McpServer, studioRoot: string): void {
  const paths = studioPaths(studioRoot);
  const previzDir = (filmId: string, jobId: string) => join(paths.rendersDir(filmId), 'previz', jobId);

  server.tool(
    'previz_submit',
    'Queues a Blender previz render (Colab T4 worker) for a shot: writes jobs/<id>/request.json to the GCS render queue and records it locally. Returns job_id for previz_fetch. Zero generation cost (previz is blockout, not final render).',
    {
      film_id: z.string().optional(),
      shot_id: z.string(),
      move: z.enum(PREVIZ_MOVES),
      frames: z.number().int().optional(),
      fps: z.number().int().optional(),
      aspect_ratio: z.string().optional(),
      scene_uri: z.string().optional(),
    },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        if (!filmId) throw errNotFound('no active film set', 'create one with film_create or pass film_id explicitly');
        await filmMetaOrThrow(paths, filmId);
        const shot = await shotShow(paths, filmId, a.shot_id);
        const request = buildPrevizRequest({
          shotId: shot.id, move: a.move, frames: a.frames, fps: a.fps,
          aspectRatio: a.aspect_ratio ?? shot.aspectRatio ?? '21:9',
          sceneUri: a.scene_uri,
        });
        const jobId = `previz-${shot.id}-${Date.now().toString(36)}`;
        const bucket = bucketName();
        const objectName = `jobs/${jobId}/request.json`;
        const up = await storageFetch(`/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${encodeURIComponent(objectName)}`, {
          method: 'POST', contentType: 'application/json', body: JSON.stringify(request),
        });
        if (!up.ok) {
          throw errLaneDown(`GCS previz queue write failed (${up.status}): ${up.text.slice(0, 200)}`, 'check bucket exists and ADC has storage.objectAdmin on the previz bucket');
        }
        const dir = previzDir(filmId, jobId);
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, 'request.json'), JSON.stringify(request, null, 2));
        await writeJsonAtomic(join(dir, 'status.json'), {
          job_id: jobId, shot_id: shot.id, film_id: filmId, status: 'submitted',
          gcs_uri: `gs://${bucket}/${objectName}`, submitted_at: new Date().toISOString(),
        });
        return out({
          job_id: jobId, shot_id: shot.id, gcs_uri: `gs://${bucket}/${objectName}`,
          status: 'submitted', request,
        });
      }),
  );

  server.tool(
    'previz_fetch',
    'Polls the GCS queue for a previz job: pending until previz.mp4 exists, then downloads previz.mp4 + camera.json into the film renders dir, probes the video, and marks the job done.',
    {
      film_id: z.string().optional(),
      job_id: z.string(),
    },
    async (a) =>
      guard(async () => {
        await initStudio(paths);
        const filmId = a.film_id ?? (await getActiveFilm(paths));
        if (!filmId) throw errNotFound('no active film set', 'create one with film_create or pass film_id explicitly');
        const bucket = bucketName();
        const prefix = `jobs/${a.job_id}/`;
        const list = await storageFetch(`/storage/v1/b/${bucket}/o?prefix=${encodeURIComponent(prefix)}`);
        if (!list.ok) {
          throw errLaneDown(`GCS previz list failed (${list.status}): ${list.text.slice(0, 200)}`, 'check bucket access with ADC credentials');
        }
        const parsed = JSON.parse(list.text || '{}') as { items?: Array<{ name: string }> };
        const names = (parsed.items ?? []).map((i) => i.name);
        const mp4Name = names.find((n) => n.endsWith('previz.mp4'));
        if (!mp4Name) {
          return out({ job_id: a.job_id, status: 'pending', objects: names });
        }
        const dir = previzDir(filmId, a.job_id);
        await mkdir(dir, { recursive: true });
        const download = async (objectName: string): Promise<Buffer | null> => {
          // GCS JSON API needs the WHOLE object name percent-encoded (slash
          // included): joining encoded segments with a literal '/' 404s.
          const seg = encodeURIComponent(objectName);
          const dl = await storageFetch(`/download/storage/v1/b/${bucket}/o/${seg}?alt=media`);
          return dl.ok ? (dl.buffer ?? Buffer.from(dl.text)) : null;
        };
        const mp4 = await download(mp4Name);
        if (!mp4 || mp4.length === 0) throw errLaneDown('previz.mp4 download returned no bytes', 'retry previz_fetch shortly');
        const previzPath = join(dir, 'previz.mp4');
        await writeFile(previzPath, mp4);
        const cameraName = names.find((n) => n.endsWith('camera.json'));
        let cameraPath: string | null = null;
        if (cameraName) {
          const camBytes = await download(cameraName);
          if (camBytes) { cameraPath = join(dir, 'camera.json'); await writeFile(cameraPath, camBytes); }
        }
        const probe = await probeMedia(previzPath);
        if (!probe.hasVideo) {
          throw errLaneDown(`previz.mp4 failed probe verification (${probe.error ?? 'no video stream'})`, 're-run the Colab job or check worker output in the bucket');
        }
        await writeJsonAtomic(join(dir, 'status.json'), {
          job_id: a.job_id, film_id: filmId, status: 'done',
          previz_path: previzPath, camera_path: cameraPath, fetched_at: new Date().toISOString(),
          probe: { width: probe.width, height: probe.height, duration_s: probe.durationS, fps: probe.fps },
        });
        return out({
          job_id: a.job_id, status: 'done', previz_path: previzPath, camera_path: cameraPath,
          probe: { width: probe.width, height: probe.height, duration_s: probe.durationS, fps: probe.fps },
        });
      }),
  );
}
