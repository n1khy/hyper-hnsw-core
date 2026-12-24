import { describe, it, expect } from 'vitest';
import { HyperHNSW } from '../src/core/hnsw.js';
import { assertFiniteVector, sanitizeVector, ValueError } from '../src/utils/validation.js';
import { serializeToBuffer, deserializeFromBuffer } from '../src/storage/binary-serializer.js';

describe('HyperHNSW Input Validation & Edge-Case Guards', () => {
  it('should reject invalid dimensions in constructor', () => {
    expect(() => new HyperHNSW({ dimensions: 0 })).toThrow(RangeError);
    expect(() => new HyperHNSW({ dimensions: -4 })).toThrow(RangeError);
    expect(() => new HyperHNSW({ dimensions: 2.5 })).toThrow(RangeError);
    expect(() => new HyperHNSW({ dimensions: NaN })).toThrow(RangeError);
  });

  it('should return empty array when searching an empty index', () => {
    const index = new HyperHNSW({ dimensions: 3 });
    expect(index.search(new Float32Array([1, 2, 3]), 5)).toEqual([]);
  });

  it('should return empty array for non-positive or non-finite k', () => {
    const index = new HyperHNSW({ dimensions: 3 });
    index.insert(0, new Float32Array([1, 2, 3]));
    expect(index.search(new Float32Array([1, 2, 3]), 0)).toEqual([]);
    expect(index.search(new Float32Array([1, 2, 3]), -2)).toEqual([]);
    expect(index.search(new Float32Array([1, 2, 3]), NaN)).toEqual([]);
  });

  it('should handle k greater than index size cleanly', () => {
    const index = new HyperHNSW({ dimensions: 2 });
    index.insert(0, new Float32Array([0, 0]));
    index.insert(1, new Float32Array([1, 0]));
    index.insert(2, new Float32Array([0, 1]));

    const results = index.search(new Float32Array([0, 0]), 10);
    expect(results.length).toBe(3);
    expect(results[0].id).toBe(0);
  });

  it('should throw RangeError on dimension mismatch for insert and search', () => {
    const index = new HyperHNSW({ dimensions: 3 });
    expect(() => index.insert(0, new Float32Array([1, 2]))).toThrow(RangeError);
    expect(() => index.search(new Float32Array([1, 2, 3, 4]), 1)).toThrow(RangeError);
  });

  it('should reject NaN, Infinity, and -Infinity in Float32Array vectors', () => {
    const index = new HyperHNSW({ dimensions: 3 });
    expect(() => index.insert(0, new Float32Array([1, NaN, 3]))).toThrow(ValueError);
    expect(() => index.insert(1, new Float32Array([1, Infinity, 3]))).toThrow(ValueError);
    expect(() => index.insert(2, new Float32Array([1, -Infinity, 3]))).toThrow(ValueError);

    index.insert(0, new Float32Array([1, 2, 3]));
    expect(() => index.search(new Float32Array([NaN, 2, 3]), 1)).toThrow(ValueError);
    expect(() => index.search(new Float32Array([1, Infinity, 3]), 1)).toThrow(ValueError);
    expect(() => index.search(new Float32Array([1, -Infinity, 3]), 1)).toThrow(ValueError);

    expect(() => assertFiniteVector(new Float32Array([1, NaN]))).toThrow(ValueError);
    expect(() => sanitizeVector(new Float32Array([1, Infinity, 3]), 3)).toThrow(ValueError);
  });

  it('should preserve search results across binary serialize/deserialize round-trip', () => {
    const index = new HyperHNSW({ dimensions: 4, M: 8, efConstruction: 32, efSearch: 16 });
    index.insert(0, new Float32Array([0, 0, 0, 0]));
    index.insert(1, new Float32Array([1, 0, 0, 0]));
    index.insert(2, new Float32Array([0, 5, 0, 0]));

    const buf = serializeToBuffer(index);
    const restored = deserializeFromBuffer(buf);

    expect(restored.count).toBe(3);
    const res = restored.search(new Float32Array([0.1, 0, 0, 0]), 2);
    expect(res.map(r => r.id)).toEqual([0, 1]);
  });
});
