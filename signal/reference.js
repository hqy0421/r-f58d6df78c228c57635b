import { compareValues } from './calibration.js';

const readers = {
  dot: (a, b) => a * b,
  residual: (a, b) => (a - b) ** 2,
  peak: (a, b) => Math.abs(a - b)
};

function channelSummary() {
  return { min: Infinity, max: -Infinity, mean: 0 };
}

function addSample(channel, value, count) {
  channel.min = Math.min(channel.min, value);
  channel.max = Math.max(channel.max, value);
  channel.mean += (value - channel.mean) / count;
}

function checkpoint(offset, carry, term, bound) {
  return {
    count: offset + 1,
    value: carry,
    lastTerm: term,
    sumMagnitudes: bound
  };
}

export function evaluateReference(kernel, window, calibration) {
  const termFor = readers[kernel.id];
  if (!termFor) throw new RangeError('No scalar reference for ' + kernel.id);
  const left = channelSummary();
  const right = channelSummary();
  const firstEnd = Math.min(kernel.tile, window.length);
  const middle = Math.max(firstEnd, Math.ceil(window.length / 2));
  const endpoints = new Set([firstEnd, middle, window.length]);
  const checkpoints = [];
  let total = 0;
  let correction = 0;
  let magnitudes = 0;
  let maxTerm = -Infinity;
  let maxIndex = null;
  for (let index = 0; index < window.length; index++) {
    const a = window.left[index] * calibration.left.gain + calibration.left.bias;
    const b = window.right[index] * calibration.right.gain + calibration.right.bias;
    addSample(left, a, index + 1);
    addSample(right, b, index + 1);
    const term = termFor(a, b);
    magnitudes += Math.abs(term);
    if (kernel.reduction === 'max') {
      total = Math.max(total, term);
    } else {
      const adjusted = term - correction;
      const next = total + adjusted;
      correction = (next - total) - adjusted;
      total = next;
    }
    if (Math.abs(term) > maxTerm) {
      maxTerm = Math.abs(term);
      maxIndex = window.start + index;
    }
    if (endpoints.has(index + 1)) checkpoints.push(checkpoint(index, total, term, magnitudes));
  }
  return {
    value: total,
    first: checkpoints[0],
    checkpoints,
    left,
    right,
    maxTerm,
    maxIndex,
    points: window.length
  };
}

function roundoffAllowance(checkpoint) {
  return 2 * checkpoint.count * Number.EPSILON * checkpoint.sumMagnitudes;
}

function auditValue(actual, reference, calibration, reduction) {
  const verdict = compareValues(actual, reference.value, calibration);
  const roundoff = reduction === 'max' ? 0 : roundoffAllowance(reference);
  return {
    ...verdict,
    expected: reference.value,
    actual,
    roundoff,
    bound: verdict.tolerance + roundoff,
    matches: verdict.difference <= verdict.tolerance + roundoff
  };
}

export function auditReduction(run, reference, calibration, reduction) {
  const last = reference.checkpoints.at(-1);
  return {
    final: auditValue(run.value, last, calibration, reduction),
    first: auditValue(run.firstValue, reference.first, calibration, reduction)
  };
}
