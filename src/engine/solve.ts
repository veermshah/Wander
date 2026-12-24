/** Finds the positions that best agree with every measurement at once, one axis at a time. */

/** Point `b` should be `d` metres further along than point `a`; `w` is how far to trust that. */
export type Tie = { a: number; b: number; d: number; w: number };

/** Least squares by conjugate gradients. The first point stays where it is. */
export function settle(start: Float64Array, ties: Tie[], rounds = 400): Float64Array {
  const n = start.length;
  const x = Float64Array.from(start);
  const r = new Float64Array(n);
  const diag = new Float64Array(n).fill(1e-9);
  const apply = (v: Float64Array, out: Float64Array) => {
    out.fill(0);
    for (const t of ties) {
      const e = (v[t.b] - v[t.a]) * t.w;
      out[t.b] += e;
      out[t.a] -= e;
    }
    out[0] = 0;
  };
  const Ap = new Float64Array(n);
  apply(x, Ap);
  for (const t of ties) {
    r[t.b] += t.d * t.w;
    r[t.a] -= t.d * t.w;
    diag[t.a] += t.w;
    diag[t.b] += t.w;
  }
  for (let i = 0; i < n; i++) r[i] -= Ap[i];
  r[0] = 0;
  const z = r.map((v, i) => v / diag[i]);
  const p = Float64Array.from(z);
  let rz = r.reduce((sum, v, i) => sum + v * z[i], 0);
  for (let k = 0; k < Math.min(rounds, n * 2) && rz > 1e-10; k++) {
    apply(p, Ap);
    let pAp = 0;
    for (let i = 0; i < n; i++) pAp += p[i] * Ap[i];
    if (pAp <= 0) break;
    const alpha = rz / pAp;
    for (let i = 0; i < n; i++) {
      x[i] += alpha * p[i];
      r[i] -= alpha * Ap[i];
    }
    let next = 0;
    for (let i = 0; i < n; i++) next += (r[i] * r[i]) / diag[i];
    const beta = next / rz;
    rz = next;
    for (let i = 0; i < n; i++) p[i] = r[i] / diag[i] + beta * p[i];
  }
  return x;
}
