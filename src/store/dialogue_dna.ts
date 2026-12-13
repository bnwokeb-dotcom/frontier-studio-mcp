// src/store/dialogue_dna.ts — DialogueDNA voiceprint schema (S2/Task 2).
// Lean triage of Dominion's idiolect lock: only fields that change
// generated lines. Persisted per character as dialogue_dna.json (machine)
// + dialogue_dna.md (human) beside voice.md/acting.md; compiled verbatim
// into dialogue prompts via formatDialogueDNAClause.
import { errValidation } from '../errors.js';

export interface DialogueDNA {
  lexiconInclude: string[];
  lexiconBanish: string[];
  sentenceLength: string;
  grammarHabit: string;
  evasionPattern: string;
  profanity?: string;
  addressHabit: string;
  pressureShift: string;
  attitude: string;
  unspeakable: string;
  worldAnchor: string;
  signatureTactics?: string[];
}

function nonEmptyList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim());
}

export function validateDialogueDNA(dna: DialogueDNA): void {
  const inc = nonEmptyList(dna.lexiconInclude);
  if (inc.length < 3) {
    throw errValidation(
      'dialogue_dna lexicon_include needs at least 3 words this character actually reaches for',
      'write the 6-12 concrete words/phrases only this person says (trade language counts)',
    );
  }
  if (!dna.attitude?.trim()) {
    throw errValidation('dialogue_dna attitude is required', 'one line: this character\'s standing read on the world');
  }
  if (!dna.unspeakable?.trim()) {
    throw errValidation('dialogue_dna unspeakable is required', 'the thing this character will not say under any pressure');
  }
  if (!dna.worldAnchor?.trim()) {
    throw errValidation('dialogue_dna world_anchor is required', 'the researched trade/world whose language this voice draws from');
  }
  if (!dna.sentenceLength?.trim() || !dna.grammarHabit?.trim() || !dna.evasionPattern?.trim()) {
    throw errValidation(
      'dialogue_dna needs sentence_length, grammar_habit and evasion_pattern',
      'describe how the character sounds: length, one grammar signature, how they dodge',
    );
  }
}

/** Deterministic prompt clause. Banished lexicon and the unspeakable are
 *  injected verbatim — the compiler law, never trimmed. */
export function formatDialogueDNAClause(dna: DialogueDNA): string {
  const inc = nonEmptyList(dna.lexiconInclude).join(' · ');
  const ban = nonEmptyList(dna.lexiconBanish).join(' · ') || '(none listed)';
  const tactics = (dna.signatureTactics ?? []).filter((t) => t.trim()).join('; ') || 'none declared';
  return [
    `Dialogue DNA (verbatim law): reaches for [${inc}]; NEVER says [${ban}];`,
    `sentence habit: ${dna.sentenceLength}; grammar: ${dna.grammarHabit}; evades by ${dna.evasionPattern};`,
    `address: ${dna.addressHabit}; under pressure: ${dna.pressureShift};${dna.profanity ? ` profanity: ${dna.profanity};` : ''}`,
    `attitude: ${dna.attitude}; NEVER SAY (unspeakable): ${dna.unspeakable};`,
    `world anchor (trade language): ${dna.worldAnchor}; signature tactics: ${tactics}.`,
  ].join(' ');
}

/** Human-readable idiolect file (dialogue_dna.md). */
export function dialogueDNAMarkdown(dna: DialogueDNA): string {
  const row = (k: string, v: string) => `  ${k.padEnd(18)} ${v}`;
  return [
    'IDIOLECT',
    row('LEXICON_SET:', nonEmptyList(dna.lexiconInclude).join(' · ')),
    row('FORBIDDEN_LEXICON:', nonEmptyList(dna.lexiconBanish).join(' · ') || '(none)'),
    row('SENTENCE_LENGTH:', dna.sentenceLength),
    row('GRAMMAR_HABIT:', dna.grammarHabit),
    row('EVASION_PATTERN:', dna.evasionPattern),
    row('PROFANITY:', dna.profanity ?? 'unspecified'),
    row('ADDRESS_HABIT:', dna.addressHabit),
    row('PRESSURE_SHIFT:', dna.pressureShift),
    row('ATTITUDE:', dna.attitude),
    row('UNSPEAKABLE:', dna.unspeakable),
    row('WORLD_ANCHOR:', dna.worldAnchor),
    row('SIGNATURE_TACTICS:', (dna.signatureTactics ?? []).join('; ') || '(none)'),
    '',
  ].join('\n');
}
