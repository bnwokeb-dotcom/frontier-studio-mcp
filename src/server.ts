// src/server.ts — Frontier Studio MCP server over stdio or SSE/HTTP transport.
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config.js';
import { log } from './log.js';
import { registerRegistryTools } from './tools/registry.js';
import { registerImageTools } from './tools/image.js';
import { registerVideoTools } from './tools/video.js';
import { registerBatchTools } from './tools/batch.js';
import { registerAudioTools } from './tools/audio.js';
import { registerStagingTools } from './tools/staging.js';
import { registerStoryboardTools } from './tools/storyboard.js';
import { registerPrevizTools } from './tools/previz.js';
import { registerEditorTools } from './tools/editor.js';
import { registerFlowPromptTools } from './tools/flow_prompts.js';
import { registerContinuityTools } from './tools/continuity.js';
import { registerSfxTools } from './tools/sfx.js';
import { registerClippingTools } from './tools/clipping.js';
import { registerFilmmakerPrompts } from './prompts/filmmaker.js';
import { startHttpServer } from './http.js';
import { WebBridgeServer, getSharedBridgeQueue } from './bridge/web_bridge_server.js';

export function buildServer(opts: { studioRoot: string }): McpServer {
  const server = new McpServer({ name: 'frontier-studio-mcp', version: '1.2.0' });
  registerRegistryTools(server, opts.studioRoot);
  registerImageTools(server, opts.studioRoot);
  registerVideoTools(server, opts.studioRoot);
  registerBatchTools(server, opts.studioRoot);
  registerAudioTools(server, opts.studioRoot);
  registerStagingTools(server, opts.studioRoot);
  registerStoryboardTools(server, opts.studioRoot);
  registerPrevizTools(server, opts.studioRoot);
  registerEditorTools(server, opts.studioRoot);
  registerFlowPromptTools(server, opts.studioRoot);
  registerContinuityTools(server, opts.studioRoot);
  registerSfxTools(server, opts.studioRoot);
  registerClippingTools(server, opts.studioRoot);
  registerFilmmakerPrompts(server);
  return server;
}

export function parseBridgePort(rawPort: string | undefined): number | null {
  if (rawPort === undefined || rawPort.trim() === '') return 8081;
  const trimmed = rawPort.trim().toLowerCase();
  if (trimmed === 'off' || trimmed === 'disabled' || trimmed === 'none' || trimmed === 'false') {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    return 8081;
  }
  return parsed;
}

export interface StdioShutdownOptions {
  server: Pick<McpServer, 'close'> & { server: { onclose?: () => void } };
  bridge: Pick<WebBridgeServer, 'stop'>;
  bridgeStart?: Promise<unknown>;
  stdin?: NodeJS.EventEmitter;
  proc?: Pick<NodeJS.Process, 'once' | 'off' | 'exit'>;
  onExitSignal?: (code: number) => void;
}

/**
 * Attaches idempotent cleanup so closing stdio (stdin end/close, transport close, or SIGINT/SIGTERM)
 * stops the auxiliary Chrome Bridge HTTP server and MCP server cleanly instead of leaving port 8081 orphaned.
 */
export function attachStdioShutdown(opts: StdioShutdownOptions): () => Promise<void> {
  let shutdownPromise: Promise<void> | null = null;
  const stdin = opts.stdin ?? process.stdin;
  const proc = opts.proc ?? process;
  const exitFn = opts.onExitSignal ?? ((code: number) => proc.exit(code));

  const onStreamDone = () => {
    void shutdown();
  };
  const onSignal = () => {
    void shutdown().finally(() => {
      exitFn(0);
    });
  };

  const shutdown = (): Promise<void> => {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      stdin.off?.('end', onStreamDone);
      stdin.off?.('close', onStreamDone);
      proc.off?.('SIGINT', onSignal);
      proc.off?.('SIGTERM', onSignal);
      if (opts.bridgeStart) {
        await opts.bridgeStart.catch(() => {});
      }
      await Promise.allSettled([opts.bridge.stop(), opts.server.close()]);
    })();
    return shutdownPromise;
  };

  const prevOnClose = opts.server.server.onclose;
  opts.server.server.onclose = () => {
    prevOnClose?.();
    void shutdown();
  };

  stdin.once('end', onStreamDone);
  stdin.once('close', onStreamDone);
  proc.once('SIGINT', onSignal);
  proc.once('SIGTERM', onSignal);

  return shutdown;
}

// Main entry — only runs when executed directly (npm run dev / bin / docker).
// R-windows-main: a naive `import.meta.url === \`file://${process.argv[1]}\``
// breaks on win32; compare through pathToFileURL so vitest/tsx imports never
// double-connect the stdio transport.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let cfg: ReturnType<typeof loadConfig>;
  try {
    cfg = loadConfig();
  } catch (err) {
    log.error('server.config_failed', { message: (err as Error).message });
    process.exit(1);
  }
  if (cfg.mcpTransport === 'sse') {
    let http: Awaited<ReturnType<typeof startHttpServer>>;
    try {
      http = await startHttpServer({
        studioRoot: cfg.studioRoot,
        port: cfg.port,
        host: cfg.host,
      });
    } catch (err) {
      log.error('server.boot_failed', { message: (err as Error).message });
      process.exit(1);
    }
    log.info('server.boot', { transport: 'sse', host: http.host, port: http.port });
  } else {
    const bridgePort = parseBridgePort(process.env.BRIDGE_PORT);
    const bridge = new WebBridgeServer({
      studioRoot: cfg.studioRoot,
      port: bridgePort ?? 8081,
      host: '127.0.0.1',
      queue: getSharedBridgeQueue(cfg.studioRoot),
      strictBrowserGuards: true,
    });
    const bridgeStart =
      bridgePort === null
        ? Promise.resolve(null)
        : bridge
            .start()
            .then((addr) => {
              log.info('bridge.listening', { host: addr.host, port: addr.port });
              return addr;
            })
            .catch((err) => {
              const code = (err as NodeJS.ErrnoException).code;
              if (code === 'EADDRINUSE') {
                log.warn('bridge.port_in_use', { port: bridgePort });
              } else {
                log.error('bridge.unavailable', { port: bridgePort, message: (err as Error).message });
              }
              return null;
            });
    const server = buildServer({ studioRoot: cfg.studioRoot });
    attachStdioShutdown({ server, bridge, bridgeStart });
    await server.connect(new StdioServerTransport());
  }
}
