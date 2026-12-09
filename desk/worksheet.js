import { waveSpec, integer } from '../signal/wave.js';
import { quantile } from '../evidence/history.js';
import { MODES } from '../schedule/router.js';
import { referenceReview } from './review.js';

const MAX_ROWS = 16;

function normalizeRow(item, index, wave, catalog) {
  if (!item || typeof item !== 'object') throw new TypeError('Missing window ' + (index + 1));
  const label = String(item.label ?? 'Window ' + (index + 1)).trim();
  if (!label || label.length > 64) throw new RangeError('Window label must be 1–64 characters');
  const mode = item.mode ?? 'auto';
  if (!MODES.includes(mode)) throw new RangeError('Unknown worksheet engine: ' + mode);
  const kernel = catalog.get(item.kernel);
  const start = integer(item.start, 0, wave.points - 1, 'Start');
  const end = integer(item.end, start + 1, wave.points, 'End');
  return { label, kernel: kernel.id, start, end, mode };
}

export function worksheetSpec(input, catalog) {
  const wave = waveSpec(input.wave);
  if (!Array.isArray(input.rows) || !input.rows.length || input.rows.length > MAX_ROWS) {
    throw new RangeError('A worksheet must contain one to ' + MAX_ROWS + ' windows');
  }
  const rows = input.rows.map((item, index) => normalizeRow(item, index, wave, catalog));
  const name = String(input.name ?? 'Wave sweep').trim();
  if (!name || name.length > 64) throw new RangeError('Worksheet name must be 1–64 characters');
  return { name, wave, rows };
}

export function parseWindows(text) {
  const rows = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(',').map(part => part.trim());
    if (parts.length < 4 || parts.length > 5 || parts.slice(0, 4).some(part => !part)) {
      throw new SyntaxError('Line ' + (index + 1) + ' needs label, kernel, start, end, and optional mode');
    }
    const [label, kernel, start, end, mode] = parts;
    rows.push({ label, kernel, start, end, mode: mode || 'auto' });
  }
  return rows;
}

export function suggestWindows(points, catalog) {
  const kernels = catalog.list();
  const half = Math.max(1, Math.floor(points / 2));
  return [
    ['Full window', kernels[0].id, 0, points, 'auto'],
    ['First interval', kernels[1 % kernels.length].id, 0, half, 'auto'],
    ['Trailing interval', kernels[2 % kernels.length].id, points === 1 ? 0 : half, points, 'auto']
  ].map(row => row.join(', ')).join('\n');
}

export function summarizeWorksheet(rows) {
  const groups = new Map();
  const failures = [];
  let totalMs = 0;
  for (const row of rows) {
    if (!row.run) {
      failures.push({ label: row.label, reason: row.error });
      continue;
    }
    const run = row.run;
    totalMs += run.trace.ms;
    const key = run.kernel + '/' + run.route;
    let group = groups.get(key);
    if (!group) {
      group = {
        kernel: run.kernel, route: run.route, unit: run.unit,
        points: 0, runs: [], ms: [], min: Infinity, max: -Infinity
      };
      groups.set(key, group);
    }
    group.points += run.points;
    group.runs.push(run.trace.id);
    group.ms.push(run.trace.ms);
    group.min = Math.min(group.min, run.value);
    group.max = Math.max(group.max, run.value);
  }
  return {
    completed: rows.length - failures.length,
    attempted: rows.length,
    failures,
    totalMs,
    groups: [...groups.values()].map(({ ms, ...row }) => ({
      ...row,
      p50: quantile(ms, 0.5),
      p90: quantile(ms, 0.9)
    }))
  };
}

export async function runWorksheet(workbench, input, onRow = () => {}) {
  const spec = worksheetSpec(input, workbench.catalog);
  const rows = [];
  for (const row of spec.rows) {
    let result;
    try {
      const run = await workbench.execute({ ...spec.wave, ...row });
      const { assessment } = referenceReview(workbench, run.trace.id);
      if (!assessment.first.matches || !assessment.final.matches) {
        const scope = !assessment.first.matches ? 'first block' : 'whole window';
        throw new Error('Scalar reference differs for the ' + scope + ' (' + run.trace.id + ')');
      }
      result = { ...row, run, error: null };
    } catch (error) {
      result = { ...row, run: null, error: error.message };
    }
    rows.push(result);
    onRow(result, rows.length, spec.rows.length);
  }
  return { ...spec, rows, summary: summarizeWorksheet(rows) };
}
