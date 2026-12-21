// test/errors.test.ts — the structured failure shape Sim MCP grades against.
import { describe, it, expect } from 'vitest';
import { errBudget, errLaneDown, errValidation, StudioError } from '../src/errors.js';
import { toMcpError } from '../src/tools/registry.js';

describe('StudioError structured wire shape', () => {
  it('carries code, message, next action, retryable, stage, details and a correlation id', () => {
    const e = errValidation('shot "x" not found', 'check the id', { stage: 'resolve', details: { shot_id: 'x' } });
    const w = e.toWire();
    expect(w).toMatchObject({
      code: 'VALIDATION',
      message: 'shot "x" not found',
      next_action: 'check the id',
      retryable: false,
      stage: 'resolve',
      details: { shot_id: 'x' },
    });
    expect(w.correlation_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('marks only transient lane failures retryable by default', () => {
    expect(errLaneDown('vultr 503', 'retry later').toWire().retryable).toBe(true);
    expect(errBudget('over cap', 'raise budget').toWire().retryable).toBe(false);
    expect(errValidation('bad', 'fix').toWire().retryable).toBe(false);
  });

  it('keeps the human message and appends one machine-readable JSON line', () => {
    const err = new StudioError('NOT_FOUND', 'no film', 'create one');
    const wire = toMcpError(err) as { message: string };
    expect(wire.message).toContain('no film — NEXT: create one');
    const jsonLine = wire.message.split('\n').pop()!;
    const parsed = JSON.parse(jsonLine);
    expect(parsed.code).toBe('NOT_FOUND');
    expect(parsed.correlation_id).toBe(err.correlationId);
  });

  it('gives each error its own correlation id unless supplied', () => {
    const a = errValidation('a', 'x');
    const b = errValidation('b', 'x');
    expect(a.correlationId).not.toBe(b.correlationId);
    expect(errValidation('c', 'x', { correlationId: 'fixed-id' }).correlationId).toBe('fixed-id');
  });
});
