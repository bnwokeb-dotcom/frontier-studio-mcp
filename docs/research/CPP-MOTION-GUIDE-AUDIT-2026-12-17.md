# C++ Motion Guide audit — cth9191/cpp-motion-guide

Checked 2026-12-17. Repo: https://github.com/cth9191/cpp-motion-guide
Created 2026-12-13, MIT, ~2.2 MB, 308 stars / 45 forks at check time.
Tutorial: Chase AI, "GPT 6.3 Astra + C++ = Disgustingly Good AI Videos" (youtube ezoixH2YtUQ).

## What it is

Agent writes a film as C++ code (`films/<name>/film.cpp`): each shot is a
`Stage(Scene&, Beat&)` pure function of time `t` (frame/seconds/u), calling
`scene.camera(pos, look, lens_mm)`, `box/tube/ball` primitives in metres.
Engine renders a silent 1080p greybox MP4: Direct3D 11 on Windows, Metal on
Mac, or a portable software CPU rasterizer (`engine/cpu.cpp`, C++17, FFmpeg
pipe only) behind the same Sample interface. Five passes: `guide` (shaded),
`wire`, `clean` (empty set, subjects hidden), `depth`, `ids` (flat group
colours). Output MP4 = timing/cuts/camera reference; stills + clean plate =
look references for an AI video model (WHITEOUT short used Higgsfield HappyWan).

## Benchmark (author's, BENCHMARK.md) — read with caveats

Same 25s/12-shot brief, one Windows PC (i7-14700K, RTX 5090), agent loop incl. revision:
C++ 10m16s / $6.07 est. vs Three.js 14m27s / $9.45 vs Blender+EEVEE 16m30s / $12.86.
Median export from finished source: C++ 14.8s, Three.js 23.8s, Blender 109s.
Caveats stated by author: C++ run started from an already-built renderer
(engine build time excluded), single runs, agent API cost estimated.
Real mechanism: fewer agent iterations (51 requests vs Blender 92) because the
API is tiny and stateless — pose is a pure function of frame, no scene files.

## Fit for frontier-studio previz

Current lane: `previz_submit/fetch` → Blender on ephemeral Colab T4 via GCS
request.json; 5 preset moves, single shot (`src/previz/queue.ts`); worker
known-flaws in docs/QODER_BUILD_PROMPT.md (broken claim, hardcoded 1080x1920).
Consumer already wired: commit 67ec158 — `render_shot` sends previz MP4s as
reference video parts on the Omni lane.

Need = the capability (multi-shot greybox: exact frame-timed cuts, per-shot
lens/camera from our shot records, fast agent edit-preview loop before paid
credits). Not needed = wholesale replacement of Blender (real assets/rigs stay).

## Best integration (if adopted)

1. Vendor engine at pinned commit (MIT), keep LICENSE. CPU backend only on VPS:
   g++ launcher mirroring `mac_guide.py` cpu path; patch `GUIDE_LINK`
   `__declspec` for non-Windows (`engine/api.hpp`); hash-cache builds.
2. Parameterize the hardcoded 1920x1080 (`engine/film.hpp` Constants,
   `cpu.cpp`) for 21:9 / 16:9 / 9:16 / 1:1 per `src/previz/queue.ts` DIMS.
3. New backend under existing contract: `previz_submit(backend:"cpp")` —
   agent generates `film.cpp` from shot records into STUDIO_ROOT, renders
   guide+clean+ids, ffprobe-verifies MP4, stores renders/previz/<job>/.
4. Feed: guide MP4 → `reference_video_path` (exists); clean pass → staging
   plate; id stills → QC. Blender lane retained for modeled assets.
Risks: 4-day-old single-author repo; launchers Mac/Windows only (Linux port
is ours, est. small); CPU export time on VPS-class hardware unmeasured;
primitive shapes only. Local test blocked 2026-12-17: this Windows box has
no MSVC/clang/g++ (`doctor.py` reports FIX MSVC x64).
