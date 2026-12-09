import { engineAvailability } from '../catalog/capabilities.js';

export function planPreparation({ catalog, caps, inspect, ids, budget }) {
  if (!Number.isSafeInteger(budget) || budget < 0) throw new RangeError('Invalid preparation budget');
  const decisions = [];
  let remaining = budget;
  const seen = new Set();
  for (const id of ids) {
    const kernel = catalog.get(id);
    const assets = catalog.assets(id, 'native');
    const cost = assets.reduce((sum, file) => sum + file.bytes, 0);
    const state = inspect(id).native;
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
    } else if (cost > remaining) {
      action = 'over-budget';
    } else {
      action = 'prepare';
      charge = cost;
    }
    seen.add(id);
    remaining -= charge;
    decisions.push({
      id,
      action,
      state,
      estimatedBytes: cost,
      charge,
      remaining
    });
  }
  return { budget, remaining, decisions };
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
