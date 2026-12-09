import { fillPairs } from '../signal/calibration.js';

export function bindNative(kernel, instance, calibration) {
  const exports = instance.exports;
  const fold = exports[kernel.entry];
  const memory = exports.memory;
  if (typeof fold !== 'function' || !memory?.buffer) {
    throw new TypeError('Cannot bind native ABI for ' + kernel.id);
  }
  if (memory.buffer.byteLength < kernel.tile * 16) {
    throw new RangeError('Native memory cannot hold the catalog tile');
  }
  return {
    kernel: kernel.id,
    route: 'native',
    calibration,
    tile: kernel.tile,
    scratch: () => new Float64Array(memory.buffer, 0, kernel.tile * 2),
    fold: (_pairs, count, carry) => fold(count, carry)
  };
}

export function bindCompat(kernel, fold, calibration) {
  const scratch = new Float64Array(kernel.tile * 2);
  return {
    kernel: kernel.id,
    route: 'compat',
    calibration,
    tile: kernel.tile,
    scratch: () => scratch,
    fold
  };
}

export function computeWindow(binding, window, trace) {
  const scratch = binding.scratch();
  let carry = 0;
  let blocks = 0;
  let firstValue = null;
  let firstAt = null;
  let lastCount = 0;
  let inputMs = 0;
  let foldMs = 0;
  for (let offset = 0; offset < window.length; offset += binding.tile) {
    const count = Math.min(binding.tile, window.length - offset);
    const before = trace.clock.now();
    fillPairs(scratch, window, offset, count, binding.calibration);
    const filled = trace.clock.now();
    carry = binding.fold(scratch, count, carry);
    const folded = trace.clock.now();
    if (!Number.isFinite(carry)) throw new RangeError('Non-finite kernel result');
    if (blocks === 0) {
      firstValue = carry;
      firstAt = trace.mark('first-block', binding.route);
    }
    inputMs += filled - before;
    foldMs += folded - filled;
    blocks++;
    lastCount = count;
  }
  return {
    value: carry,
    blocks,
    lastCount,
    firstValue,
    firstAt,
    inputMs,
    foldMs,
    length: window.length
  };
}
