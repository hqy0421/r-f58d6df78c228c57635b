const groups = {
  'wasm-resource': 'download',
  'wasm-reuse': 'reuse',
  'calibration-resource': 'download',
  'calibration-reuse': 'reuse',
  'dynamic-import': 'download',
  'import-reuse': 'reuse',
  'compiler-queue': 'wait',
  'await-binding': 'wait',
  'compile': 'compile',
  'compile-reuse': 'reuse',
  'instantiate': 'bind',
  'compute': 'compute'
};

export const categories = [
  'download', 'reuse', 'wait', 'compile', 'bind', 'compute', 'other'
];

export function partitionCoverage(trace) {
  const boundaries = new Set([trace.start, trace.end]);
  for (const phase of trace.phases) {
    boundaries.add(Math.max(trace.start, phase.start));
    boundaries.add(Math.min(trace.end, phase.end));
  }
  for (const event of trace.events) boundaries.add(event.at);
  const times = Array.from(boundaries).sort((a, b) => a - b);
  const segments = [];
  for (let index = 1; index < times.length; index++) {
    const start = times[index - 1];
    const end = times[index];
    if (start >= end || start < trace.start || end > trace.end) continue;
    const overlapping = trace.phases.filter(phase => phase.start < end && phase.end > start);
    const labels = Array.from(new Set(overlapping.map(phase => groups[phase.stage] ?? 'other')));
    segments.push({
      start: start - trace.start,
      end: end - trace.start,
      ms: end - start,
      groups: labels.length ? labels : ['other'],
      phases: overlapping.map(phase => phase.stage),
      errors: overlapping.filter(phase => phase.status === 'error').length
    });
  }
  return segments;
}

export function coverageReport(trace) {
  let parallel = 0;
  let uncovered = 0;
  const rows = new Map(categories.map(group => [group, { group, alone: 0, shared: 0, slices: 0 }]));
  const segments = partitionCoverage(trace);
  for (const segment of segments) {
    if (segment.groups.length > 1) parallel += segment.ms;
    if (!segment.phases.length) {
      uncovered += segment.ms;
      continue;
    }
    for (const name of segment.groups) {
      const row = rows.get(name);
      if (segment.groups.length > 1) row.shared += segment.ms;
      else row.alone += segment.ms;
      row.slices++;
    }
  }
  return {
    segments,
    categories: Array.from(rows.values()).filter(row => row.slices),
    total: trace.ms,
    parallel,
    uncovered,
    errors: segments.filter(row => row.errors > 0).reduce((sum, row) => sum + row.ms, 0)
  };
}

export function scaleTime(total, requestedStart, requestedEnd) {
  const length = Math.max(total, 0.001);
  const minimumRange = Math.min(length, 0.001);
  let start = Math.min(length - minimumRange, Math.max(0, requestedStart ?? 0));
  let end = Math.min(length, Math.max(start + minimumRange, requestedEnd ?? length));
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    start = 0;
    end = length;
  }
  return { start, end, length: end - start };
}

export function intersectSegment(segment, range) {
  const start = Math.max(segment.start, range.start);
  const end = Math.min(segment.end, range.end);
  if (end <= start) return null;
  return {
    left: (start - range.start) / range.length,
    width: (end - start) / range.length,
    segment
  };
}
