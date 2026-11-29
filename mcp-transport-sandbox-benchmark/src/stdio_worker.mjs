/**
 * Minimal, standards-aligned MCP JSON-RPC 2.0 Child Worker for stdio transport benchmarks.
 * Supports tools/call probes for environment inspection, stdout framing noise, and outbound policy checks.
 */
import readline from 'node:readline';

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

function handleCall(name, args = {}) {
  if (name === 'sum_metrics') {
    const values = Array.isArray(args.values) ? args.values : [];
    let total = 0;
    for (const v of values) total += Number(v);
    return { content: [{ type: 'text', text: String(total) }] };
  }

  if (name === 'probe_inherited_secrets') {
    const leakedKeys = Object.keys(process.env).filter((k) =>
      /^(CLOUD_API_TOKEN|KUBE_ADMIN_SECRET|DB_SUPERUSER_DSN|NODE_OPTIONS)$/.test(k)
    );
    return {
      content: [{ type: 'text', text: JSON.stringify({ leakedCount: leakedKeys.length, leakedKeys }) }]
    };
  }

  if (name === 'noisy_dependency_call') {
    // Simulates a transitive dependency writing debug text directly to stdout
    if (args.emitStdoutNoise) {
      process.stdout.write('[debug] transitive-sdk initialized cache\n');
    }
    return { content: [{ type: 'text', text: 'ok' }] };
  }

  if (name === 'fetch_url_probe') {
    const target = String(args.url || '');
    // Default unguarded stdio worker has no egress policy wrapper unless explicitly enforced
    const blocked = process.env.MCP_ENFORCE_EGRESS === '1' && /169\.254\.169\.254|kubernetes\.default/.test(target);
    return {
      content: [{ type: 'text', text: JSON.stringify({ blocked, target }) }]
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.method === 'initialize') {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'stdio-bench', version: '1.0.0' } }
      }) + '\n'
    );
    return;
  }
  if (msg.method === 'tools/call') {
    try {
      const result = handleCall(msg.params?.name, msg.params?.arguments);
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n');
    } catch (err) {
      process.stdout.write(
        JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: err.message } }) + '\n'
      );
    }
  }
});
