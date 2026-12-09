export function fold(pairs, count, carry) {
  let sum = carry;
  for (let index = 0; index < count; index++) {
    const offset = index * 2;
    const reference = pairs[offset];
    const observed = pairs[offset + 1];
    sum += reference * observed;
  }
  return sum;
}
