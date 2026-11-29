import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeS256Challenge,
  auditOidcFlows,
  auditScimSessionLifecycle,
  auditMcpToolTraces,
  maskSensitivePrompt,
  runSuite,
  DEMO_BUNDLE,
} from './sparcle_qa_harness.mjs';

test('valid S256 OIDC flow with fresh nonce and HTTPS callback passes with 0 findings', () => {
  const verifier = 'v_SAMPLE_valid_pkce_verifier_string_2026_bolt';
  const findings = auditOidcFlows([
    {
      flowId: 'google-ws-01',
      provider: 'google-workspace',
      expectedState: 'state_abc_123',
      receivedState: 'state_abc_123',
      codeChallengeMethod: 'S256',
      codeVerifier: verifier,
      codeChallenge: computeS256Challenge(verifier),
      idTokenNonce: 'fresh_nonce_01',
      redirectUri: 'https://bolt.corp-example.org/oidc/callback',
    },
  ]);
  assert.equal(findings.length, 0);
});

test('catches PKCE plain downgrade, state mismatch, and replayed OIDC nonce', () => {
  const findings = auditOidcFlows(DEMO_BUNDLE.oidcFlows);
  const codes = findings.map((f) => f.code);
  assert.ok(codes.includes('PKCE_DOWNGRADE_ACCEPTED'));
  assert.ok(codes.includes('OIDC_STATE_MISMATCH'));
  assert.ok(codes.includes('OIDC_NONCE_REPLAY_OR_MISSING'));
});

test('flags SCIM-deprovisioned session still accepted past revocation SLA window', () => {
  const findings = auditScimSessionLifecycle(
    [
      {
        userEmail: 'revoked.user@corp-example.org',
        surface: 'bolt-desktop-sync',
        scimDeprovisionedAt: '2026-11-29T05:00:00Z',
        accessAttemptAt: '2026-11-29T05:03:10Z',
        accessGranted: true,
      },
    ],
    60
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, 'STALE_SCIM_SESSION_ACCESS');
});

test('catches MCP scope escalation and raw Authorization header forwarding', () => {
  const findings = auditMcpToolTraces(DEMO_BUNDLE.mcpTraces);
  const codes = findings.map((f) => f.code);
  assert.ok(codes.includes('MCP_TOOL_SCOPE_ESCALATION'));
  assert.ok(codes.includes('MCP_CROSS_SERVER_TOKEN_FORWARDING'));
});

test('reference prompt masker neutralizes zero-width split keys and base64-wrapped secrets', () => {
  const b64Secret = Buffer.from('sk_live_SAMPLE_ENCODED_KEY_123456', 'utf8').toString('base64');
  const raw = `Check sk_live_\u200BSAMPLE_ZWSP_KEY_987654 and payload ${b64Secret} plus SSN 123-45-6789`;
  const res = maskSensitivePrompt(raw);
  assert.equal(res.hadZeroWidthChars, true);
  assert.equal(res.redactionCount, 3);
  assert.ok(!res.maskedPrompt.includes('SAMPLE_ZWSP_KEY_987654'));
  assert.ok(!res.maskedPrompt.includes(b64Secret));
  assert.ok(!res.maskedPrompt.includes('123-45-6789'));
});

test('full demo red-team bundle produces deterministic critical findings summary', () => {
  const summary = runSuite(DEMO_BUNDLE);
  assert.equal(summary.passed, false);
  assert.ok(summary.counts.CRITICAL >= 5);
});
