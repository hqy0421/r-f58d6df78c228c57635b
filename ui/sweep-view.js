import { pairedSamples, pairedSummary, summarizeGroup } from '../evidence/sweep.js';
import { byteCount, dataTable, facts, millis, node, number } from './dom.js';

function table(label, headers, rows) {
  return node('div', dataTable(label, headers, rows), 'table-wrap');
}

function requestedTables(experiment) {
  const requested = [experiment.spec.first, experiment.spec.second];
  return requested.map(mode => {
    const rows = experiment.rows.filter(row => row.mode === mode);
    const metric = summarizeGroup(rows);
    return table(
      mode + ' requests',
      ['Metric', 'Minimum', 'Median', 'p90', 'Maximum'],
      [
        ['First computed block', metric.first, millis],
        ['Whole operation', metric.total, millis],
        ['Compute phase', metric.compute, millis],
        ['Transferred bytes', metric.transfer, byteCount]
      ].map(([caption, stats, fmt]) => [
        caption, fmt(stats.min), fmt(stats.p50), fmt(stats.p90), fmt(stats.max)
      ])
    );
  });
}

function pairButton(run, select) {
  if (!run) return '—';
  const button = node('button', run.trace.id, 'quiet-button');
  button.type = 'button';
  button.addEventListener('click', () => select(run.trace.id));
  return button;
}

function pairedTable(pairs, select) {
  return table('Comparable repeats', ['Repeat', 'First run', 'Second run', 'First block Δ', 'Total Δ', 'Status'], pairs.map(row => [
    number(row.repeat),
    pairButton(row.first, select),
    pairButton(row.second, select),
    millis(row.delta?.first),
    millis(row.delta?.total),
    row.reason ?? 'Comparable'
  ]));
}

function distributionTable(summary) {
  return table('Paired differences (first mode minus second)', ['Metric', 'Minimum', 'Median', 'p90', 'Maximum'], [
    ['First block', summary.first],
    ['Whole operation', summary.totalDuration],
    ['Compute phase', summary.compute]
  ].map(([name, metric]) => [
    name, millis(metric.min), millis(metric.p50), millis(metric.p90), millis(metric.max)
  ]));
}

export function sweepView(experiment, select) {
  const pairs = pairedSamples(experiment.rows, experiment.spec.first, experiment.spec.second);
  const summary = pairedSummary(pairs);
  return node('details', [
    node('summary', 'Compare repetitions by binding conditions'),
    facts([
      ['Comparable repeats', summary.accepted + ' / ' + summary.total],
      ...summary.excluded.map(line => [line.reason, number(line.count)])
    ]),
    pairedTable(pairs, select),
    distributionTable(summary),
    node('p', 'Per-mode distributions include every completed run, including different starting conditions.', 'minor'),
    ...requestedTables(experiment)
  ], 'reference-review');
}
