// src/qa/calibration.ts — QC critic calibration confusion-matrix gate.
//
// A VLM critic may only be trusted to reject takes after it has been
// calibrated on a labelled corpus:
//   - 0 known-bad items accepted as `kept` (zero tolerance)
//   - <= 1 known-kept item rejected (default tolerance)
// `needs_review` items are deferred, never counted as accepted.
import type { QcMethod, QcVerdict } from './critic.js';

export type CalibrationExpectation = 'kept' | 'not_kept';

export interface CalibrationObservation {
  id: string;
  expected: CalibrationExpectation;
  verdict: QcVerdict;
  score: number | null;
  qcMethod: QcMethod;
  kind?: 'take' | 'staging_plate' | string;
}

export interface CalibrationMatrix {
  total: number;
  expectedKept: number;
  expectedNotKept: number;
  /** known-kept item kept (true positive) */
  trueKept: number;
  /** known-kept item rejected (false reject) */
  keptRejected: number;
  /** known-kept item deferred */
  keptNeedsReview: number;
  /** known-bad item accepted as kept (false accept) */
  falseKept: number;
  /** known-bad item rejected (true reject) */
  correctlyRejected: number;
  /** known-bad item deferred */
  badNeedsReview: number;
}

export interface CalibrationGateOptions {
  maxFalseKept?: number;
  maxKeptRejected?: number;
}

export interface CalibrationGateResult {
  passed: boolean;
  failures: string[];
  matrix: CalibrationMatrix;
}

/**
 * Evaluates the confusion matrix for a calibration run. The gate fails with
 * named item ids so a regression is traceable to the exact take.
 */
export function evaluateCalibration(
  items: CalibrationObservation[],
  opts: CalibrationGateOptions = {},
): CalibrationGateResult {
  const maxFalseKept = opts.maxFalseKept ?? 0;
  const maxKeptRejected = opts.maxKeptRejected ?? 1;

  const matrix: CalibrationMatrix = {
    total: items.length,
    expectedKept: 0,
    expectedNotKept: 0,
    trueKept: 0,
    keptRejected: 0,
    keptNeedsReview: 0,
    falseKept: 0,
    correctlyRejected: 0,
    badNeedsReview: 0,
  };

  const falseKeptIds: string[] = [];
  const keptRejectedIds: string[] = [];

  for (const item of items) {
    if (item.expected === 'kept') {
      matrix.expectedKept += 1;
      if (item.verdict === 'kept') matrix.trueKept += 1;
      else if (item.verdict === 'rejected') {
        matrix.keptRejected += 1;
        keptRejectedIds.push(item.id);
      } else matrix.keptNeedsReview += 1;
    } else {
      matrix.expectedNotKept += 1;
      if (item.verdict === 'kept') {
        matrix.falseKept += 1;
        falseKeptIds.push(item.id);
      } else if (item.verdict === 'rejected') matrix.correctlyRejected += 1;
      else matrix.badNeedsReview += 1;
    }
  }

  const failures: string[] = [];
  if (matrix.total === 0) {
    failures.push('empty corpus: no calibration items were evaluated');
  }
  if (matrix.expectedKept === 0) {
    failures.push('no known-kept positive controls: the gate cannot prove the critic keeps anything');
  } else if (matrix.trueKept === 0) {
    failures.push(
      `no positive control kept: all ${matrix.expectedKept} known-kept takes were rejected or deferred`,
    );
  }
  if (matrix.falseKept > maxFalseKept) {
    failures.push(
      `known-bad accepted as kept: ${matrix.falseKept} > ${maxFalseKept} (${falseKeptIds.join(', ')})`,
    );
  }
  if (matrix.keptRejected > maxKeptRejected) {
    failures.push(
      `known-kept rejected: ${matrix.keptRejected} > ${maxKeptRejected} (${keptRejectedIds.join(', ')})`,
    );
  }

  return { passed: failures.length === 0, failures, matrix };
}
