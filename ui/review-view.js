import { referenceReview, matchRuns } from '../desk/review.js';
import { forecastExecution } from '../schedule/forecast.js';
import { dataTable, facts, millis, node, number, quantity } from './dom.js';

const rationale = {
  'explicit-engine': 'Requested engine',
  'native-unavailable': 'Native artifact or browser capability unavailable',
  'resident-instance': 'Native binding is ready',
  'avoid-compiler-wait': 'Avoid waiting for a native binding',
  'only-native-artifact': 'Only native artifact available',
  'measured-cost': 'Lower estimated whole-operation time',
  'short-window': 'Window is below the kernel crossover',
  'large-window': 'Window reaches the kernel crossover'
};

function cardTable(label, headings, rows) {
  return node('div', dataTable(label, headings, rows), 'table-wrap');
}

export function forecastView(workbench, values) {
  const forecast = forecastExecution(workbench, values);
  const decision = forecast.decision;
  return node('div', [
    facts([
      ['Next route', decision?.route ?? 'Unavailable'],
      ['Decision', decision ? rationale[decision.reason] : forecast.issue]
    ]),
    cardTable('Route evidence at current binding state', ['Engine', 'Binding', 'Estimated time', 'Past runs'], forecast.engines.map(engine => [
      engine.route,
      engine.available ? engine.state : 'Unavailable',
      millis(engine.expectedMs),
      engine.outsideSampleRange ? engine.history.successes + ' (outside measured window size)' : number(engine.history.successes)
    ]))
  ]);
}

function valuesTable(review) {
  const { assessment } = review;
  const rows = [['First block', assessment.first], ['Whole window', assessment.final]];
  return cardTable('Independent scalar reference', ['Scope', 'Observed', 'Reference', 'Absolute error', 'Allowed error', 'Verdict'], rows.map(([label, result]) => [
    label,
    quantity(result.actual) + ' ' + review.unit,
    quantity(result.expected) + ' ' + review.unit,
    quantity(result.difference),
    quantity(result.bound),
    result.matches ? 'Matches' : 'Differs'
  ]));
}

function channelsTable(reference) {
  return cardTable('Calibrated samples', ['Channel', 'Minimum', 'Maximum', 'Mean'], [
    ['Reference', reference.left],
    ['Observed', reference.right]
  ].map(([label, channel]) => [label, quantity(channel.min), quantity(channel.max), quantity(channel.mean)]));
}

function peerTable(matches, select) {
  const table = cardTable('Other runs of the same calibrated window', ['Run', 'Engine', 'Initial binding', 'Time', 'Numeric agreement'], matches.comparable.slice(0, 10).map(run => {
    const button = node('button', run.id, 'quiet-button');
    button.type = 'button';
    button.addEventListener('click', () => select(run.id));
    return [button, run.route, run.wasReady ? 'Ready' : 'Cold', millis(run.ms), run.matches ? 'Matches' : 'Differs'];
  }));
  if (matches.neighboring.length) {
    table.append(node('p', matches.neighboring.length + ' nearby runs have a different signal or calibration.', 'minor'));
  }
  return table;
}

export function reviewView(workbench, run, select) {
  const details = node('details', node('summary', 'Check against scalar reference'), 'reference-review');
  details.addEventListener('toggle', () => {
    if (!details.open || details.childElementCount > 1) return;
    try {
      const review = referenceReview(workbench, run.trace.id);
      const matches = matchRuns(workbench.history, run.trace.id);
      details.append(valuesTable(review), channelsTable(review.reference), peerTable(matches, select));
    } catch (error) {
      details.append(node('p', error.message, 'notice'));
    }
  });
  return details;
}
