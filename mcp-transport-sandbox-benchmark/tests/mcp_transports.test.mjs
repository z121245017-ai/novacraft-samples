import test from 'node:test';
import assert from 'node:assert/strict';
import { createStdioMcpClient, createHardenedStreamableHttpMcp } from '../src/mcp_transports.mjs';

const SIMULATED_HOST_SECRETS = {
  CLOUD_API_TOKEN: 'DUMMY_CLOUD_TOKEN_FOR_TEST_ONLY',
  KUBE_ADMIN_SECRET: 'DUMMY_KUBE_SECRET_FOR_TEST_ONLY',
  DB_SUPERUSER_DSN: 'postgres://readonly:DUMMY@db.example.invalid:5432/app'
};

test('Default unguarded stdio MCP leaks all parent environment secrets into child tool process', async () => {
  const client = await createStdioMcpClient({ sanitizeEnv: false, parentSecrets: SIMULATED_HOST_SECRETS });
  try {
    const res = await client.callTool('probe_inherited_secrets');
    const data = JSON.parse(res.content[0].text);
    assert.equal(data.leakedCount, 3);
  } finally {
    await client.close();
  }
});

test('Sanitized stdio strips parent secrets, but non-JSON stdout noise still corrupts JSON-RPC framing', async () => {
  const client = await createStdioMcpClient({ sanitizeEnv: true, parentSecrets: SIMULATED_HOST_SECRETS });
  try {
    const secretProbe = await client.callTool('probe_inherited_secrets');
    assert.equal(JSON.parse(secretProbe.content[0].text).leakedCount, 0);

    await assert.rejects(
      () => client.callTool('noisy_dependency_call', { emitStdoutNoise: true }),
      /framing corrupted/i
    );
    assert.equal(client.isFramingCorrupted(), true);
  } finally {
    await client.close();
  }
});

test('Hardened Streamable HTTP MCP isolates secrets, survives stdout noise, supports SSE, and blocks SSRF + bad Origin', async () => {
  const mcp = await createHardenedStreamableHttpMcp({
    authToken: 'SAMPLE_SESSION_BEARER_0000000000000000',
    allowedOrigins: ['https://orchestrator.internal'],
    allowedEgressHosts: ['api.github.com']
  });
  try {
    // 1) Zero secret inheritance
    const secretRes = await mcp.callTool('probe_inherited_secrets');
    assert.equal(JSON.parse(secretRes.content[0].text).leakedCount, 0);

    // 2) Diagnostic stdout noise does not break JSON or SSE framing
    const noisyJson = await mcp.callTool('noisy_dependency_call', { emitStdoutNoise: true });
    assert.equal(noisyJson.content[0].text, 'ok');
    const noisySse = await mcp.callTool('sum_metrics', { values: [10, 20, 30] }, { useSse: true });
    assert.equal(noisySse.content[0].text, '60');

    // 3) Blocks DNS-rebinding / rogue browser Origin
    await assert.rejects(
      () => mcp.callTool('sum_metrics', { values: [1, 2] }, { customHeaders: { origin: 'https://evil.example' } }),
      /HTTP 403/
    );

    // 4) Blocks unauthorized Bearer token
    await assert.rejects(
      () => mcp.callTool('sum_metrics', { values: [1, 2] }, { customHeaders: { authorization: 'Bearer wrong' } }),
      /HTTP 401/
    );

    // 5) Blocks cloud instance metadata SSRF (169.254.169.254) while permitting allowlisted host
    const metaProbe = await mcp.callTool('fetch_url_probe', { url: 'http://169.254.169.254/latest/meta-data/' });
    assert.equal(JSON.parse(metaProbe.content[0].text).blocked, true);

    const ghProbe = await mcp.callTool('fetch_url_probe', { url: 'https://api.github.com/repos' });
    assert.equal(JSON.parse(ghProbe.content[0].text).blocked, false);
  } finally {
    await mcp.close();
  }
});
