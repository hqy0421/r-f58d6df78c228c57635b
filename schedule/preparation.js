import { engineAvailability } from '../catalog/capabilities.js';

function nativeAssets(kernel) {
  // Every native preparation fetches the Wasm artifact and the kernel's own
  // calibration table. Calibration URLs are kernel specific; a Wasm URL may
  // be shared by several kernels that export different entry points.
  const assets = [];
  if (kernel.native) assets.push(kernel.native);
  if (kernel.calibration) assets.push(kernel.calibration);
  return assets;
}

export function planPreparation({ catalog, caps, inspect, ids, budget }) {
  if (!Number.isSafeInteger(budget) || budget < 0) throw new RangeError('Invalid preparation budget');

  // Map every shared native artifact URL to the distinct kernels that use it
  // inside this proposal, so quota and reporting can pay the artifact once.
  const urlOwners = new Map();
  for (const id of new Set(ids)) {
    const kernel = catalog.get(id);
    if (!kernel.native) continue;
    const owners = urlOwners.get(kernel.native.url) ?? [];
    owners.push(id);
    urlOwners.set(kernel.native.url, owners);
  }
  const sharedUrls = [...urlOwners.keys()].filter(url => urlOwners.get(url).length > 1);
  const sharedByKernel = new Map();
  for (const url of sharedUrls) {
    for (const id of urlOwners.get(url)) {
      const list = sharedByKernel.get(id) ?? [];
      list.push(url);
      sharedByKernel.set(id, list);
    }
  }

  const decisions = [];
  let remaining = budget;
  const seen = new Set();
  const chargedUrls = new Set();
  for (const id of ids) {
    const kernel = catalog.get(id);
    const assets = nativeAssets(kernel);
    // The kernel's own manifest estimate always counts its full Wasm bytes
    // and its calibration, independently of artifact sharing.
    const estimatedBytes = assets.reduce((sum, file) => sum + file.bytes, 0);
    const wasmBytes = kernel.native?.bytes ?? 0;
    const calibrationBytes = kernel.calibration?.bytes ?? 0;
    const state = inspect(id).native;
    const kernelSharedUrls = sharedByKernel.get(id) ?? [];

    let action;
    let charge = 0;
    if (seen.has(id)) {
      action = 'duplicate';
    } else if (!engineAvailability(kernel, caps).native) {
      action = 'unavailable';
    } else if (state === 'ready') {
      action = 'resident';
    } else if (state === 'loading') {
      action = 'join';
    } else {
      // Charge only asset URLs this proposal has not paid for yet. A shared
      // Wasm artifact is charged by the first kernel that needs it; the
      // sharing kernel still pays for its own calibration.
      const newAssets = assets.filter(file => !chargedUrls.has(file.url));
      const needed = newAssets.reduce((sum, file) => sum + file.bytes, 0);
      if (needed > remaining) {
        action = 'over-budget';
      } else {
        action = 'prepare';
        charge = needed;
        for (const file of newAssets) chargedUrls.add(file.url);
      }
    }
    seen.add(id);
    remaining -= charge;
    decisions.push({
      id,
      action,
      state,
      estimatedBytes,
      wasmBytes,
      calibrationBytes,
      charge,
      remaining,
      shared: kernelSharedUrls.length > 0,
      sharedUrls: kernelSharedUrls
    });
  }
  return { budget, remaining, sharedUrls, decisions };
}

export async function applyPreparation(plan, prepare) {
  const outcomes = await Promise.all(plan.decisions.map(async decision => {
    if (!['prepare', 'join'].includes(decision.action)) {
      return { ...decision, outcome: 'skipped', run: null };
    }
    try {
      const row = await prepare(decision.id);
      return { ...decision, outcome: 'ready', run: row.trace.id };
    } catch (error) {
      return { ...decision, outcome: 'failed', run: null, error: error.message };
    }
  }));
  return {
    ...plan,
    outcomes,
    prepared: outcomes.filter(row => row.outcome === 'ready').length,
    failures: outcomes.filter(row => row.outcome === 'failed').length
  };
}
