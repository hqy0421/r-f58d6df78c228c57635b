export function inspectBrowser(host = globalThis) {
  const wasm = host.WebAssembly;
  const memory = typeof wasm?.Memory === 'function';
  const compile = typeof wasm?.compile === 'function';
  const instantiate = typeof wasm?.instantiate === 'function';
  let validation = false;
  if (typeof wasm?.validate === 'function') {
    try {
      validation = wasm.validate(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
    } catch {
      validation = false;
    }
  }
  const perf = host.performance;
  return Object.freeze({
    memory,
    compile,
    instantiate,
    validation,
    native: memory && compile && instantiate && validation,
    streaming: typeof wasm?.compileStreaming === 'function',
    resourceTiming: typeof perf?.getEntriesByType === 'function',
    marks: typeof perf?.mark === 'function',
    clockOrigin: perf?.timeOrigin ?? null,
    hardwareThreads: host.navigator?.hardwareConcurrency ?? null,
    agent: host.navigator?.userAgent ?? 'unreported'
  });
}

export function engineAvailability(kernel, caps) {
  const problems = [];
  if (!kernel.native) problems.push('no-wasm-artifact');
  if (!caps.memory) problems.push('no-linear-memory');
  if (!caps.compile) problems.push('no-compiler');
  if (!caps.instantiate) problems.push('no-instantiator');
  if (!caps.validation) problems.push('wasm-unavailable');
  return {
    native: Boolean(kernel.native && caps.native),
    compat: Boolean(kernel.compat),
    problems
  };
}

export function describeBrowser(caps) {
  const items = [
    ['WebAssembly', caps.native ? 'available' : 'unavailable'],
    ['Streaming compiler', caps.streaming ? 'available' : 'unavailable'],
    ['Resource timing', caps.resourceTiming ? 'available' : 'unavailable'],
    ['Performance marks', caps.marks ? 'available' : 'unavailable']
  ];
  if (caps.hardwareThreads !== null) {
    items.push(['Logical processors', String(caps.hardwareThreads)]);
  }
  if (Number.isFinite(caps.clockOrigin)) {
    items.push(['Page clock origin', new Date(caps.clockOrigin).toISOString()]);
  }
  return items;
}
