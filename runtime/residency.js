function emptyRecord(id, route) {
  return {
    id,
    route,
    state: 'cold',
    attempts: 0,
    hits: 0,
    joins: 0,
    calls: 0,
    failure: null,
    promise: null,
    binding: null
  };
}

export class Residency {
  constructor() {
    this.records = new Map();
  }

  record(id, route) {
    const key = id + ':' + route;
    if (!this.records.has(key)) this.records.set(key, emptyRecord(id, route));
    return this.records.get(key);
  }

  inspect(id) {
    const native = this.record(id, 'native');
    const compat = this.record(id, 'compat');
    return {
      native: native.state,
      compat: compat.state,
      nativeCalls: native.calls,
      compatCalls: compat.calls,
      nativeAttempts: native.attempts,
      compatAttempts: compat.attempts,
      nativeFailure: native.failure,
      compatFailure: compat.failure,
      joins: native.joins + compat.joins,
      hits: native.hits + compat.hits
    };
  }

  acquire(id, route, build, trace) {
    const item = this.record(id, route);
    if (item.state === 'ready') {
      item.hits++;
      trace.mark('binding-reused', route);
      return Promise.resolve(item.binding);
    }
    if (item.state === 'loading') {
      item.joins++;
      return trace.measure('await-binding', () => item.promise, route);
    }
    item.attempts++;
    item.state = 'loading';
    item.failure = null;
    item.promise = Promise.resolve().then(build).then(binding => {
      item.binding = binding;
      item.state = 'ready';
      item.promise = null;
      return binding;
    }, error => {
      item.state = 'failed';
      item.failure = error.message;
      item.promise = null;
      throw error;
    });
    return item.promise;
  }

  used(id, route) {
    const record = this.record(id, route);
    if (!record.binding) throw new Error('Cannot use an unbound engine');
    record.calls++;
  }

  release(id) {
    const engines = ['native', 'compat'].map(route => this.record(id, route));
    if (engines.some(item => item.state === 'loading')) {
      throw new Error('Wait for preparation before releasing ' + id);
    }
    const released = [];
    for (const item of engines) {
      if (item.binding) released.push(item.route);
      item.state = 'cold';
      item.binding = null;
      item.failure = null;
      item.calls = 0;
    }
    return released;
  }
}
