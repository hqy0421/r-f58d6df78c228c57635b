import { evaluateReference, auditReduction } from '../signal/reference.js';
import { compareValues } from '../signal/calibration.js';

function checkStoredWindow(run) {
  return Boolean(run && run.trace.outcome === 'ok' && run.wave && Number.isFinite(run.value));
}

export function referenceReview(workbench, runId) {
  const run = workbench.history.get(runId);
  if (!checkStoredWindow(run)) throw new RangeError('Select a completed calculation');
  const kernel = workbench.catalog.get(run.kernel);
  const window = workbench.window({ ...run.wave, start: run.start, end: run.end });
  const reference = evaluateReference(kernel, window, run.calibration);
  const assessment = auditReduction(run, reference, run.calibration, kernel.reduction);
  return {
    kernel: run.kernel,
    run: runId,
    start: window.start,
    end: window.end,
    unit: run.unit,
    lot: run.lot,
    reference,
    assessment
  };
}

function reasons(run, candidate) {
  const flags = [];
  if (candidate.kernel !== run.kernel) flags.push('kernel');
  if (candidate.lot !== run.lot) flags.push('calibration lot');
  if (candidate.wave.shape !== run.wave.shape) flags.push('waveform');
  if (candidate.wave.points !== run.wave.points) flags.push('sample count');
  if (candidate.wave.seed !== run.wave.seed) flags.push('seed');
  if (candidate.start !== run.start || candidate.end !== run.end) flags.push('window');
  return flags;
}

export function matchRuns(history, runId) {
  const run = history.get(runId);
  if (!checkStoredWindow(run)) return { comparable: [], neighboring: [] };
  const comparable = [];
  const neighboring = [];
  for (const candidate of history.list({ outcome: 'ok' }).slice().reverse()) {
    if (candidate === run || !checkStoredWindow(candidate)) continue;
    const differences = reasons(run, candidate);
    if (differences.length === 0) {
      const numeric = compareValues(run.value, candidate.value, run.tolerance);
      comparable.push({
        id: candidate.trace.id,
        route: candidate.route,
        wasReady: candidate.wasReady,
        ms: candidate.trace.ms,
        value: candidate.value,
        matches: numeric.matches
      });
    } else if (candidate.kernel === run.kernel && differences.length <= 2) {
      neighboring.push({
        id: candidate.trace.id,
        route: candidate.route,
        differences
      });
    }
  }
  return { comparable, neighboring };
}
