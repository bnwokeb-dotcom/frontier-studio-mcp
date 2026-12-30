# External best practice — pulled live, 2026-12-28

Sources browsed this session. Every number here is someone else's dataset, not ours.

## 1. vidIQ — YouTube Thumbnail Study, 500 breakout thumbnails (published 2026-06-30, updated 07-08)
Sample: 500 long-form videos, 30 niches, 10K+ sub channels, ≥50K views, June 2026. Breakout score = views vs channel's own average.

| Trait | All 500 | Top 100 | Top 50 |
|---|---|---|---|
| human face | 69% | 75% | 80% |
| high contrast | 56% | 50% | 46% |
| face or contrast | 89% | 88% | 92% |

- Overlay text: 72% used some; **no text was the most common single pattern (28%)**, 1–3 words next (24%), median among text-users = 5 words.
- Exaggerated expression (shock/scream): **only 5%** of breakouts, 6% of top 50.
- Top-50 composition: **a face filling about a third of the frame**, strong contrast against background, very few words.
- Face share rises with breakout size; contrast stays flat → contrast is the floor, the face is the differentiator.

Read against our bench: T1/T3/T4 are the same finding, arrived at independently. The channel's own top-10 (9/10 one human + one creature, 0/10 text) matches.

## 2. Retention benchmarks (creator-data, directional — YouTube publishes none)
- 0:30 — ~60–80% still watching; losing >50% by 0:30 = packaging mismatch.
- 1:00 — ~50–70% (5–15 min videos); below ~40% = intro or premise problem.
- 50% mark — ~35–55% still watching.
- AVD × views = watch time; watch time drives recommendations.
- Percentages are not comparable across lengths — compare inside the same length band.

Read against our bench: the 0:20 face reaction and the ≤1:30 turn are the 0:30 cliff and the 1:00 cliff. That is the whole reason for O1–O4.

## 3. Loewenstein, information-gap theory (1994) — why a title works
- Curiosity is a state, not a trait: triggered by a **specific** gap between what you know and what you want to know.
- Total ignorance → indifference. Partial knowledge → hunger. **Peak curiosity is a small, unbridged gap.**
- The gap is aversive: not knowing feels bad once you are aware you don't know.

Read against our bench: "a woman, but one part is wrong" is a small, specific, unbridged gap. "Nothing Is as It Seems" is total ignorance — no specific question, no pull.

## 4. AI-distortion best practice (Higgsfield guide, 2026-07-18)
Distortion is a **memory problem** — each frame is a fresh interpretation. Three types: face drift, background warping, motion morphing.
1. Specific prompts — every interpretation is slightly different; vagueness is where drift starts.
2. Multi-angle, well-lit reference images.
3. **Identity anchors** (Soul ID / LoRA / locked reference image) instead of text descriptions — "a woman with brown hair and a strong jawline" fits hundreds of people.
4. No extreme camera moves — smooth, single-direction; energy comes from edit rhythm.
5. Lock lens, lighting, camera parameters per shot, same preset across the film.

Read against our bench: one creature design, one locked reference, one lens per job, one lighting preset, seed fixed, chain depth ≤2–3. That is the anti-flatness stack we already gate.

## 5. Directing AI actors (StarTrail, 2026-08-25)
- Prompting gives motion; directing gives acting. The gap: a character who **wants something, hides something, and reacts to the scene they are in**.
- "A woman looks sad" → the sign-language of sadness (downturned mouth, a tear). Direct the intent instead: what she wants, what she suppresses, where her attention is.
- Performance lives in the small things: a held breath, a gaze that lands half a second late, a micro-expression that flickers and is controlled.
- **Consistency and performance are one problem.** Audiences read emotional continuity only after they accept it is the same face. A face that drifts resets empathy to zero on every cut.
- **The boring-scene test:** skip the montage; ask for the quiet two-person scene. Spectacle hides a bad performance.

Read against our bench: this is the answer to "AI flatness". It is a direction problem, not a render problem — intent per beat, one gesture id per shot, one face per character, and a quiet scene that has to carry the film.

## 6. What this changes in our files
- `eterra-bench`: T1–T4 are now externally corroborated (vidIQ 500). No number needs to change.
- `subtext-screenplay-writer`: add the intent line — every line carries a want and a suppression, not an emotion label.
- `creature-character-designer`: identity anchor rule (one locked reference, multi-angle, not text description).
- `mythic-cinematographer-dp`: smooth single-direction camera; no extreme moves; lock lens/light preset across the film.
- `mythic-story-architect`: the 0:30 and 1:00 cliffs are the bench's O1–O4; keep the turn ≤1:30 and the face ≤0:20.

## 7. Honest limits
- The 100M claim is not in any dataset here. BreakoutLens shows the fastest AI films at 7–38M views (shorts and features). vidIQ measures breakouts, not a ceiling.
- None of this guarantees a hit. It removes the known failure modes: no face, no gap, a drifting face, a flat performance, a title with no question.
