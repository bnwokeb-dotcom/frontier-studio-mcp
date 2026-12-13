// src/dialogue/scan.ts — AI-phrase scanner (S3/Task 4).
// Deterministic heuristics distilled from Dominion's no-model-prose kill
// list (structural tells + banned lexicon) plus per-speaker DNA banish.
// Patterns are documented heuristics, not taste: motto = balanced
// antithesis or abstract-universal aphorism with no concrete circumstance.
import type { DialogueDNA } from '../store/dialogue_dna.js';

export interface DialogueScanResult {
  flags: string[];
  motto: boolean;
}

// Therapy/HR register + screenwriting reflexes (Dominion §5.2, distilled).
const BANNED_PHRASES = [
  'i need you to understand', 'i hear you', 'hold space', 'process this',
  "that's not okay", 'boundaries', "let's circle back", 'going forward',
  'at the end of the day', 'with all due respect', "i'm not going to lie",
  "i'm not gonna lie", 'to be honest with you', 'let me be clear',
  'the reality is', 'it is what it is', "i'm just saying",
  'you have no idea', 'do you have any idea who i am', "this isn't over",
  "you'll regret this", 'we need to talk', "there's something you should know",
  'i think we both know', 'perhaps you misunderstand', "let's not pretend",
];

const EXPOSITION_PHRASES = [
  'you remember when', 'as you know', 'like i told you', 'we both know',
  'remember when we', 'you recall how',
];

const ABSTRACT_NOUNS = ['god', 'gods', 'empire', 'blood', 'treason', 'destiny', 'fate', 'justice', 'vengeance', 'power'];
const UNIVERSAL_QUANTIFIERS = ['always', 'never', 'every', 'everyone', 'no one', 'all men', 'small men'];

function sentencesOf(line: string): string[] {
  return line.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

function isAntithesis(line: string): boolean {
  // "not X, but Y" / "isn't X, it's Y"
  if (/\bnot\b[^,.]{0,80},\s*(but|it's|it is)\b/i.test(line)) return true;
  const sentences = sentencesOf(line);
  if (sentences.length < 2) return false;
  const first = sentences[0].toLowerCase();
  const negated = /\b(does not|do not|did not|never|is not|isn't|don't|doesn't)\b/.test(first);
  const laterItClaim = sentences.slice(1).some((s) => /^(it|that)\b/i.test(s));
  return negated && laterItClaim;
}

function isAbstractMotto(line: string): boolean {
  const lower = line.toLowerCase();
  const words = lower.split(/\s+/).filter(Boolean);
  if (words.length > 16) return false;
  const abstractHits = ABSTRACT_NOUNS.filter((w) => new RegExp(`\\b${w}\\b`).test(lower));
  const quantifierHits = UNIVERSAL_QUANTIFIERS.filter((w) => lower.includes(w));
  return abstractHits.length >= 1 && quantifierHits.length >= 1;
}

export function scanDialogueLine(
  line: string,
  dna?: Pick<DialogueDNA, 'lexiconBanish'>,
): DialogueScanResult {
  const flags: string[] = [];
  const lower = line.toLowerCase();

  for (const phrase of BANNED_PHRASES) {
    if (lower.includes(phrase)) flags.push(`banned-lexicon:"${phrase}"`);
  }
  for (const word of dna?.lexiconBanish ?? []) {
    const w = word.trim().toLowerCase();
    if (w && new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower)) {
      flags.push(`dna-banish:"${word.trim()}"`);
    }
  }
  for (const phrase of EXPOSITION_PHRASES) {
    if (lower.includes(phrase)) flags.push(`exposition-to-intimate:"${phrase}"`);
  }

  const antithesis = isAntithesis(line);
  const abstractMotto = !antithesis && isAbstractMotto(line);
  if (antithesis) flags.push('antithesis-motto');
  if (abstractMotto) flags.push('abstract-motto');

  return { flags, motto: antithesis || abstractMotto };
}
