#!/bin/bash
# verify-deploy.sh — post-deploy verification for the Frontier Studio MCP box.
# Prints status codes and version only; never echoes the token.
set -u

echo "--- container ---"
docker inspect -f '{{.State.Status}} {{.State.Health.Status}} restarts={{.RestartCount}}' frontier-studio-mcp

echo "--- /health ---"
curl -s --max-time 10 http://127.0.0.1:8090/health
echo

echo "--- /readyz (no auth) ---"
curl -s -o /dev/null -w 'HTTP %{http_code}\n' --max-time 10 http://127.0.0.1:8090/readyz

TOKEN=$(sed -n 's/^MCP_HTTP_TOKEN=//p' /srv/toolzhub/mcp/.env | head -1)

echo "--- /readyz (with token) ---"
curl -s -o /dev/null -w 'HTTP %{http_code}\n' --max-time 10 -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8090/readyz

echo "--- tools/list count ---"
curl -s --max-time 15 \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -X POST http://127.0.0.1:8090/mcp \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  | grep -o '"name"' | wc -l

echo "--- ffmpeg in container ---"
docker exec frontier-studio-mcp ffmpeg -version 2>/dev/null | head -1
