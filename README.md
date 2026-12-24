# HyperHNSW Core

Hierarchical Navigable Small World (HNSW) approximate nearest neighbor vector index in TypeScript, with distance kernels, scalar/product/binary quantization, filtered search, diagnostics, and binary serialization.

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

## Install

```bash
npm install hyper-hnsw-core
```

## Usage

```typescript
import { HyperHNSW } from 'hyper-hnsw-core';

const index = new HyperHNSW({
  dimensions: 128,
  metric: 'squared-euclidean',
  M: 16,
  efConstruction: 64,
  efSearch: 32,
});

const vector = new Float32Array(128).fill(0.5);
index.insert(1, vector);

const results = index.search(vector, 10);
// [{ id: 1, distance: 0, score: 1 }]

index.delete(1);
```

Supported `metric` values: `'euclidean' | 'l2' | 'squared-euclidean' | 'dot' | 'cosine' | 'manhattan' | 'chebyshev'`.

## Exported Modules

All exports are re-exported from `src/index.ts`:

- **Core:** `HyperHNSW`, insert, delete, greedy/beam search, heuristic, batch, range search, vector normalization
- **Distance:** Euclidean, squared Euclidean, cosine, dot product, Manhattan, Chebyshev, Hamming, unrolled kernels
- **Quantization:** SQ8 (`sq8`), 4-bit scalar (`scalar-4bit`), binary, product (`product-quant`), residual (`residual-quant`), asymmetric distance
- **Graph & Heap:** `GraphLayer`, `HNSWNode`, `ProbabilisticLevelGenerator`, `FastVisitedSet`, pruning, bidirectional edges, min/max heaps, bounded queue
- **Search & Filter:** predicate filter, bitmap filter, beam search, hybrid reranker, dynamic `ef`
- **Index & Mutation:** entry-point manager, layer cloner, IVF coarse clustering, parallel insert, compaction
- **Storage:** binary format & serializer, mmap format, checksum guard
- **Diagnostics & Metrics:** health, stats, graph metrics, recall evaluation
- **Utils:** validation, seeded random generation, fast math helpers

## Development

```bash
npm run build   # Compile TypeScript to dist/
npm test        # Run Vitest suite (tests/**/*.test.ts)
npm run bench   # Run Recall@10 benchmark via dist/bin/cli.js
```

## License

Apache License 2.0 © [n1khy](https://github.com/n1khy). See [LICENSE](LICENSE) and [NOTICE](NOTICE).

---

### Why this exists (Research Notes)

Finding the closest match among thousands of vectors by checking every single one is like reading a whole dictionary from page one to find the word "orange." A layered graph lets you take big highway jumps first and street-level steps only at the end. These notes cover the two tricks that keep it fast inside tight browser RAM: shrinking floats down to 8-bit integers and tracking visited nodes with a zero-allocation stamp array.

→ [Read the HNSW Vector Search write-up on Lunar Paradox Labs](https://labs.lunarparadox.com/hyper-hnsw-core)  
More write-ups: [labs.lunarparadox.com](https://labs.lunarparadox.com/) · Free browser tools: [products.lunarparadox.com](https://products.lunarparadox.com/)
