import { quantile } from './history.js';
import { runBreakdown } from './analysis.js';

function measurements(rows) {
  const result = {
    first: [],
    total: [],
    compute: [],
    transfer: []
  };
  for (const row of rows) {
    if (!row.run) continue;
    const breakdown = runBreakdown(row.run);
    result.first.push(breakdown.firstBlockMs);
    result.total.push(row.run.trace.ms);
    result.compute.push(breakdown.computeMs);
    result.transfer.push(breakdown.resourceResults.transfers);
  }
  return result;
}

function stats(values) {
  const clean = values.filter(Number.isFinite);
  return {
    count: clean.length,
    min: clean.length ? Math.min(...clean) : null,
    p50: quantile(clean, 0.5),
    p90: quantile(clean, 0.9),
    max: clean.length ? Math.max(...clean) : null
  };
}

export function summarizeGroup(rows) {
  const measure = measurements(rows);
  return {
    first: stats(measure.first),
    total: stats(measure.total),
    compute: stats(measure.compute),
    transfer: stats(measure.transfer)
  };
}

function pair(entry, route) {
  const first = entry.find(row => row.mode === route);
  return first?.run ?? null;
}

function sameConditions(a, b) {
  if (a.kernel !== b.kernel || a.lot !== b.lot) return false;
  if (a.start !== b.start || a.end !== b.end) return false;
  return a.wave.shape === b.wave.shape && a.wave.seed === b.wave.seed && a.wave.points === b.wave.points;
}

export function pairedSamples(rows, first, second) {
  const byRepeat = new Map();
  for (const row of rows) {
    const repeated = byRepeat.get(row.repeat) ?? [];
    repeated.push(row);
    byRepeat.set(row.repeat, repeated);
  }
  const result = [];
  for (const [repeat, collection] of byRepeat) {
    const a = pair(collection, first);
    const b = pair(collection, second);
    if (!a || !b) {
      result.push({ repeat, reason: 'incomplete', first: a, second: b, delta: null });
      continue;
    }
    if (!sameConditions(a, b)) {
      result.push({ repeat, reason: 'different input', first: a, second: b, delta: null });
      continue;
    }
    if (a.wasReady !== b.wasReady) {
      result.push({ repeat, reason: 'different initial binding', first: a, second: b, delta: null });
      continue;
    }
    result.push({
      repeat, reason: null, first: a, second: b,
      delta: {
        total: a.trace.ms - b.trace.ms,
        first: (a.firstAt - a.trace.start) - (b.firstAt - b.trace.start),
        compute: runBreakdown(a).computeMs - runBreakdown(b).computeMs
      }
    });
  }
  return result;
}

export function pairedSummary(pairs) {
  const accepted = pairs.filter(row => row.delta !== null);
  const excluded = new Map();
  for (const pair of pairs) {
    if (pair.delta) continue;
    excluded.set(pair.reason, (excluded.get(pair.reason) ?? 0) + 1);
  }
  return {
    accepted: accepted.length,
    total: pairs.length,
    excluded: Array.from(excluded, ([reason, count]) => ({ reason, count })),
    first: stats(accepted.map(row => row.delta.first)),
    totalDuration: stats(accepted.map(row => row.delta.total)),
    compute: stats(accepted.map(row => row.delta.compute))
  };
}
