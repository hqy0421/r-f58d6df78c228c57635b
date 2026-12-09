import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { serve } from '../scripts/serve.mjs';
import { root } from '../scripts/build.mjs';

const chromium = [
  process.env.CHROMIUM_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium'
].find(file => file && existsSync(file));
if (!chromium) throw new Error('Set CHROMIUM_PATH to a local Chromium browser executable');

async function poll(check, description, timeout = 20000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await pause(60);
  }
  throw new Error('Timed out waiting for ' + description, { cause: last });
}

class Protocol {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      for (const waiter of this.pending.values()) waiter.reject(new Error('Chromium disconnected'));
      this.pending.clear();
    });
  }

  async send(method, params = {}) {
    const id = ++this.sequence;
    const [promise, expire] = this.waiter(id, method);
    this.socket.send(JSON.stringify({ id, method, params }));
    try {
      return await promise;
    } finally {
      clearTimeout(expire);
      this.pending.delete(id);
    }
  }

  waiter(id, method) {
    let expire;
    const promise = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      expire = setTimeout(() => reject(new Error('Chromium command timed out: ' + method)), 15000);
    });
    return [promise, expire];
  }

  async value(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value;
  }
}

async function sampleTab(port, origin, disabled = false) {
  const created = await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' });
  assert.equal(created.ok, true);
  const { webSocketDebuggerUrl } = await created.json();
  const socket = new WebSocket(webSocketDebuggerUrl);
  try {
    await Promise.race([once(socket, 'open'), pause(8000, null, { ref: false }).then(() => {
      throw Error('Debug socket did not open');
    })]);
    const protocol = new Protocol(socket);
    await protocol.send('Page.enable');
    if (disabled) {
      await protocol.send('Page.addScriptToEvaluateOnNewDocument', {
        source: 'Object.defineProperty(globalThis, "WebAssembly", { value: undefined, configurable: true });'
      });
    }
    await protocol.send('Page.navigate', { url: origin });
    await poll(() => protocol.value('Boolean(document.querySelector("#desk:not([hidden])"))'), 'workbench page');
    return protocol;
  } catch (error) {
    socket.close();
    throw error;
  }
}

const verify = `(async () => {
  const { workbench } = await import('/ui/app.js');
  const app = workbench;
  const enginePaths = () => performance.getEntriesByType('resource').map(row => new URL(row.name).pathname)
    .filter(path => /\\.wasm$/.test(path) || path.startsWith('/compat/') || /^\\/assets\\/(dot|peak|residual)\\.json$/.test(path));
  const lazy = enginePaths();
  const form = document.querySelector('#compute-form');
  form.elements.mode.value = 'native';
  form.requestSubmit();
  const deadline = performance.now() + 12000;
  while (document.querySelector('#compute').disabled && performance.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const ui = document.querySelector('#activity').textContent;
  const coverage = document.querySelector('#trace .coverage-view');
  document.querySelector('#trace .reference-review > summary')?.click();
  await new Promise(resolve => setTimeout(resolve, 70));
  const browserUi = { coverage: Boolean(coverage), reference: document.querySelector('#trace .reference-review')?.textContent.includes('Independent scalar reference'), forecast: document.querySelector('#route-forecast')?.textContent.includes('Route evidence at current binding state') };
  const cold = app.history.list().at(-1);
  const afterCold = enginePaths();
  const base = { kernel: 'dot', points: 8192, seed: 17, shape: 'harmonic' };
  const warm = await app.execute({ ...base, mode: 'immediate' });
  const compatible = await app.execute({ ...base, mode: 'compat' });
  const comparison = await app.compare({ ...base, start: 23, end: 4121 });
  const prep = await app.prepareBatch(['residual', 'peak'], 2147483647);
  const residual = await app.execute({ ...base, kernel: 'residual', mode: 'immediate' });
  const peak = await app.execute({ ...base, kernel: 'peak', mode: 'native' });
  const { referenceReview } = await import('/desk/review.js');
  const inventory = app.resourceInventory();
  const worksheetForm = document.querySelector('#worksheet-form');
  worksheetForm.requestSubmit();
  const sheetDeadline = performance.now() + 12000;
  while (worksheetForm.querySelector('button[type=submit]').disabled && performance.now() < sheetDeadline) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const worksheetStatus = document.querySelector('#activity').textContent;
  return { browser: app.caps, lazy, afterCold, cold, warm, compatible,
    comparison: comparison.verdict, prep, residual, peak, ui, browserUi,
    independent: referenceReview(app, residual.trace.id).assessment,
    inventory, worksheetStatus, log: app.exportSession()
  };
})()`;

const server = await serve();
const profile = await mkdtemp(path.join(root, '.browser-'));
let browser;
let stopped;
let failure = '';
let main;
let alternate;
try {
  browser = spawn(chromium, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--disable-component-update', '--no-default-browser-check',
    '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    '--user-data-dir=' + profile, 'about:blank'
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  stopped = new Promise(resolve => {
    browser.once('exit', resolve);
    browser.once('error', error => { failure += error.message; resolve(); });
  });
  browser.stderr.on('data', data => { failure = (failure + String(data)).slice(-2400); });
  const port = await poll(async () => {
    const text = await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8');
    return Number(text.trim().split(/\r?\n/)[0]);
  }, 'local Chrome debug endpoint');
  const version = await (await fetch('http://127.0.0.1:' + port + '/json/version')).json();
  main = await sampleTab(port, server.url);
  const data = await main.value(verify);
  assert.match(data.ui, /Computed .* native/);
  assert.deepEqual(data.browserUi, { coverage: true, reference: true, forecast: true });
  assert.deepEqual(data.lazy, []);
  assert.deepEqual(data.afterCold.slice().sort(), ['/assets/dot.json', '/assets/dot.wasm']);
  assert.equal(data.browser.native, true);
  assert.equal(data.cold.route, 'native');
  assert.equal(data.cold.wasReady, false);
  for (const stage of ['wasm-resource', 'calibration-resource', 'compiler-queue', 'compile', 'instantiate', 'compute']) {
    assert.ok(data.cold.trace.phases.some(phase => phase.stage === stage && phase.status === 'ok'), stage);
  }
  const event = name => data.cold.trace.events.find(row => row.name === name).at;
  assert.ok(event('resources-ready') <= event('first-block'));
  const resource = data.cold.resources.find(row => row.path === '/assets/dot.wasm');
  assert.ok(resource?.transferBytes > 0);
  assert.ok(resource.end <= data.cold.trace.end);
  assert.equal(data.warm.resources.length, 0);
  assert.ok(data.warm.trace.events.some(row => row.name === 'binding-reused'));
  assert.ok(data.compatible.resources.some(row => row.path === '/compat/dot.js'));
  assert.equal(data.warm.value, data.compatible.value);
  assert.equal(data.comparison.matches, true);
  assert.equal(data.prep.prepared, 2);
  assert.equal(data.inventory.requestedAssets, 7);
  assert.match(data.worksheetStatus, /Completed 3 of 3 worksheet windows/);
  assert.equal(data.inventory.rows.find(row => row.path === '/assets/dot.wasm').requests, 1);
  assert.equal(data.residual.wasReady, true);
  assert.equal(data.peak.wasReady, true);
  assert.equal(data.independent.final.matches, true);
  alternate = await sampleTab(port, server.url, true);
  const noWasm = await alternate.value(`(async () => {
    const { workbench } = await import('/ui/app.js');
    const run = await workbench.execute({ kernel: 'peak', points: 8192 });
    return { caps: workbench.caps, run };
  })()`);
  assert.equal(noWasm.caps.native, false);
  assert.equal(noWasm.run.route, 'compat');
  assert.equal(noWasm.run.decision, 'native-unavailable');
  assert.ok(noWasm.run.resources.every(resource => !resource.path.endsWith('.wasm')));
  const evidence = {
    measuredAt: new Date().toISOString(), platform: process.platform, chromium,
    product: version.Browser, origin: server.url, ...data, noWasm,
    requests: server.requests.filter(row => row.path.startsWith('/assets/') || row.path.startsWith('/compat/'))
  };
  const output = process.argv.indexOf('--out');
  if (output >= 0) await writeFile(process.argv[output + 1], JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify({
    product: evidence.product,
    coldNativeMs: data.cold.trace.ms,
    compileMs: data.cold.trace.phases.find(phase => phase.stage === 'compile').ms,
    instantiateMs: data.cold.trace.phases.find(phase => phase.stage === 'instantiate').ms,
    coldFirstBlockMs: event('first-block') - data.cold.trace.start,
    warmNativeMs: data.warm.trace.ms,
    wasmBodyBytes: resource.decodedBytes,
    wasmTransferBytes: resource.transferBytes,
    enginesAtInitialPaint: data.lazy,
    compatibilityWithoutWasm: noWasm.run.route
  }, null, 2));
} catch (error) {
  console.error(failure);
  throw error;
} finally {
  main?.socket.close();
  alternate?.socket.close();
  browser?.kill();
  if (stopped) await stopped;
  await server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
}
