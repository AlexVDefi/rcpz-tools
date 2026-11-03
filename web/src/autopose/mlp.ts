export type Level = { inputs: string[]; layers: [number, number][]; weights: Float32Array };
export type AutoPoseModel = { joints: string[]; levels: Level[] };
export type Manifest = { joints: string[]; levels: Record<string, { inputs: string[]; layers: [number, number][]; file: string; mean_cm: number }> };

const ALPHA = 1.6732632423543772, SCALE = 1.0507009873554805;

/** The trained net for one level: SELU between layers, linear out. Weights are numpy's row-major W then b, per layer. */
export function forward(level: Level, x: ArrayLike<number>): Float64Array {
  let cur = Float64Array.from(x as ArrayLike<number>), at = 0;
  level.layers.forEach(([a, b], li) => {
    const W = level.weights, out = new Float64Array(b);
    for (let j = 0; j < b; j++) out[j] = W[at + a * b + j];
    for (let i = 0; i < a; i++) { const xi = cur[i]; if (xi === 0) continue; const row = at + i * b; for (let j = 0; j < b; j++) out[j] += xi * W[row + j]; }
    at += a * b + b;
    if (li < level.layers.length - 1) for (let j = 0; j < b; j++) { const z = out[j]; out[j] = SCALE * (z > 0 ? z : ALPHA * (Math.exp(z) - 1)); }
    cur = out;
  });
  return cur;
}

export async function loadModel(manifest: Manifest, fetchBin: (file: string) => Promise<ArrayBuffer>): Promise<AutoPoseModel> {
  const levels = await Promise.all(Object.values(manifest.levels).map(async (l) => ({ inputs: l.inputs, layers: l.layers, weights: new Float32Array(await fetchBin(l.file)) })));
  return { joints: manifest.joints, levels };
}

/** The deepest level whose every input is pinned, or null when not even the first one is. */
export function pickLevel(model: AutoPoseModel, pinned: Set<string>): Level | null {
  let best: Level | null = null;
  for (const l of model.levels) if (l.inputs.every((j) => pinned.has(j))) best = l;
  return best;
}
