import { bindCompat, bindNative } from './binding.js';
import { Residency } from './residency.js';

async function joinResources(first, second) {
  const [a, b] = await Promise.allSettled([first, second]);
  if (a.status === 'rejected') throw a.reason;
  if (b.status === 'rejected') throw b.reason;
  return [a.value, b.value];
}

export class EngineLoader {
  constructor(assets, lane, wasm = globalThis.WebAssembly) {
    this.assets = assets;
    this.lane = lane;
    this.wasm = wasm;
    this.residency = new Residency();
  }

  acquire(kernel, route, trace) {
    return this.residency.acquire(kernel.id, route, async () => {
      const binding = route === 'native'
        ? await this.native(kernel, trace)
        : await this.compat(kernel, trace);
      trace.mark('resources-ready', route);
      return binding;
    }, trace);
  }

  async native(kernel, trace) {
    const calibration = this.assets.calibration(kernel, trace);
    const code = this.assets.binary(kernel, trace).then(bytes =>
      this.lane.submit(kernel.id, () =>
        trace.measure('compile', () => this.wasm.compile(bytes), kernel.native.url),
      trace)
    );
    const [module, table] = await joinResources(code, calibration);
    const instance = await trace.measure('instantiate', () => this.wasm.instantiate(module, {}), kernel.entry);
    return bindNative(kernel, instance, table);
  }

  async compat(kernel, trace) {
    const [fold, table] = await joinResources(
      this.assets.compatible(kernel, trace),
      this.assets.calibration(kernel, trace)
    );
    return bindCompat(kernel, fold, table);
  }
}
