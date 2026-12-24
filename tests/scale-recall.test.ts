import { describe, it, expect } from 'vitest';
import { HyperHNSW } from '../src/core/hnsw.js';
import { TopKRecallEvaluator } from '../src/metric/recall-eval.js';

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function generateDeterministicVectors(count: number, dim: number, seed: number): Float32Array[] {
  const rng = createSeededRng(seed);
  const vectors: Float32Array[] = [];
  for (let i = 0; i < count; i++) {
    const vec = new Float32Array(dim);
    for (let d = 0; d < dim; d++) {
      vec[d] = rng() * 2 - 1;
    }
    vectors.push(vec);
  }
  return vectors;
}

describe('Scale, Recall & Tombstone Verification', () => {
  it('achieves >= 95% Recall@10 on 2,000 vectors x 32d against brute-force L2', () => {
    const numVectors = 2000;
    const dim = 32;
    const k = 10;
    const numQueries = 50;

    const index = new HyperHNSW({
      dimensions: dim,
      M: 16,
      efConstruction: 100,
      efSearch: 100,
      metric: 'squared-euclidean',
    });

    const vectors = generateDeterministicVectors(numVectors, dim, 42);
    for (let i = 0; i < numVectors; i++) {
      index.insert(i, vectors[i]);
    }

    const queries = generateDeterministicVectors(numQueries, dim, 1337);
    let totalRecall = 0;

    for (let q = 0; q < numQueries; q++) {
      const query = queries[q];

      const exact = new Array<{ id: number; dist: number }>(numVectors);
      for (let i = 0; i < numVectors; i++) {
        exact[i] = { id: i, dist: index.distanceFn(query, vectors[i]) };
      }
      exact.sort((a, b) => a.dist - b.dist);
      const truthIds = exact.slice(0, k).map((e) => e.id);

      const results = index.search(query, k);
      const retrievedIds = results.map((r) => r.id);

      totalRecall += TopKRecallEvaluator.evaluate(truthIds, retrievedIds, k);
    }

    const meanRecall = totalRecall / numQueries;
    expect(meanRecall).toBeGreaterThanOrEqual(0.95);
  });

  it('tracks has(id) accurately across insert and delete and resets maxLevel when empty', () => {
    const index = new HyperHNSW({ dimensions: 4 });
    expect(index.has(0)).toBe(false);

    index.insert(0, new Float32Array([1, 0, 0, 0]));
    expect(index.has(0)).toBe(true);
    expect(index.has(1)).toBe(false);

    expect(index.delete(0)).toBe(true);
    expect(index.has(0)).toBe(false);
    expect(index.delete(0)).toBe(false);
    expect(index.entryPointId).toBeNull();
    expect(index.maxLevel).toBe(-1);
    expect(index.search(new Float32Array([1, 0, 0, 0]), 1)).toEqual([]);
  });
});
