---
name: youtube-packaging-director
description: Use when writing or scoring a YouTube title, designing a 16:9 thumbnail, testing 150px mobile CTR legibility, localizing subtitles, or carving 9:16 feeder Shorts from a finished dark mythological film. Do not use for character sheets, dialogue, audio mixing, product ads, comedy skits, or short-form social ads.
---

# YouTube Packaging Director (Clean Theatrical CTR Standard)

Engineered directly from live YouTube hit-vs-flop telemetry (`Relatos de Eterya`: **`6.8M–27M`** views vs **`115K`** flop on the exact same channel). Packaging wins the click in **`0.2s` at `150px` mobile width** without cheap text overlays or clickbait arrows.

## Title Formula (Hard Gate)
`[Specific Solo Human] + [Taboo Place / Force] + [Iconic Creature Encounter / Bond / Urgent Plea]` (`<= 95` chars, core hook inside first `60` chars, **no parenthetical `(Dark Mythological Film)` filler** unless appending `| Full Movie 4K`).
- **PROVEN WINNERS:** *"An Alien Asked Me to SAVE His Offspring… While His Giants Destroyed Our World"* (`27M`) · *"A Man Went Fishing in a Forbidden Lake and Caught a Beautiful Amphibian Woman but She Wouldn't Leave"* (`6.86M` in 1d)
- **PROVEN FLOP (`115K`):** *"2 Friends Were Surprised by Creatures from Another Planet… But Nothing Is as It Seems"* — **BANNED:** plural vague cast (`"2 Friends"`), generic `"Creatures"`, `"Nothing Is as It Seems"`, cryptic 2-word titles (`"THE ASH CLAUSE"`), legal/bureaucratic nouns.

## Deterministic Title Gate (Generate, Do Not Just Validate)

A formula that only rejects bad titles is a filter. A generator produces good ones:

```bash
python scripts/title_generator.py <story_package.json> --top 10 --min-score 55
```

It expands the package into candidates, then scores each on **curiosity gap (40)**, **specificity (25)**, **stake (20)**, and **mobile truncation (15)**, minus penalties for clickbait words, vague plural casts, and lowercase words after a clause break.

- `exit 0` = a candidate cleared the bar. Publish from the top three.
- `exit 1` = no candidate cleared it. The package is too thin — add `twist`, `threat`, `forbidden_rule`, `deadline`, or `cost` and re-run.

**Required package fields:** `protagonist`, `place_or_force`, `creature_or_encounter`, `specific_detail`, `contradiction`, `number`, `stake`.
**Optional fields that unlock stronger templates:** `twist`, `threat`, `forbidden_rule`, `sensory_detail`, `betrayer`, `deadline`, `cost`, `runtime_tag`.

**Why the generator beats a checklist:** the strongest titles contain a **contradiction** (the guardian is the source) plus a **specific number** (400). Both are checkable, both are unresolved, and neither appears by accident when a human writes a title under time pressure.

## Dedicated `16:9` Thumbnail Contract (100% Text-Free)
1. **Generate Separately:** Never crop a dark/blurred `2.39:1` video frame. Render a dedicated `16:9` theatrical still (`flow_prompt_plate` / `keyframe_build`).
2. **ZERO Text Overlays / ZERO Arrows / ZERO Reaction Collages:** Every top-performing narrative hit on *Relatos de Eterya* uses a **100% clean, text-free cinematic frame**. Do NOT stamp `"WE'RE THE CURSE."` across the lower third.
3. **One Unmistakable Encounter Frame:** Max **`2` dominant subjects** (1 relatable/vulnerable human + 1 striking humanoid-mythic creature), clearly showing **scale/power asymmetry** or **emotional bond**.
4. **`50%+` Luminance Separation (`150px` Squint Rule):** Pale overcast sky, misty water, or bright skylight behind dark silhouettes; crisp wet eye catchlights; max `1` subtle accent color.
5. **Bottom-Right Safe Zone:** Leave lower-right `22%` unobstructed for the YouTube timestamp badge.

## Thumbnail Gate (27 Pass/Fail Checks)

A beautiful frame is a poster. A frame with **one thing that does not belong** is a click. Two figures in a fjord is a poster; two figures in a fjord where the water behind them flows upward is a click.

- **Block 1 — `150px` squint test:** identifiable at `150×84px`; anomaly stateable from memory after `200ms`; still one focal point under `4px` blur.
- **Block 2 — Anomaly hook:** exactly one physical wrongness (not zero, not three); readable at `150px`; never explained in-frame.
- **Block 3 — Composition:** max `2` subjects; one focal hierarchy; power asymmetry or visible bond; thirds placement; eyeline into frame; lower-right `22%` clear.
- **Block 4 — Luminance/colour:** `50%+` figure-ground separation; full histogram spread; max `1` saturated accent; sharp wet catchlight; no teal/orange mud.
- **Block 5 — Truthfulness:** zero text; zero arrows; dedicated `16:9` render never a crop; no anachronism; no plastic skin. **Everything in the frame must actually appear in the film** — a thumbnail that lies produces the pogo-stick drop-off that kills distribution.

**Scoring:** any critical fail = regenerate. Three or more fails = new composition, not a new prompt tweak.

## Feeder Funnel (`1` Film -> `3–4` Shorts + `MULTISUB`)
- Target **`20–24 min`** runtime for the flagship mini-movie.
- Carve `3–4` center-safe `24–38s` vertical (`9:16`) confrontation clips via `clip_plan_viral` + `clip_render_viral` pointing viewers back to the feature, plus aligned `.srt`/`.ass` packs for global reach.

## Red Flags — Hold The Upload
- A title that describes the film instead of posing a question
- A thumbnail with no anomaly, or with two competing anomalies
- Any text, arrow, circle, or reaction face in frame
- A thumbnail cropped from the `2.39:1` master
- A frame promising something the film never delivers

**Reference:** Load [thumbnail_vlm_checklist.md](references/thumbnail_vlm_checklist.md) for the full 27-check rubric, scoring bands, A/B protocol, and the anomaly prompt fragment, and [packaging-and-feeder-funnel.md](references/packaging-and-feeder-funnel.md) for title A/B pairs and worked examples.  
**Evals:** Golden test cases in [../../../skills/evals/youtube-packaging-director/evals.json](../../../skills/evals/youtube-packaging-director/evals.json).  
**Next Skill:** `frontier-mcp-producer` (render the dedicated `16:9` thumbnail plate, `clip_plan_viral` / `clip_render_viral`, `captions_build`).
