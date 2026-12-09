function bounded(value, low, high, field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < low || value > high) {
    throw new RangeError('Invalid calibration field ' + field);
  }
  return value;
}

function channel(spec, name) {
  if (!spec || typeof spec !== 'object') throw new Error('Missing ' + name + ' channel');
  return Object.freeze({
    gain: bounded(spec.gain, 0.001, 1000, name + ' gain'),
    bias: bounded(spec.bias, -100, 100, name + ' bias')
  });
}

export function calibrationFor(kernel, document) {
  if (document?.schema !== 1 || document.kernel !== kernel.id) {
    throw new Error('Calibration does not describe ' + kernel.id);
  }
  if (typeof document.lot !== 'string' || !document.lot.trim()) {
    throw new Error('Calibration lot required');
  }
  return Object.freeze({
    lot: document.lot,
    left: channel(document.left, 'left'),
    right: channel(document.right, 'right'),
    relativeTolerance: bounded(document.relativeTolerance, 0, 0.01, 'relative tolerance'),
    absoluteTolerance: bounded(document.absoluteTolerance, 0, 0.1, 'absolute tolerance')
  });
}

export function fillPairs(target, window, offset, count, calibration) {
  if (offset < 0 || offset + count > window.length || target.length < count * 2) {
    throw new RangeError('Sample block exceeds available storage');
  }
  const { left, right } = calibration;
  for (let i = 0; i < count; i++) {
    target[2 * i] = window.left[offset + i] * left.gain + left.bias;
    target[2 * i + 1] = window.right[offset + i] * right.gain + right.bias;
  }
}

export function compareValues(a, b, calibration) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new RangeError('Non-finite comparison');
  const difference = Math.abs(a - b);
  const scale = Math.max(Math.abs(a), Math.abs(b));
  const tolerance = calibration.absoluteTolerance + scale * calibration.relativeTolerance;
  return {
    difference,
    relative: scale === 0 ? 0 : difference / scale,
    tolerance,
    matches: difference <= tolerance
  };
}
