export function fold(pairs, count, carry) {
  let peak = carry;
  for (let index = 0; index < count; index++) {
    const offset = index * 2;
    const magnitude = Math.abs(pairs[offset] - pairs[offset + 1]);
    peak = Math.max(peak, magnitude);
  }
  return peak;
}
