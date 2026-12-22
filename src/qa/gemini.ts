// src/qa/gemini.ts — One Gemini transport for the VLM critic and the ASR.
//
// The API key is sent as a header (never in the URL, where it could land in a
// log), and an exhausted key falls through to Vertex AI (ADC OAuth) on
// auth/quota statuses and on network/timeout failures. Pricing is read once
// from the same env vars for both.

export interface GeminiVertexAuth {
  accessToken: string;
  projectId: string;
  /** Vertex location — 'global' (default) or a region such as 'us-central1'. */
  location?: string;
}

export interface GeminiAuth {
  apiKey?: string;
  vertex?: GeminiVertexAuth;
}

export interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

export interface GeminiUsage {
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
}

export interface GeminiJsonResponse {
  text: string;
  usage: GeminiUsage;
}

const FALLBACK_STATUSES = new Set([401, 402, 403, 404, 429]);

export function geminiPricePerMTok(): { inPerMTok: number; outPerMTok: number } {
  const inRaw = Number(process.env.QC_VLM_USD_PER_MTOK_IN);
  const outRaw = Number(process.env.QC_VLM_USD_PER_MTOK_OUT);
  return {
    inPerMTok: Number.isFinite(inRaw) && inRaw >= 0 ? inRaw : 0.5,
    outPerMTok: Number.isFinite(outRaw) && outRaw >= 0 ? outRaw : 3.0,
  };
}

/** Estimated USD for one call, rounded to 6 decimals (sub-cent calls stay visible). */
export function estimateGeminiCostUsd(promptTokens: number, candidateTokens: number): number {
  const price = geminiPricePerMTok();
  return Number(
    (
      (promptTokens / 1_000_000) * price.inPerMTok +
      (candidateTokens / 1_000_000) * price.outPerMTok
    ).toFixed(6),
  );
}

function buildAttempts(auth: GeminiAuth, model: string): Array<{ url: string; headers: Record<string, string> }> {
  const attempts: Array<{ url: string; headers: Record<string, string> }> = [];
  if (auth.apiKey) {
    attempts.push({
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': auth.apiKey },
    });
  }
  if (auth.vertex) {
    const location = auth.vertex.location?.trim() || 'global';
    const host = location === 'global' ? 'aiplatform.googleapis.com' : `${location}-aiplatform.googleapis.com`;
    attempts.push({
      url: `https://${host}/v1/projects/${encodeURIComponent(auth.vertex.projectId)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(model)}:generateContent`,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${auth.vertex.accessToken}` },
    });
  }
  return attempts;
}

/**
 * Calls Gemini generateContent with JSON output, falling back from the API key
 * to Vertex on auth/quota statuses and on network/timeout errors. Throws on
 * every other failure (or when the last attempt fails).
 */
export async function callGeminiJson(opts: {
  auth: GeminiAuth;
  model: string;
  parts: GeminiPart[];
  schema?: unknown;
  label?: string;
}): Promise<GeminiJsonResponse> {
  const label = opts.label ?? 'Gemini';
  const attempts = buildAttempts(opts.auth, opts.model);
  if (attempts.length === 0) {
    throw new Error(`no ${label} credentials configured`);
  }

  const requestBody = JSON.stringify({
    contents: [{ role: 'user', parts: opts.parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      ...(opts.schema !== undefined ? { responseSchema: opts.schema } : {}),
    },
  });

  let res: Response | undefined;
  let lastError = '';
  const timeoutRaw = Number(process.env.QC_VLM_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw >= 1000 ? timeoutRaw : 45_000;
  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    let candidate: Response;
    try {
      candidate = await fetch(attempt.url, {
        method: 'POST',
        headers: attempt.headers,
        body: requestBody,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      lastError = `${label} API error: ${(err as Error).message}`;
      if (i === attempts.length - 1) throw new Error(lastError);
      continue;
    }
    if (candidate.ok) {
      res = candidate;
      break;
    }
    lastError = `${label} API error: HTTP ${candidate.status}`;
    if (!FALLBACK_STATUSES.has(candidate.status) || i === attempts.length - 1) {
      throw new Error(lastError);
    }
  }
  if (!res) throw new Error(lastError || `${label} API error: no response`);

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  const promptTokens = Number(data.usageMetadata?.promptTokenCount ?? 0) || 0;
  const candidateTokens = Number(data.usageMetadata?.candidatesTokenCount ?? 0) || 0;
  const totalTokens = Number(data.usageMetadata?.totalTokenCount ?? promptTokens + candidateTokens) || 0;
  return { text, usage: { promptTokens, candidateTokens, totalTokens } };
}
