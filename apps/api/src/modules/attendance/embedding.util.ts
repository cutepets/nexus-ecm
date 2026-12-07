/** Helpers for face-embedding (de)serialization and matching. */

export const ARCFACE_EMBEDDING_DIM = 512;

/** Serialize a descriptor (array of floats) to a Buffer of Float32. */
export function embeddingToBuffer(values: number[]): Buffer {
  return Buffer.from(Float32Array.from(values).buffer);
}

/** Deserialize a Float32 Buffer back into a number array. */
export function bufferToEmbedding(buf: Buffer): number[] {
  // Copy to ensure the underlying ArrayBuffer is correctly aligned/sized.
  const f32 = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  return Array.from(f32);
}

/** Euclidean (L2) distance between two equal-length vectors. */
export function euclideanDistance(a: number[], b: number[]): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/**
 * Cosine distance `1 - cos(a, b)` in `[0, 2]` (`0` = identical, `1` = orthogonal).
 * Used for 512-d ArcFace embeddings where angular margin separates identities.
 */
export function cosineDistance(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return Number.POSITIVE_INFINITY;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (!Number.isFinite(denom) || denom < 1e-12) return Number.POSITIVE_INFINITY;
  const cos = Math.max(-1, Math.min(1, dot / denom));
  return 1 - cos;
}

/**
 * Unified biometric distance:
 * - 512-d ArcFace embeddings use `cosineDistance` (`1 - cos`, where same person is
 *   typically `0.05 – 0.42` and different round-faced/glasses coworkers are `0.72 – 1.05`).
 * - Legacy/test embeddings (e.g. 128-d or synthetic small vectors) use `euclideanDistance`.
 */
export function embeddingDistance(a: number[], b: number[]): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  if (a.length === ARCFACE_EMBEDDING_DIM) {
    return cosineDistance(a, b);
  }
  return euclideanDistance(a, b);
}

/** Compute L2-normalized centroid (mean template) of equal-length embeddings. */
export function computeCentroid(vectors: number[][]): number[] | null {
  if (!vectors.length) return null;
  const dim = vectors[0].length;
  if (!dim) return null;
  const valid = vectors.filter((v) => v.length === dim);
  if (!valid.length) return null;
  const mean = new Array<number>(dim).fill(0);
  for (const v of valid) {
    for (let i = 0; i < dim; i++) mean[i] += v[i];
  }
  for (let i = 0; i < dim; i++) mean[i] /= valid.length;
  if (dim === ARCFACE_EMBEDDING_DIM) {
    let normSq = 0;
    for (let i = 0; i < dim; i++) normSq += mean[i] * mean[i];
    const norm = Math.sqrt(normSq);
    if (norm > 1e-12) {
      for (let i = 0; i < dim; i++) mean[i] /= norm;
    }
  }
  return mean;
}

/** Smallest distance from `probe` to any vector in `candidates`. */
export function minDistance(probe: number[], candidates: number[][]): number {
  let min = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const d = embeddingDistance(probe, c);
    if (d < min) min = d;
  }
  return min;
}

/**
 * Average across `probes` of each probe's nearest distance to `candidates`.
 * Smooths single-frame camera/landmark jitter during multi-frame enrollment
 * while remaining identical to `minDistance` when `probes.length === 1`.
 */
export function meanMinDistance(
  probes: number[][],
  candidates: number[][],
): number {
  if (!probes.length || !candidates.length) return Number.POSITIVE_INFINITY;
  const compatibleCandidates = candidates.filter(
    (c) => c.length === probes[0]?.length,
  );
  if (!compatibleCandidates.length) return Number.POSITIVE_INFINITY;
  let total = 0;
  for (const probe of probes) {
    const d = minDistance(probe, compatibleCandidates);
    if (!Number.isFinite(d)) return Number.POSITIVE_INFINITY;
    total += d;
  }
  return total / probes.length;
}

/** Map a distance to a 0..1 confidence (1 = identical). */
export function distanceToConfidence(distance: number): number {
  if (!Number.isFinite(distance)) return 0;
  return Math.max(0, Math.min(1, 1 - distance));
}
