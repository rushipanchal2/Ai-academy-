/** Pure maths behind the sampling visual (unit-tested). */
export function softmax(logits: number[], temperature: number): number[] {
  if (temperature <= 0.001) {
    const m = Math.max(...logits);
    const idx = logits.indexOf(m);
    return logits.map((_, i) => (i === idx ? 1 : 0));
  }
  const z = logits.map((l) => l / temperature);
  const m = Math.max(...z);
  const e = z.map((x) => Math.exp(x - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
}

/** Indices kept by nucleus (top-p) sampling. */
export function nucleus(probs: number[], topP: number): Set<number> {
  const order = probs.map((p, i) => [p, i] as const).sort((a, b) => b[0] - a[0]);
  const keep = new Set<number>();
  let acc = 0;
  for (const [p, i] of order) {
    keep.add(i);
    acc += p;
    if (acc >= topP - 1e-9) break;
  }
  return keep;
}
