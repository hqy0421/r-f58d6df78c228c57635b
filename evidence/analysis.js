import { coveredDuration, phaseTotals } from './timeline.js';
import { summarizeResources } from './resources.js';

const stageCaptions = {
  'wasm-resource': 'Download Wasm',
  'wasm-reuse': 'Reuse shared Wasm artifact',
  'calibration-resource': 'Read calibration',
  'calibration-reuse': 'Reuse calibration',
  'dynamic-import': 'Load compatible module',
  'import-reuse': 'Reuse compatible module',
  'compiler-queue': 'Await compiler slot',
  'compile': 'Compile WebAssembly',
  'compile-reuse': 'Reuse compiled Wasm',
  'instantiate': 'Instantiate WebAssembly',
  'await-binding': 'Join binding in progress',
  'compute': 'Compute window'
};

export function stageName(stage) {
  return stageCaptions[stage] ?? stage;
}

export function runBreakdown(run) {
  const { trace } = run;
  const first = trace.events.find(event => event.name === 'first-block');
  const ready = trace.events.find(event => ['resources-ready', 'binding-reused'].includes(event.name));
  const resourceResults = summarizeResources(run.resources);
  const elapsed = trace.ms;
  const covered = coveredDuration(trace.phases);
  return {
    trace,
    stages: phaseTotals(trace).map(row => ({ ...row, caption: stageName(row.stage) })),
    trackedMs: covered,
    otherMs: Math.max(0, elapsed - covered),
    firstBlockMs: first ? first.at - trace.start : null,
    readyMs: ready ? ready.at - trace.start : null,
    computeMs: trace.phases.find(phase => phase.stage === 'compute')?.ms ?? null,
    resourceResults
  };
}

function partition(trace) {
  const groups = {
    resources: [],
    compile: [],
    binding: [],
    operation: []
  };
  for (const span of trace.phases) {
    if (['wasm-resource', 'wasm-reuse', 'calibration-resource', 'calibration-reuse', 'dynamic-import', 'import-reuse'].includes(span.stage)) {
      groups.resources.push(span);
    } else if (['compiler-queue', 'compile', 'compile-reuse'].includes(span.stage)) {
      groups.compile.push(span);
    } else if (['instantiate', 'await-binding'].includes(span.stage)) {
      groups.binding.push(span);
    } else if (span.stage === 'compute') {
      groups.operation.push(span);
    }
  }
  return Object.fromEntries(Object.entries(groups).map(([key, phases]) => [key, coveredDuration(phases)]));
}

export function comparisonBreakdown(comparison) {
  const native = runBreakdown(comparison.native);
  const compat = runBreakdown(comparison.compat);
  const nativeGroups = partition(native.trace);
  const compatGroups = partition(compat.trace);
  const durations = Object.entries(nativeGroups).map(([key, value]) => ({
    key,
    native: value,
    compat: compatGroups[key],
    delta: value - compatGroups[key]
  }));
  const comparableReadiness = comparison.native.wasReady === comparison.compat.wasReady;
  const nativeFirst = native.firstBlockMs;
  const compatFirst = compat.firstBlockMs;
  return {
    durations,
    comparableReadiness,
    native,
    compat,
    totalDelta: native.trace.ms - compat.trace.ms,
    firstDelta: nativeFirst === null || compatFirst === null ? null : nativeFirst - compatFirst,
    transferDelta: native.resourceResults.transfers - compat.resourceResults.transfers
  };
}

export function orderedTraceItems(run) {
  const start = run.trace.start;
  const intervals = run.trace.phases.map(phase => ({
    type: 'phase',
    name: stageName(phase.stage),
    detail: phase.detail,
    start: phase.start - start,
    duration: phase.ms,
    status: phase.status,
    error: phase.error
  }));
  const events = run.trace.events.map(event => ({
    type: 'event',
    name: event.name,
    detail: event.detail,
    start: event.at - start,
    duration: null,
    status: null,
    error: null
  }));
  return [...intervals, ...events].sort((a, b) => a.start - b.start);
}
