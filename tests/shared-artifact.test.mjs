import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Workbench } from '../desk/workbench.js';
import { referenceReview } from '../desk/review.js';
import { compareValues, fillPairs } from '../signal/calibration.js';
import { fold as dotFold } from '../runtime/dot.js';
import { fold as residualFold } from '../runtime/residual.js';
import { emitBundle, emitKernel } from '../scripts/wasm.mjs';

const SHARED_URL = '/assets/dot-residual.wasm';
const DOT_CAL_URL = '/assets/dot.json';
const RES_CAL_URL = '/assets/residual.json';

const dotCalibration = {
  schema: 1, kernel: 'dot', lot: 'shared-v1',
  left: { gain: 1.025, bias: 0.003 },
  right: { gain: 0.996, bias: -0.002 },
  relativeTolerance: 1e-12, absoluteTolerance: 1e-10
};
const residualCalibration = {
  schema: 1, kernel: 'residual', lot: 'shared-v1',
  left: { gain: 0.984, bias: 0.001 },
  right: { gain: 1.008, bias: -0.004 },
  relativeTolerance: 1e-12, absoluteTolerance: 1e-10
};
const dotCalBytes = Buffer.byteLength(JSON.stringify(dotCalibration));
const residualCalBytes = Buffer.byteLength(JSON.stringify(residualCalibration));

const dotInput = { kernel: 'dot', shape: 'chirp', points: 3200, start: 731, end: 2624, seed: 77, mode: 'native' };
const residualInput = { kernel: 'residual', shape: 'harmonic', points: 4096, start: 100, end: 3300, seed: 123, mode: 'native' };

function catalogDocument(wasmBytes, { missingResidualExport = false } = {}) {
  return {
    schema: 1,
    release: 'shared-bench',
    kernels: [
      {
        id: 'dot', label: 'Paired product', unit: 'V²', reduction: 'sum',
        entry: 'fold_dot', tile: 512, crossover: 4096,
        native: { url: SHARED_URL, bytes: wasmBytes },
        calibration: { url: DOT_CAL_URL, bytes: dotCalBytes }
      },
      {
        id: 'residual', label: 'Residual energy', unit: 'V²', reduction: 'sum',
        entry: missingResidualExport ? 'fold_missing' : 'fold_residual',
        tile: 1024, crossover: 6144,
        native: { url: SHARED_URL, bytes: wasmBytes },
        calibration: { url: RES_CAL_URL, bytes: residualCalBytes }
      }
    ]
  };
}

function sharedFetcher(catalog, wasm, counts) {
  return async path => {
    if (path === '/assets/catalog.json') {
      return new Response(JSON.stringify(catalog), { headers: { 'content-type': 'application/json' } });
    }
    if (path === SHARED_URL) {
      counts.wasmRequests++;
      return new Response(wasm, { headers: { 'content-type': 'application/wasm' } });
    }
    if (path === DOT_CAL_URL) {
      return new Response(JSON.stringify(dotCalibration), { headers: { 'content-type': 'application/json' } });
    }
    if (path === RES_CAL_URL) {
      return new Response(JSON.stringify(residualCalibration), { headers: { 'content-type': 'application/json' } });
    }
    return new Response('unexpected path ' + path, { status: 404 });
  };
}

async function openShared({ missingResidualExport = false } = {}) {
  const wasm = missingResidualExport ? emitKernel('dot') : emitBundle(['dot', 'residual']);
  const catalog = catalogDocument(wasm.byteLength, { missingResidualExport });
  const counts = { wasmRequests: 0 };
  const fetcher = sharedFetcher(catalog, wasm, counts);
  const bench = await Workbench.open({ origin: 'http://shared-bench.test', fetcher });
  return { bench, counts, wasm, catalog };
}

function uniqueBudget(bench) {
  const dot = bench.catalog.get('dot');
  const residual = bench.catalog.get('residual');
  return dot.native.bytes + dot.calibration.bytes + residual.calibration.bytes;
}

// Independent JavaScript fold driven by the run's own calibration, mirroring
// runtime/binding.js block loop with the kernel's own tile.
function jsExpected(bench, input, run, fold) {
  const kernel = bench.catalog.get(input.kernel);
  const window = bench.window(input);
  const scratch = new Float64Array(kernel.tile * 2);
  let carry = 0;
  for (let offset = 0; offset < window.length; offset += kernel.tile) {
    const count = Math.min(kernel.tile, window.length - offset);
    fillPairs(scratch, window, offset, count, run.calibration);
    carry = fold(scratch, count, carry);
  }
  return carry;
}

test('shared proposal budget charges the Wasm artifact once and each calibration separately', async () => {
  const { bench } = await openShared();
  const w = bench.catalog.get('dot').native.bytes;
  const cd = bench.catalog.get('dot').calibration.bytes;
  const cr = bench.catalog.get('residual').calibration.bytes;
  const total = w + cd + cr;

  const accepted = bench.previewPreparation(['dot', 'residual'], total);
  assert.deepEqual(accepted.sharedUrls, [SHARED_URL]);
  assert.equal(accepted.remaining, 0);
  assert.deepEqual(accepted.decisions.map(row => row.action), ['prepare', 'prepare']);
  assert.deepEqual(accepted.decisions.map(row => row.id), ['dot', 'residual']);
  // Each kernel still reports its own full Wasm + calibration estimate.
  assert.equal(accepted.decisions[0].estimatedBytes, w + cd);
  assert.equal(accepted.decisions[1].estimatedBytes, w + cr);
  assert.equal(accepted.decisions[0].wasmBytes, w);
  assert.equal(accepted.decisions[1].wasmBytes, w);
  // But the shared Wasm is charged only to the first kernel.
  assert.equal(accepted.decisions[0].charge, w + cd);
  assert.equal(accepted.decisions[1].charge, cr);
  assert.equal(accepted.decisions[1].calibrationBytes, cr);
  assert.equal(accepted.decisions[1].shared, true);

  // One byte short of the unique artifact + two calibrations blocks the tail.
  const short = bench.previewPreparation(['dot', 'residual'], total - 1);
  assert.deepEqual(short.decisions.map(row => row.action), ['prepare', 'over-budget']);
  assert.equal(short.decisions[1].charge, 0);
  assert.equal(short.remaining, cr - 1);

  // A budget that cannot cover the first kernel's share blocks both.
  const tiny = bench.previewPreparation(['dot', 'residual'], w - 1);
  assert.deepEqual(tiny.decisions.map(row => row.action), ['over-budget', 'over-budget']);

  // Repeated kernel ids keep the duplicate decision and caller-order charges.
  const repeated = bench.previewPreparation(['dot', 'residual', 'dot'], total);
  assert.deepEqual(repeated.decisions.map(row => row.action), ['prepare', 'prepare', 'duplicate']);
  assert.equal(repeated.remaining, 0);
});

test('prepareBatch accepts both kernels while downloading and compiling the shared artifact once', async () => {
  const { bench, counts } = await openShared();
  const budget = uniqueBudget(bench);
  const result = await bench.prepareBatch(['dot', 'residual'], budget);

  assert.equal(result.prepared, 2);
  assert.equal(result.failures, 0);
  assert.deepEqual(result.outcomes.map(row => row.outcome), ['ready', 'ready']);
  assert.equal(counts.wasmRequests, 1, 'shared Wasm must be fetched exactly once');
  assert.equal(bench.lane.snapshot().completed, 1, 'shared Wasm must compile exactly once');
  assert.equal(bench.lane.snapshot().failed, 0);
  assert.equal(bench.inspect('dot').native, 'ready');
  assert.equal(bench.inspect('residual').native, 'ready');
  // Each kernel keeps its own residency attempt/call accounting even though
  // the artifact and its compile are shared.
  assert.equal(bench.inspect('dot').nativeAttempts, 1);
  assert.equal(bench.inspect('residual').nativeAttempts, 1);
  assert.deepEqual(bench.assets.snapshot().binaryUrls, [SHARED_URL]);
  assert.equal(bench.assets.snapshot().downloads[SHARED_URL], 1);
  assert.equal(bench.assets.snapshot().bytesRead, uniqueBudget(bench));

  const prepares = bench.history.list({ operation: 'prepare' });
  assert.equal(prepares.length, 2);
  const dotTrace = prepares.find(row => row.kernel === 'dot').trace;
  const residualTrace = prepares.find(row => row.kernel === 'residual').trace;
  assert.ok(dotTrace.phases.some(phase => phase.stage === 'wasm-resource' && phase.status === 'ok'));
  assert.ok(dotTrace.phases.some(phase => phase.stage === 'compile' && phase.status === 'ok'));
  assert.ok(residualTrace.phases.some(phase => phase.stage === 'wasm-reuse' && phase.status === 'ok'));
  assert.ok(residualTrace.phases.some(phase => phase.stage === 'compile-reuse' && phase.status === 'ok'));
  assert.ok(residualTrace.phases.some(phase => phase.stage === 'instantiate' && phase.status === 'ok'));
});

test('sequential preparation of sharing kernels also reuses the single download and compile', async () => {
  const { bench, counts } = await openShared();
  await bench.prepare('dot');
  assert.equal(counts.wasmRequests, 1);
  assert.equal(bench.lane.snapshot().completed, 1);
  await bench.prepare('residual');
  assert.equal(counts.wasmRequests, 1);
  assert.equal(bench.lane.snapshot().completed, 1);
  assert.equal(bench.inspect('dot').native, 'ready');
  assert.equal(bench.inspect('residual').native, 'ready');
});

test('parallel cold computes on the shared package use each own export and calibration', async () => {
  const { bench, counts } = await openShared();
  const [dotRun, residualRun] = await Promise.all([
    bench.execute(dotInput),
    bench.execute(residualInput)
  ]);

  assert.equal(dotRun.kernel, 'dot');
  assert.equal(residualRun.kernel, 'residual');
  assert.equal(dotRun.route, 'native');
  assert.equal(residualRun.route, 'native');
  assert.equal(counts.wasmRequests, 1);
  assert.equal(bench.lane.snapshot().completed, 1);

  // Each run agrees with the independent scalar reference for its own kernel.
  const dotReview = referenceReview(bench, dotRun.trace.id);
  const residualReview = referenceReview(bench, residualRun.trace.id);
  assert.equal(dotReview.assessment.first.matches, true);
  assert.equal(dotReview.assessment.final.matches, true);
  assert.equal(residualReview.assessment.first.matches, true);
  assert.equal(residualReview.assessment.final.matches, true);

  // And with the kernel-specific JavaScript fold driven by its own calibration.
  const dotExpected = jsExpected(bench, dotInput, dotRun, dotFold);
  const residualExpected = jsExpected(bench, residualInput, residualRun, residualFold);
  assert.equal(compareValues(dotRun.value, dotExpected, dotRun.tolerance).matches, true);
  assert.equal(compareValues(residualRun.value, residualExpected, residualRun.tolerance).matches, true);

  // The two kernels must not return each other's result.
  assert.notEqual(dotRun.value, residualRun.value);
  assert.equal(compareValues(dotRun.value, residualExpected, residualRun.tolerance).matches, false);
  assert.equal(compareValues(residualRun.value, dotExpected, dotRun.tolerance).matches, false);

  // Repeating the parallel work after acquisition stays stable and isolated.
  const [dotAgain, residualAgain] = await Promise.all([
    bench.execute({ ...dotInput, mode: 'immediate' }),
    bench.execute({ ...residualInput, mode: 'immediate' })
  ]);
  assert.equal(dotAgain.value, dotRun.value);
  assert.equal(residualAgain.value, residualRun.value);
});

test('one unbindable export fails only its kernel; the other computes on the compiled artifact', async () => {
  const { bench, counts } = await openShared({ missingResidualExport: true });
  const result = await bench.prepareBatch(['dot', 'residual'], uniqueBudget(bench));

  assert.equal(result.prepared, 1);
  assert.equal(result.failures, 1);
  const dotOutcome = result.outcomes.find(row => row.id === 'dot');
  const residualOutcome = result.outcomes.find(row => row.id === 'residual');
  assert.equal(dotOutcome.outcome, 'ready');
  assert.equal(residualOutcome.outcome, 'failed');
  assert.match(residualOutcome.error, /Cannot bind native ABI for residual/);
  assert.equal(counts.wasmRequests, 1);
  assert.equal(bench.lane.snapshot().completed, 1);
  assert.equal(bench.inspect('dot').native, 'ready');
  assert.equal(bench.inspect('residual').native, 'failed');

  // The healthy kernel completes real computation using the shared compiled module.
  const dotRun = await bench.execute(dotInput);
  assert.equal(dotRun.route, 'native');
  assert.equal(dotRun.wasReady, true);
  const review = referenceReview(bench, dotRun.trace.id);
  assert.equal(review.assessment.first.matches, true);
  assert.equal(review.assessment.final.matches, true);
  assert.equal(counts.wasmRequests, 1);
  assert.equal(bench.lane.snapshot().completed, 1);

  // Retrying the broken export keeps failing observably without touching dot.
  await assert.rejects(
    bench.execute({ kernel: 'residual', shape: 'harmonic', points: 2048, start: 0, end: 2048, seed: 5, mode: 'native' }),
    /Cannot bind native ABI for residual/
  );
  assert.equal(counts.wasmRequests, 1);
  assert.equal(bench.lane.snapshot().completed, 1);
  const dotAgain = await bench.execute({ ...dotInput, mode: 'immediate' });
  assert.equal(dotAgain.value, dotRun.value);
});

test('cold parallel executes isolate a failed export from the healthy shared-artifact kernel', async () => {
  const { bench, counts } = await openShared({ missingResidualExport: true });
  const settled = await Promise.allSettled([
    bench.execute(dotInput),
    bench.execute(residualInput)
  ]);
  const [dot, residual] = settled;
  assert.equal(dot.status, 'fulfilled');
  assert.equal(residual.status, 'rejected');
  assert.match(residual.reason.message, /Cannot bind native ABI for residual/);
  assert.equal(counts.wasmRequests, 1);
  assert.equal(bench.lane.snapshot().completed, 1);

  const review = referenceReview(bench, dot.value.trace.id);
  assert.equal(review.assessment.final.matches, true);
  const expected = jsExpected(bench, dotInput, dot.value, dotFold);
  assert.equal(compareValues(dot.value.value, expected, dot.value.tolerance).matches, true);

  const followUp = await bench.execute({ ...dotInput, mode: 'immediate' });
  assert.equal(followUp.value, dot.value.value);
});
