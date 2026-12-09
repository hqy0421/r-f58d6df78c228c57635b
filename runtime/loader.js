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
    // Compiled modules are shared by artifact URL. Two kernels referencing
    // one Wasm with two exports download the bytes once (AssetLibrary) and
    // compile the artifact once through the compiler lane; each kernel still
    // instantiates and binds its own entry point and calibration.
    this.modules = new Map();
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

  sharedModule(kernel, trace, bytes) {
    const url = kernel.native.url;
    const shared = this.modules.get(url);
    if (shared) {
      return trace.measure('compile-reuse', () => shared, url);
    }
    const job = this.lane.submit(kernel.id, () =>
      trace.measure('compile', () => this.wasm.compile(bytes), url), trace);
    this.modules.set(url, job);
    job.catch(() => {
      if (this.modules.get(url) === job) this.modules.delete(url);
    });
    return job;
  }

  loadModule(kernel, trace) {
    // Each kernel records its own Wasm download span (the asset library
    // dedups the request by URL); compilation is then shared per artifact.
    return this.assets.binary(kernel, trace).then(bytes => this.sharedModule(kernel, trace, bytes));
  }

  async native(kernel, trace) {
    const calibration = this.assets.calibration(kernel, trace);
    const module = this.loadModule(kernel, trace);
    // Wait for both resource paths to settle so a failing Wasm download still
    // closes the concurrent calibration phase before the trace is sealed.
    const [compiled, table] = await joinResources(module, calibration);
    const instance = await trace.measure('instantiate', () => this.wasm.instantiate(compiled, {}), kernel.entry);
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
