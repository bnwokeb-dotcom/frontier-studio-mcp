---
name: grand-dialogue
description: Use when writing or rewriting dialogue for any speaking character — scenes feel like trailer aphorisms, every speaker sounds the same, or lines explain what intimates already know. Triggers on dialogue, subtext, idiolect, character voice, table read, AI phrases, motto lines.
---

# Grand Dialogue — Tactic-First Conversation

## Overview

Grand dialogue is not quotable dialogue. It is people pursuing incompatible wants in one room, in voices only they have, where the real stake surfaces once — plainly — and costs somebody something. If a line could be attributed to any character, printed on a poster, or spoken by an actor who doesn't know the scene, it fails before it ships.

## The recipe (shape of every scene)

1. **Earning test first.** A conversation scene exists only if: two or more people in one space each have something to lose *here, now*; information is asymmetric and the talk moves the gap; something irreversible can be said; and a face can hold the knife line. Fail any one → narration or wordless picture, no shame in it.
2. **Performance scores before lines.** For each speaker write: WANT in this room, CANNOT-SAY, tactic, tactic switch point, visible tell, reaction delay, exit state. No score, no lines.
3. **Idiolect from the DNA record.** Pull the character's `dialogue_dna` (lexicon include/banish, sentence habit, grammar habit, evasion, pressure shift, attitude, unspeakable, world anchor). Lines are compiled *inside* that record — banished words never appear, the unspeakable is never said, pressure visibly changes the voice.
4. **Write by tactic, not by topic.** Every line carries a tactic verb (warn by instruction, deflect to procedure, test with a document, confess by paperwork, bargain, stall, accuse-by-omission) + one concrete circumstance: a tool, a number, a place, a wound, a price. Abstract nouns (blood, empire, destiny) are load-bearing only when earned by ten plain lines around them.
5. **One knife per scene.** Exactly one line may state the real stake, and it lands on the listener's face (coverage: the reaction shot is written into the beat). Everything before it argues the surface object. Silence (`[BEAT — no answer]`) is a line; use it.
6. **Motto ration.** At most one quotable-shaped line per scene, and only after the plain work earns it. Symmetrical antithesis ("X does not die… it dies when…") is banned by shape, not by taste — the scanner enforces it.
7. **Table-read before picture lock.** Run `dialogue_table_read`: estimates must fit shot durations, kill-list flags must be zero, stems must be listenable. A line nobody has heard at character pace is a draft, whatever it looks like on the page.

## Laws

- Nobody finishes sentences they are losing. Interruptions and incompletion are written when pressure is real.
- The powerful answer a different question than the one asked. The desperate answer exactly what was asked, too fast.
- Intimates never recite shared history. Exposition to someone who lived it is an instant defect.
- Threats travel through procedure, courtesy, and schedules — not explicit menace.
- Everyone is NOT equally articulate: one precise, one circling, one procedural, one quiet, one fluent-and-empty. Uniform fluency is the loudest AI tell.
- A character's opinion about something in the room that has nothing to do with the plot is mandatory once; people who only discuss the story are functions.

## Blind separation (absolute)

Strip speaker labels. A cold reader must assign every line correctly with at most one error. Fail → rebuild the scene's voices, never relabel — one voice with two names is the collapse this skill exists to prevent.

## Worked shape (from Snow Wyrm, seq01)

King enters, scale on table. His want: registration without a fight. Hers: thirty seconds of stillness under the slats.
- KING (statute, clipped): "Show me the boy."
- ELARA (weather procedure, deflect): "Snow fell at midnight. Tracks lie soft by morning."
The knife is not yet spoken — it lands when he decides whether the snow alibi is true. Two plain lines, two tactics, zero poster copy; the scene earns its temperature from what neither says.

## Common mistakes

- Writing the theme aloud in a character's mouth → cut it to behavior
- Quip rhythm (joke every third exchange) → humor only as character under pressure, never narration relief
- Complete sentences everywhere → break the loser's sentences
- Symmetric A-B-A-B turns → overlap, silence, unanswered questions
- Aphorism as default register for powerful characters → power is economy and delay, not poetry

## Integration

Called at script stage before shot rows are locked. Consumes: character bibles + DialogueDNA. Produces: tactic-tagged `audioBlock.dialogue` lines (tactic/subtext fields), performance scores per scene, table-read report. Enforced by: `scanDialogueLine` (kill list + DNA banish), `validateShotTable` dialogue gate, `dialogue_table_read` duration fit. Reference: `references/ai-phrase-banlist.md` for the distilled pattern list (machine form lives in `src/dialogue/scan.ts`).
