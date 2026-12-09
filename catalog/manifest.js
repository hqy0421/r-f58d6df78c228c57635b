const safeId = /^[a-z][a-z0-9-]{0,47}$/;
const exported = /^[a-z][a-z0-9_]{0,39}$/;

function identifier(value, label) {
  if (typeof value !== 'string' || !safeId.test(value)) {
    throw new TypeError('Invalid ' + label);
  }
  return value;
}

function localAsset(input, extension) {
  if (!input || typeof input !== 'object') {
    throw new TypeError('Missing ' + extension + ' artifact');
  }
  const url = input.url;
  const parts = typeof url === 'string' ? url.split('/') : [];
  if (parts.length !== 3 || parts[0] !== '' || !['assets', 'compat'].includes(parts[1])) {
    throw new RangeError('Artifact needs a local package path');
  }
  const name = parts[2].split('.');
  if (name.length !== 2 || !safeId.test(name[0]) || name[1] !== extension) {
    throw new RangeError('Unexpected artifact name: ' + url);
  }
  if (!Number.isSafeInteger(input.bytes) || input.bytes < 1) {
    throw new RangeError('Missing artifact byte size: ' + url);
  }
  return Object.freeze({ url, bytes: input.bytes });
}

function checkedKernel(row) {
  const id = identifier(row.id, 'kernel id');
  const label = String(row.label || '').trim();
  const unit = String(row.unit || '').trim();
  if (!label || !unit) throw new TypeError('Kernel label and unit required');
  if (!['sum', 'max'].includes(row.reduction)) {
    throw new TypeError('Unsupported reduction in ' + id);
  }
  if (typeof row.entry !== 'string' || !exported.test(row.entry)) {
    throw new TypeError('Invalid kernel export');
  }
  if (!Number.isSafeInteger(row.tile) || row.tile < 1 || row.tile > 4096) {
    throw new RangeError('Tile must fit one interleaved memory page');
  }
  if (!Number.isSafeInteger(row.crossover) || row.crossover < 1) {
    throw new RangeError('Point crossover must be positive');
  }
  const native = row.native ? localAsset(row.native, 'wasm') : null;
  const compat = row.compat ? localAsset(row.compat, 'js') : null;
  if (!native && !compat) throw new Error('Kernel has no implementation: ' + id);
  return Object.freeze({
    id,
    label,
    unit,
    entry: row.entry,
    reduction: row.reduction,
    tile: row.tile,
    crossover: row.crossover,
    native,
    compat,
    calibration: localAsset(row.calibration, 'json')
  });
}

export class KernelCatalog {
  constructor(document) {
    if (document?.schema !== 1 || !Array.isArray(document.kernels)) {
      throw new TypeError('Unrecognized kernel catalog');
    }
    this.release = identifier(document.release, 'release');
    this.byId = new Map();
    for (const item of document.kernels) {
      const kernel = checkedKernel(item);
      if (this.byId.has(kernel.id)) throw new Error('Duplicate kernel ' + kernel.id);
      this.byId.set(kernel.id, kernel);
    }
    if (!this.byId.size) throw new Error('Empty catalog');
  }

  get(id) {
    const row = this.byId.get(id);
    if (!row) throw new RangeError('Unknown kernel ' + id);
    return row;
  }

  list() {
    return Array.from(this.byId.values());
  }

  assets(id, route) {
    const kernel = this.get(id);
    if (!['native', 'compat'].includes(route)) throw new Error('Unknown engine');
    const code = kernel[route];
    if (!code) return [];
    return [code, kernel.calibration];
  }

  static async load(fetcher = fetch) {
    const response = await fetcher('/assets/catalog.json');
    if (!response.ok) throw new Error('Cannot load catalog (' + response.status + ')');
    return new KernelCatalog(await response.json());
  }
}
