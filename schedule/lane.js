export class CompileLane {
  constructor(limit = 1) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 8) {
      throw new RangeError('Compiler slots must be between one and eight');
    }
    this.limit = limit;
    this.active = new Map();
    this.queue = [];
    this.sequence = 0;
    this.highWater = 0;
    this.completed = 0;
    this.failed = 0;
  }

  submit(kernel, work, trace) {
    const id = ++this.sequence;
    const stopWait = trace.begin('compiler-queue', kernel);
    return new Promise((resolve, reject) => {
      this.queue.push({ id, kernel, work, resolve, reject, stopWait });
      this.drain();
    });
  }

  drain() {
    while (this.active.size < this.limit && this.queue.length) {
      const job = this.queue.shift();
      this.active.set(job.id, job.kernel);
      this.highWater = Math.max(this.highWater, this.active.size);
      job.stopWait();
      this.run(job);
    }
  }

  async run(job) {
    try {
      const value = await job.work();
      this.completed++;
      job.resolve(value);
    } catch (error) {
      this.failed++;
      job.reject(error);
    } finally {
      this.active.delete(job.id);
      this.drain();
    }
  }

  snapshot() {
    return {
      limit: this.limit,
      active: [...this.active.values()],
      queued: this.queue.map(job => job.kernel),
      completed: this.completed,
      failed: this.failed,
      highWater: this.highWater
    };
  }
}
