export function quantile(values, fraction) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const lo = Math.floor(position);
  const hi = Math.ceil(position);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (position - lo);
}

export class RunHistory {
  constructor(capacity = 120) {
    if (!Number.isInteger(capacity) || capacity < 2) throw new RangeError('Invalid history capacity');
    this.capacity = capacity;
    this.rows = [];
    this.serial = 0;
  }

  nextId() {
    this.serial++;
    return 'run-' + String(this.serial).padStart(4, '0');
  }

  append(row) {
    if (this.rows.some(item => item.trace.id === row.trace.id)) {
      throw new Error('Run id already exists');
    }
    this.rows.push(row);
    while (this.rows.length > this.capacity) this.rows.shift();
    return row;
  }

  get(id) {
    return this.rows.find(item => item.trace.id === id) ?? null;
  }

  list(filter = {}) {
    return this.rows.filter(row => {
      if (filter.kernel && row.kernel !== filter.kernel) return false;
      if (filter.route && row.route !== filter.route) return false;
      if (filter.operation && row.trace.operation !== filter.operation) return false;
      if (filter.outcome && row.trace.outcome !== filter.outcome) return false;
      return true;
    });
  }

  samples(kernel, route) {
    return this.list({ kernel, route, operation: 'execute', outcome: 'ok' })
      .filter(row => row.points > 0 && Number.isFinite(row.value));
  }

  estimate(kernel, route, ready, points) {
    const rows = this.samples(kernel, route).filter(row => row.wasReady === ready);
    if (!rows.length) return null;
    const predictions = [];
    for (const row of rows.slice(-12)) {
      const execution = row.trace.phases.find(phase => phase.stage === 'compute');
      if (!execution) continue;
      const fixed = Math.max(0, row.trace.ms - execution.ms);
      predictions.push(fixed + points * execution.ms / row.points);
    }
    return quantile(predictions, 0.5);
  }

  distribution(filter) {
    const rows = this.list(filter);
    const successes = rows.filter(row => row.trace.outcome === 'ok');
    const durations = successes.map(row => row.trace.ms);
    const starts = successes.map(row => {
      const event = row.trace.events.find(item => item.name === 'first-block');
      return event ? event.at - row.trace.start : null;
    }).filter(value => value !== null);
    return {
      total: rows.length,
      completed: successes.length,
      failures: rows.length - successes.length,
      p50: quantile(durations, 0.5),
      p90: quantile(durations, 0.9),
      firstBlockMedian: quantile(starts, 0.5),
      min: durations.length ? Math.min(...durations) : null,
      max: durations.length ? Math.max(...durations) : null
    };
  }

  export(release, caps) {
    return {
      schema: 1,
      release,
      browser: caps,
      exportedAt: new Date().toISOString(),
      runs: structuredClone(this.rows)
    };
  }
}
