// src/qa/billing.ts — One way to bill a VLM audit.
//
// Every audit that reaches a paid model is ledgered as an estimate line and
// accrued onto film.json through recordSpend. Both the tool path
// (job_download / video_import) and the autonomous harness path use this.
import { appendLine } from '../store/fs.js';
import type { StudioPaths } from '../store/paths.js';
import { recordSpend } from '../budget.js';
import type { CriticAuditResult } from './critic.js';

export async function billCriticAudit(
  paths: StudioPaths,
  filmId: string,
  shotId: string,
  jobId: string,
  qc: CriticAuditResult,
): Promise<void> {
  if (!qc.vlm) return;
  await recordSpend(paths, filmId, qc.vlm.estimatedUsd);
  await appendLine(
    paths.ledgerPath(filmId),
    JSON.stringify({
      ts: new Date().toISOString(),
      film_id: filmId,
      tool: 'qc_vision_audit',
      lane: 'gemini',
      shot_id: shotId,
      job_id: jobId,
      cost_usd: qc.vlm.estimatedUsd,
      verdict: qc.verdict,
      model: qc.vlm.model,
      prompt_tokens: qc.vlm.promptTokens,
      candidate_tokens: qc.vlm.candidateTokens,
      total_tokens: qc.vlm.totalTokens,
      estimated: true,
    }),
  );
}
