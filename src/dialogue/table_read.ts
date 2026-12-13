// src/dialogue/table_read.ts — Table-read plan logic (S3).
// Pure planning: per-sequence dialogue estimates (words/pace + pause tags,
// DialogueDNA pace), measured stem durations when available, kill-list
// scan flags per line, and per-shot fit verdicts. No I/O, no spend —
// synthesis stays in dialogue_render; this decides if lines FIT before
// anyone pays to render picture.
import { scanDialogueLine } from './scan.js';
import type { DialogueDNA } from '../store/dialogue_dna.js';

export interface TableReadShotInput {
  id: string;
  sequence: string;
  durationS: number;
  dialogue: Array<{ voiceRef?: string; line: string }>;
}

export interface TableReadLine {
  shotId: string;
  lineIndex: number;
  voiceRef?: string;
  line: string;
  estimatedS: number;
  measuredS: number | null;
  stemPath: string;
  rendered: boolean;
  flags: string[];
  motto: boolean;
}

export interface TableReadPerShot {
  shotId: string;
  durationS: number;
  spokenS: number;
  fit: 'ok' | 'overflow' | 'silent';
}

export interface TableReadPlan {
  sequence: string;
  lines: TableReadLine[];
  perShot: TableReadPerShot[];
  unrenderedCount: number;
  totalEstimatedS: number;
}

export interface TableReadOptions {
  dnaByCharacter?: Record<string, DialogueDNA>;
  existingStems?: Set<string>;
  measured?: Map<string, number>;
  stemPathFor?: (shotId: string, lineIndex: number) => string;
}

const PAUSE_TAG_RE = /\[pause:\s*(\d+)\s*ms\]/gi;

export function estimateLineSeconds(line: string, dna?: DialogueDNA): number {
  const words = line.replace(PAUSE_TAG_RE, ' ').split(/\s+/).filter(Boolean).length;
  const wps = dna?.sentenceLength?.toLowerCase().includes('clipped') ? 3.0 : 2.5;
  let pauseS = 0;
  for (const m of line.matchAll(PAUSE_TAG_RE)) pauseS += Number(m[1]) / 1000;
  return words / wps + pauseS;
}

const measuredKey = (shotId: string, lineIndex: number) => `${shotId}#${lineIndex}`;

export function buildTableReadPlan(shots: TableReadShotInput[], opts: TableReadOptions & { sequence: string }): TableReadPlan {
  const stemPathFor = opts.stemPathFor ?? ((shotId: string, i: number) => `audio/${shotId}_line_${i}.wav`);
  const inSeq = shots
    .filter((s) => s.sequence === opts.sequence)
    .sort((a, b) => a.id.localeCompare(b.id));

  const lines: TableReadLine[] = [];
  const perShot: TableReadPerShot[] = [];
  for (const shot of inSeq) {
    let spokenS = 0;
    (shot.dialogue ?? []).forEach((d, idx) => {
      const lineIndex = idx + 1;
      const dna = d.voiceRef ? opts.dnaByCharacter?.[d.voiceRef] : undefined;
      const estimatedS = estimateLineSeconds(d.line, dna);
      const stemPath = stemPathFor(shot.id, lineIndex);
      const rendered = opts.existingStems?.has(stemPath) ?? false;
      const measuredS = opts.measured?.get(measuredKey(shot.id, lineIndex)) ?? null;
      const scan = scanDialogueLine(d.line, dna);
      lines.push({
        shotId: shot.id, lineIndex, voiceRef: d.voiceRef, line: d.line,
        estimatedS: Number(estimatedS.toFixed(2)),
        measuredS, stemPath, rendered,
        flags: scan.flags, motto: scan.motto,
      });
      spokenS += measuredS ?? estimatedS;
    });
    const fit: TableReadPerShot['fit'] = (shot.dialogue ?? []).length === 0
      ? 'silent'
      : spokenS > shot.durationS ? 'overflow' : 'ok';
    perShot.push({ shotId: shot.id, durationS: shot.durationS, spokenS: Number(spokenS.toFixed(2)), fit });
  }

  return {
    sequence: opts.sequence,
    lines,
    perShot,
    unrenderedCount: lines.filter((l) => !l.rendered).length,
    totalEstimatedS: Number(lines.reduce((s, l) => s + l.estimatedS, 0).toFixed(2)),
  };
}
