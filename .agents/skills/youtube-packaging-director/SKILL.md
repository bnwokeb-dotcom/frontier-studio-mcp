---
name: youtube-packaging-director
description: Use when writing or scoring a YouTube title, designing a 16:9 thumbnail, testing 150px mobile CTR legibility, localizing subtitles, or carving 9:16 feeder Shorts from a finished dark mythological film. Do not use for character sheets, dialogue, audio mixing, product ads, comedy skits, or short-form social ads.
---

# YouTube Packaging Director

Every number lives in `eterra-bench`. Quote nothing that is not there.

## Title gate (hard)
`[Solo human] + [taboo place/force] + [creature woman] + [her claim or plea]` — ≤ 95 chars, hook inside the first 60, no parentheticals.
- **The claim clause carries the 155× gap (E3):** wouldn't leave · won't let them take him · chooses him · was waiting · asked him … · begged him … · stay.
- **Psychology (Loewenstein 1994, `eterra-bench` §6):** peak curiosity is a **small, specific, unbridged information gap** (*"caught an amphibian woman — she wouldn't leave"*). Total ignorance (*"Nothing Is as It Seems"*) kills the click.
- **5 native scroll ingredients (`../eterra-bench/scripts/scroll_test.py`):** Creature · Desire · Errand · Claim · Turn (`but` / `—` / `…`).
- **Banned (E8):** two-word labels, "2 Friends", "Creatures", "Nothing Is as It Seems", legal nouns.

```bash
python scripts/verify_titles.py "A title" "Another"        # or --file titles.txt; exit 0 = all pass
python ../eterra-bench/scripts/scroll_test.py              # check 5 native scroll ingredients
python scripts/title_generator.py <story_package.json> --top 10 --min-score 55
```
Generator package fields: `protagonist, place_or_force, creature_or_encounter, specific_detail, contradiction, number, stake` (+ optional `twist, threat, forbidden_rule, deadline, cost`). `exit 1` = the package is too thin — add fields, re-run.

## Thumbnail gate — 10 checks (bench T1–T7)
1. One human + one creature. Two subjects, not three.
2. The human is low — kneeling, crouched, lying — looking up.
3. The creature is a woman: human face, hair, and exactly ONE wrong part.
4. Eye line connects them; the human face is turned to the creature, awe or fear.
5. Day-lit natural scene. No murk.
6. No headline text, no arrows, no circles, no reaction collage. A small tool watermark at most.
7. Dedicated 16:9 render — never a crop of the 2.39:1 master.
8. One anomaly, readable at 150×84 in under a second.
9. Lower-right 22% clear for the timestamp.
10. Truthful — everything in the frame happens in the film.

Critical fail = regenerate. Three fails = new composition, not a prompt tweak.

## Funnel
3–4 vertical 24–38 s confrontation clips per film (centre-safe 9:16), each pointing back to the feature. Runtime 17–22 min (bench median 21:16).

Red flags: a title that describes the film instead of asking a question; a thumbnail with no anomaly or two; text in frame; a frame the film never delivers.

**Reference:** [thumbnail_vlm_checklist.md](references/thumbnail_vlm_checklist.md) · [packaging-and-feeder-funnel.md](references/packaging-and-feeder-funnel.md)
**Next:** `frontier-mcp-producer`.
