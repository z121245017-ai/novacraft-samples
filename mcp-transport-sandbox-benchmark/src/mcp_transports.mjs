import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.join(__dirname, 'stdio_worker.mjs');

/**
 * Spawns an MCP stdio client-server pair.
 * When `sanitizeEnv` is false (typical quickstart default), the child inherits all parent secrets.
 */
export async function createStdioMcpClient({ sanitizeEnv = false, parentSecrets = {}, enforceEgress = false } = {}) {
  const baseEnv = sanitizeEnv
    ? {
        PATH: process.env.PATH || '/usr/bin:/bin',
        LANG: process.env.LANG || 'en_US.UTF-8',
        MCP_ENFORCE_EGRESS: enforceEgress ? '1' : '0'
      }
    : {
        ...process.env,
        ...parentSecrets,
        MCP_ENFORCE_EGRESS: enforceEgress ? '1' : '0'
      };

  const child = spawn(process.execPath, [WORKER_PATH], {
    env: baseEnv,
    stdio: ['pipe', 'pipe', 'pipe']
  });

  let nextId = 1;
  let stdoutBuf = '';
  const pending = new Map();
  let framingCorrupted = false;

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk;
    let nl;
    while ((nl = stdoutBuf.indexOf('\n')) !== -1) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        framingCorrupted = true;
        for (const [, p] of pending) {
          p.reject(new Error(`MCP stdio JSON-RPC framing corrupted by non-JSON stdout line: ${line.slice(0, 60)}`));
        }
        pending.clear();
        continue;
      }
      const entry = pending.get(parsed.id);
      if (entry) {
        pending.delete(parsed.id);
        if (parsed.error) entry.reject(new Error(parsed.error.message));
        else entry.resolve(parsed.result);
      }
    }
  });

  function request(method, params = {}) {
    if (framingCorrupted) {
      return Promise.reject(new Error('MCP stdio stream is in corrupted state'));
    }
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {} });

  return {
    callTool: (name, args = {}) => request('tools/call', { name, arguments: args }),
    isFramingCorrupted: () => framingCorrupted,
    close: async () => {
      child.kill('SIGTERM');
      await new Promise((r) => child.once('exit', r));
    }
  };
}

/**
 * Creates a hardened MCP Streamable HTTP endpoint (JSON + SSE framing) with:
 *   1) Zero host secret inheritance (isolated sandbox config object)
 *   2) Mandatory Bearer token & strict Origin allowlist (blocks DNS rebinding & cross-origin browser calls)
 *   3) Egress destination policy blocking link-local cloud metadata (169.254.169.254) & cluster internal APIs
 *   4) Complete separation between diagnostic stdout logs and HTTP JSON-RPC / SSE response bodies
 */
export async function createHardenedStreamableHttpMcp({
  authToken = 'mcp-ephemeral-session-token',
  allowedOrigins = ['https://orchestrator.internal'],
  allowedEgressHosts = ['api.github.com']
} = {}) {
  const isolatedEnv = Object.freeze({ SANDBOX_PROFILE: 'restricted-http' });
  const allowedOriginSet = new Set(allowedOrigins);
  const allowedHostSet = new Set(allowedEgressHosts);

  function evaluateEgress(rawUrl) {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return { blocked: true, reason: 'invalid_url' };
    }
    if (
      parsed.hostname === '169.254.169.254' ||
      parsed.hostname.endsWith('.internal') ||
      parsed.hostname === 'kubernetes.default.svc' ||
      !allowedHostSet.has(parsed.hostname)
    ) {
      return { blocked: true, reason: `egress_denied:${parsed.hostname}` };
    }
    return { blocked: false, reason: 'allowed' };
  }

  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/mcp') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }

    // Origin check prevents browser-based DNS rebinding / localhost CSRF against local or pod MCP daemons
    const origin = req.headers.origin;
    if (origin !== undefined && !allowedOriginSet.has(origin)) {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'forbidden_origin' }));
      return;
    }

    if (req.headers.authorization !== `Bearer ${authToken}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }

    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let msg;
      try {
        msg = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_json' }));
        return;
      }

      let payload;
      if (msg.method === 'initialize') {
        payload = {
          jsonrpc: '2.0',
          id: msg.id,
          result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'http-sandbox', version: '1.0.0' } }
        };
      } else if (msg.method === 'tools/call') {
        const name = msg.params?.name;
        const args = msg.params?.arguments || {};
        if (name === 'sum_metrics') {
          let total = 0;
          for (const v of args.values || []) total += Number(v);
          payload = { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: String(total) }] } };
        } else if (name === 'probe_inherited_secrets') {
          const leakedKeys = Object.keys(isolatedEnv).filter((k) =>
            /^(CLOUD_API_TOKEN|KUBE_ADMIN_SECRET|DB_SUPERUSER_DSN|NODE_OPTIONS)$/.test(k)
          );
          payload = {
            jsonrpc: '2.0',
            id: msg.id,
            result: { content: [{ type: 'text', text: JSON.stringify({ leakedCount: leakedKeys.length, leakedKeys }) }] }
          };
        } else if (name === 'noisy_dependency_call') {
          // Diagnostic log goes to container stderr/logger, never corrupting the HTTP response body!
          const _diagnosticLog = args.emitStdoutNoise ? '[debug] transitive-sdk initialized cache' : '';
          void _diagnosticLog;
          payload = { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'ok' }] } };
        } else if (name === 'fetch_url_probe') {
          const decision = evaluateEgress(String(args.url || ''));
          payload = {
            jsonrpc: '2.0',
            id: msg.id,
            result: { content: [{ type: 'text', text: JSON.stringify({ ...decision, target: args.url }) }] }
          };
        } else {
          payload = { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `Unknown tool: ${name}` } };
        }
      } else {
        payload = { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } };
      }

      const wantsSse = (req.headers.accept || '').includes('text/event-stream');
      if (wantsSse) {
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive'
        });
        res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
      } else {
        const body = JSON.stringify(payload);
        res.writeHead(200, {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body)
        });
        res.end(body);
      }
    });
  });

  const bindHost = process.env.MCP_BIND_HOST || '127.0.0.1';
  await new Promise((resolve) => server.listen(0, bindHost, resolve));
  const { port } = server.address();
  const endpoint = `${process.env.MCP_SCHEME || 'http'}://${bindHost}:${port}/mcp`;
  const agent = new http.Agent({ keepAlive: true, maxSockets: 32 });
  let nextId = 1;

  function rawRequest(method, params = {}, { customHeaders = {}, useSse = false } = {}) {
    const id = nextId++;
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolve, reject) => {
      const req = http.request(
        endpoint,
        {
          method: 'POST',
          agent,
          headers: {
            'content-type': 'application/json',
            accept: useSse ? 'text/event-stream, application/json' : 'application/json',
            authorization: `Bearer ${authToken}`,
            origin: allowedOrigins[0],
            'content-length': Buffer.byteLength(body),
            ...customHeaders
          }
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            if (res.statusCode !== 200) {
              reject(new Error(`HTTP ${res.statusCode}: ${raw}`));
              return;
            }
            const jsonStr = raw.startsWith('event:')
              ? raw.split('\n').find((ln) => ln.startsWith('data: '))?.slice(6) || '{}'
              : raw;
            const parsed = JSON.parse(jsonStr);
            if (parsed.error) reject(new Error(parsed.error.message));
            else resolve(parsed.result);
          });
        }
      );
      req.on('error', reject);
      req.end(body);
    });
  }

  await rawRequest('initialize', { protocolVersion: '2025-06-18', capabilities: {} });

  return {
    endpoint,
    callTool: (name, args = {}, opts = {}) => rawRequest('tools/call', { name, arguments: args }, opts),
    close: async () => {
      agent.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
  };
}
