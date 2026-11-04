export type Activation = 'selu' | 'silu';
export type Level = { inputs: string[]; layers: [number, number][]; weights: Float32Array; activation: Activation };
/** masked: one net that takes any subset of the joints (positions zeroed, plus a given/not-given flag each) and returns them all. */
export type AutoPoseModel = { joints: string[]; levels: Level[]; masked: boolean; pairs: boolean };
export type Manifest = { joints: string[]; activation?: Activation; masked?: boolean; pairs?: boolean; levels: Record<string, { inputs: string[]; layers: [number, number][]; file: string; mean_cm: number }> };

const ALPHA = 1.6732632423543772, SCALE = 1.0507009873554805;

/** The trained net: the activation between layers, linear out. Weights are row-major W (in x out) then b, per layer. */
export function forward(level: Level, x: ArrayLike<number>): Float64Array {
  let cur = Float64Array.from(x as ArrayLike<number>), at = 0;
  level.layers.forEach(([a, b], li) => {
    const W = level.weights, out = new Float64Array(b);
    for (let j = 0; j < b; j++) out[j] = W[at + a * b + j];
    for (let i = 0; i < a; i++) { const xi = cur[i]; if (xi === 0) continue; const row = at + i * b; for (let j = 0; j < b; j++) out[j] += xi * W[row + j]; }
    at += a * b + b;
    if (li < level.layers.length - 1) {
      if (level.activation === 'silu') for (let j = 0; j < b; j++) { const z = out[j]; out[j] = z / (1 + Math.exp(-z)); }
      else for (let j = 0; j < b; j++) { const z = out[j]; out[j] = SCALE * (z > 0 ? z : ALPHA * (Math.exp(z) - 1)); }
    }
    cur = out;
  });
  return cur;
}

export async function loadModel(manifest: Manifest, fetchBin: (file: string) => Promise<ArrayBuffer>): Promise<AutoPoseModel> {
  const activation = manifest.activation ?? 'selu';
  const levels = await Promise.all(Object.values(manifest.levels).map(async (l) => ({ inputs: l.inputs, layers: l.layers, activation, weights: new Float32Array(await fetchBin(l.file)) })));
  return { joints: manifest.joints, levels, masked: !!manifest.masked, pairs: !!manifest.pairs };
}

/** The deepest level whose every input is pinned, or null when not even the first one is. */
export function pickLevel(model: AutoPoseModel, pinned: Set<string>): Level | null {
  let best: Level | null = null;
  for (const l of model.levels) if (l.inputs.every((j) => pinned.has(j))) best = l;
  return best;
}
