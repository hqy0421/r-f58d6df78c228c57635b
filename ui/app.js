import { Workbench } from '../desk/workbench.js';
import { parseWindows, runWorksheet, suggestWindows } from '../desk/worksheet.js';
import { runExperiment } from '../desk/experiment.js';
import { describeBrowser } from '../catalog/capabilities.js';
import { byId, byteCount, dataTable, exportJSON, facts, formValues, node, number, option, setNotice } from './dom.js';
import { CoverageView } from './timing-view.js';
import { sweepView } from './sweep-view.js';
import { forecastView, reviewView } from './review-view.js';
import { signalTable, WaveView } from './wave-view.js';
import { compareResult, computeResult, experimentResult, prepResult, resourceInventoryView, runList, traceCard, worksheetResult } from './results.js';

class DeskPage {
  constructor(workbench) {
    this.workbench = workbench;
    this.computeForm = byId('compute-form');
    this.prepForm = byId('prep-form');
    this.worksheetForm = byId('worksheet-form');
    this.experimentForm = byId('experiment-form');
    this.filters = byId('filters');
    this.activity = byId('activity');
    this.browserStatus = byId('browser-state');
    this.waveStatus = byId('wave-status');
    this.plot = new WaveView(byId('wave-plot'), byId('sample-cursor'));
    this.selected = null;
    this.running = new Set();
    this.latestNotice = 0;
    this.prepRevision = 0;
    this.signalFrame = null;
  }

  open() {
    this.installCatalog();
    this.bindForms();
    byId('desk').hidden = false;
    this.refreshWindow();
    this.refreshForecast();
    this.resetWindows();
    this.refreshPreparation();
    this.refreshHistory();
    const text = this.workbench.caps.native ? 'WebAssembly available' : 'Using compatible engine';
    setNotice(this.browserStatus, this.workbench.catalog.release + ' · ' + text, 'ok');
  }

  installCatalog() {
    const { catalog, caps } = this.workbench;
    const kernels = catalog.list();
    const choices = byId('prep-kernels');
    for (const kernel of kernels) {
      const { id, label } = kernel;
      this.computeForm.elements.kernel.append(option(id, label));
      this.filters.elements.kernel.append(option(id, label));
      const checkbox = node('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'kernels';
      checkbox.value = id;
      checkbox.checked = Boolean(kernel.native);
      choices.append(node('label', [checkbox, node('span', label)], 'choice'));
    }
    byId('browser-facts').replaceChildren(
      facts([...describeBrowser(caps), ['Build', catalog.release]]),
      node('div', dataTable('Split artifacts', ['Kernel', 'Wasm', 'Compatible JS', 'Calibration', 'Block size'], kernels.map(kernel => [
        kernel.id, byteCount(kernel.native?.bytes), byteCount(kernel.compat?.bytes),
        byteCount(kernel.calibration.bytes), number(kernel.tile)
      ])), 'table-wrap')
    );
  }

  bindForms() {
    this.computeForm.addEventListener('submit', event => {
      event.preventDefault();
      this.action('signal', 'Computing signal…', async () => {
        const input = formValues(this.computeForm);
        const run = await this.workbench.execute(input);
        this.selected = run.trace.id;
        byId('result').replaceChildren(computeResult(run, id => this.select(id)));
        return 'Computed ' + run.label + ' using the ' + run.route + ' engine.';
      });
    });
    byId('compare').addEventListener('click', () => {
      if (!this.computeForm.reportValidity()) return;
      this.action('signal', 'Computing both engines…', async () => {
        const comparison = await this.workbench.compare(formValues(this.computeForm));
        this.selected = comparison.native.trace.id;
        byId('result').replaceChildren(compareResult(comparison, id => this.select(id)));
        return comparison.verdict.matches ? 'Engine comparison completed.' : 'Engine results exceed tolerance.';
      });
    });
    byId('release').addEventListener('click', () => {
      this.action('signal', 'Releasing bindings…', async () => {
        const id = this.computeForm.elements.kernel.value;
        const released = this.workbench.release(id);
        return released.length ? 'Released ' + released.join(' and ') + ' bindings for ' + id + '.' : 'No active bindings for ' + id + '.';
      });
    });
    this.computeForm.addEventListener('input', event => {
      if (event.target.name === 'points') this.resizeWindow();
      if (this.signalFrame !== null) cancelAnimationFrame(this.signalFrame);
      this.signalFrame = requestAnimationFrame(() => {
        this.signalFrame = null;
        this.refreshWindow();
        this.refreshForecast();
      });
    });
    this.prepForm.addEventListener('input', () => this.refreshPreparation());
    this.prepForm.addEventListener('submit', event => {
      event.preventDefault();
      this.action('prepare', 'Preparing selected kernels…', async () => {
        const args = this.prepInput();
        const revision = this.prepRevision;
        const result = await this.workbench.prepareBatch(args.ids, args.budget);
        if (revision === this.prepRevision) {
          this.renderPreparation(result);
        }
        return result.prepared + ' preparation requests completed, ' + result.failures + ' failed.';
      }, false);
    });
    this.worksheetForm.addEventListener('submit', event => {
      event.preventDefault();
      if (!this.computeForm.reportValidity()) return;
      this.action('study', 'Running worksheet…', async notify => {
        const wave = this.workbench.window(formValues(this.computeForm)).wave.spec;
        const values = formValues(this.worksheetForm);
        const sheet = await runWorksheet(this.workbench, {
          name: values.name, wave, rows: parseWindows(values.windows)
        }, (_row, count, total) => notify('Worksheet ' + count + ' / ' + total));
        byId('worksheet').replaceChildren(worksheetResult(sheet, id => this.select(id)));
        return 'Completed ' + sheet.summary.completed + ' of ' + sheet.summary.attempted + ' worksheet windows.';
      });
    });
    this.experimentForm.addEventListener('submit', event => {
      event.preventDefault();
      if (!this.computeForm.reportValidity()) return;
      this.action('study', 'Running startup experiment…', async notify => {
        const experiment = await runExperiment(
          this.workbench, formValues(this.computeForm), formValues(this.experimentForm),
          (_row, count, total) => notify('Experiment ' + count + ' / ' + total)
        );
        byId('experiment').replaceChildren(experimentResult(experiment, id => this.select(id)), sweepView(experiment, id => this.select(id)));
        return 'Recorded ' + experiment.rows.length + ' experiment attempts.';
      });
    });
    byId('reset-windows').addEventListener('click', () => {
      if (this.computeForm.reportValidity()) this.resetWindows();
    });
    this.filters.addEventListener('change', () => this.refreshHistory());
    byId('download').addEventListener('click', () => {
      const result = this.workbench.exportSession();
      exportJSON('wasm-coldstart-' + result.release + '.json', result);
    });
  }

  resizeWindow() {
    const fields = this.computeForm.elements;
    const points = fields.points.valueAsNumber;
    if (!Number.isSafeInteger(points) || points < 1 || points > 524288) return;
    fields.start.max = points - 1;
    fields.end.max = points;
    if (fields.start.valueAsNumber >= points) fields.start.value = 0;
    if (fields.end.valueAsNumber <= fields.start.valueAsNumber || fields.end.valueAsNumber > points) {
      fields.end.value = points;
    }
  }

  refreshWindow() {
    try {
      const window = this.workbench.window(formValues(this.computeForm));
      this.plot.update(window);
      byId('signal-summary').replaceChildren(signalTable(window));
      setNotice(this.waveStatus, number(window.length) + ' of ' + number(window.wave.spec.points) + ' samples selected.');
    } catch (error) {
      setNotice(this.waveStatus, error.message, 'error');
    }
  }

  refreshForecast() {
    const target = byId('route-forecast');
    try {
      target.replaceChildren(forecastView(this.workbench, formValues(this.computeForm)));
    } catch (error) {
      target.replaceChildren(node('p', error.message, 'minor'));
    }
  }

  resetWindows() {
    const samples = this.computeForm.elements.points.valueAsNumber;
    this.worksheetForm.elements.windows.value = suggestWindows(samples, this.workbench.catalog);
  }

  prepInput() {
    const values = new FormData(this.prepForm);
    return { ids: values.getAll('kernels'), budget: this.prepForm.elements.budget.valueAsNumber };
  }

  renderPreparation(plan) {
    byId('prep-plan').replaceChildren(prepResult(
      plan, id => this.workbench.history.get(id), id => this.select(id)
    ));
  }

  refreshPreparation() {
    this.prepRevision++;
    const { ids, budget } = this.prepInput();
    const target = byId('prep-plan');
    try {
      this.renderPreparation(this.workbench.previewPreparation(ids, budget));
    } catch (error) {
      target.replaceChildren(node('p', error.message, 'notice'));
    }
  }

  renderLane() {
    const { lane, kernels } = this.workbench.status();
    const ready = kernels.filter(kernel => kernel.native === 'ready').length;
    byId('lane-status').textContent = [
      lane.active.length + ' active / ' + lane.limit + ' compiler slots',
      lane.queued.length + ' queued',
      ready + ' native bindings ready'
    ].join(' · ');
  }

  refreshHistory() {
    const history = this.workbench.history;
    if (!this.selected || !history.get(this.selected)) this.selected = history.list().at(-1)?.trace.id ?? null;
    const view = runList(history, formValues(this.filters), this.selected, id => this.select(id));
    byId('history').replaceChildren(view.table);
    byId('history-summary').replaceChildren(view.metrics);
    const run = history.get(this.selected);
    byId('trace').replaceChildren(run ? traceCard(run) : node('p', 'Select a run to inspect its trace.', 'minor'));
    if (run) byId('trace').append(new CoverageView(run.trace).root);
    if (run?.wave && run.trace.outcome === 'ok') byId('trace').append(reviewView(this.workbench, run, id => this.select(id)));
    this.renderLane();
    this.refreshForecast();
    byId('inventory').replaceChildren(resourceInventoryView(this.workbench.resourceInventory()));
  }

  select(id) {
    if (!this.workbench.history.get(id)) {
      setNotice(this.activity, 'This run has moved out of session history.', 'error');
      return;
    }
    this.selected = id;
    this.refreshHistory();
    const current = byId('history').querySelector('[aria-current="true"]');
    current?.focus({ preventScroll: true });
  }

  controls() {
    const study = this.running.has('study');
    for (const id of ['compute', 'compare', 'release']) {
      byId(id).disabled = study || this.running.has('signal');
    }
    for (const form of [this.worksheetForm, this.experimentForm]) {
      form.querySelector('button[type=submit]').disabled = study || this.running.has('signal');
    }
    this.prepForm.querySelector('button[type=submit]').disabled = this.running.has('prepare');
  }

  async action(key, label, operation, refreshPlan = true) {
    if (this.running.has(key)) return;
    const ticket = ++this.latestNotice;
    this.running.add(key);
    this.controls();
    const notify = (text, status = '') => {
      if (ticket === this.latestNotice) setNotice(this.activity, text, status);
    };
    notify(label);
    const timer = setInterval(() => this.renderLane(), 125);
    try {
      notify(await operation(notify), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      clearInterval(timer);
      this.running.delete(key);
      this.controls();
      this.refreshHistory();
      if (refreshPlan && !this.running.has('prepare')) this.refreshPreparation();
    }
  }
}

export const workbench = await Workbench.open().catch(error => {
  setNotice(byId('browser-state'), error.message, 'error');
  throw error;
});
const page = new DeskPage(workbench);
page.open();
