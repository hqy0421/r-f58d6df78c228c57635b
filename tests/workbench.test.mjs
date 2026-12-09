import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { serve } from '../scripts/serve.mjs';
import { inspectBrowser } from '../catalog/capabilities.js';
import { Workbench } from '../desk/workbench.js';
import { parseWindows, runWorksheet } from '../desk/worksheet.js';
import { experimentPlan, runExperiment } from '../desk/experiment.js';
import { referenceReview, matchRuns } from '../desk/review.js';
import { runBreakdown } from '../evidence/analysis.js';
import { coverageReport } from '../evidence/coverage.js';
import { pairedSamples, pairedSummary } from '../evidence/sweep.js';
import { chooseRoute } from '../schedule/router.js';
import { CompileLane } from '../schedule/lane.js';
import { Trace } from '../evidence/timeline.js';
import { forecastExecution } from '../schedule/forecast.js';
import { synthesize, windowOf } from '../signal/wave.js';
import { envelope } from '../signal/statistics.js';

let server;
before(async () => { server = await serve(); });
after(async () => { await server.close(); });

function browserLike(path) {
  return fetch(server.url + path);
}

function workbench(options = {}) {
  return Workbench.open({
    origin: server.url,
    fetcher: browserLike,
    importer: path => import(new URL('../runtime/' + path.split('/').at(-1), import.meta.url)),
    ...options
  });
}

const input = { kernel: 'dot', shape: 'chirp', points: 3200, start: 731, end: 2624, seed: 77 };

test('the locked dependency list stays empty', async () => {
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url)));
  assert.equal(Object.keys(lock.packages).length, 1);
});

test('the build supplies an independent valid Wasm artifact, compatible module and calibration for each kernel', async () => {
  const bench = await workbench();
  for (const kernel of bench.catalog.list()) {
    const asset = await browserLike(kernel.native.url);
    assert.equal(asset.headers.get('content-type'), 'application/wasm');
    const bytes = await asset.arrayBuffer();
    assert.equal(bytes.byteLength, kernel.native.bytes);
    const module = await WebAssembly.compile(bytes);
    assert.deepEqual(WebAssembly.Module.exports(module).map(row => row.name), ['memory', kernel.entry]);
    const calibration = await browserLike(kernel.calibration.url);
    assert.equal((await calibration.arrayBuffer()).byteLength, kernel.calibration.bytes);
  }
});

for (const id of ['dot', 'residual', 'peak']) {
  test(id + ' agrees with the compatible fold and independent reference for an offset partial tile', async () => {
    const bench = await workbench();
    const result = await bench.compare({ ...input, kernel: id });
    assert.equal(result.verdict.matches, true);
    for (const run of [result.native, result.compat]) {
      assert.equal(run.points, 1893);
      assert.equal(run.blocks, Math.ceil(1893 / bench.catalog.get(id).tile));
      assert.equal(referenceReview(bench, run.trace.id).assessment.first.matches, true);
      assert.equal(referenceReview(bench, run.trace.id).assessment.final.matches, true);
      assert.equal(matchRuns(bench.history, run.trace.id).comparable.length, 1);
    }
  });
}

test('point windows remain half-open and preserve extrema in waveform bins', () => {
  const wave = synthesize(input);
  const frame = windowOf(wave, 10, 44);
  const [bin] = envelope(frame, 1);
  assert.equal(bin.start, 10);
  assert.equal(bin.end, 44);
  assert.equal(bin.leftHigh, Math.max(...wave.left.slice(10, 44)));
  assert.throws(() => windowOf(wave, 10, 10), /End/);
});

test('native preparation spends manifest bytes in caller order and uses the same binding for immediate work', async () => {
  const bench = await workbench();
  const cost = bench.catalog.assets('dot', 'native').reduce((sum, row) => sum + row.bytes, 0);
  const result = await bench.prepareBatch(['dot', 'dot', 'residual'], cost);
  assert.deepEqual(result.outcomes.map(row => row.action), ['prepare', 'duplicate', 'over-budget']);
  const run = await bench.execute({ ...input, mode: 'immediate' });
  assert.equal(run.route, 'native');
  assert.equal(run.wasReady, true);
  assert.equal(run.trace.phases.some(phase => phase.stage === 'compile'), false);
  assert.equal(bench.inspect('dot').nativeCalls, 1);
  assert.ok(runBreakdown(run).firstBlockMs >= 0);
});

test('concurrent same-kernel acquisitions share the binding and leave the compiler slot available', async () => {
  const bench = await workbench();
  const first = bench.prepare('dot');
  const second = bench.execute({ ...input, mode: 'native' });
  const [prepare, run] = await Promise.all([first, second]);
  assert.ok(prepare.trace.phases.some(phase => phase.stage === 'instantiate'));
  assert.ok(run.trace.phases.some(phase => phase.stage === 'await-binding'));
  assert.equal(bench.inspect('dot').nativeAttempts, 1);
  assert.deepEqual(bench.status().lane.active, []);
});

test('a compatibility-only session chooses the local alternate path even for a large window', async () => {
  const bench = await workbench({ caps: inspectBrowser({ performance }) });
  const run = await bench.execute({ ...input, kernel: 'peak', mode: 'auto' });
  assert.equal(run.route, 'compat');
  assert.equal(run.decision, 'native-unavailable');
  await assert.rejects(bench.execute({ ...input, mode: 'native' }), /unavailable/);
  assert.equal(bench.history.list({ outcome: 'failed' }).length, 1);
});

test('automatic recovery closes both pending resource phases and keeps explicit errors observable', async () => {
  const bench = await workbench({
    fetcher: async path => path.endsWith('.wasm') ? new Response(null, { status: 503 }) : browserLike(path)
  });
  const run = await bench.execute({ ...input, kernel: 'peak', points: 8192, end: 8192 });
  assert.equal(run.route, 'compat');
  assert.equal(run.recovery.from, 'native');
  assert.ok(run.trace.phases.some(row => row.stage === 'wasm-resource' && row.status === 'error'));
  await assert.rejects(bench.execute({ ...input, mode: 'native' }), /503/);
  assert.equal(bench.inspect('dot').native, 'failed');
});

test('compiler admissions are FIFO and release a slot after failure', async () => {
  const lane = new CompileLane();
  const trace = new Trace('t', 'prepare', 'lab');
  const seen = [];
  const first = lane.submit('dot', async () => { seen.push('dot'); throw Error('missing'); }, trace);
  const second = lane.submit('peak', async () => { seen.push('peak'); return 2; }, trace);
  assert.deepEqual(lane.snapshot().queued, ['peak']);
  await assert.rejects(first, /missing/);
  assert.equal(await second, 2);
  assert.deepEqual(seen, ['dot', 'peak']);
  assert.equal(lane.snapshot().highWater, 1);
  assert.equal(trace.finish('ok').phases.length, 2);
});

test('route forecast uses the same decision as execution, and ready and cold estimates remain separate', async () => {
  const bench = await workbench();
  const data = { ...input, kernel: 'peak', mode: 'auto' };
  await bench.execute({ ...data, mode: 'native' });
  await bench.execute({ ...data, mode: 'native' });
  assert.equal(bench.history.samples('peak', 'native').length, 2);
  assert.notEqual(bench.history.estimate('peak', 'native', false, 800), null);
  assert.equal(bench.history.estimate('peak', 'compat', false, 800), null);
  const forecast = forecastExecution(bench, data);
  const run = await bench.execute(data);
  assert.equal(forecast.decision.route, run.route);
  assert.equal(forecast.decision.reason, run.decision);
  const catalog = bench.catalog.get('peak');
  assert.equal(chooseRoute({
    kernel: catalog, mode: 'immediate', points: data.points, caps: bench.caps,
    state: { native: 'loading', compat: 'cold' },
    history: bench.history
  }).route, 'compat');
});

test('worksheet runs each window in order and reports real results indexed by engine', async () => {
  const bench = await workbench();
  const rows = parseWindows('Large, dot, 0, 8192, native\nLast, peak, 7850, 8192, compat');
  const order = [];
  const sheet = await runWorksheet(bench, { wave: { points: 8192 }, rows }, row => order.push(row.run.route));
  assert.deepEqual(order, ['native', 'compat']);
  assert.equal(sheet.summary.completed, 2);
  assert.equal(sheet.summary.groups[1].points, 342);
  assert.throws(() => parseWindows('not enough fields'), /Line 1/);
});

test('startup experiment alternates measured modes and observes the release setting', async () => {
  const bench = await workbench();
  const expected = ['native', 'compat', 'compat', 'native'];
  assert.deepEqual(experimentPlan({ runs: 2 }).map(row => row.mode), expected);
  const result = await runExperiment(bench, input, { runs: 2, temperature: 'release' });
  assert.deepEqual(result.rows.map(row => row.run.route), expected);
  assert.ok(result.rows.every(row => !row.run.wasReady));
  assert.equal(bench.exportSession().runs.length, 4);
});

test('trace coverage accounts for intersecting stages once as elapsed wall time', () => {
  const trace = {
    start: 10, end: 30, ms: 20, events: [{ at: 26, name: 'first-block' }],
    phases: [
      { start: 11, end: 19, stage: 'wasm-resource', status: 'ok' },
      { start: 15, end: 23, stage: 'compile', status: 'ok' },
      { start: 24, end: 28, stage: 'compute', status: 'ok' }
    ]
  };
  const report = coverageReport(trace);
  assert.equal(report.segments.reduce((sum, row) => sum + row.ms, 0), 20);
  assert.equal(report.parallel, 4);
  assert.equal(report.uncovered, 4);
  assert.equal(report.categories.find(row => row.group === 'compile').shared, 4);
});

test('paired experiments exclude differences in initial binding availability', async () => {
  const bench = await workbench();
  await bench.prepare('dot');
  const experiment = await runExperiment(bench, input, { runs: 2 });
  const pairs = pairedSamples(experiment.rows, 'native', 'compat');
  assert.equal(pairs[0].reason, 'different initial binding');
  assert.equal(pairs[1].reason, null);
  assert.equal(pairedSummary(pairs).accepted, 1);
});
