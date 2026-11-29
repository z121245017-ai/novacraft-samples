# PostgreSQL `BIGINT` & Snowflake Primary-Key Corruption in Node.js: Empirical Benchmark (`JSON.parse` vs. V8 `context.source` vs. Lexical Scanner)

When PostgreSQL serializes `BIGINT` (`int8`) columns or `BIGINT[]` arrays via `row_to_json()`, `to_jsonb()`, PostgREST, or `wal2json` logical replication streams, it emits valid RFC 8259 unquoted integers up to `9,223,372,036,854,775,807` (`2^63 - 1`).

In JavaScript/TypeScript consumers, standard `JSON.parse()` maps every JSON number to an IEEE-754 `binary64` float (`Number.MAX_SAFE_INTEGER = 9,007,199,254,740,991`, `2^53 - 1`). Any 64-bit Snowflake ID or high-watermark `BIGSERIAL` key above `2^53 - 1` is **silently rounded without throwing an error**—causing distinct database rows (for example `1862483910482910212` and `1862483910482910213`) to collide on `1862483910482910200`.

This self-contained, zero-dependency repository benchmarks four concrete ingestion strategies on **Node.js `v24.14.1` (V8 `13.6.233.17-node.44`, Apple M5 Pro `darwin arm64`)**:

1. **Standard `JSON.parse(raw)`** — C++ fast-path baseline; silently corrupts 64-bit `BIGINT` keys and `BIGINT[]` elements.
2. **Regex Pre-Quoting (`raw.replace(/:\s*(-?\d{16,})(?=\s*[,}\]])/g, ':"$1"')`)** — Common workaround; misses bare `BIGINT[]` array items (`[1862483910482910212, ...]`) and corrupts/crashes string fields containing embedded JSON or SQL audit logs.
3. **V8 Native ES2026 `JSON.parse` + `context.source`** — Uses TC39 *JSON.parse source text access* (`reviver(key, value, context)`) to inspect `context.source` and preserve exact 64-bit integers (`BigInt` or canonical decimal string) with zero string-literal false positives.
4. **Zero-Dependency Single-Pass Lexical Scanner (No Reviver)** — Tracks JSON string/escape state in a single UTF-16 pass, quotes only out-of-range integer tokens outside string literals (including `BIGINT[]` elements), and invokes fast-path `JSON.parse` **without** crossing the V8 C++ -> JS reviver callback boundary on every key.

---

## Live Measured Results (Node.js `v24.14.1` / V8 `13.6` on Apple M5 Pro)

### 1. Medium PostgREST Page (`250 rows`, `80.8 KiB`, `400` iterations)

| Strategy | Ops/sec | Throughput (MB/s) | p50 (ms) | p95 (ms) | p99 (ms) | PK Collisions | `BIGINT[]` Collisions |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1. Standard `JSON.parse` (IEEE-754 baseline) | 10,796 | 851.4 | 0.0867 | 0.1242 | 0.1863 | **248 / 250** | **248 / 250** |
| 2. Regex Pre-Quote (`/:(\d{16,})/g`) | 7,017 | 553.4 | 0.1325 | 0.1869 | 0.3238 | 0 | **248 / 250** |
| 3. V8 ES2026 `JSON.parse` + `context.source` | 1,519 | 119.8 | 0.6178 | 0.9679 | 1.1192 | **0** | **0** |
| 4. Zero-Dep Lexical Scanner (no reviver) | **4,273** | **337.0** | **0.2210** | **0.3101** | **0.5138** | **0** | **0** |

### 2. Large Logical Replication / `wal2json` Batch (`2,500 rows`, `807.5 KiB`, `60` iterations)

| Strategy | Ops/sec | Throughput (MB/s) | p50 (ms) | p95 (ms) | p99 (ms) | PK Collisions | `BIGINT[]` Collisions |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1. Standard `JSON.parse` (IEEE-754 baseline) | 1,112 | 876.9 | 0.8395 | 1.2610 | 1.3942 | **2,489 / 2,500** | **2,489 / 2,500** |
| 2. Regex Pre-Quote (`/:(\d{16,})/g`) | 695 | 548.2 | 1.3329 | 1.9589 | 2.2853 | 0 | **2,489 / 2,500** |
| 3. V8 ES2026 `JSON.parse` + `context.source` | 154 | 121.8 | 6.4923 | 6.8962 | 7.9777 | **0** | **0** |
| 4. Zero-Dep Lexical Scanner (no reviver) | **388** | **306.1** | **2.4175** | **3.0833** | **4.9598** | **0** | **0** |

### Key Engineering Findings

1. **Why V8 `context.source` drops from `851 MB/s` to `120 MB/s` (`~7.1x` overhead vs raw `JSON.parse`)**: Passing any JavaScript `reviver` function forces V8 to invoke the JS callback for *every single property and array element* in the parsed object graph (11 callbacks per row × 2,500 rows = 27,500 C++-to-JS transitions per batch), even when 80% of fields are strings or booleans.
2. **Why the single-pass lexical scanner achieves `2.8x` higher throughput (`337 MB/s` vs `120 MB/s`) with identical accuracy**: Scanning ASCII/UTF-16 code units in JS and rewriting only `>=16`-digit integer tokens outside string literals allows V8's SIMD-optimized C++ `JSON.parse` to materialize the entire object tree in one native pass with **zero reviver transitions**.
3. **When to prefer each**:
   - Control the SQL query? Cast 64-bit keys explicitly in PostgreSQL (`posting_id::text`, see `src/sql_patterns.sql`).
   - Consuming external webhooks / small CDC events (`< 10 KiB`) on Node 22+? Native `JSON.parse` with `context.source` requires 12 lines of zero-dependency code (`0.014 ms` `p50` for 5 rows).
   - High-throughput CDC / PostgREST batch ingestion (`> 50 KiB` payloads)? Pre-tokenizing unsafe integer literals without a reviver cuts `p50` latency by `63%` while preserving `BIGINT[]` arrays and string literals.

---

## Reproduce in 5 Seconds

Requires Node.js `>= 21.0.0` (zero `npm install` needed):

```bash
node --test tests/parsers.test.mjs
node src/benchmark.mjs
```

## Repository Layout

- `src/parsers.mjs` — All four parsing implementations (`parseNaiveJson`, `parseRegexPreQuote`, `parseV8ContextSource`, `parseLexicalSafeJson`).
- `src/benchmark.mjs` — Deterministic payload generator + latency/throughput/collision harness.
- `src/sql_patterns.sql` — Companion PostgreSQL 16/17 `row_to_json` vs `jsonb_build_object` casting reference.
- `tests/parsers.test.mjs` — Edge-case test suite (`±9007199254740991`, `PG_INT64_MAX`, `PG_INT64_MIN`, `BIGINT[]`, scientific floats, and embedded JSON audit strings).
- `results/latest_benchmark.json` — Raw JSON output captured on Node.js `v24.14.1` (Apple M5 Pro).
