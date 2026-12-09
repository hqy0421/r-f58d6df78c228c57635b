import { comparisonBreakdown, orderedTraceItems, runBreakdown } from '../evidence/analysis.js';
import { quantile } from '../evidence/history.js';
import { byteCount, dataTable, facts, millis, node, number, quantity } from './dom.js';

function runButton(run, select) {
  const button = node('button', run.trace.id, 'quiet-button');
  button.type = 'button';
  button.addEventListener('click', () => select(run.trace.id));
  return button;
}

function scrollTable(table) {
  return node('div', table, 'table-wrap');
}

export function computeResult(run, select) {
  const breakdown = runBreakdown(run);
  return node('div', [
    node('p', [node('strong', quantity(run.value)), node('span', run.unit)], 'result-value'),
    facts([
      ['Effective engine', run.route],
      ['Routing reason', run.decision],
      ['Points computed', number(run.points)],
      ['Blocks', number(run.blocks)],
      ['Final block points', number(run.lastCount)],
      ['Calibration lot', run.lot],
      ['Time to first computed block', millis(breakdown.firstBlockMs)],
      ['Whole operation', millis(run.trace.ms)],
      ['History record', runButton(run, select)]
    ]),
    ...(run.recovery ? [node('p', 'Recovered using the compatible engine after ' + run.recovery.error, 'notice')] : [])
  ]);
}

export function compareResult(comparison, select) {
  const breakdown = comparisonBreakdown(comparison);
  const readiness = breakdown.comparableReadiness
    ? 'Matching initial binding states'
    : 'Different initial binding states';
  const delta = breakdown.firstDelta;
  return node('div', [
    node('p', comparison.verdict.matches ? 'Results agree within tolerance' : 'Results disagree', 'result-caption'),
    facts([
      ['Absolute error', quantity(comparison.verdict.difference)],
      ['Allowed error', quantity(comparison.verdict.tolerance)],
      ['Binding conditions', readiness],
      ['Native minus compatible, first block', millis(delta)],
      ['Native minus compatible, transfer', byteCount(breakdown.transferDelta)]
    ]),
    scrollTable(dataTable('Engine results', ['Engine', 'Value', 'First block', 'Elapsed', 'Record'], [
      [comparison.native, breakdown.native],
      [comparison.compat, breakdown.compat]
    ].map(([record, metrics]) => [
      record.route, quantity(record.value), millis(metrics.firstBlockMs),
      millis(record.trace.ms), runButton(record, select)
    ]))),
    scrollTable(dataTable('Time by work group', ['Group', 'Native', 'Compatible', 'Difference'], breakdown.durations.map(span => [
      span.key, millis(span.native), millis(span.compat), millis(span.delta)
    ])))
  ]);
}

export function prepResult(plan, lookup, select) {
  const decisions = plan.outcomes ?? plan.decisions;
  const rows = decisions.map(decision => {
    const run = decision.run ? lookup(decision.run) : null;
    const outcome = run ? runButton(run, select) : decision.outcome ?? '—';
    let decisionCell = decision.action;
    if (decision.shared) {
      const tag = node('span', 'shared Wasm', 'shared-tag');
      tag.title = (decision.sharedUrls ?? []).join(', ');
      decisionCell = node('span', [decision.action, tag]);
    }
    return [
      decision.id,
      decision.state,
      decisionCell,
      byteCount(decision.estimatedBytes),
      byteCount(decision.charge),
      byteCount(decision.remaining),
      outcome,
      decision.error ?? '—'
    ];
  });
  return node('div', [
    facts([
      ['Budget', byteCount(plan.budget)],
      ['Remaining', byteCount(plan.remaining)],
      ...(plan.sharedUrls?.length ? [['Shared Wasm artifacts', number(plan.sharedUrls.length) + ' (charged once)']] : []),
      ...(plan.outcomes ? [['Bindings ready', number(plan.prepared)], ['Failed', number(plan.failures)]] : [])
    ]),
    scrollTable(dataTable('Preparation decisions', ['Kernel', 'Start state', 'Decision', 'Estimate', 'Charge', 'Remaining', 'Result', 'Reason'], rows))
  ]);
}

export function worksheetResult(worksheet, select) {
  const { summary } = worksheet;
  return node('div', [
    facts([
      ['Completed', summary.completed + ' of ' + summary.attempted],
      ['Total time across completed windows', millis(summary.totalMs)]
    ]),
    scrollTable(dataTable('Worksheet windows', ['Label', 'Window', 'Engine', 'Value', 'Record'], worksheet.rows.map(row => [
      row.label,
      '[' + number(row.start) + ', ' + number(row.end) + ')',
      row.run?.route ?? row.mode,
      row.run ? quantity(row.run.value) + ' ' + row.run.unit : row.error,
      row.run ? runButton(row.run, select) : '—'
    ]))),
    scrollTable(dataTable('Result ranges by engine', ['Kernel', 'Engine', 'Points', 'Minimum', 'Maximum', 'p50', 'p90'], summary.groups.map(group => [
      group.kernel, group.route, number(group.points),
      quantity(group.min) + ' ' + group.unit, quantity(group.max) + ' ' + group.unit,
      millis(group.p50), millis(group.p90)
    ])))
  ]);
}

export function experimentResult(experiment, select) {
  return node('div', [
    scrollTable(dataTable('Experiment groups (requested / actual / binding)', ['Group', 'Runs', 'Failed', 'Elapsed p50', 'Elapsed p90', 'First block p50'], experiment.groups.map(group => [
      group.key, number(group.runs), number(group.failed),
      millis(quantile(group.durations, 0.5)),
      millis(quantile(group.durations, 0.9)),
      millis(quantile(group.firstBlocks, 0.5))
    ]))),
    scrollTable(dataTable('Execution order', ['Repetition', 'Requested', 'Actual', 'Initially ready', 'Elapsed', 'Record'], experiment.rows.map(row => [
      number(row.repeat), row.mode, row.run?.route ?? row.error,
      row.run ? (row.run.wasReady ? 'Yes' : 'No') : '—',
      millis(row.run?.trace.ms),
      row.run ? runButton(row.run, select) : '—'
    ])))
  ]);
}

function resourceTable(run) {
  return scrollTable(dataTable('Browser resource timing', ['Asset', 'Initiator', 'Start', 'Duration', 'Transfer', 'Body'], run.resources.map(resource => [
    resource.path,
    resource.initiator,
    millis(resource.start - run.trace.start),
    millis(resource.duration),
    byteCount(resource.transferBytes),
    byteCount(resource.decodedBytes)
  ])));
}

function timingTable(run) {
  const wallTime = Math.max(run.trace.ms, 0.001);
  const entries = orderedTraceItems(run);
  return scrollTable(dataTable('Timeline from operation start', ['Stage', 'Start', 'Duration', 'Position', 'Detail'], entries.map(entry => {
    const strip = node('span', undefined, 'timing-track');
    strip.setAttribute('aria-hidden', 'true');
    const piece = node('span', undefined, entry.type === 'event' ? 'timing-point' : 'timing-span');
    piece.style.left = Math.max(0, Math.min(98, entry.start / wallTime * 100)) + '%';
    if (entry.duration !== null) {
      piece.style.width = Math.max(2, Math.min(100, entry.duration / wallTime * 100)) + '%';
    }
    strip.append(piece);
    return [
      entry.name,
      millis(entry.start),
      millis(entry.duration),
      strip,
      [entry.detail, entry.error].filter(Boolean).join(' · ') || '—'
    ];
  })));
}

export function traceCard(run) {
  const summary = runBreakdown(run);
  return node('div', [
    node('h3', run.trace.id + ' · ' + run.label),
    facts([
      ['Operation', run.trace.operation],
      ['Selected engine', run.route ?? '—'],
      ['Outcome', run.trace.outcome],
      ['Elapsed', millis(run.trace.ms)],
      ['Async resources ready', millis(summary.readyMs)],
      ['First computed block', millis(summary.firstBlockMs)],
      ['Tracked wall time', millis(summary.trackedMs)],
      ['Untracked wall time', millis(summary.otherMs)],
      ['Transfer in window', byteCount(summary.resourceResults.transfers)]
    ]),
    ...(run.trace.error ? [node('p', run.trace.error, 'notice')] : []),
    timingTable(run),
    resourceTable(run)
  ]);
}

export function resourceInventoryView(report) {
  return node('div', [
    facts([
      ['Distinct engine assets requested', report.requestedAssets + ' / ' + report.availableAssets],
      ['Additional requests for those assets', number(report.repeatedRequests)],
      ['Recorded transfer', byteCount(report.transferBytes)],
      ['Unknown transfer sizes', number(report.unknownTransfers)]
    ]),
    scrollTable(dataTable('Page resource inventory', ['Artifact', 'Kind', 'Logical kernels', 'Manifest', 'Requests', 'Transferred', 'First request'], report.rows.map(row => [
      row.path, row.kind, row.kernels.join(', '), byteCount(row.declaredBytes),
      number(row.requests), row.requests ? byteCount(row.transferBytes) : '—',
      millis(row.earliest)
    ]))),
    node('p', 'Page totals are based on browser entries currently available in Resource Timing.', 'minor')
  ]);
}

export function runList(history, filter, selected, select) {
  const rows = history.list(filter).slice().reverse();
  const table = dataTable('Session runs', ['Run', 'Kernel', 'Operation', 'Engine', 'Elapsed', 'Outcome'], rows.map(run => {
    const button = runButton(run, select);
    if (run.trace.id === selected) button.setAttribute('aria-current', 'true');
    return [
      button, run.kernel, run.trace.operation, run.route ?? '—',
      millis(run.trace.ms), run.trace.outcome
    ];
  }));
  const summary = history.distribution(filter);
  return {
    table,
    metrics: facts([
      ['Matching runs', number(summary.total)],
      ['Completed', number(summary.completed)],
      ['Failed', number(summary.failures)],
      ['Elapsed p50', millis(summary.p50)],
      ['Elapsed p90', millis(summary.p90)],
      ['First block p50', millis(summary.firstBlockMedian)]
    ])
  };
}
