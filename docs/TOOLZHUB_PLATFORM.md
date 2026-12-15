# ToolzHub Platform — AdLab + Frontier Studio, One Creative OS

Date: 2026-12-15. Domain: toolzhub.cc (currently a placeholder).
Decision: do **not** limit AdLab to ads. Unify AdLab (ads engine) and
Frontier Studio (film engine) as one product on one backend plane —
the assets already built (Generate API on Cloud Run + SA, GCS render
queue, Blender Colab worker, Frontier MCP) are the same infrastructure
in both modes; separating them would rebuild it twice.

## Product shape

**ToolzHub Creative OS** — one canvas, two modes:

- **AD mode (premium UGC ads, short):** the existing AdLab flow —
  product photo → brief → 40 hook variants (Gemini) → Nano Banana 3
  images → Omni/Veo 8s video ads → voiceover variants (EN/Pidgin/
  Yoruba/Igbo/Hausa) → export Meta/TikTok/WhatsApp, results feedback
  loop breeds winners. Site copy and ₦ pricing tiers already live.
- **FILM mode (premium longform):** Frontier Studio — world bible →
  character DNA/sheets → dialogue under gates → story-packet
  storyboards → Omni renders with first/last chaining → locked voices
  → assembly/grade/export. Proven vertical slice: Snow Wyrm seq01
  (44s, all-kept takes, $6.96).
- **Shared canvas:** the Lumina-style node graph (spec §18.3) is the
  single workspace UI for both modes. Typed nodes/edges
  (PRODUCT→HOOK→IMAGE→VIDEO→VOICE; WORLD→CHARACTER→SHOT→TAKE→TIMELINE)
  over one graph engine, one project/billing ledger per workspace.

## Backend topology (already mostly built)

| Plane | Where | Role |
|---|---|---|
| Generation | Cloud Run Generate API (`generate-419066769937.us-east1.run.app`, SA `sa-adlab-api@toolzhub-studio`, aiplatform.user) | NB3 / Omni / Veo / Lyria / Gemini calls, billed to toolzhub-studio credits. Verified live: POST /v1/image returns NB3 output (shot04 staged frame, 10.6s) |
| Control | Frontier MCP server (this repo) | Lanes, QC gates, ledger, story packets, dialogue gates — the law enforcer for both modes |
| Render/assembly workers | VPS (persistent, CPU) + Colab GPU (Blender previz) | VPS has no GPU (operator-confirmed): Blender previz runs on Colab T4 via the existing AdLab GCS job queue (file-based handoff: request.json → previz MP4 + camera.json in bucket → MCP/VPS pulls as reference conditioning). VPS handles FFmpeg assembly/QC and MCP hosting. Colab sessions are ephemeral (~12h) — worker is resumable via done.json, Blender reinstalls per session |
| Storage | GCS (adlab-render-jobs + film buckets) | Job queue, frames, masters, manifests |

**Project discipline (fix the sprawl):** one billing project —
`toolzhub-studio` — everywhere: `.env` GCP_PROJECT_ID, Cloud Run SA,
Colab quota project, bucket ownership. The third project currently in
`.env` (project-bdac…) retires. Demo key stays public/rate-limited on
the site by design; production keys never ship in browser code.

## Build sequence

1. **Map the Generate API contract** — confirm `/v1/image` params;
   discover video/voice endpoints (site advertises Omni 1.2 + Veo +
   Lyria). Wire as lanes behind our existing interfaces (image lane
   today; video/voice next) so frontier-studio and AdLab share one
   generation path with ledger attribution per workspace.
2. **Canvas shell v1** — node graph over existing film/ad project
   files (story packet JSON is already graph-shaped); executing a
   node = calling the existing MCP tool. No mock buttons (purge law).
3. **FILM mode on toolzhub.cc** — Snow seq01 as the public proof reel
   (44s cut + story packet + ledger transparency page).
4. **Monetization** — existing ₦25k/₦100k/₦500k ad tiers stay; add
   Film tier (longform renders billed per-second at cost + margin,
   same ledger the MCP already keeps).

## Why ads-first funding matters

AD mode is closer to revenue (site, pricing, demo, SA billing all live)
and exercises the same generation plane daily at small ticket sizes.
FILM mode is the premium differentiator no ad tool offers. Sequencing
ads → film funds film R&D from ad operations instead of a second
separate build — but the architecture above builds both on day one,
because the lanes, canvas, and ledger are shared either way.

## Risks

- Demo-key abuse: rotation + per-IP rate limits already in their code
  comments; keep demo isolated from production credentials
- Scope: canvas is the long pole — ship file-backed graph v1, resist
  pixel-perfect Lumina clone before modes prove value
- Billing: single-project discipline (above) or the 403 sprawl repeats
