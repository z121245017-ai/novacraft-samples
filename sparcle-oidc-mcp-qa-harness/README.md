# Sovereign AI Workspace QA Harness — OIDC/OAuth2, SCIM, MCP & Prompt-Masking

Zero-dependency Node.js CLI + interactive browser red-team workbench built for **cross-platform desktop/PWA/extension AI workspaces (`OIDC/OAuth2` + `SCIM` + `MCP` + `Client-Side Prompt Masking`)**.

## What It Verifies

1. **OIDC / OAuth2 Protocol Integrity (`PKCE_DOWNGRADE_ACCEPTED`, `OIDC_STATE_MISMATCH`, `OIDC_NONCE_REPLAY_OR_MISSING`)**: Validates `S256` PKCE verifier/challenge digests, callback CSRF `state` binding, `nonce` replay rejection, and HTTPS callback enforcement across Google Workspace, Microsoft Entra ID, and Zoho OIDC flows.
2. **SCIM Revocation & Token Lifecycle (`STALE_SCIM_SESSION_ACCESS`)**: Flags revoked or deprovisioned enterprise accounts whose cached desktop/extension tokens still retrieve documents past the revocation SLA window.
3. **Corporate MCP Scope & Header Isolation (`MCP_TOOL_SCOPE_ESCALATION`, `MCP_CROSS_SERVER_TOKEN_FORWARDING`)**: Audits MCP JSON-RPC `tools/call` traces against OIDC group scopes, read-only tool declarations, and downstream `Authorization` header leakage.
4. **Adversarial Prompt-Masking Checks (`PROMPT_SECRET_MASK_BYPASS`)**: Tests pre-LLM client-side secret/PII redaction against zero-width character insertion (`U+200B`) and Base64-encoded credential wrappers.

## Quick Run (Node.js 20+, Zero External Packages)

```bash
node sparcle_qa_harness.mjs
node --test test_sparcle_qa_harness.mjs
```

## Pilot Scope Reference

- **Fixed-Price Initial QA Pilot (`$79 USD`, `$0` upfront)**: End-to-end adversarial QA pass on 1 release build (OIDC/OAuth2 provider flow + MCP server permission boundary + prompt-masking bypass corpus) with structured repro steps and an automated regression script within 48 hours, explicitly including **1 in-scope re-verification run** after fixes are applied.
