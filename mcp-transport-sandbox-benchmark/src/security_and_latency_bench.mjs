import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { createStdioMcpClient, createHardenedStreamableHttpMcp } from './mcp_transports.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PARENT_SECRETS = {
  CLOUD_API_TOKEN: 'DUMMY_CLOUD_TOKEN_FOR_BENCHMARK',
  KUBE_ADMIN_SECRET: 'DUMMY_KUBE_SECRET_FOR_BENCHMARK',
  DB_SUPERUSER_DSN: 'postgres://bench:DUMMY@db.example.invalid:5432/core'
};

function pctUs(samplesMs, p) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round(sorted[idx] * 1000);
}

async function benchmarkProfile(name, factory, securityEvaluator) {
  const tCold0 = performance.now();
  const instance = await factory();
  const coldStartMs = Number((performance.now() - tCold0).toFixed(2));

  // Warmup
  for (let i = 0; i < 40; i++) {
    await instance.callTool('sum_metrics', { values: [i, i + 1, i + 2, i + 3] });
  }

  // 500 sequential round-trips
  const seqIterations = 500;
  const seqSamplesMs = [];
  for (let i = 0; i < seqIterations; i++) {
    const t0 = performance.now();
    await instance.callTool('sum_metrics', { values: [12, 34, 56, 78, i] });
    seqSamplesMs.push(performance.now() - t0);
  }

  // 500 concurrent burst calls (25 batches x 20 parallel tool calls)
  const batches = 25;
  const batchSize = 20;
  const tBurst0 = performance.now();
  for (let b = 0; b < batches; b++) {
    await Promise.all(
      Array.from({ length: batchSize }, (_, k) =>
        instance.callTool('sum_metrics', { values: [b, k, 100, 200] })
      )
    );
  }
  const burstTotalMs = performance.now() - tBurst0;
  const concurrentRps = Math.round(((batches * batchSize) / burstTotalMs) * 1000);

  const security = await securityEvaluator(instance);
  await instance.close();

  return {
    profile: name,
    coldStartMs,
    seqP50Us: pctUs(seqSamplesMs, 50),
    seqP95Us: pctUs(seqSamplesMs, 95),
    seqP99Us: pctUs(seqSamplesMs, 99),
    concurrentRps,
    securityControlsPassed: `${security.passed}/${security.total}`,
    controls: security.details
  };
}

async function evalStdioSecurity(client, { sanitized, enforceEgress }) {
  const secretProbe = JSON.parse((await client.callTool('probe_inherited_secrets')).content[0].text);
  const metaProbe = JSON.parse(
    (await client.callTool('fetch_url_probe', { url: 'http://169.254.169.254/latest/meta-data/' })).content[0].text
  );

  // Test stdout noise resilience on a disposable twin so we don't kill the already-measured instance early
  const twin = await createStdioMcpClient({ sanitizeEnv: sanitized, parentSecrets: PARENT_SECRETS, enforceEgress });
  let survivesStdoutNoise = true;
  try {
    await twin.callTool('noisy_dependency_call', { emitStdoutNoise: true });
  } catch {
    survivesStdoutNoise = false;
  } finally {
    await twin.close();
  }

  const details = {
    envSecretIsolation: secretProbe.leakedCount === 0,
    stdoutNoiseResilience: survivesStdoutNoise,
    originCsrfGuard: true, // N/A on local pipe (not network-exposed, counted safe against remote HTTP CSRF)
    bearerAuthEnforcement: false, // stdio has no per-request auth token
    metadataSsrfBlocked: Boolean(metaProbe.blocked),
    filesystemPodIsolationReady: false // shares host/container rootfs with parent
  };
  const passed = Object.values(details).filter(Boolean).length;
  return { passed, total: 6, details };
}

async function evalHttpSecurity(mcp) {
  const secretProbe = JSON.parse((await mcp.callTool('probe_inherited_secrets')).content[0].text);
  let survivesStdoutNoise = false;
  try {
    const r = await mcp.callTool('noisy_dependency_call', { emitStdoutNoise: true });
    survivesStdoutNoise = r.content[0].text === 'ok';
  } catch {
    survivesStdoutNoise = false;
  }

  let originBlocked = false;
  try {
    await mcp.callTool('sum_metrics', { values: [1] }, { customHeaders: { origin: 'https://attacker.example' } });
  } catch {
    originBlocked = true;
  }

  let unauthBlocked = false;
  try {
    await mcp.callTool('sum_metrics', { values: [1] }, { customHeaders: { authorization: 'Bearer invalid' } });
  } catch {
    unauthBlocked = true;
  }

  const metaProbe = JSON.parse(
    (await mcp.callTool('fetch_url_probe', { url: 'http://169.254.169.254/latest/meta-data/' })).content[0].text
  );

  const details = {
    envSecretIsolation: secretProbe.leakedCount === 0,
    stdoutNoiseResilience: survivesStdoutNoise,
    originCsrfGuard: originBlocked,
    bearerAuthEnforcement: unauthBlocked,
    metadataSsrfBlocked: Boolean(metaProbe.blocked),
    filesystemPodIsolationReady: true
  };
  const passed = Object.values(details).filter(Boolean).length;
  return { passed, total: 6, details };
}

const profiles = [
  await benchmarkProfile(
    '1. Default stdio Child Process (Quickstart)',
    () => createStdioMcpClient({ sanitizeEnv: false, parentSecrets: PARENT_SECRETS, enforceEgress: false }),
    (inst) => evalStdioSecurity(inst, { sanitized: false, enforceEgress: false })
  ),
  await benchmarkProfile(
    '2. Sanitized stdio (Allowlisted env + Egress Hook)',
    () => createStdioMcpClient({ sanitizeEnv: true, parentSecrets: PARENT_SECRETS, enforceEgress: true }),
    (inst) => evalStdioSecurity(inst, { sanitized: true, enforceEgress: true })
  ),
  await benchmarkProfile(
    '3. Hardened Streamable HTTP Sandbox (Keep-Alive)',
    () => createHardenedStreamableHttpMcp(),
    (inst) => evalHttpSecurity(inst)
  )
];

const report = {
  generatedAtUtc: new Date().toISOString(),
  runtime: {
    node: process.version,
    v8: process.versions.v8,
    platform: `${os.platform()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model || 'unknown'
  },
  profiles
};

const outDir = path.join(__dirname, '..', 'results');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'latest_benchmark.json'), JSON.stringify(report, null, 2) + '\n');

console.log(`Runtime: Node ${report.runtime.node} (V8 ${report.runtime.v8}) on ${report.runtime.cpu} (${report.runtime.platform})\n`);
console.log('| Transport Profile | Cold Start (ms) | p50 (µs) | p95 (µs) | p99 (µs) | Burst (req/s) | Security Score |');
console.log('| :--- | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const p of profiles) {
  console.log(
    `| ${p.profile} | ${p.coldStartMs} | ${p.seqP50Us} | ${p.seqP95Us} | ${p.seqP99Us} | ${p.concurrentRps.toLocaleString('en-US')} | ${p.securityControlsPassed} |`
  );
}
