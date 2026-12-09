import { MODES } from '../schedule/router.js';
import { integer } from '../signal/wave.js';

const schedules = ['alternating', 'blocked'];
const temperatures = ['retain', 'release'];

export function experimentSpec(options) {
  const runs = integer(options.runs ?? 3, 1, 12, 'Repetitions');
  const order = options.order ?? 'alternating';
  const temperature = options.temperature ?? 'retain';
  const first = options.first ?? 'native';
  const second = options.second ?? 'compat';
  if (!schedules.includes(order) || !temperatures.includes(temperature)) {
    throw new RangeError('Unknown experiment schedule');
  }
  if (!MODES.includes(first) || !MODES.includes(second) || first === second) {
    throw new RangeError('Choose two distinct routing preferences');
  }
  return { runs, order, temperature, first, second };
}

export function experimentPlan(options) {
  const spec = experimentSpec(options);
  const result = [];
  if (spec.order === 'blocked') {
    for (const mode of [spec.first, spec.second]) {
      for (let repeat = 1; repeat <= spec.runs; repeat++) result.push({ mode, repeat });
    }
  } else {
    for (let repeat = 1; repeat <= spec.runs; repeat++) {
      const order = repeat % 2 ? [spec.first, spec.second] : [spec.second, spec.first];
      for (const mode of order) result.push({ mode, repeat });
    }
  }
  return result;
}

function partition(rows) {
  const groups = new Map();
  for (const line of rows) {
    const key = line.mode + '/' + (line.run?.route ?? 'failed') + '/' + (line.run?.wasReady ? 'hot' : 'cold');
    const current = groups.get(key) ?? { key, runs: 0, failed: 0, durations: [], firstBlocks: [] };
    current.runs++;
    if (line.run) {
      current.durations.push(line.run.trace.ms);
      current.firstBlocks.push(line.run.firstAt - line.run.trace.start);
    } else {
      current.failed++;
    }
    groups.set(key, current);
  }
  return Array.from(groups.values());
}

export async function runExperiment(workbench, input, options, onProgress = () => {}) {
  const spec = experimentSpec(options);
  const plan = experimentPlan(spec);
  workbench.catalog.get(input.kernel);
  workbench.window(input);
  const rows = [];
  for (const job of plan) {
    let line;
    try {
      if (spec.temperature === 'release') workbench.release(input.kernel);
      const run = await workbench.execute({ ...input, mode: job.mode });
      line = { ...job, run };
    } catch (error) {
      line = { ...job, error: error.message };
    }
    rows.push(line);
    onProgress(line, rows.length, plan.length);
  }
  return { spec, rows, groups: partition(rows) };
}
