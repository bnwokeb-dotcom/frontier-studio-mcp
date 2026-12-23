# Thumbnail VLM Checklist
### A checkable grammar for a 16:9 key-art frame that wins a 0.2s mobile decision

> **How to use:** generate the still, then either apply this checklist by eye or hand it to a vision model (`qc_vision_audit` / any VLM) as the grading rubric. Every item is pass/fail. **Six or more fails = regenerate, do not ship.**

---

## The governing principle

A beautiful frame is a poster. A frame with **one thing that does not belong** is a click.

Two figures in a fjord is a poster. Two figures in a fjord where the water behind them is flowing *upward* is a click. The anomaly is not decoration — it is the entire reason the eye stops.

---

## Block 1 — The 150px Squint Test (weight: critical)

| # | Check | Pass condition |
|---|---|---|
| **T1** | Shrink to `150×84px` | You can still identify: how many subjects, and what the anomaly is |
| **T2** | Look for `200ms`, look away | You can state the anomaly in one sentence from memory |
| **T3** | Blur test | Apply a `4px` gaussian blur — the composition still reads as one focal point |

**Fail signal:** at `150px` the frame becomes a grey-brown rectangle, or you need to read anything to understand it.

---

## Block 2 — The Anomaly Hook (weight: critical)

| # | Check | Pass condition |
|---|---|---|
| **A1** | Exactly one anomaly | There is exactly **one** thing that does not belong. Not zero, not three. |
| **A2** | The anomaly is physical | It is a physical wrongness (wrong scale, wrong direction, wrong state), not a mood |
| **A3** | The anomaly is not explained | The frame does not resolve it. The viewer must click to find out. |
| **A4** | The anomaly is readable at `150px` | It survives downscaling |

**Examples that pass:** water flowing upward; a handprint far too high on a wall; a creature's eye visible inside a closed coffin; a figure standing on water; a warm breath plume in a sealed room.
**Examples that fail:** glowing eyes (a costume, not an anomaly); dramatic lighting (a mood); a creature standing in a field (no wrongness).

---

## Block 3 — Composition Grammar (weight: high)

| # | Check | Pass condition |
|---|---|---|
| **C1** | Subject count | Max **2** dominant subjects. Zero crowd blobs. |
| **C2** | Focal hierarchy | One unmistakable primary subject. The eye lands there first, every time. |
| **C3** | Power asymmetry or bond | The two subjects are visibly unequal (scale/power) **or** visibly bonded (touch, eyeline, protection) |
| **C4** | Rule of thirds | Primary subject on a third-line intersection, not dead centre |
| **C5** | Eyeline direction | The human looks **toward** the creature or toward the anomaly — never out of frame |
| **C6** | Negative space | Clear breathing room on at least one side; composition is not crowded edge to edge |
| **C7** | Bottom-right safe zone | Lower-right `22%` unobstructed for the YouTube timestamp badge |

---

## Block 4 — Luminance and Colour Math (weight: high)

| # | Check | Pass condition |
|---|---|---|
| **L1** | Figure-ground separation | `50%+` luminance separation between subject silhouette and background |
| **L2** | Histogram spread | Frame uses the full range — no flat mid-grey mush |
| **L3** | Colour count | Max **1** saturated accent colour. Everything else desaturated. |
| **L4** | No mud | No teal/orange cave haze, no uniform brown wash |
| **L5** | Eye catchlight | The human (and creature, if present) has a sharp wet catchlight. Eyes read as alive. |

**The accent rule matters most.** One crimson vial against desaturated slate reads instantly at `150px`. Five colours read as noise.

---

## Block 5 — Truthfulness (weight: critical)

| # | Check | Pass condition |
|---|---|---|
| **X1** | No text | Zero text overlays, arrows, circles, reaction faces |
| **X2** | No lie | Everything in the frame actually appears in the film |
| **X3** | No crop from video | Rendered as a dedicated `16:9` still, not a crop of the `2.39:1` frame |
| **X4** | No anachronism | No modern object anywhere in frame |
| **X5** | Face quality | No plastic skin, no dead eyes, no lip-flap mid-frame |

**X2 is the one that compounds.** A thumbnail that promises something the film does not deliver produces the pogo-stick drop-off that kills distribution.

---

## Scoring

| Result | Action |
|---|---|
| **0 fails** | Ship |
| **1–2 fails, none critical** | Ship if schedule is tight; log for next iteration |
| **Any critical fail (T1–T3, A1–A4, X1–X5)** | Regenerate |
| **3+ fails** | Regenerate with a new composition, not a new prompt tweak |

---

## A/B protocol (do not skip)

1. Render **3 candidates** that differ in *composition*, not in colour grade.
2. Run each through Blocks 1–5.
3. Keep the two highest-scoring.
4. Publish with candidate A; after `48h` swap to candidate B if CTR is under `4%`.
5. Record CTR for both. **Two data points do not make a rule** — accumulate across films before changing the grammar.

---

## The prompt fragment that produces anomaly frames

Append to the `nanobanana3` compile output:

```
Composition must contain exactly one physical anomaly that does not belong in this scene.
The anomaly must be readable at 150x84 pixels. Do not explain or resolve the anomaly.
Maximum two dominant subjects. One saturated accent colour only. Lower-right quadrant
left as dark negative space. Zero text, zero arrows, zero overlays.
```
