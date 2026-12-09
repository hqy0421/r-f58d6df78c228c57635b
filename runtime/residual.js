export function fold(pairs, count, carry) {
  let energy = carry;
  for (let index = 0; index < count; index++) {
    const offset = index * 2;
    const difference = pairs[offset] - pairs[offset + 1];
    energy += difference * difference;
  }
  return energy;
}
