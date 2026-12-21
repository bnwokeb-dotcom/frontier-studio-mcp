---
name: subtext-screenplay-writer
description: Use when scripting dialogue, action lines, cold opens, or beat-by-beat scenes for grand Dark Mythological films before Shot Table Paper-Render or TTS synthesis.
---

# Subtext Screenplay Writer (Anti-Aphorism & Anti-Uncanny Edition)

## Overview
Write lean, mute-readable theatrical cinema built on **70% physical action & ritual weight and 30% tactic-driven dialogue**. Every scene flips power; characters speak only to gain leverage, conceal guilt, or mask terror — never to recite lore or trailer slogans.

## Iron Laws — No Exceptions
1. **70/30 Action-to-Dialogue Rule:** ~70% of runtime MUST play cleanly muted (forging, blood-sealing, weight-bearing, eye shifts, breath vapor, silence). Zero "talking heads in rooms."
2. **Scene Turn Grid First:** Before writing a single line, declare `Objective`, `Obstacle/Tactic`, `Suppressed Physical Behavior`, `Value Before -> Value After`, and exact `Turn`. If polarity does not flip, cut the scene.
3. **Zero Exposition, Zero LLM Mottoes, Zero Purple Prose:**
   - **BANNED:** `"In a world..."`, `"As you know..."`, `"For centuries..."`, symmetrical antitheses (`"X does not die… it dies when…"`), generic gravity clichés (`"This ends tonight"`, `"Look at me"`), and emotion-summary verbs (`her face fell`, `he felt dread`).
   - **REQUIRED:** Concrete tools, numbers, wounds, names, and physical consequences (`"The silver cooled before the seal set. Reheat the crucible."`).
4. **Anti-Uncanny Dialogue Blocking:** Never write a multi-sentence monologue while a character stares straight at lens. Pair every spoken beat (`<= 18` words per shot) with **physical task business**, **OTS/profile staging**, or **listener reaction cuts** (`others_idle_business` always populated).
5. **Hard Validation:** Every sequence MUST compile cleanly through `scanDialogueLine`, `shot_table_validate`, and `sequence_state_plan`.

## Three Permitted Voice Registers
- **Calculated Authority (Institutional / Prelate):** Unhurried protocol or historical tradecraft hiding a lethal trap (`"Fourteenth-dynasty foundrymen removed their helms before crossing the threshold. Molten iron seals visor slits in three seconds."`).
- **Laconic Grit (Hunter / Soldier):** Under 8 words; concrete physical stakes (`"The ash is cold."` / `"Open the grate."`).
- **Pure Physical Behavior:** Zero words; camera holds on scarred fingers wiping soot off a silver reliquary clasp.

## Red Flags — Rewrite Immediately If Caught
| AI Slop Failure | Fix |
| --- | --- |
| Opening narration summarizing 500 years of war | Cut VO; open Shot 01 on an irreversible ritual or physical breach. |
| Character naming feelings (`she looks terrified`) | Physical indicator (`knuckles whiten on wool cloak; breath catches in cold air`). |
| Every character speaks in identically polished sentences | Differentiate via `DialogueDNA`: one clipped, one evasive/procedural, one halting under guilt. |
| Static 2-person conversation with empty background | Assign live physical business to both speaker and listener (`blacksmith plunges tongs into oil; apprentice shifts lantern`). |

**WORKED EXAMPLES:** Load [worked-script-rewrites.md](references/worked-script-rewrites.md) for Amateur-to-Theatrical diffs and phonetic `[breath]`/`[pause:]` markup.  
**NEXT REQUIRED SKILL:** `mythic-cinematographer-dp` once `shot_table_validate` returns `passed: true`.