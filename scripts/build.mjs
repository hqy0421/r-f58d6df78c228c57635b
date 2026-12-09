import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitKernel } from './wasm.mjs';
import { KernelCatalog } from '../catalog/manifest.js';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const output = path.join(root, 'dist');
const definitions = [
  ['dot', 'Paired product', 'V²', 'sum', 512, 4096, 1.025, 0.996],
  ['residual', 'Residual energy', 'V²', 'sum', 1024, 6144, 0.984, 1.008],
  ['peak', 'Peak separation', 'V', 'max', 256, 2048, 1.012, 1.019]
];

export async function build(out = output) {
  const files = new Map();
  async function put(url, data) {
    const target = path.join(out, url);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, data);
    const bytes = Buffer.byteLength(data);
    files.set(url, bytes);
    return { url: '/' + url, bytes };
  }
  for (const dir of ['catalog', 'desk', 'evidence', 'runtime', 'schedule', 'signal', 'ui']) {
    for (const file of await fs.readdir(path.join(root, dir))) {
      if (dir === 'runtime' && definitions.some(([id]) => file === id + '.js')) continue;
      await put(dir + '/' + file, await fs.readFile(path.join(root, dir, file)));
    }
  }
  const kernels = [];
  for (const [id, label, unit, reduction, tile, crossover, leftGain, rightGain] of definitions) {
    const bytes = emitKernel(id);
    if (!WebAssembly.validate(bytes)) throw new Error('Invalid Wasm for ' + id);
    const native = await put('assets/' + id + '.wasm', bytes);
    const compat = await put('compat/' + id + '.js', await fs.readFile(path.join(root, 'runtime', id + '.js')));
    const calibration = await put('assets/' + id + '.json', JSON.stringify({
      schema: 1, kernel: id, lot: 'bench-v1', left: { gain: leftGain, bias: 0.003 },
      right: { gain: rightGain, bias: -0.002 }, relativeTolerance: 1e-12, absoluteTolerance: 1e-10
    }));
    kernels.push({ id, label, unit, reduction, entry: 'fold_' + id, tile, crossover, native, compat, calibration });
  }
  const catalog = { schema: 1, release: 'bench-v1', kernels };
  new KernelCatalog(catalog);
  await put('assets/catalog.json', JSON.stringify(catalog, null, 2));
  await put('index.html', await fs.readFile(path.join(root, 'index.html')));
  return { files: Object.fromEntries(files), kernels: kernels.map(row => row.id) };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await build(), null, 2));
}
