import { categories, coverageReport, intersectSegment, scaleTime } from '../evidence/coverage.js';
import { dataTable, facts, millis, node, number } from './dom.js';

const colors = {
  download: '#398b98',
  reuse: '#89b7bc',
  wait: '#d39c4d',
  compile: '#4d70b1',
  bind: '#8b71bb',
  compute: '#3c986b',
  other: '#a2a9b2'
};

function rangeLabel(group) {
  return group.length ? group.join(' + ') : 'Untracked';
}

function titleFor(segment) {
  return rangeLabel(segment.groups) + ' from ' + millis(segment.start) + ' to ' + millis(segment.end);
}

function marker(event, trace, range) {
  const time = event.at - trace.start;
  if (time < range.start || time > range.end) return null;
  const element = node('span', undefined, 'coverage-marker');
  element.style.left = (time - range.start) / range.length * 100 + '%';
  element.title = event.name + ' at ' + millis(time);
  return element;
}

function stripe(segment, range, onFocus) {
  const intersection = intersectSegment(segment, range);
  if (!intersection) return null;
  const piece = node('button', undefined, 'coverage-slice');
  piece.type = 'button';
  piece.style.left = intersection.left * 100 + '%';
  piece.style.width = intersection.width * 100 + '%';
  piece.style.background = segment.groups.length === 1
    ? colors[segment.groups[0]]
    : 'linear-gradient(to bottom, ' + segment.groups.map((name, index) =>
      colors[name] + ' ' + (100 * index / segment.groups.length) + '% ' +
      (100 * (index + 1) / segment.groups.length) + '%').join(', ') + ')';
  piece.title = titleFor(segment);
  piece.setAttribute('aria-label', piece.title);
  piece.addEventListener('focus', () => onFocus(segment));
  piece.addEventListener('click', () => onFocus(segment));
  return piece;
}

function tickMarkup(range) {
  const fractions = [0, 0.25, 0.5, 0.75, 1];
  return node('div', fractions.map(fraction =>
    node('span', millis(range.start + range.length * fraction))
  ), 'coverage-axis');
}

function legend() {
  return node('div', categories.map(group => {
    const sample = node('i');
    sample.style.background = colors[group];
    return node('span', [sample, node('span', group)]);
  }), 'coverage-legend');
}

function controlButton(caption, action) {
  const button = node('button', caption);
  button.type = 'button';
  button.addEventListener('click', action);
  return button;
}

export class CoverageView {
  constructor(trace) {
    this.trace = trace;
    this.report = coverageReport(trace);
    this.range = scaleTime(trace.ms);
    this.selected = null;
    this.root = node('section', undefined, 'coverage-view');
    this.chart = node('div', undefined, 'coverage-chart');
    this.axis = node('div');
    this.summary = node('p', 'Focus a colored interval to see its active stages.', 'minor');
    this.summary.setAttribute('aria-live', 'polite');
    this.controls = node('div', [
      controlButton('Zoom selection', () => this.zoom()),
      controlButton('Reset time range', () => this.reset()),
      controlButton('Prev interval', () => this.move(-1)),
      controlButton('Next interval', () => this.move(1))
    ], 'actions');
    this.root.append(
      node('h3', 'Wall-time coverage'),
      facts([
        ['Wall time', millis(this.report.total)],
        ['Overlapping categories', millis(this.report.parallel)],
        ['Without tracked spans', millis(this.report.uncovered)]
      ]),
      this.controls,
      this.chart,
      this.axis,
      legend(),
      this.summary,
      this.table()
    );
    this.render();
  }

  table() {
    return node('div', dataTable(
      'Time by category (shared spans can repeat)',
      ['Category', 'Exclusive', 'Overlapping', 'Slices'],
      this.report.categories.map(group => [
        group.group, millis(group.alone), millis(group.shared), number(group.slices)
      ])
    ), 'table-wrap');
  }

  setSelection(segment) {
    this.selected = segment;
    this.summary.textContent = [
      titleFor(segment),
      segment.phases.length ? segment.phases.join(', ') : 'No instrumented phase',
      segment.errors ? 'A phase failed' : null
    ].filter(Boolean).join(' · ');
  }

  zoom() {
    if (!this.selected) return;
    const margin = Math.max(0.0005, this.selected.ms * 0.1);
    this.range = scaleTime(this.trace.ms, this.selected.start - margin, this.selected.end + margin);
    this.render();
  }

  reset() {
    this.range = scaleTime(this.trace.ms);
    this.selected = null;
    this.summary.textContent = 'Full operation time range.';
    this.render();
  }

  move(direction) {
    const segments = this.report.segments;
    if (!segments.length) return;
    const at = segments.indexOf(this.selected);
    const next = Math.max(0, Math.min(segments.length - 1, at + direction));
    this.setSelection(segments[next]);
    if (segments[next].start < this.range.start || segments[next].end > this.range.end) this.zoom();
  }

  render() {
    const pieces = this.report.segments
      .map(segment => stripe(segment, this.range, row => this.setSelection(row)))
      .filter(Boolean);
    const events = this.trace.events
      .map(event => marker(event, this.trace, this.range))
      .filter(Boolean);
    this.chart.replaceChildren(...pieces, ...events);
    this.axis.replaceChildren(tickMarkup(this.range));
  }
}
