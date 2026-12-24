import { describe, it, expect } from 'vitest';
import { HyperHNSW } from '../src/core/hnsw.js';
import { serializeToBuffer, deserializeFromBuffer } from '../src/storage/binary-serializer.js';
import { TopKRecallEvaluator } from '../src/metric/recall-eval.js';

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function randomVector(rng: () => number, dim: number): Float32Array {
  const vec = new Float32Array(dim);
  for (let d = 0; d < dim; d++) {
    vec[d] = rng() * 2 - 1;
  }
  return vec;
}

function bruteForceTopK(
  live: Map<number, Float32Array>,
  query: Float32Array,
  distanceFn: (a: Float32Array, b: Float32Array) => number,
  k: number
): number[] {
  const exact: Array<{ id: number; dist: number }> = [];
  for (const [id, vec] of live) {
    exact.push({ id, dist: distanceFn(query, vec) });
  }
  exact.sort((a, b) => a.dist - b.dist || a.id - b.id);
  return exact.slice(0, k).map((e) => e.id);
}

describe('Differential Fuzz & Snapshot Corruption Oracle', () => {
  it('maintains invariants and >= 90% Recall@10 over 450+ seeded random insert/delete/query ops', () => {
    const dim = 16;
    const k = 10;
    const totalOps = 450;
    const seeds = [0xdeadbeef, 0xc0ffee42];

    for (const seed of seeds) {
      const rng = createSeededRng(seed);
      const index = new HyperHNSW({
        dimensions: dim,
        M: 12,
        efConstruction: 80,
        efSearch: 80,
        metric: 'squared-euclidean',
      });

      const live = new Map<number, Float32Array>();
      const deleted = new Set<number>();
      let nextId = 0;
      let recallSum = 0;
      let recallCount = 0;

      for (let op = 0; op < totalOps; op++) {
        const roll = rng();

        if (roll < 0.55 || live.size < 15) {
          // Insert a new unique vector ID
          const id = nextId++;
          const vec = randomVector(rng, dim);
          index.insert(id, vec);
          live.set(id, vec);

          expect(index.has(id)).toBe(true);
        } else if (roll < 0.80) {
          // Delete a random live ID (or occasionally a deleted/missing ID)
          const sub = rng();
          if (sub < 0.8 && live.size > 0) {
            const liveIds = Array.from(live.keys());
            const victim =
              sub < 0.1 && index.entryPointId !== null && live.has(index.entryPointId)
                ? index.entryPointId
                : liveIds[Math.floor(rng() * liveIds.length)];

            expect(index.delete(victim)).toBe(true);
            live.delete(victim);
            deleted.add(victim);

            expect(index.has(victim)).toBe(false);
            expect(index.delete(victim)).toBe(false);
          } else if (deleted.size > 0) {
            const delIds = Array.from(deleted);
            const alreadyGone = delIds[Math.floor(rng() * delIds.length)];
            expect(index.has(alreadyGone)).toBe(false);
            expect(index.delete(alreadyGone)).toBe(false);
          } else {
            expect(index.has(999999)).toBe(false);
            expect(index.delete(999999)).toBe(false);
          }
        } else {
          // Query and verify all structural + differential invariants
          const query = randomVector(rng, dim);
          const results = index.search(query, k);

          // 1. No tombstoned IDs, no duplicate IDs, finite distances, non-decreasing order
          const seen = new Set<number>();
          let prevDist = -Infinity;
          for (const res of results) {
            expect(deleted.has(res.id)).toBe(false);
            expect(live.has(res.id)).toBe(true);
            expect(index.has(res.id)).toBe(true);
            expect(seen.has(res.id)).toBe(false);
            seen.add(res.id);

            expect(Number.isFinite(res.distance)).toBe(true);
            expect(res.distance).toBeGreaterThanOrEqual(prevDist);
            prevDist = res.distance;
          }

          expect(results.length).toBeLessThanOrEqual(Math.min(k, live.size));

          // 2. Spot-check random has(id) consistency
          const probeId = Math.floor(rng() * (nextId + 5));
          expect(index.has(probeId)).toBe(live.has(probeId));

          // 3. Measure Recall@10 against brute-force oracle
          if (live.size >= k) {
            const truth = bruteForceTopK(live, query, index.distanceFn, k);
            const retrieved = results.map((r) => r.id);
            recallSum += TopKRecallEvaluator.evaluate(truth, retrieved, k);
            recallCount++;
          }
        }
      }

      // Final sweep: verify every single ID ever allocated agrees on has(id)
      for (let id = 0; id < nextId; id++) {
        expect(index.has(id)).toBe(live.has(id));
      }

      // Final batch recall evaluation
      const finalQueries = 25;
      for (let q = 0; q < finalQueries; q++) {
        const query = randomVector(rng, dim);
        const results = index.search(query, k);
        const seen = new Set<number>();
        let prevDist = -Infinity;
        for (const res of results) {
          expect(deleted.has(res.id)).toBe(false);
          expect(seen.has(res.id)).toBe(false);
          seen.add(res.id);
          expect(res.distance).toBeGreaterThanOrEqual(prevDist);
          prevDist = res.distance;
        }
        if (live.size >= k) {
          const truth = bruteForceTopK(live, query, index.distanceFn, k);
          recallSum += TopKRecallEvaluator.evaluate(truth, results.map((r) => r.id), k);
          recallCount++;
        }
      }

      const meanRecall = recallSum / recallCount;
      expect(recallCount).toBeGreaterThan(0);
      expect(meanRecall).toBeGreaterThanOrEqual(0.9);
    }
  });

  it('round-trips snapshots with tombstones faithfully and rejects truncated or corrupted buffers cleanly', () => {
    const dim = 12;
    const rng = createSeededRng(0x12345678);
    const index = new HyperHNSW({
      dimensions: dim,
      M: 8,
      efConstruction: 64,
      efSearch: 64,
      metric: 'squared-euclidean',
    });

    for (let i = 0; i < 60; i++) {
      index.insert(i, randomVector(rng, dim));
    }

    const deletedIds = [0, 5, 12, 19, 33, 47];
    if (index.entryPointId !== null && !deletedIds.includes(index.entryPointId)) {
      deletedIds.push(index.entryPointId);
    }
    for (const id of deletedIds) {
      index.delete(id);
    }

    const snapshot = serializeToBuffer(index);
    const restored = deserializeFromBuffer(snapshot);

    expect(restored.dimensions).toBe(index.dimensions);
    expect(restored.count).toBe(index.count);
    expect(restored.M).toBe(index.M);
    expect(restored.entryPointId).toBe(index.entryPointId);
    expect(restored.maxLevel).toBe(index.maxLevel);

    for (let i = 0; i < 60; i++) {
      expect(restored.has(i)).toBe(index.has(i));
    }

    for (let q = 0; q < 10; q++) {
      const query = randomVector(rng, dim);
      const expected = index.search(query, 10);
      const actual = restored.search(query, 10);
      expect(actual.map((r) => r.id)).toEqual(expected.map((r) => r.id));
      for (const r of actual) {
        expect(deletedIds).not.toContain(r.id);
      }
    }

    // Truncation tests: every shorter prefix must throw cleanly
    expect(() => deserializeFromBuffer(new Uint8Array(0))).toThrow();
    for (let len = 1; len < snapshot.byteLength; len += len < 64 ? 1 : 37) {
      const truncated = snapshot.subarray(0, len);
      expect(() => deserializeFromBuffer(truncated)).toThrow();
    }
    // Just 1 byte short of full snapshot
    expect(() => deserializeFromBuffer(snapshot.subarray(0, snapshot.byteLength - 1))).toThrow();

    // Trailing garbage bytes must throw cleanly
    const withTrailing = new Uint8Array(snapshot.byteLength + 4);
    withTrailing.set(snapshot, 0);
    expect(() => deserializeFromBuffer(withTrailing)).toThrow();

    // Critical header corruptions must throw cleanly
    const badMagic = snapshot.slice();
    badMagic[0] ^= 0xff;
    expect(() => deserializeFromBuffer(badMagic)).toThrow();

    const badVersion = snapshot.slice();
    badVersion[4] ^= 0x02;
    expect(() => deserializeFromBuffer(badVersion)).toThrow();

    const zeroDim = snapshot.slice();
    new DataView(zeroDim.buffer, zeroDim.byteOffset, zeroDim.byteLength).setUint32(8, 0, true);
    expect(() => deserializeFromBuffer(zeroDim)).toThrow();

    const hugeCount = snapshot.slice();
    new DataView(hugeCount.buffer, hugeCount.byteOffset, hugeCount.byteLength).setUint32(32, 0xffffffff, true);
    expect(() => deserializeFromBuffer(hugeCount)).toThrow();

    const badEp = snapshot.slice();
    new DataView(badEp.buffer, badEp.byteOffset, badEp.byteLength).setInt32(36, 999999, true);
    expect(() => deserializeFromBuffer(badEp)).toThrow();

    const badLevel = snapshot.slice();
    // Node 0 starts at byte 48; level is at offset 48 + 4 = 52
    new DataView(badLevel.buffer, badLevel.byteOffset, badLevel.byteLength).setUint32(52, 0x00ffffff, true);
    expect(() => deserializeFromBuffer(badLevel)).toThrow();

    const badNeighborCount = snapshot.slice();
    // Node 0 neighbor count starts at 48 + 12 + dim * 4
    const ncOffset = 48 + 12 + dim * 4;
    new DataView(badNeighborCount.buffer, badNeighborCount.byteOffset, badNeighborCount.byteLength).setUint32(
      ncOffset,
      0xffffffff,
      true
    );
    expect(() => deserializeFromBuffer(badNeighborCount)).toThrow();

    // Random bit-flip fuzzing: must either throw an Error cleanly or deserialize without crashing
    for (let t = 0; t < 150; t++) {
      const corrupted = snapshot.slice();
      const pos = Math.floor(rng() * corrupted.byteLength);
      const bit = 1 << Math.floor(rng() * 8);
      corrupted[pos] ^= bit;

      try {
        const maybeIndex = deserializeFromBuffer(corrupted);
        const probe = randomVector(rng, maybeIndex.dimensions);
        const res = maybeIndex.search(probe, 5);
        expect(Array.isArray(res)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    }
  });
});
