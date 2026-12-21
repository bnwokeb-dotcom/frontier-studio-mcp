// ASR bakeoff on the real Snow Wyrm stem: forced alignment (offline) vs Gemini.
import { readFileSync, appendFileSync } from 'node:fs';import { join } from 'node:path';
import {
  alignScriptToAudio, computeWer, detectSpeechSegments, tokenizeScript,
  transcribeAudioWithGemini, wordsToText,
} from '../dist/qa/asr.js';
import { probeMedia } from '../dist/qa/critic.js';
import { resolveCriticAuth } from '../dist/qa/auth.js';
import { studioPaths } from '../dist/store/paths.js';
import { shotShow } from '../dist/store/shot.js';
import { recordSpend } from '../dist/budget.js';

const REPO = process.cwd();
for (const raw of readFileSync(join(REPO, '.env'), 'utf8').split(/\r?\n/)) {
  const m = raw.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
  if (!m) continue;
  let val = m[2].trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
  if (!(m[1] in process.env)) process.env[m[1]] = val;
}

const root = process.env.STUDIO_ROOT ?? join(REPO, 'studio_data');
const paths = studioPaths(root);
const filmId = 'film_snow_wyrm_test';
const shotId = 'sc01-shot03';
const shot = await shotShow(paths, filmId, shotId);
const script = shot.audioBlock?.dialogue?.[0]?.line ?? '';
const audioPath = paths.audioPath(filmId, `${shotId}_line_1.wav`);
const probe = await probeMedia(audioPath);

console.log(`stem: ${audioPath}\nduration: ${probe.durationS.toFixed(3)}s\nscript: "${script}"\n`);

// Engine 1: forced alignment (offline, deterministic)
const segments = await detectSpeechSegments(audioPath);
const aligned = alignScriptToAudio(tokenizeScript(script), segments, probe.durationS);
const alignWer = computeWer(script, aligned);
const alignLast = aligned.length ? aligned[aligned.length - 1].end_s : 0;

// Engine 2: Gemini open transcription (billed, ledgered)
const auth = await resolveCriticAuth(root);
const gem = await transcribeAudioWithGemini(audioPath, auth, { durationS: probe.durationS });
const gemWer = computeWer(script, gem.words);
const gemLast = gem.words.length ? gem.words[gem.words.length - 1].end_s : 0;

await recordSpend(paths, filmId, gem.estimatedUsd);
appendFileSync(
  paths.ledgerPath(filmId),
  JSON.stringify({
    ts: new Date().toISOString(), film_id: filmId, tool: 'dialogue_transcribe', model: gem.model,
    prompt_tokens: gem.promptTokens, candidate_tokens: gem.candidateTokens, total_tokens: gem.totalTokens,
    cost_usd: gem.estimatedUsd, estimated: true,
  }) + '\n',
);

const row = (name, w, last, extra) =>
  `${name.padEnd(8)} wer=${String(w.wer).padEnd(7)} S/D/I=${w.substitutions}/${w.deletions}/${w.insertions}  ` +
  `last_word_end=${last.toFixed(3)}s (gap ${(probe.durationS - last).toFixed(3)}s)  ${extra}`;

console.log(row('align', alignWer, alignLast, `segments=${segments.length}`));
console.log(row('gemini', gemWer, gemLast, `model=${gem.model} tokens=${gem.totalTokens} $${gem.estimatedUsd}`));
console.log(`\ngemini text: "${wordsToText(gem.words)}"`);
console.log(`align text : "${wordsToText(aligned)}"`);
