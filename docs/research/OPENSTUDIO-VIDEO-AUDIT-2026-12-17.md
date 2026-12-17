# OpenStudio video audit — GOfzciFuyzE

Date checked: 2026-12-17
Video: "I Built My Own Higgsfield with Claude Code (Open Source)" — Code With Antonio
URL: https://youtu.be/GOfzciFuyzE
Uploaded: 2026-12-16 · Duration: 5,602s (93.4 min)

## Transcript (full, filed)

- `GOfzciFuyzE-openstudio-transcript.txt` — 86,346 bytes, ~86k chars, 1,489 cues
- `GOfzciFuyzE-openstudio-transcript.json` — timed cues (start/duration/text)
- Source: YouTube manually-created English captions (not auto-generated), fetched via youtube-transcript-api.

Chapters (from description):
00:00 Intro · 02:46 Setup · 03:09 Design · 09:24 Interface · 18:47 First video ·
29:55 Production issues · 35:45 Code review · 41:42 Durable functions ·
50:03 Authentication · 59:20 Deployment · 1:04:29 Database and storage ·
1:09:40 Agent instructions · 1:12:17 Adding studios · 1:22:07 Self-healing ·
1:31:15 Final touches · 1:32:45 Outro

## What he builds (in the video)

Product name: **OpenStudio** (Higgsfield clone MVP → SaaS).

1. **Design foundation** — Mobbin (real Higgsfield screens/flows) + Paper
   (Figma-like, agent MCP) → one prompt builds the Paper design file.
   Video-creation MVP only; account/billing UI deliberately omitted.
2. **UI foundation** — Next.js + shadcn/ui (installed via skills.sh project
   skills, symbolic links). Agent told: no functionality yet, UI only.
3. **Model research** — Firecrawl Alexandria. Finding: Higgsfield is mostly
   a router; 20 of 22 model families are third-party. Route chosen:
   **Vercel AI Gateway** (zero markup, $10 min) via AI SDK
   `experimental_generateVideo`. Top picks by goal: Wan 3.0 (quality/$,
   on 40% discount), MiniMax H3, Seedance 2.5 (4K / heavy reference).
   First render: Seedance 2.5, dog walking in city, via `POST /api/video`.
4. **Production fix 1 — durable functions** — Generate moved out of the
   Next.js route into a **Trigger.dev** task (`generate-video`,
   `useRealtimeRun`). Browser polling removed; refresh/close tab/deploy
   no longer kills the job; Trigger bills only active seconds.
5. **Review** — Greptile PR review (confidence scores, security review,
   Fix-in-Claude). PR1 3/5 (unauthenticated paid endpoint, history in
   localStorage), PR2 improved after Trigger migration.
6. **Auth** — **Clerk** (he found Higgsfield uses Clerk, incl. for its
   MCP server OAuth). Sign-in dialog on Generate, auto-start after login
   (localStorage/URL), per-user concurrency=1, daily cap hard-coded 10.
   Greptile PR: 4/5; duplicate-tab race, generate-before-load, unlimited
   paid use — all fixed in-video.
7. **Deploy** — **Railway**: web service, connect-repo CI/CD on push to
   `main`, PR preview envs. Trigger deployed separately
   (`npx trigger.dev@latest deploy`, prod API key → Railway env).
8. **Persistence** — Railway **Postgres** (`generations` table) + **S3
   object storage** (`videos` bucket). Trigger copies provider output to
   storage; expiring provider links / localStorage dependence removed.
9. **Agent instructions** — `AGENTS.md`/`CLAUDE.md` synced, "building
   blocks" section: pick the block, load its skill/MCP first, don't invent.
10. **Adding studios (1:12)** — one large prompt: Clerk **organizations** +
    paid B2B plan, Postgres **credits ledger** (provider cost + margin),
    image generation, audio (ElevenLabs), multi-step Genjutsu-like flow
    (upload clip → motion transfer / element swap) on Trigger, real
    imagery replacing gradient placeholders. Greptile found 7 valid bugs
    (lost charges, unrecoverable refunds, lost queued credits, stale
    balances, orphaned files, unlimited uploads, unbounded webhook body).
11. **Self-healing (1:22)** — **Sentry** (web + Trigger projects, tracing,
    logs, session replay) + **Seer Autofix** → opens PR → Greptile reviews
    (auto-merge at 5/5 optional). Demo bug: non-Latin download filenames.
12. **Off-camera**: Cinema Studio, Marketing Studio, LipSync Studio and a
    new home screen were built off-camera in the final minutes
    ("Add Higgsfield Studios features to this project. That's it.") —
    the video narrates it but does **not** step-by-step teach those builds.

Sponsors/affiliate links in description: Trigger, Firecrawl, Clerk, Sentry,
Railway, Greptile (all `cwa.run/*`).

## GitHub repo — can it be verified from here?

Description says: `Source Code: https://cwa.run/openstudio`

- Known: `cwa.run` resolves to 76.76.21.21 (Vercel). From this machine it
  times out direct, proxied, and via fetch tool. Redirect target unseen.
- Known: GitHub user `CodeWithAntonio` (the channel-matched public profile)
  has exactly **3 public repos**, all 2023–24 practice repos
  (`my-first-repo`, `testing-repo`, `class-repo`). No OpenStudio.
- Known: GitHub API search `openstudio higgsfield` returns one unrelated
  repo (`clawnify/OpenStudio`, Preact/Hono/SQLite, not Antonio's).
- Missing: the actual redirect target / whether the repo is public,
  private-by-invite, or paid-course gated.
- Would do: open `https://cwa.run/openstudio` in your own browser, paste
  the final URL here. Then clone + audit can be done line by line.

**Verdict on repo completeness: unverifiable from this bench.** Do not
assume "full version" until the redirect is resolved and the tree is read.

## MCP — built in his version?

**No. OpenStudio ships no MCP server in this video.**

- The MCPs used are *tooling* MCPs connected to his coding agent:
  Paper MCP, Mobbin MCP, Railway MCP.
- He says of Clerk: "We can always add the MCP server later" / "If we
  later decide to add organizations, MCP server, or CLI…"
- Higgsfield's *own* MCP server is mentioned (Clerk OAuth) as research
  trivia, not built.

His layer is a Next.js web SaaS. Ours is the opposite shape (below).

## Fit for what we are going for (ToolzHub / frontier-studio-mcp)

This repo (`frontier-studio-mcp`, origin bnwokeb-dotcom/frontier-studio-mcp):

- **MCP is already built and full**: 57 registered tools
  (`src/server.ts` → registry/image/video/audio/staging/storyboard/
  previz/editor/flow_prompts/continuity/sfx/clipping + filmmaker prompts),
  stdio + SSE/HTTP transports, Chrome bridge on :8081.
- **Verified 2026-12-17**: `npm run build` clean (tsc strict);
  `npm test` — 51 files passed, 445 tests passed, 2 skipped (live).
- README is stale: says 34 tools; code registers 57.
- Our control plane already has what OpenStudio lacks: plain-file studio
  continuity, geo locks, double-entry ledger (reserve/reconcile/refund),
  ffprobe/ffmpeg QC gates, Vultr MiniMax-H3 + Vertex/Omni lanes, Blender
  previz queue, FCPXML/OTIO/EDL export.
- Our stated product (docs/TOOLZHUB_PLATFORM.md): MCP = control plane,
  web canvas UI = build step 2 ("Canvas shell v1"), GCP Cloud Run/GCS,
  one billing project. The web UI and org/credits SaaS layer is the gap.

Overlap worth stealing (patterns, not code swap):

| OpenStudio pattern | Our gap it fills |
|---|---|
| Clerk orgs + credits ledger in Postgres (cost + margin) | ToolzHub per-workspace billing / ₦ tiers — we have a file ledger, no user/org layer |
| Trigger.dev durable tasks + realtime runs | Our jobs are MCP-poll based (`job_status`/`job_download`); fine headless, weak for a consumer web UI |
| Railway Postgres + S3 instead of localStorage links | We use GCS/file studio already — equivalent, keep ours |
| Next.js + shadcn UI over a generation API | Canvas shell v1 (step 2) — reference design/flow only |
| Sentry Seer → PR → Greptile auto-review | Self-healing loop; we have no Sentry wiring |
| Vercel AI Gateway zero-markup model routing | We route Vultr/Vertex/Omni directly — same anti-wrapper principle, already applied |

Not a replacement: his app has no geo locks, no take QC gates, no tail-frame
chaining law, no FFmpeg soundstage, no timeline export. His "studios" are
generation forms; ours are law-enforcing production tools.

## Next moves

1. You resolve `cwa.run/openstudio` in-browser → send the final URL.
   Then: clone, tree-audit, check for `src/app` (Next.js), `trigger/`,
   Clerk org/credit schema, tests, and whether Cinema/Marketing/LipSync
   studios are real routes or placeholders. ~30 min of work, blocked only on that link.
2. Regardless of (1): fix README tool count (34 → 57) when next editing docs.
3. If ToolzHub web UI proceeds: adopt his *sequence* (auth before paid
   endpoints, durable jobs before UI polish, DB+storage before launch,
   PR-review agent wired from day one) on our GCP stack — do not import
   Railway/Clerk/Trigger wholesale without an ADR; our MCP stays the law.
4. MCP-for-customers (Clerk-OAuth-style, like Higgsfield's) is a genuine
   future add if ToolzHub sells agent access — our SSE transport exists;
   auth is the missing piece (README already flags: no built-in auth).

[V] filed. Transcript (txt + timed json) and this audit in docs/research/.

---

## Addendum 2026-12-17 — production readiness, their UI, Google credits

### Our MCP: production-ready?
- Private/local operation: **yes**. Strict tsc clean; 445 tests pass
  (51 files, 2 live skipped); multi-stage Docker, non-root `node` user,
  ffmpeg in image, healthcheck, volume persistence; `STUDIO_LIVE` gate
  defaults to registry-only; compose binds `127.0.0.1:3000`.
- Public/internet hosting: **no**. Blockers in `src/http.ts`: no auth on
  any route (CORS `*`; zero `Authorization` checks — `/sse` MCP, `/messages`,
  `/api/shots/render` billed Vultr submit, `/api/films` POST, `/artifacts/*`
  file download all open to anyone reaching the port); unbounded request
  body (`readBodyJson`, no size cap); no rate limit/quota; in-memory SSE
  sessions + filesystem state = single-instance only; discovery/health
  leak `studioRoot`; no TLS/observability in-app. Working tree also dirty
  (14 modified + untracked) — commit before any release build.

### Their UI?
Yes — the product *is* the UI: Home/Explore, Create Video (model, start/end
frame, presets), generating state, preview dialog/player, History, image +
audio generation, Motion Transfer; off-camera Cinema/Marketing/LipSync
studios, Clerk sign-in dialog, credits navbar, org plans. Caveat: final
three studios built off-camera; repo still unverified (shortlink timeout).
Our equivalent today: static `web/studio.html` + `web/index.html` at
`/studio` + `/landing` (Nov 25) — a console, not a SaaS UI.

### Google startup credit via their hosting?
No. Their stack (Railway + Trigger.dev + Clerk + Vercel AI Gateway) is
third-party spend; Google for Startups Cloud credits (cloud.google.com/startup,
fetched 2026-12-17) apply only to first-party, pay-as-you-go Google Cloud
products on the applicant's own billing account, at Google's discretion:
Start tier $2k (founded <2y, working MVP, business model, plans to seek VC);
Scale/Scale AI $200k–$350k/2y requires verifiable Pre-Seed–Series A funding
from a known investor (AI startups: Y1 up to $250k at 100%, Y2 20% up to
$100k). Prerequisites: 18-char billing ID in the application, business
email @ your website domain owning/administering the GCP billing account,
active website describing company/team/product (AI-generated sites screened).
Path for us: align toolzhub.cc site + @toolzhub.cc identity/billing,
host the eligible slice (Cloud Run MCP container — Dockerfile already
PORT/HOST-driven — + GCS) on the single `toolzhub-studio` billing project,
apply for the Start tier first. Vultr/ElevenLabs/Trigger/Railway bills are
never credit-eligible. Cloud Run IAM (authenticated invoker) can serve as
the missing front-door auth if STUDIO_ROOT persistence is solved (ephemeral
FS vs GCS/VPS) — decide before migrating the SSE host.

### Host today on our VPS? Upgrades: MCP core vs ViduxTool
Probed 2026-12-17: `159.203.139.253:8080` + `:3000` refuse connections
(curl 7); `mcp.toolzhub.cc` DNS unresolved (curl 6); `toolzhub.cc` = 200.
Docs topology: MCP on VPS (CPU, no GPU; FFmpeg assembly here, renders on
Vultr, Blender previz on Colab T4), exposed via Cloudflare Tunnel as
`mcp.toolzhub.cc`; site on Cloud Run. Private host today: yes (loopback
Docker + tunnel/SSH front door, `STUDIO_LIVE=0` first, clean commit).
Public/customer host today: no.
- MCP core P0: auth on HTTP/SSE+REST, CORS allowlist (now `*`), body-size
  cap + rate limit, remove `studioRoot` leak, TLS front door (Tunnel),
  commit the dirty tree (14 modified, tests green on it: 445 pass).
- MCP core P1: README 34→57 tools; stale `:8080` guide vs Docker :3000;
  SSE session durability; logging/Sentry.
- Tool (ViduxTool SaaS) P0: wallets/reservations are in-memory Maps
  (`src/saas/viduxtool.ts:196`) — persist like `ledger.jsonl`; `src/saas/api.ts`
  is not mounted in `src/http.ts` (catalog import only) — wire behind auth
  or keep mothballed.
- Tool P1: real web UI (current `web/*.html` static, Nov 25) with auth +
  credits + job history; re-prove completion-truth end-to-end (one clip
  edit, one ad) — since the Nov 23 audit, dispatcher now refuses unbacked
  jobs and R2 does a real SigV4 PUT upload (`src/storage/r2.ts`).
