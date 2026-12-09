import { envelope, summarize } from '../signal/statistics.js';
import { dataTable, number, quantity } from './dom.js';

const ink = '#4674bf';
const teal = '#11877c';
const grid = '#dce5ee';
const axis = '#54667d';
const padding = { top: 14, bottom: 30, left: 42, right: 18 };

function limits(bins) {
  let minimum = Infinity;
  let maximum = -Infinity;
  for (const bin of bins) {
    minimum = Math.min(minimum, bin.leftLow, bin.rightLow);
    maximum = Math.max(maximum, bin.leftHigh, bin.rightHigh);
  }
  const margin = (maximum - minimum) * 0.08 || 0.05;
  return { minimum: minimum - margin, maximum: maximum + margin };
}

function labels(context, layout, window) {
  context.lineWidth = 1;
  context.strokeStyle = grid;
  context.fillStyle = axis;
  context.font = '11px system-ui';
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  for (let step = 0; step <= 4; step++) {
    const fraction = step / 4;
    const y = padding.top + layout.height * fraction;
    const amplitude = layout.maximum - layout.amplitude * fraction;
    context.beginPath();
    context.moveTo(padding.left, y);
    context.lineTo(padding.left + layout.width, y);
    context.stroke();
    context.fillText(number(amplitude), padding.left - 6, y);
  }
  const ticks = Math.min(window.length - 1, Math.floor(layout.width / 110));
  context.textAlign = 'center';
  context.textBaseline = 'top';
  for (let step = 0; step <= ticks; step++) {
    const fraction = ticks === 0 ? 0 : step / ticks;
    const index = window.start + Math.round(fraction * (window.length - 1));
    context.fillText(number(index), padding.left + layout.width * fraction, padding.top + layout.height + 7);
  }
}

function drawEnvelope(context, bins, layout, low, high, color) {
  context.strokeStyle = color;
  context.lineWidth = 1;
  context.beginPath();
  for (const [index, row] of bins.entries()) {
    const x = padding.left + layout.width * (index + 0.5) / bins.length;
    const bottom = layout.toY(row[low]);
    const top = layout.toY(row[high]);
    context.moveTo(x, top - 0.6);
    context.lineTo(x, bottom + 0.6);
  }
  context.stroke();
  if (bins.length <= 300) {
    context.beginPath();
    for (const [index, row] of bins.entries()) {
      const x = padding.left + layout.width * (index + 0.5) / bins.length;
      const y = layout.toY((row[low] + row[high]) / 2);
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.stroke();
  }
}

function drawCursor(context, layout, selected, window) {
  const fraction = (selected + 0.5) / window.length;
  const x = padding.left + layout.width * fraction;
  context.strokeStyle = axis;
  context.setLineDash([4, 3]);
  context.beginPath();
  context.moveTo(x, padding.top);
  context.lineTo(x, padding.top + layout.height);
  context.stroke();
  context.setLineDash([]);
  for (const [samples, color] of [[window.left, ink], [window.right, teal]]) {
    context.fillStyle = color;
    context.beginPath();
    context.arc(x, layout.toY(samples[selected]), 4, 0, 2 * Math.PI);
    context.fill();
  }
}

export class WaveView {
  constructor(canvas, output) {
    this.canvas = canvas;
    this.output = output;
    this.window = null;
    this.cursor = null;
    this.layout = null;
    this.bins = null;
    this.observer = new ResizeObserver(() => this.render(true));
    this.observer.observe(canvas);
    canvas.addEventListener('pointermove', event => {
      if (!this.layout) return;
      const fraction = (event.offsetX - padding.left) / this.layout.width;
      this.select(Math.floor(fraction * this.window.length));
    });
    canvas.addEventListener('pointerleave', () => this.select(null));
    canvas.addEventListener('blur', () => this.select(null));
    canvas.addEventListener('keydown', event => this.key(event));
  }

  key(event) {
    if (!this.window) return;
    const last = this.window.length - 1;
    const delta = event.shiftKey ? Math.max(1, Math.floor(last / 20)) : 1;
    const current = this.cursor ?? 0;
    const action = {
      ArrowLeft: current - delta,
      ArrowRight: current + delta,
      Home: 0,
      End: last,
      Escape: null
    };
    if (!Object.hasOwn(action, event.key)) return;
    event.preventDefault();
    this.select(action[event.key]);
  }

  update(window) {
    this.window = window;
    this.cursor = null;
    this.output.textContent = 'Move over the waveform to inspect samples.';
    this.render(true);
  }

  select(index) {
    if (!this.window) return;
    this.cursor = index === null ? null : Math.max(0, Math.min(index, this.window.length - 1));
    if (this.cursor === null) {
      this.output.textContent = 'Move over the waveform to inspect samples.';
    } else {
      const i = this.cursor;
      this.output.textContent = [
        'Sample ' + number(this.window.start + i),
        'reference ' + quantity(this.window.left[i]),
        'observed ' + quantity(this.window.right[i])
      ].join(' · ');
    }
    this.render(false);
  }

  render(geometryChanged) {
    if (!this.window) return;
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width < 70 || height < 60) return;
    const ratio = window.devicePixelRatio || 1;
    if (geometryChanged || !this.layout) {
      this.canvas.width = Math.round(width * ratio);
      this.canvas.height = Math.round(height * ratio);
      const innerWidth = width - padding.left - padding.right;
      const innerHeight = height - padding.top - padding.bottom;
      this.bins = envelope(this.window, Math.floor(innerWidth));
      const { minimum, maximum } = limits(this.bins);
      const amplitude = maximum - minimum;
      this.layout = {
        width: innerWidth, height: innerHeight, maximum, amplitude,
        toY: sample => padding.top + innerHeight * (maximum - sample) / amplitude
      };
    }
    const context = this.canvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    labels(context, this.layout, this.window);
    drawEnvelope(context, this.bins, this.layout, 'leftLow', 'leftHigh', ink);
    drawEnvelope(context, this.bins, this.layout, 'rightLow', 'rightHigh', teal);
    if (this.cursor !== null) drawCursor(context, this.layout, this.cursor, this.window);
  }
}

export function signalTable(window) {
  const channels = [['Reference', window.left], ['Observed', window.right]];
  return dataTable('Raw signal statistics', ['Channel', 'Mean', 'RMS', 'Range', 'Peak sample', 'Crossings'], channels.map(([name, samples]) => {
    const summary = summarize(samples);
    return [
      name, quantity(summary.mean), quantity(summary.rms),
      quantity(summary.min) + ' to ' + quantity(summary.max),
      number(window.start + summary.peakIndex), number(summary.crossings)
    ];
  }));
}
