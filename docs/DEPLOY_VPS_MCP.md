# Deploying Frontier Studio MCP on the ToolzHub VPS

Verified 2026-12-17. Host: `ops-vps` (104.105.201.108, Linode Paris),
SSH `~/.ssh/id_ed25519`. Co-hosted with ToolzHub web (`toolzhub-web`,
Next.js on 127.0.0.1:3001) and AcctBoom — isolated under `/srv/toolzhub/mcp`.

## Layout

```
/srv/toolzhub/mcp/
├── .env                        # MCP_HTTP_TOKEN, CORS, limits (chmod 600)
├── docker-compose.prod.yml     # build + 127.0.0.1:8090 -> 3000
├── studio_data/               # persistent STUDIO_ROOT (bind mount)
└── src/ dist/ web/ ...        # project tree
```

The container publishes on **127.0.0.1:8090 only**; nginx is the sole
public path. `STUDIO_LIVE=0` until provider keys are added to `.env`.

## Rebuild / restart

```bash
cd /srv/toolzhub/mcp
docker compose -f docker-compose.prod.yml up -d --build
docker inspect -f '{{.State.Status}} {{.State.Health.Status}}' frontier-studio-mcp
```

Token lives in `/srv/toolzhub/mcp/.env` (`MCP_HTTP_TOKEN`, 64 hex).
MCP clients send `Authorization: Bearer <token>`; `X-Mcp-Token` also works.
`/health`, `/`, `/api/info`, `/studio`, `/landing` and `/bridge/*` stay open;
all data, media and MCP routes require the token. Studio console prompts for
the token once and stores it in localStorage.

## nginx (already applied)

`/etc/nginx/sites-available/toolzhub.conf`, inside the `toolzhub.cc
www.toolzhub.cc` TLS server, before `location /`:

```nginx
location /mcp/ {
    proxy_pass http://127.0.0.1:8090/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    client_max_body_size 40m;
}
```

`MCP_SSE_MESSAGE_PATH=/mcp/messages` makes the SSE handshake advertise the
public path; nginx strips `/mcp/` before the origin.

## Open item: Cloudflare origin

`www.toolzhub.cc` is served by the `acctwave-paris` cloudflared tunnel,
which routes directly to the Next app (3001) and **bypasses nginx**; probe
requests never appear in `/var/log/nginx/toolzhub.access.log`. Until the
tunnel ingress changes, `/mcp/*` is not publicly reachable.
Fix in the Cloudflare dashboard (requires operator access):
- point `www.toolzhub.cc` (or a new `mcp.toolzhub.cc`) at nginx
  `http://127.0.0.1:80`, or
- add `mcp.toolzhub.cc` → `http://127.0.0.1:8090` (then set
  `MCP_SSE_MESSAGE_PATH=/messages`).

## Public IP access (no SSH needed)

`/etc/nginx/sites-available/mcp-ip.conf` (enabled) serves the IP literal on
port 80, stripping the `/mcp/` prefix before proxying to `127.0.0.1:8090`:

| Public URL | Origin route | Auth | Purpose |
| --- | --- | --- | --- |
| `http://104.105.201.108/mcp/health` | `/health` | open | Liveness (`{"status":"ok","version":...}`) |
| `http://104.105.201.108/mcp/readyz` | `/readyz` | open | Readiness (ffmpeg/ffprobe/disk) |
| `http://104.105.201.108/mcp/api/info` | `/api/info` | bearer | Service discovery |
| `http://104.105.201.108/mcp/mcp` | `/mcp` | bearer | Streamable HTTP MCP endpoint (initialize → `Mcp-Session-Id` → `tools/call`) |
| `http://104.105.201.108/mcp/sse` + `/mcp/messages` | `/sse` + `/messages` | bearer | Legacy SSE transport |
| `http://104.105.201.108/mcp/artifacts/...` | `/artifacts/...` | bearer | Static media streaming (MP4/PNG/WAV, range requests) |
| `http://104.105.201.108/mcp/studio` | `/studio` | open (prompts) | Studio console |

- `/mcp/bridge/*` is denied from the public internet (local write path).
- Token: `ssh ops-vps "grep MCP_HTTP_TOKEN /srv/toolzhub/mcp/.env"` (never commit
  or print it; send as `Authorization: Bearer <token>` or `X-Mcp-Token`).
- Caveat: plain HTTP, so the token travels unencrypted. Move to the Cloudflare
  HTTPS hostname once the tunnel routes nginx.

## Client CLIs & batch rendering

`scripts/lib/mcp_client.mjs` speaks the Streamable HTTP transport (initialize
handshake, `Mcp-Session-Id`, JSON/SSE responses, 404 session re-init). Both CLIs
default to the VPS base URL and read `MCP_URL` / `MCP_HTTP_TOKEN` from the env.

```bash
# Resumable, bounded-concurrency batch render (default lane omni, concurrency 4)
node scripts/film-batch.mjs --film-id my_film --concurrency 4 --max-retakes 1 --assemble

# Full pipeline (film_create → shot_create → optional render_batch → assemble →
# publish → link lane); downloads the rough cut via /artifacts/* for the sidecar
node scripts/film-pipeline.mjs --film-id my_film --title "..." --logline "..." \
  --shots shots.json --budget-usd 150 --render --allow-unkept --deliver-channel <id>

# Dry-run plans need no token or network
node scripts/film-batch.mjs --film-id my_film --dry-run
```

`render_batch` skips completed shots with living artifacts, adopts in-flight
jobs, waits for `continuous` parents' `tail_frame.png`, retakes QC-rejected
takes up to `max_retakes`, and stops on budget exhaustion. Pass `--submit-only`
to submit handles and poll later.

## GCS lifecycle for Omni renders

Omni `delivery=uri` writes finished videos to `gs://toolzhub-studio-omni/omni/`.
Apply a 7-day delete rule (run on the VPS where ADC is mounted, or locally with
`GOOGLE_APPLICATION_CREDENTIALS`):

```bash
node scripts/gcs-lifecycle.mjs --bucket toolzhub-studio-omni --age-days 7 --prefix omni/
```

The script refreshes an ADC access token (authorized_user or service_account),
`PATCH`es the bucket lifecycle, and verifies with `GET`; tokens are never printed.

## Verified locally on the box

`/health` 200 · `/api/films` unauth 401 · auth 200 · SSE endpoint event
`/mcp/messages?sessionId=...` · studio UI 200 via nginx.
