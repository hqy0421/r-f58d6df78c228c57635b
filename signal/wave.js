export const MAX_POINTS = 524288;
export const SHAPES = Object.freeze(['harmonic', 'steps', 'impulse', 'chirp']);

export function integer(value, low, high, name) {
  if (typeof value === 'string' && !value.trim()) throw new RangeError(name + ' is empty');
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < low || number > high) {
    throw new RangeError(name + ' must be an integer from ' + low + ' to ' + high);
  }
  return number;
}

export function waveSpec(input = {}) {
  const shape = input.shape ?? 'harmonic';
  if (!SHAPES.includes(shape)) throw new RangeError('Unknown waveform');
  return Object.freeze({
    shape,
    points: integer(input.points ?? 8192, 1, MAX_POINTS, 'Points'),
    seed: integer(input.seed ?? 17, 0, 2147483647, 'Seed')
  });
}

function noiseSource(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296 - 0.5;
  };
}

function waveform(shape, i, length) {
  const phase = i / length;
  switch (shape) {
    case 'steps': {
      const level = Math.floor(phase * 16) % 5;
      return (level - 2) * 0.45;
    }
    case 'impulse': {
      const period = Math.max(3, Math.floor(length / 9));
      const lag = ((i % period) + period) % period;
      return lag < 3 ? 1 / (1 + lag) : 0;
    }
    case 'chirp':
      return Math.sin(2 * Math.PI * (2 * phase + 23 * phase * phase));
    default:
      return Math.sin(phase * Math.PI * 14) + 0.24 * Math.cos(phase * Math.PI * 38);
  }
}

export function synthesize(input) {
  const spec = waveSpec(input);
  const left = new Float64Array(spec.points);
  const right = new Float64Array(spec.points);
  const noise = noiseSource(spec.seed);
  for (let i = 0; i < spec.points; i++) {
    left[i] = waveform(spec.shape, i, spec.points) + noise() * 0.015;
    right[i] = 0.91 * waveform(spec.shape, i - 3, spec.points) + noise() * 0.03;
  }
  return Object.freeze({ spec, left, right });
}

export function windowOf(wave, start = 0, end = wave.spec.points) {
  const lo = integer(start, 0, wave.spec.points - 1, 'Start');
  const hi = integer(end, lo + 1, wave.spec.points, 'End');
  return Object.freeze({
    wave,
    start: lo,
    end: hi,
    length: hi - lo,
    left: wave.left.subarray(lo, hi),
    right: wave.right.subarray(lo, hi)
  });
}

export function waveIdentity(spec) {
  return [spec.shape, spec.points, spec.seed].join('/');
}

export class WaveLibrary {
  constructor(limit = 3) {
    this.limit = integer(limit, 1, 16, 'Wave cache capacity');
    this.items = new Map();
  }

  get(input) {
    const spec = waveSpec(input);
    const key = waveIdentity(spec);
    const hit = this.items.get(key);
    if (hit) {
      this.items.delete(key);
      this.items.set(key, hit);
      return hit;
    }
    const value = synthesize(spec);
    this.items.set(key, value);
    if (this.items.size > this.limit) {
      this.items.delete(this.items.keys().next().value);
    }
    return value;
  }
}
