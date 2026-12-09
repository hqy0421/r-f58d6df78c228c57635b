import { engineAvailability } from '../catalog/capabilities.js';

export const MODES = ['auto', 'immediate', 'native', 'compat'];

export class RouteUnavailable extends Error {
  constructor(kernel, mode, reason) {
    super(kernel + ' (' + mode + '): ' + reason);
    this.name = 'RouteUnavailable';
    this.reason = reason;
  }
}

function choice(route, reason, availability, candidates = null) {
  return { route, reason, availability, candidates };
}

export function chooseRoute({ kernel, mode, points, caps, state, history }) {
  if (!MODES.includes(mode)) throw new RangeError('Unknown routing mode');
  const available = engineAvailability(kernel, caps);
  if (mode === 'native' || mode === 'compat') {
    if (!available[mode]) throw new RouteUnavailable(kernel.id, mode, 'artifact or capability unavailable');
    return choice(mode, 'explicit-engine', available);
  }
  if (!available.native) {
    if (available.compat) return choice('compat', 'native-unavailable', available);
    throw new RouteUnavailable(kernel.id, mode, 'no executable engine');
  }
  if (mode === 'immediate') {
    if (state.native === 'ready') return choice('native', 'resident-instance', available);
    if (available.compat) return choice('compat', 'avoid-compiler-wait', available);
    throw new RouteUnavailable(kernel.id, mode, 'native engine is cold and no compatible path exists');
  }
  if (!available.compat) return choice('native', 'only-native-artifact', available);
  const nativeMs = history.estimate(kernel.id, 'native', state.native === 'ready', points);
  const compatMs = history.estimate(kernel.id, 'compat', state.compat === 'ready', points);
  if (nativeMs !== null && compatMs !== null) {
    const route = nativeMs <= compatMs ? 'native' : 'compat';
    return choice(route, 'measured-cost', available, { nativeMs, compatMs });
  }
  if (state.native === 'ready') return choice('native', 'resident-instance', available);
  if (points < kernel.crossover) return choice('compat', 'short-window', available);
  return choice('native', 'large-window', available);
}

export function canRecover(mode, route, availability) {
  return route === 'native' && mode === 'auto' && availability.compat;
}
