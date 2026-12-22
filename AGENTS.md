# frontier-studio-mcp — repo notes

Headless, law-enforcing AI film-production MCP server (stdio + HTTP/streamable).
Plain-file studio workspace (`STUDIO_ROOT`), FFmpeg-verified media, double-entry
budget ledger. See `README.md` for the tool catalog and `SIM_MCP_HANDOFF.md`
for the director-loop contract.

## Health Stack

- typecheck: `npm run build` (strict tsc; `noUnusedLocals`/`noUnusedParameters` on)
- audit: `npm audit` (must report 0 vulnerabilities)
- test: `npm test` (vitest; FFmpeg must be on PATH; live billed tests self-skip unless `STUDIO_LIVE=1`)
- deadcode: enforced by the tsc unused gates above (no separate tool)
- container: `docker build -t frontier-studio-mcp:ci .` + `/health` and `/readyz` smoke (see `.github/workflows/ci.yml`)

## Working rules

- TDD: failing test first for behavior changes; evidence before completion claims.
- Logs go to stderr as JSON (`src/log.ts`); stdout is the stdio JSON-RPC channel — never log to it.
- Adversarial review via the Devil's Advocate loop (`.devils-advocate/`): score the slice, fix findings, file a check log before commit.
- Non-loopback HTTP binds are fail-closed without `MCP_HTTP_TOKEN` (>= 16 chars).
