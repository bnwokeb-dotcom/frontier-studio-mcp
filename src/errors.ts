// src/errors.ts
import { randomUUID } from 'node:crypto';

export type ErrorCode = 'AUTH' | 'BUDGET' | 'VALIDATION' | 'LANE_DOWN' | 'JOB_FAILED' | 'NOT_FOUND';

/** Extra structured context a tool can attach to a failure. */
export interface ErrorExtra {
  retryable?: boolean;
  stage?: string;
  details?: unknown;
  correlationId?: string;
}

/** The machine-readable failure shape external graders (Sim MCP) parse. */
export interface WireError {
  code: ErrorCode;
  message: string;
  next_action: string;
  retryable: boolean;
  stage: string;
  details: unknown;
  correlation_id: string;
}

// Only a transient provider failure is retryable as-is; everything else needs
// the caller to change something (input, budget, credentials) first.
const RETRYABLE_BY_DEFAULT: Record<ErrorCode, boolean> = {
  AUTH: false,
  BUDGET: false,
  VALIDATION: false,
  LANE_DOWN: true,
  JOB_FAILED: false,
  NOT_FOUND: false,
};

export class StudioError extends Error {
  readonly retryable: boolean;
  readonly stage: string;
  readonly details: unknown;
  readonly correlationId: string;

  constructor(
    readonly code: ErrorCode,
    readonly baseMessage: string,
    readonly nextAction: string,
    extra: ErrorExtra = {},
  ) {
    super(`${baseMessage} — NEXT: ${nextAction}`);
    this.name = 'StudioError';
    this.retryable = extra.retryable ?? RETRYABLE_BY_DEFAULT[code];
    this.stage = extra.stage ?? 'tool';
    this.details = extra.details ?? null;
    this.correlationId = extra.correlationId ?? randomUUID();
  }

  toWire(): WireError {
    return {
      code: this.code,
      message: this.baseMessage,
      next_action: this.nextAction,
      retryable: this.retryable,
      stage: this.stage,
      details: this.details,
      correlation_id: this.correlationId,
    };
  }

  /** Human message first, then one machine-readable JSON line. */
  toWireText(): string {
    return `${this.message}\n${JSON.stringify(this.toWire())}`;
  }
}

export const errValidation = (m: string, next: string, extra?: ErrorExtra) =>
  new StudioError('VALIDATION', m, next, extra);
export const errNotFound = (m: string, next: string, extra?: ErrorExtra) =>
  new StudioError('NOT_FOUND', m, next, extra);
export const errAuth = (m: string, next: string, extra?: ErrorExtra) =>
  new StudioError('AUTH', m, next, extra);
export const errBudget = (m: string, next: string, extra?: ErrorExtra) =>
  new StudioError('BUDGET', m, next, extra);
export const errLaneDown = (m: string, next: string, extra?: ErrorExtra) =>
  new StudioError('LANE_DOWN', m, next, extra);
export const errJobFailed = (m: string, next: string, extra?: ErrorExtra) =>
  new StudioError('JOB_FAILED', m, next, extra);
