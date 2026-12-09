// Module ABI: (pairCount: i32, carry: f64) -> f64, with a fixed interleaved f64 page.
function uleb(value) {
  const bytes = [];
  do {
    const low = value & 127;
    value >>>= 7;
    bytes.push(value ? low | 128 : low);
  } while (value);
  return bytes;
}
const vector = bytes => [...uleb(bytes.length), ...bytes];
const name = text => vector([...new TextEncoder().encode(text)]);
const section = (id, bytes) => [id, ...vector(bytes)];
const get = index => [0x20, index];
const set = index => [0x21, index];
const load = offset => [...get(2), 0x2b, 3, offset];

const formulas = {
  dot: [...get(1), ...get(3), ...get(4), 0xa2, 0xa0],
  residual: [...get(3), ...get(4), 0xa1, ...set(3), ...get(1), ...get(3), ...get(3), 0xa2, 0xa0],
  peak: [...get(1), ...get(3), ...get(4), 0xa1, 0x99, 0xa5]
};

export function foldBody(id) {
  const formula = formulas[id];
  if (!formula) throw new Error('Unknown formula ' + id);
  return [
    2, 1, 0x7f, 2, 0x7c,
    0x02, 0x40, 0x03, 0x40,
    ...get(0), 0x45, 0x0d, 1,
    ...load(0), ...set(3), ...load(8), ...set(4),
    ...formula, ...set(1),
    ...get(2), 0x41, 16, 0x6a, ...set(2),
    ...get(0), 0x41, 1, 0x6b, ...set(0),
    0x0c, 0, 0x0b, 0x0b,
    ...get(1), 0x0b
  ];
}

const header = [0, 97, 115, 109, 1, 0, 0, 0];
const typeSection = () => section(1, [1, 0x60, 2, 0x7f, 0x7c, 1, 0x7c]);
const memorySection = () => section(5, [1, 1, 1, 1]);

export function emitKernel(id) {
  const body = foldBody(id);
  return Uint8Array.from([
    ...header,
    ...typeSection(),
    ...section(3, [1, 0]),
    ...memorySection(),
    ...section(7, [2, ...name('memory'), 2, 0, ...name('fold_' + id), 0, 0]),
    ...section(10, [1, ...vector(body)])
  ]);
}

// Emits one self-owned Wasm artifact that exports the memory page and every
// requested kernel entry point (fold_<id>). Kernels sharing this artifact
// each bind their own export and calibration table.
export function emitBundle(ids) {
  const list = [...new Set(ids)];
  if (!list.length) throw new Error('A shared artifact needs at least one kernel');
  for (const id of list) {
    if (!formulas[id]) throw new Error('Unknown formula ' + id);
  }
  const exportEntries = [
    ...name('memory'), 2, 0,
    ...list.flatMap((id, index) => [...name('fold_' + id), 0, index])
  ];
  const codeEntries = list.flatMap(id => vector(foldBody(id)));
  return Uint8Array.from([
    ...header,
    ...typeSection(),
    ...section(3, [list.length, ...list.map(() => 0)]),
    ...memorySection(),
    ...section(7, [1 + list.length, ...exportEntries]),
    ...section(10, [list.length, ...codeEntries])
  ]);
}

// Descriptive aliases for callers that think of the artifact as a shared
// multi-export module.
export const emitSharedWasm = emitBundle;
export const emitSharedKernels = emitBundle;
export const emitMultiKernel = emitBundle;
