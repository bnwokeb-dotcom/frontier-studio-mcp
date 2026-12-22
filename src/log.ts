// src/log.ts — structured JSON logging to stderr.
// stderr is load-bearing: in stdio transport mode stdout carries JSON-RPC, so
// logs must never touch it. One JSON object per line: {ts, level, event, ...fields}.
// Secret-looking keys are redacted at any depth, bearer tokens embedded in
// string values are scrubbed, and core record fields (ts/level/event) always
// win over caller-supplied fields of the same name. Logging never throws.

export interface LogFields {
  [key: string]: unknown;
}

export interface Logger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

export interface LogStream {
  write(data: string): unknown;
  once?(event: string, callback: () => void): unknown;
}

const SECRET_KEY_PATTERNS: RegExp[] = [
  /token/i,
  /secret/i,
  /password|passwd|pwd/i,
  /cookie/i,
  /session/i,
  /credential/i,
  /authorization/i,
  /api[\s_-]?key/i,
  /private[\s_-]?key/i,
  /access[\s_-]?key/i,
];

function isSecretKey(key: string): boolean {
  if (key.trim().toLowerCase() === 'auth') return true;
  return SECRET_KEY_PATTERNS.some((re) => re.test(key));
}

function scrubString(value: string): string {
  return value
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/(api[\s_-]?key|token|password|secret)\s*[:=]\s*\S+/gi, '$1=[redacted]');
}

const MAX_DEPTH = 4;

function redactValue(value: unknown, depth: number): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return scrubString(value);
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Error) {
    return { name: value.name, message: scrubString(String(value.message)) };
  }
  if (depth > MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    let val: unknown;
    try {
      val = (value as Record<string, unknown>)[key];
    } catch {
      out[key] = '[unreadable]';
      continue;
    }
    out[key] = isSecretKey(key) ? '[redacted]' : redactValue(val, depth + 1);
  }
  return out;
}

export function createLogger(stream: LogStream = process.stderr): Logger {
  let blocked = false;
  const emit = (level: 'info' | 'warn' | 'error', event: string, fields?: LogFields): void => {
    try {
      if (blocked) return;
      const record: Record<string, unknown> = {};
      if (fields) {
        const clean = redactValue(fields, 0);
        if (Array.isArray(clean)) {
          record.fields = clean;
        } else if (clean && typeof clean === 'object') {
          Object.assign(record, clean);
        }
      }
      // Core fields are assigned last: caller fields can never forge them.
      record.ts = new Date().toISOString();
      record.level = level;
      record.event = event;
      const accepted = stream.write(JSON.stringify(record) + '\n');
      if (accepted === false) {
        blocked = true;
        if (typeof stream.once === 'function') {
          stream.once('drain', () => {
            blocked = false;
          });
        }
      }
    } catch {
      // Logging must never crash the server it observes.
    }
  };
  return {
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  };
}

/** Process-wide logger. Always stderr — stdout is the stdio JSON-RPC channel. */
export const log: Logger = createLogger();
