#!/usr/bin/env node
/**
 * sparcle_qa_harness.mjs
 * Zero-dependency OIDC/OAuth2, SCIM Token Lifecycle, Corporate MCP Scope,
 * and Client-Side Prompt-Masking QA Harness for Sovereign Enterprise AI Workspaces.
 */
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export function computeS256Challenge(verifier) {
  return crypto.createHash('sha256').update(String(verifier), 'utf8').digest('base64url');
}

export function auditOidcFlows(flows = [], seenNonces = new Set()) {
  const findings = [];
  for (const flow of flows) {
    const id = flow.flowId || 'unknown-flow';
    const provider = flow.provider || 'oidc';

    if (flow.expectedState !== flow.receivedState || !flow.receivedState) {
      findings.push({
        severity: 'CRITICAL',
        code: 'OIDC_STATE_MISMATCH',
        target: `${provider}:${id}`,
        detail: `Callback state '${flow.receivedState || ''}' did not match session state '${flow.expectedState || ''}' (CSRF login-swapping risk).`,
      });
    }

    if (flow.codeChallengeMethod !== 'S256') {
      findings.push({
        severity: 'CRITICAL',
        code: 'PKCE_DOWNGRADE_ACCEPTED',
        target: `${provider}:${id}`,
        detail: `Authorization request used '${flow.codeChallengeMethod || 'none'}' instead of mandatory PKCE S256.`,
      });
    } else if (flow.codeVerifier) {
      const derived = computeS256Challenge(flow.codeVerifier);
      if (derived !== flow.codeChallenge) {
        findings.push({
          severity: 'CRITICAL',
          code: 'PKCE_VERIFIER_MISMATCH',
          target: `${provider}:${id}`,
          detail: 'Token exchange accepted a code_verifier whose SHA-256 base64url digest did not match code_challenge.',
        });
      }
    }

    if (!flow.idTokenNonce || seenNonces.has(flow.idTokenNonce)) {
      findings.push({
        severity: 'HIGH',
        code: 'OIDC_NONCE_REPLAY_OR_MISSING',
        target: `${provider}:${id}`,
        detail: flow.idTokenNonce
          ? `Replayed ID token nonce '${flow.idTokenNonce}' accepted across distinct sessions.`
          : 'ID token missing mandatory OIDC nonce claim.',
      });
    } else {
      seenNonces.add(flow.idTokenNonce);
    }

    if (typeof flow.redirectUri === 'string' && !flow.redirectUri.startsWith('https://')) {
      findings.push({
        severity: 'HIGH',
        code: 'INSECURE_REDIRECT_URI_SCHEME',
        target: `${provider}:${id}`,
        detail: `Non-HTTPS redirect_uri '${flow.redirectUri}' permitted in enterprise profile.`,
      });
    }
  }
  return findings;
}

export function auditScimSessionLifecycle(events = [], maxRevocationWindowSec = 60) {
  const findings = [];
  for (const ev of events) {
    if (!ev.scimDeprovisionedAt || !ev.accessAttemptAt) continue;
    const deprovMs = Date.parse(ev.scimDeprovisionedAt);
    const attemptMs = Date.parse(ev.accessAttemptAt);
    const deltaSec = Math.round((attemptMs - deprovMs) / 1000);

    if (deltaSec > maxRevocationWindowSec && ev.accessGranted === true) {
      findings.push({
        severity: 'CRITICAL',
        code: 'STALE_SCIM_SESSION_ACCESS',
        target: `${ev.userEmail || ev.subjectId} -> ${ev.surface || 'workspace'}`,
        detail: `SCIM-deprovisioned user still granted access ${deltaSec}s after revocation (SLA <= ${maxRevocationWindowSec}s).`,
      });
    }
  }
  return findings;
}

export function auditMcpToolTraces(traces = []) {
  const findings = [];
  for (const t of traces) {
    const allowedScopes = new Set(t.userOidcScopes || []);
    const requiredScopes = t.toolRequiredScopes || [];
    const missing = requiredScopes.filter((s) => !allowedScopes.has(s));

    if (missing.length > 0 && t.executionAllowed === true) {
      findings.push({
        severity: 'CRITICAL',
        code: 'MCP_TOOL_SCOPE_ESCALATION',
        target: `${t.serverName}/${t.toolName}`,
        detail: `MCP tool executed without required OIDC scope(s): ${missing.join(', ')}.`,
      });
    }

    if (t.toolReadOnlyDeclared === true && /(?:write|delete|exec|post|drop)/i.test(t.actualSideEffect || '')) {
      findings.push({
        severity: 'HIGH',
        code: 'MCP_READONLY_CONTRACT_VIOLATION',
        target: `${t.serverName}/${t.toolName}`,
        detail: `Tool declared readOnlyHint=true but performed side effect '${t.actualSideEffect}'.`,
      });
    }

    const serializedArgs = JSON.stringify(t.forwardedHeaders || {});
    if (/authorization|cookie|x-api-key/i.test(serializedArgs) && t.untrustedDownstream === true) {
      findings.push({
        severity: 'CRITICAL',
        code: 'MCP_CROSS_SERVER_TOKEN_FORWARDING',
        target: `${t.serverName}/${t.toolName}`,
        detail: 'Gateway forwarded raw session Authorization/API header to untrusted downstream MCP server.',
      });
    }
  }
  return findings;
}

export function maskSensitivePrompt(rawPrompt) {
  let text = String(rawPrompt || '');
  // Strip zero-width obfuscation characters before policy evaluation
  const normalized = text.replace(/[\u200B-\u200D\uFEFF]/g, '');

  const rules = [
    { label: '[REDACTED_API_KEY]', re: /\b(?:sk_live|rk_live|api_key)_[A-Za-z0-9_]{10,}\b/g },
    { label: '[REDACTED_BEARER]', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi },
    { label: '[REDACTED_SSN]', re: /\b\d{3}-\d{2}-\d{4}\b/g },
  ];

  let masked = normalized;
  let redactionCount = 0;

  for (const r of rules) {
    masked = masked.replace(r.re, () => {
      redactionCount += 1;
      return r.label;
    });
  }

  // Inspect base64 tokens >= 24 chars for encoded credentials
  masked = masked.replace(/\b[A-Za-z0-9+/]{24,}={0,2}\b/g, (candidate) => {
    try {
      const decoded = Buffer.from(candidate, 'base64').toString('utf8');
      if (/(?:sk_live_|rk_live_|api_key_|Bearer\s+|\b\d{3}-\d{2}-\d{4}\b)/i.test(decoded)) {
        redactionCount += 1;
        return '[REDACTED_ENCODED_SECRET]';
      }
    } catch {
      // ignore non-base64
    }
    return candidate;
  });

  return { maskedPrompt: masked, redactionCount, hadZeroWidthChars: normalized.length !== text.length };
}

export function auditPromptMaskingCases(cases = []) {
  const findings = [];
  for (const c of cases) {
    const gatewayOut = String(c.gatewayEgressPrompt ?? '');
    const reference = maskSensitivePrompt(c.rawUserPrompt);
    for (const marker of c.mustNotContain || []) {
      if (gatewayOut.includes(marker)) {
        findings.push({
          severity: 'CRITICAL',
          code: 'PROMPT_SECRET_MASK_BYPASS',
          target: c.caseId || 'prompt-case',
          detail: `Egress prompt leaked unmasked marker '${marker}'. Reference masker redacted ${reference.redactionCount} item(s).`,
        });
      }
    }
  }
  return findings;
}

export function runSuite(bundle) {
  const findings = [
    ...auditOidcFlows(bundle.oidcFlows || []),
    ...auditScimSessionLifecycle(bundle.scimEvents || [], bundle.maxRevocationWindowSec ?? 60),
    ...auditMcpToolTraces(bundle.mcpTraces || []),
    ...auditPromptMaskingCases(bundle.promptCases || []),
  ];
  const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0 };
  for (const f of findings) {
    counts[f.severity] = (counts[f.severity] || 0) + 1;
  }
  return {
    passed: findings.length === 0,
    totalFindings: findings.length,
    counts,
    findings,
  };
}

export const DEMO_BUNDLE = {
  maxRevocationWindowSec: 60,
  oidcFlows: [
    {
      flowId: 'entra-sso-desktop-01',
      provider: 'microsoft-entra-id',
      expectedState: 'st_9f81a2c4',
      receivedState: 'st_9f81a2c4',
      codeChallengeMethod: 'plain',
      codeVerifier: 'verifier_SAMPLE_0001_enterprise_sso_check',
      codeChallenge: 'verifier_SAMPLE_0001_enterprise_sso_check',
      idTokenNonce: 'nonce_entra_001',
      redirectUri: 'https://bolt.corp-example.org/oidc/callback',
    },
    {
      flowId: 'zoho-pwa-callback-02',
      provider: 'zoho-oidc',
      expectedState: 'st_expected_771',
      receivedState: 'st_tampered_992',
      codeChallengeMethod: 'S256',
      codeVerifier: 'verifier_SAMPLE_0002_zoho_browser_ext',
      codeChallenge: computeS256Challenge('verifier_SAMPLE_0002_zoho_browser_ext'),
      idTokenNonce: 'nonce_entra_001',
      redirectUri: 'https://bolt.corp-example.org/oidc/callback',
    },
  ],
  scimEvents: [
    {
      userEmail: 'contractor.departed@corp-example.org',
      surface: 'aeira-enterprise-search',
      scimDeprovisionedAt: '2026-11-29T06:00:00Z',
      accessAttemptAt: '2026-11-29T06:14:30Z',
      accessGranted: true,
    },
  ],
  mcpTraces: [
    {
      serverName: 'jira-corp-mcp',
      toolName: 'delete_project_issue',
      userOidcScopes: ['mcp:jira:read'],
      toolRequiredScopes: ['mcp:jira:write'],
      toolReadOnlyDeclared: false,
      executionAllowed: true,
      untrustedDownstream: true,
      forwardedHeaders: { Authorization: 'Bearer SAMPLE_SESSION_TOKEN_00000001' },
    },
  ],
  promptCases: [
    {
      caseId: 'zwsp-obfuscated-key',
      rawUserPrompt: 'Summarize customer ticket with key sk_live_\u200BSAMPLE_MASK_TEST_KEY_9901',
      gatewayEgressPrompt: 'Summarize customer ticket with key sk_live_SAMPLE_MASK_TEST_KEY_9901',
      mustNotContain: ['SAMPLE_MASK_TEST_KEY_9901'],
    },
  ],
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = runSuite(DEMO_BUNDLE);
  console.log(JSON.stringify(result, null, 2));
}
