// src/qa/auth.ts — Resolve critic credentials for the VLM audit.
//
// Prefers the Gemini API key and adds a Vertex AI (ADC OAuth) fallback when
// credentials + project are configured. The critic itself falls back from an
// exhausted/quota-failed API key to Vertex on auth/quota HTTP statuses.
import { existsSync } from 'node:fs';
import { loadConfig } from '../config.js';
import { loadAuthorizedUserCreds, refreshAdcAccessToken } from '../lanes/adc.js';
import type { CriticVertexAuth } from './critic.js';

export interface CriticAuthBundle {
  criticApiKey?: string;
  criticVertex?: CriticVertexAuth;
}

export async function resolveCriticAuth(studioRoot: string): Promise<CriticAuthBundle> {
  const cfg = loadConfig({ ...process.env, STUDIO_ROOT: studioRoot });
  const apiKey = cfg.geminiApiKey;
  const adcPath = (cfg.googleApplicationCredentials ?? process.env.GOOGLE_APPLICATION_CREDENTIALS)?.trim();
  const projectId = (cfg.gcpProjectId ?? process.env.GCP_PROJECT_ID)?.trim();

  let criticVertex: CriticVertexAuth | undefined;
  if (adcPath && projectId && existsSync(adcPath)) {
    try {
      const creds = await loadAuthorizedUserCreds(adcPath);
      const tok = await refreshAdcAccessToken(creds);
      criticVertex = {
        accessToken: tok.access_token,
        projectId,
        location: process.env.QC_VLM_VERTEX_LOCATION?.trim() || 'global',
      };
    } catch {
      // ADC unavailable — the API-key path still runs; with neither, the audit fails closed.
    }
  }

  return {
    ...(apiKey ? { criticApiKey: apiKey } : {}),
    ...(criticVertex ? { criticVertex } : {}),
  };
}
