# Camera Language Library
### 30 named setups — lens, height, movement, emotional job, AI failure mode, ready-to-emit fragment

> **How to use:** pick the setup by the *emotional job* the beat needs, never by look. Copy the `emit` fragment into the shot object's `camera_move` + `lens_job` fields, then run `prompt_compiler.py`.
> **The rule that governs all of them:** one setup per clip. Two camera ideas in one `3–5s` generation produces mush.

---

## A. REVEAL — making the audience finally see it

| # | Name | Lens | Height | Move | Emotional job | Fails in AI when | Emit fragment |
|---|---|---|---|---|---|---|---|
| **1** | Threshold Reveal | 35mm | eye | locked, subject enters frame | Something arrives that shouldn't | Model invents a second subject to fill space | `locked tripod, subject enters from frame left into a static composition` |
| **2** | Grate Reveal | 50mm | low | locked | Confinement horror — seen through bars | Bars warp or merge with subject | `locked low angle, subject seen through a static iron grate, foreground bars sharp` |
| **3** | Scale Dread | 24mm | low | slow tilt up | The thing is bigger than believed | Tilt reverses or overshoots into sky | `slow tilt up from ground level, subject filling frame top` |
| **4** | Water Break | 24mm | water level | locked | The surface is not what it seemed | Water surface renders as flat plastic | `locked camera at water level, subject breaking the surface plane` |
| **5** | Turn Reveal | 50mm | eye | locked | A face we trusted is not that face | Face morphs instead of turning | `locked, subject turns head 90 degrees to camera, single continuous motion` |

## B. DREAD — the audience knows before the character does

| # | Name | Lens | Height | Move | Emotional job | Fails in AI when | Emit fragment |
|---|---|---|---|---|---|---|---|
| **6** | Empty Frame Hold | 24mm | eye | locked | Something is missing from where it was | Model fills the void with a new object | `locked wide, composition deliberately empty at frame center, no subject` |
| **7** | Behind Shoulder Creep | 50mm | eye | very slow push | The thing is behind them | Push accelerates into a zoom | `very slow push in over the shoulder, rear subject out of focus and unresolved` |
| **8** | Corridor Depth | 35mm | eye | locked | Distance that should not be there | Corridor geometry bends or loops | `locked, straight corridor receding to a vanishing point, no subject in frame` |
| **9** | Shadow Precede | 50mm | eye | locked | Something is coming before it arrives | Shadow detaches from subject | `locked, a shadow crosses the frame before any subject enters` |
| **10** | Breath Fog | 50mm | eye | locked | Something alive is in the cold | Fog renders as smoke or steam | `locked close, visible breath fog in still cold air, no subject visible` |

## C. INTIMACY — the bond is being built

| # | Name | Lens | Height | Move | Emotional job | Fails in AI when | Emit fragment |
|---|---|---|---|---|---|---|---|
| **11** | Task Two-Shot | 35mm | eye | locked | Two people doing a job together | Hands fuse or swap ownership | `locked medium two-shot, both subjects working on one shared physical task` |
| **12** | Hand Over Hand | 50mm | low | locked | One person teaching or protecting another | Fingers multiply | `locked macro insert, two hands, one guiding the other, sharp on contact point` |
| **13** | Profile Silence | 50mm | eye | locked | Two people not speaking, and it matters | Model adds lip movement | `locked profile, subject silent, jaw still, eyes fixed off-frame` |
| **14** | Wound Care | 50mm | eye | locked | Care labour — the bond's actual currency | Wound renders as decoration | `locked close, subject cleaning a real wound on another, hands in frame` |
| **15** | Shared Object | 50mm | eye | locked | An object passes between them | Object duplicates | `locked, single object held by one subject and offered toward frame edge` |

## D. SCALE — the world is bigger than the person

| # | Name | Lens | Height | Move | Emotional job | Fails in AI when | Emit fragment |
|---|---|---|---|---|---|---|---|
| **16** | Human as Speck | 24mm | high | locked | The person is nothing here | Horizon tilts | `locked high wide, single small human figure at frame bottom third, vast landscape above` |
| **17** | Architecture Overwhelm | 24mm | low | locked | The institution dwarfs the individual | Vertical lines converge wrongly | `locked low angle, monumental stone architecture filling frame, human at base` |
| **18** | Weather Wall | 35mm | eye | locked | The environment is an antagonist | Weather renders as static overlay | `locked, heavy weather crossing the frame laterally, subject braced against it` |
| **19** | Crowd Distance | 35mm | eye | locked | The protagonist is alone in a group | Crowd renders as blobs | `locked, max two foreground subjects, others deep and unresolved` |
| **20** | Aerial Withheld | 24mm | high | none | Refuse to show the whole shape | Model flies a drone orbit | `locked high static, partial geography only, subject's full extent out of frame` |

## E. PURSUIT — momentum and consequence

| # | Name | Lens | Height | Move | Emotional job | Fails in AI when | Emit fragment |
|---|---|---|---|---|---|---|---|
| **21** | Lateral Track | 35mm | eye | lateral tracking | Running with them, not at them | Track speed desyncs from subject | `lateral tracking shot moving alongside the subject at a steady pace` |
| **22** | Handheld Follow | 35mm | eye | handheld | Panic, no control | Handheld becomes nauseous shake | `subtle organic handheld float, minimal natural breathing motion, following subject` |
| **23** | Backward Retreat | 50mm | eye | backward track | Being pushed, losing ground | Subject walks through camera | `backward tracking shot retreating ahead of the subject at walking pace` |
| **24** | Threshold Block | 35mm | eye | locked | Escape is physically closed | Door geometry breaks | `locked, subject reaches a closed physical barrier and stops, single action` |

## F. AFTERMATH — the cost is visible

| # | Name | Lens | Height | Move | Emotional job | Fails in AI when | Emit fragment |
|---|---|---|---|---|---|---|---|
| **25** | Debris Field | 24mm | high | locked | What is left after | Debris floats or repeats | `locked high wide, scattered physical debris, no subject, no motion` |
| **26** | Still Hands | 50mm | eye | locked | A body that has stopped | Hands twitch | `locked close, still hands at rest, absolutely no movement` |
| **27** | Survivor Sit | 35mm | eye | locked | Exhaustion, no triumph | Model adds a heroic pose | `locked, subject seated on wet ground, shoulders down, no camera movement` |

## G. DECISION / BETRAYAL / MERCY / THRESHOLD

| # | Name | Lens | Height | Move | Emotional job | Fails in AI when | Emit fragment |
|---|---|---|---|---|---|---|---|
| **28** | Choice Insert | 50mm | low | locked | The moment of deciding | Object morphs between takes | `locked macro, single object at decision point, hand hovering, no contact yet` |
| **29** | Betrayal Reverse | 50mm | eye | locked | The person behind you is the threat | 180° axis flips | `locked reverse angle, subject facing camera, 180 degree axis preserved` |
| **30** | Mercy Hold | 50mm | eye | locked | Refusing to act | Model adds an action | `locked, subject holds position, weapon lowered, zero movement, single held breath` |

---

## The four rules that make these work

1. **One setup per clip.** If your shot object has two `camera_move` values, `prompt_compiler.py` will refuse it. That refusal is correct.
2. **Locked is a choice, not a default.** Of the 30, 19 are locked. AI models drift on movement; stillness is the cheapest realism you can buy.
3. **Never describe the room in an I2V prompt.** The plate already carries it. Re-describing causes the model to re-render and drift.
4. **Motivated over impressive.** A push-in must be because the character is realising something. If you cannot name the motivation in one sentence, use a locked frame instead.

---

## Setup → lens_job mapping (for `prompt_compiler.py`)

| Setups | `lens_job` value |
|---|---|
| 1, 8, 16, 17, 25 | `geography` |
| 2, 9, 10, 22, 23, 29 | `reaction` |
| 3, 4, 7, 6, 18, 20, 21, 24 | `scale` |
| 5, 11, 13, 19, 27 | `two_shot` |
| 12, 14, 15, 28 | `insert` |
| 26, 30 | `intimacy` |
