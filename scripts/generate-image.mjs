// scripts/generate-image.mjs — generate one image via Nano Banana 3 (gemini-nano-banana-3)
// using GOOGLE_APPLICATION_CREDENTIALS (ADC) bearer token.
// Usage: node scripts/generate-image.mjs "<prompt>" <out.png>

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const prompt = process.argv[2];
const outPath = process.argv[3];
if (!prompt || !outPath) {
  console.error('Usage: node scripts/generate-image.mjs "<prompt>" <out.png>');
  process.exit(1);
}

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';

let authHeaders;
if (process.env.GEMINI_API_KEY) {
  authHeaders = { 'x-goog-api-key': process.env.GEMINI_API_KEY.trim() };
} else {
  const adcPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!adcPath) {
    console.error('Neither GEMINI_API_KEY nor GOOGLE_APPLICATION_CREDENTIALS is set');
    process.exit(1);
  }
  const creds = JSON.parse(await readFile(adcPath, 'utf8'));
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: creds.client_id,
      client_secret: creds.client_secret,
      refresh_token: creds.refresh_token,
      grant_type: 'refresh_token',
    }).toString(),
  });
  if (!tokenRes.ok) {
    const body = await tokenRes.text();
    console.error(`Token exchange failed (${tokenRes.status}): ${body}`);
    process.exit(1);
  }
  const { access_token } = await tokenRes.json();
  authHeaders = { authorization: `Bearer ${access_token}` };
}
const body = {
  model: 'gemini-nano-banana-3',
  input: [{ type: 'text', text: prompt }],
  response_format: {
    type: 'image',
    mime_type: 'image/png',
    aspect_ratio: '16:9',
  },
};

const res = await fetch(ENDPOINT, {
  method: 'POST',
  headers: {
    ...authHeaders,
    'content-type': 'application/json',
    'Api-Revision': '2026-05-20',
  },
  body: JSON.stringify(body),
});

const raw = await res.text();
if (!res.ok) {
  console.error(`Generation failed (${res.status}): ${raw}`);
  process.exit(1);
}

let imageData;
try {
  const j = JSON.parse(raw);
  const steps = j?.steps ?? [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const outputs = steps[i]?.output ?? [];
    for (const out of outputs) {
      if (out.type === 'image' && out.data && out.mime_type?.startsWith('image/')) {
        imageData = { data: out.data, mime_type: out.mime_type };
        break;
      }
    }
    if (imageData) break;
  }
  if (!imageData && j.output_image?.data) {
    imageData = { data: j.output_image.data, mime_type: j.output_image.mime_type };
  }
} catch (e) {
  console.error('Failed to parse response:', e.message);
  console.error(raw);
  process.exit(1);
}

if (!imageData) {
  console.error('No image in response:');
  console.error(raw);
  process.exit(1);
}

const buf = Buffer.from(imageData.data, 'base64');
await mkdir(join(outPath, '..'), { recursive: true });
await writeFile(outPath, buf);
console.log(`Wrote ${buf.length.toLocaleString()} bytes to ${outPath} (${imageData.mime_type})`);
