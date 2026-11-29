import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  parseNaiveJson,
  parseRegexPreQuote,
  parseV8ContextSource,
  parseLexicalSafeJson
} from './parsers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function buildPgCdcBatch(rowCount) {
  const rows = [];
  const baseId = 1862483910482910200n;
  for (let i = 0; i < rowCount; i++) {
    const pk = baseId + BigInt(i + 1);
    const prevPk = pk - 1n;
    const acctId = 7391827364519283710n + BigInt(i % 97);
    rows.push(
      `{"posting_id":${pk},"account_id":${acctId},"parent_ids":[${prevPk},${pk}],` +
      `"amount_minor":${(i * 1375) % 950000},"currency":"USD","reconciled":${i % 2 === 0},` +
      `"shard":${i % 16},"table":"public.ledger_postings","op":"INSERT",` +
      `"audit_note":"wal_lsn=0/16B3748 ref_key=${pk} peer_hint=[${prevPk}]"}`
    );
  }
  return `{"batch_seq":9007199254740991,"tx_id":1862483999000111223,"rows":[${rows.join(',')}]}`;
}

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(4));
}

function verifyIntegrity(parsed, expectedRowCount) {
  const seenPks = new Set();
  const seenArraySecond = new Set();
  for (const r of parsed.rows) {
    seenPks.add(String(r.posting_id));
    seenArraySecond.add(String(r.parent_ids[1]));
  }
  return {
    pkCollisions: expectedRowCount - seenPks.size,
    arrayIdCollisions: expectedRowCount - seenArraySecond.size
  };
}

function runSuite(label, rowCount, iterations) {
  const payload = buildPgCdcBatch(rowCount);
  const bytes = Buffer.byteLength(payload, 'utf8');

  const strategies = [
    { name: '1. Standard JSON.parse (IEEE-754 baseline)', fn: (s) => parseNaiveJson(s) },
    { name: '2. Regex Pre-Quote (/:(\\d{16,})/g)', fn: (s) => parseRegexPreQuote(s) },
    { name: '3. V8 ES2026 JSON.parse + context.source', fn: (s) => parseV8ContextSource(s) },
    { name: '4. Zero-Dep Lexical Scanner (no reviver)', fn: (s) => parseLexicalSafeJson(s) }
  ];

  const results = [];
  for (const strat of strategies) {
    // Warmup
    let sampleOut = null;
    for (let w = 0; w < Math.min(40, iterations); w++) {
      sampleOut = strat.fn(payload);
    }
    const integrity = verifyIntegrity(sampleOut, rowCount);

    const samplesMs = [];
    const tStart = performance.now();
    for (let i = 0; i < iterations; i++) {
      const t0 = performance.now();
      strat.fn(payload);
      samplesMs.push(performance.now() - t0);
    }
    const totalMs = performance.now() - tStart;
    samplesMs.sort((a, b) => a - b);

    const opsPerSec = Math.round((iterations / totalMs) * 1000);
    const mbPerSec = Number((((bytes * iterations) / (1024 * 1024)) / (totalMs / 1000)).toFixed(1));

    results.push({
      strategy: strat.name,
      opsPerSec,
      throughputMBps: mbPerSec,
      p50Ms: percentile(samplesMs, 50),
      p95Ms: percentile(samplesMs, 95),
      p99Ms: percentile(samplesMs, 99),
      pkCollisions: integrity.pkCollisions,
      arrayIdCollisions: integrity.arrayIdCollisions
    });
  }

  return { label, rowCount, payloadBytes: bytes, iterations, results };
}

const report = {
  generatedAtUtc: new Date().toISOString(),
  runtime: {
    node: process.version,
    v8: process.versions.v8,
    platform: `${os.platform()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model || 'unknown'
  },
  workloads: [
    runSuite('Small CDC Event (5 rows)', 5, 4000),
    runSuite('Medium PostgREST Page (250 rows)', 250, 400),
    runSuite('Large Logical Replication Batch (2,500 rows)', 2500, 60)
  ]
};

const outDir = path.join(__dirname, '..', 'results');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'latest_benchmark.json'), JSON.stringify(report, null, 2) + '\n');

console.log(`Runtime: Node ${report.runtime.node} (V8 ${report.runtime.v8}) on ${report.runtime.cpu} (${report.runtime.platform})\n`);
for (const w of report.workloads) {
  console.log(`### ${w.label} — ${(w.payloadBytes / 1024).toFixed(1)} KiB (${w.iterations} iterations)`);
  console.log('| Strategy | Ops/sec | MB/s | p50 (ms) | p95 (ms) | p99 (ms) | PK Collisions | BIGINT[] Collisions |');
  console.log('| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const r of w.results) {
    console.log(
      `| ${r.strategy} | ${r.opsPerSec.toLocaleString('en-US')} | ${r.throughputMBps} | ${r.p50Ms} | ${r.p95Ms} | ${r.p99Ms} | ${r.pkCollisions} | ${r.arrayIdCollisions} |`
    );
  }
  console.log('');
}
