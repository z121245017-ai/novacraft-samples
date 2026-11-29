# Isolating Model Context Protocol (MCP) Servers in Cloud-Native Workloads: `stdio` vs. Hardened Streamable HTTP Benchmark

Most Model Context Protocol (MCP) quickstarts launch tool servers as local child processes over `stdio` (`child_process.spawn`). While convenient on a single developer laptop, running `stdio` MCP tool servers inside multi-tenant agent orchestrators or Kubernetes pods introduces severe security and reliability hazards:

1. **Implicit Credential Inheritance**: Unless `env` is explicitly stripped, `spawn()` hands every orchestrator secret (`KUBECONFIG`, database DSNs, cloud API keys, `NODE_OPTIONS`) directly to third-party tool processes.
2. **Protocol Framing Fragility**: Any transitive dependency that writes a single diagnostic line to `stdout` (`console.log(...)`) permanently corrupts the newline-delimited JSON-RPC `stdio` stream.
3. **Shared Filesystem & Network Blast Radius**: Local `stdio` children share the orchestrator pod's root filesystem, service-account token mount, and unrestricted egress to cloud metadata (`169.254.169.254`).

This zero-dependency Node.js 24 benchmark suite empirically measures **both the security control surface and the exact microsecond latency cost** of migrating from `stdio` child processes to a **Hardened Streamable HTTP (`POST /mcp` JSON + SSE) Sandbox** backed by Kubernetes `Pod` `securityContext` and `NetworkPolicy` isolation.

---

## Live Measured Results (Node.js `v24.14.1` / V8 `13.6` on Apple M5 Pro)

500 sequential `tools/call` round-trips + 500 concurrent burst calls (`25 batches × 20 parallel requests`) + 6 live exploit/reliability probes:

| Transport Profile | Cold Start (ms) | `p50` Latency (µs) | `p95` Latency (µs) | `p99` Latency (µs) | Concurrent Burst (req/s) | Security Controls Passed |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1. Default `stdio` Child Process (Quickstart) | 24.99 | 17 | 70 | 211 | 363,427 | **1 / 6** |
| 2. Sanitized `stdio` (Allowlisted `env` + Egress Hook) | 23.24 | 18 | 52 | 175 | 364,000 | **3 / 6** |
| 3. Hardened Streamable HTTP Sandbox (Keep-Alive) | **7.07** | **89** | **173** | **291** | **23,078** | **6 / 6** |

### 6-Point Isolation & Reliability Matrix

| Probe / Control | Default `stdio` | Sanitized `stdio` | Hardened Streamable HTTP + K8s Policy |
| :--- | :---: | :---: | :---: |
| 1. Parent Orchestrator Secret Isolation (`env`) | FAIL (leaks all) | PASS | PASS |
| 2. Transitive Dependency `stdout` Noise Resilience | FAIL (stream crash) | FAIL (stream crash) | PASS (HTTP body isolated) |
| 3. Browser / DNS-Rebinding `Origin` Allowlist Guard | PASS (pipe-only) | PASS (pipe-only) | PASS (`403` on untrusted `Origin`) |
| 4. Per-Request `Bearer` Session Authentication | FAIL (none) | FAIL (none) | PASS (`401` on invalid token) |
| 5. Cloud Metadata (`169.254.169.254`) SSRF Block | FAIL | PASS (app-layer only) | PASS (app + K8s `NetworkPolicy`) |
| 6. Independent RootFS & `automountServiceAccountToken: false` | FAIL (shared pod) | FAIL (shared pod) | PASS (`k8s-mcp-sandbox-pod.yaml`) |

### Key Architectural Takeaways

- **Only `+72 µs` (`0.072 ms`) per tool call for full network & container isolation**: Moving from raw UNIX pipes (`17 µs` `p50`) to Keep-Alive Streamable HTTP (`89 µs` `p50`, `291 µs` `p99`) adds less than one-tenth of a millisecond—completely invisible inside an 800–2,500 ms LLM tool-use turn.
- **Faster session attachment (`7.07 ms` vs `24.99 ms`)**: Attaching an agent session to a pre-warmed, non-root Streamable HTTP pod avoids spawning a fresh Node/Python runtime per user conversation.
- **Zero `stdout` framing outages**: HTTP/SSE decouples JSON-RPC response bodies from container `stdout`/`stderr` logging pipelines.

---

## Reproduce in 5 Seconds

Requires Node.js `>= 20.0.0` (zero external npm packages required):

```bash
node --test tests/mcp_transports.test.mjs
node src/security_and_latency_bench.mjs
```

## Repository Layout

- `src/stdio_worker.mjs` — Standards-aligned JSON-RPC 2.0 `stdio` MCP worker supporting secret, `stdout` noise, and egress probes.
- `src/mcp_transports.mjs` — `createStdioMcpClient` (default vs sanitized) and `createHardenedStreamableHttpMcp` (JSON + SSE framing, `Origin` & `Bearer` guards, egress allowlist).
- `src/k8s-mcp-sandbox-pod.yaml` — Drop-in Kubernetes `Pod` + zero-trust `NetworkPolicy` manifest for K3s / Civo Kubernetes clusters (`runAsNonRoot`, `readOnlyRootFilesystem`, `drop: ["ALL"]`, `169.254.169.254/32` egress block).
- `src/security_and_latency_bench.mjs` — Automated 6-probe security evaluator + sequential/concurrent latency benchmark.
- `tests/mcp_transports.test.mjs` — `node:test` verification suite.
- `results/latest_benchmark.json` — Raw benchmark measurements captured on Node.js `v24.14.1` (Apple M5 Pro).
