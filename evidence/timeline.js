function copySpan(span) {
  return {
    stage: span.stage,
    detail: span.detail,
    start: span.start,
    end: span.end,
    ms: span.end - span.start,
    status: span.status,
    error: span.error
  };
}

export class Trace {
  constructor(id, operation, subject, clock = performance) {
    this.id = id;
    this.operation = operation;
    this.subject = subject;
    this.clock = clock;
    this.start = clock.now();
    this.end = null;
    this.phases = [];
    this.events = [];
    this.outcome = null;
    this.error = null;
  }

  mark(name, detail = '') {
    this.assertOpen();
    const at = this.clock.now();
    this.events.push({ name, detail, at });
    const key = this.id + '/' + name;
    if (this.clock.mark) {
      this.clock.mark(key, { startTime: at });
      this.clock.clearMarks?.(key);
    }
    return at;
  }

  assertOpen() {
    if (this.end !== null) throw new Error('Trace is already closed');
  }

  begin(stage, detail = '') {
    this.assertOpen();
    const span = {
      stage,
      detail,
      start: this.clock.now(),
      end: null,
      status: 'pending',
      error: ''
    };
    this.phases.push(span);
    return error => {
      if (span.end !== null) throw new Error('Phase ended twice');
      span.end = this.clock.now();
      span.status = error ? 'error' : 'ok';
      span.error = error ? String(error.message ?? error) : '';
    };
  }

  async measure(stage, action, detail) {
    const stop = this.begin(stage, detail);
    try {
      const result = await action();
      stop();
      return result;
    } catch (error) {
      stop(error);
      throw error;
    }
  }

  measureSync(stage, action, detail) {
    const stop = this.begin(stage, detail);
    try {
      const result = action();
      stop();
      return result;
    } catch (error) {
      stop(error);
      throw error;
    }
  }

  finish(outcome, error = null) {
    this.assertOpen();
    if (this.phases.some(phase => phase.end === null)) {
      throw new Error('Cannot seal a trace with an open phase');
    }
    this.outcome = outcome;
    this.error = error ? String(error.message ?? error) : null;
    this.end = this.clock.now();
    return this.snapshot();
  }

  snapshot() {
    const phases = this.phases.filter(span => span.end !== null).map(copySpan);
    return {
      id: this.id,
      operation: this.operation,
      subject: this.subject,
      start: this.start,
      end: this.end,
      ms: (this.end ?? this.clock.now()) - this.start,
      outcome: this.outcome,
      error: this.error,
      phases,
      events: this.events.map(event => ({ ...event }))
    };
  }
}

export function phaseTotals(trace) {
  const stages = new Map();
  for (const span of trace.phases) {
    const item = stages.get(span.stage) ?? { stage: span.stage, count: 0, ms: 0, errors: 0 };
    item.count++;
    item.ms += span.ms;
    if (span.status === 'error') item.errors++;
    stages.set(span.stage, item);
  }
  return Array.from(stages.values());
}

export function coveredDuration(phases) {
  const sorted = phases.slice().sort((a, b) => a.start - b.start);
  let until = -Infinity;
  let total = 0;
  for (const phase of sorted) {
    const start = Math.max(phase.start, until);
    if (phase.end > start) total += phase.end - start;
    until = Math.max(until, phase.end);
  }
  return total;
}
