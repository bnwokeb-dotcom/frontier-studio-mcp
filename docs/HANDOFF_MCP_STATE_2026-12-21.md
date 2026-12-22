# MCP Handoff Note — Frontier Studio MCP

For the Antigravity agent picking up skill upgrades. Written 2026-12-21 by V
(OpenCode) at repo state below. Everything here was verified this session
against the live machine and the live VPS, not copied from memory.

## 1. Where everything lives

| What | Where |
|---|---|
| Local repo (source of truth) | `C:\Users\hp\Documents\PROJECTS\frontier-studio-mcp` |
| Git state | branch `main`, clean tree, tag `v1.0.0` + 6 commits (`v1.0.0-6-gf9c1cdb`), package version **1.0.0**, remote `origin` = github.com/bnwokeb-dotcom/frontier-studio-mcp |
| Local env | `.env` (gitignored) — `STUDIO_ROOT`, provider keys, `STUDIO_LIVE`, `IMAGE_LANE`. Read it, never print values. |
| Studio workspace | `STUDIO_ROOT` from `.env` (plain-file films/ assets/ renders/ ledger) |
| VPS deploy dir | `ops-vps` → `104.105.201.108` (Linode Paris), SSH key `~/.ssh/id_ed25519`, path `/srv/toolzhub/mcp` |
| VPS canonical doc | `docs/DEPLOY_VPS_MCP.md` (written 2026-12-17; version/CI details there are stale, paths are right) |
| VPS nginx | `/etc/nginx/sites-available/toolzhub.conf` (TLS host, `/mcp/` proxy) and `mcp-ip.conf` (public IP :80), enabled in `/etc/nginx/sites-enabled/` |
| Critic logs (all rounds) | `.devils-advocate/logs/check-3…check-13*.md` + `.devils-advocate/session.md` index |
| Directing skills under upgrade | `.agents/skills/` (5 skills) and `skills/evals/` (their eval definitions) |

## 2. Verified VPS state (probed this session, not assumed)

- Container `frontier-studio-mcp`: **running healthy**.
- Published on `127.0.0.1:8090` only (compose: `docker-compose.prod.yml`, `env_file: .env`); nginx is the only public path.
- `/srv/toolzhub/mcp/.env` holds `MCP_HTTP_TOKEN` and limits (keys confirmed present, values never printed). Token read: `ssh ops-vps "grep MCP_HTTP_TOKEN /srv/toolzhub/mcp/.env"`.
- Live probes from the box: `/health` → `{"status":"ok","version":"0.1.0"}`; unauth `/api/films` → **401** (token gate working).
- **The VPS build is STALE**: it reports version 0.1.0 and its discovery payload has no `/mcp` and no `/readyz`. It is a copied file tree, **not a git checkout** (no `git -C` history there), and still contains files since removed locally (`clones/`-era leftovers like `colossus-*.tar.gz`, `scratch-omni-live.ts`).
- Redeploy when ready (from `docs/DEPLOY_VPS_MCP.md`):
  `cd /srv/toolzhub/mcp && docker compose -f docker-compose.prod.yml up -d --build`
  Copy the current tree up first; keep the VPS `.env` and `studio_data/`.
- Known networking caveat in that doc: `www.toolzhub.cc` goes through a Cloudflare tunnel that bypasses nginx; `/mcp/*` may only be reachable via the IP-literal nginx config until the operator fixes tunnel ingress.

## 3. Local quality state (verify with the commands in §7)

- Strict TypeScript build clean (`noUnusedLocals`/`noUnusedParameters` on).
- Full suite green: **678 passed | 2 skipped** at the last full run; individual FFmpeg-heavy files verified green in isolation (full-run timeouts under load are a known flake family, never trim-related).
- `npm audit`: **0 vulnerabilities** (prod and dev).
- `npm pack --dry-run`: 94 files / 1.7 MB (allowlist: dist, web, extension, data, skills/evals).
- CI: GitHub Actions green on the last three pushes (Node 20/22 matrix, audit gate, tests, Docker smoke).

## 4. Provider lanes (what is live-proven and what is not)

- **Gemini / Generate image lane: LIVE-PROVEN** this session (one real billed call, ledger and film accrual asserted). Notes: the `IMAGE_LANE=generate` lane prices 1K at **$0.0336** and returns **JPEG** bytes, not PNG. The live test was corrected to mirror lane selection (`test/live/gemini.live.test.ts`).
- **Vultr video lane: BLOCKED on the operator.** The `VULTR_INFERENCE_API_KEY` in `.env` is rejected (`401 Invalid API key` on POST; the models catalog GET is public and returns 200 even with no key, so it is not proof of a valid key). $0 was spent. Rotate the key in the Vultr console, then run `test/live/vultr.live.test.ts` with `STUDIO_LIVE=1` (one 4s render, ≈$0.61–0.68).
- Auth errors from the Vultr lane now include the provider's response body (was previously swallowed).

## 5. Skill-eval state (the thing being upgraded)

- Harness: `skills/evals/<skill>/evals.json` (definitions, deterministic checks), grader `scripts/skills-eval.mjs`, protocol `skills/evals/README.md`.
- Partial run saved at `skills/eval-runs/2026-12-21-partial/` (grade with
  `node scripts/skills-eval.mjs skills/eval-runs/2026-12-21-partial`):
  - 3 of 10 outputs captured — all **baseline** (without skill): story 1, DP 1, packaging 1.
  - Baseline scored **9/34 checks (26%)**; with-skill **0/10 present** because all 10 with-skill generations failed with "Free usage limit reached".
  - **No with-vs-without conclusion exists yet.** Rerun the generations when provider quota is available (prompts and expected outputs are in each `evals.json`; save as `<outputs>/<skill>/<id>.md` with-skill and `<id>.without.md` baseline).
- Directing skills themselves: `.agents/skills/` (mythic-story-architect, mythic-cinematographer-dp, subtext-screenplay-writer, soundstage-post-supervisor, youtube-thumbnail-packaging-director). Audit verdict: strong doctrine, thin engineering, zero measured evidence before this harness. They are agent-side prompt packs, **not** part of the MCP server artifact.

## 6. Repo trims already made (don't undo without reading check-13)

- `clones/` evicted from git (547 files / 25 MB; history preserves them; `clones/sfx-kit` runtime cache remains on disk, gitignored).
- Speculative islands archived: `src/{saas,ugc,narrative,harness}` + `/api/toolkits` route (recoverable at `82403a7`).
- npm `files` allowlist added (pack 29.5 MB → 1.7 MB).

## 7. Cheat sheet

```
npm run build        # strict tsc
npm test             # full vitest suite (FFmpeg on PATH; live tests self-skip)
npm audit            # must be 0
gh run list          # CI status
node scripts/skills-eval.mjs <outputsDir> [--min-pass-rate 0.8]
node scripts/studio-backup.mjs backup <studioRoot> <backupDir>
ssh ops-vps          # VPS; then: docker inspect frontier-studio-mcp, /srv/toolzhub/mcp
STUDIO_LIVE=1 + key  # enables test/live/* real billed smokes
```

## 8. Honest residuals (read check-9…13 for the full lists)

- Billed lanes are contract-tested against mocks; only Gemini has a passing live call. Vultr live needs the rotated key.
- `docker compose config` was never executed on the dev box (no Docker there); VPS compose runs in production.
- Session TTL sweep has a cap test but no dedicated timing test; hydrated media object URLs are not revoked; legacy SSE remains until v2.0.
- The VPS runs 0.1.0 while the repo is 1.0.0+.
