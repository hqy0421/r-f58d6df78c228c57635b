export function summarize(samples) {
  if (!samples.length) throw new RangeError('Empty signal');
  let min = Infinity;
  let max = -Infinity;
  let mean = 0;
  let squares = 0;
  let changes = 0;
  let crossings = 0;
  let peakIndex = 0;
  let peak = -1;
  for (let index = 0; index < samples.length; index++) {
    const value = samples[index];
    mean += (value - mean) / (index + 1);
    squares += value * value;
    min = Math.min(min, value);
    max = Math.max(max, value);
    if (Math.abs(value) > peak) {
      peakIndex = index;
      peak = Math.abs(value);
    }
    if (index > 0) {
      const previous = samples[index - 1];
      changes += Math.abs(previous - value);
      if ((previous < 0) !== (value < 0)) crossings++;
    }
  }
  return {
    min,
    max,
    mean,
    rms: Math.sqrt(squares / samples.length),
    peak,
    peakIndex,
    crossings,
    travel: changes,
    count: samples.length
  };
}

export function envelope(window, pixels) {
  if (!Number.isInteger(pixels) || pixels <= 0) throw new Error('Invalid plot width');
  const bins = Math.min(pixels, window.length);
  const result = [];
  for (let bin = 0; bin < bins; bin++) {
    const from = Math.floor(bin * window.length / bins);
    const to = Math.floor((bin + 1) * window.length / bins);
    let leftLow = Infinity;
    let leftHigh = -Infinity;
    let rightLow = Infinity;
    let rightHigh = -Infinity;
    for (let i = from; i < to; i++) {
      leftLow = Math.min(leftLow, window.left[i]);
      leftHigh = Math.max(leftHigh, window.left[i]);
      rightLow = Math.min(rightLow, window.right[i]);
      rightHigh = Math.max(rightHigh, window.right[i]);
    }
    result.push({
      start: window.start + from,
      end: window.start + to,
      leftLow,
      leftHigh,
      rightLow,
      rightHigh
    });
  }
  return result;
}
