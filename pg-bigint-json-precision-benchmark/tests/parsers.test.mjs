import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseNaiveJson,
  parseRegexPreQuote,
  parseV8ContextSource,
  parseLexicalSafeJson,
  isUnsafeIntegerLiteral
} from '../src/parsers.mjs';

const SAFE_NOTES_PG_ROW = JSON.stringify({
  posting_id: '__RAW_1862483910482910213__',
  sibling_id: '__RAW_1862483910482910212__',
  parent_ids: ['__RAW_1862483910482910212__', '__RAW_1862483910482910213__'],
  audit_note: 'plain note without colon-digits'
}).replace(/"__RAW_([^"]+)__"/g, '$1');

const ADVERSARIAL_PG_ROW = JSON.stringify({
  posting_id: '__RAW_1862483910482910213__',
  sibling_id: '__RAW_1862483910482910212__',
  pg_int64_max: '__RAW_9223372036854775807__',
  pg_int64_min: '__RAW_-9223372036854775808__',
  safe_max: '__RAW_9007199254740991__',
  unsafe_min_pos: '__RAW_9007199254740993__',
  parent_ids: ['__RAW_1862483910482910212__', '__RAW_1862483910482910213__'],
  float_metric: '__RAW_1.25e20__',
  audit_note: 'replay check {"account_id": 1862483910482910213, "ok": true} with "quote"'
}).replace(/"__RAW_([^"]+)__"/g, '$1');

test('isUnsafeIntegerLiteral accurately classifies 53-bit vs 64-bit boundaries', () => {
  assert.equal(isUnsafeIntegerLiteral('0'), false);
  assert.equal(isUnsafeIntegerLiteral('9007199254740991'), false);
  assert.equal(isUnsafeIntegerLiteral('-9007199254740991'), false);
  assert.equal(isUnsafeIntegerLiteral('9007199254740992'), true);
  assert.equal(isUnsafeIntegerLiteral('-9007199254740992'), true);
  assert.equal(isUnsafeIntegerLiteral('9223372036854775807'), true);
});

test('Naive JSON.parse silently collides distinct PostgreSQL BIGINT Snowflake IDs', () => {
  const parsed = parseNaiveJson(ADVERSARIAL_PG_ROW);
  // Both ...212 and ...213 silently round to the exact same IEEE-754 double!
  assert.equal(parsed.posting_id, parsed.sibling_id);
  assert.notEqual(String(parsed.posting_id), '1862483910482910213');
});

test('Regex pre-quoting misses BIGINT[] array items and breaks on embedded log strings', () => {
  const parsed = parseRegexPreQuote(SAFE_NOTES_PG_ROW);
  // 1) BIGINT[] array elements remain unquoted and silently collide!
  assert.equal(parsed.parent_ids[0], parsed.parent_ids[1]);
  // 2) Adversarial row with embedded JSON/SQL audit note throws SyntaxError due to unescaped quote injection!
  assert.throws(() => parseRegexPreQuote(ADVERSARIAL_PG_ROW), SyntaxError);
});

test('V8 ES2026 context.source preserves all 64-bit BIGINTs without touching string literals', () => {
  const asStr = parseV8ContextSource(ADVERSARIAL_PG_ROW, { asBigInt: false });
  assert.equal(asStr.posting_id, '1862483910482910213');
  assert.equal(asStr.sibling_id, '1862483910482910212');
  assert.equal(asStr.pg_int64_max, '9223372036854775807');
  assert.equal(asStr.pg_int64_min, '-9223372036854775808');
  assert.equal(asStr.safe_max, 9007199254740991);
  assert.equal(asStr.unsafe_min_pos, '9007199254740993');
  assert.deepEqual(asStr.parent_ids, ['1862483910482910212', '1862483910482910213']);
  assert.equal(asStr.float_metric, 1.25e20);
  assert.equal(
    asStr.audit_note,
    'replay check {"account_id": 1862483910482910213, "ok": true} with "quote"'
  );

  const asBi = parseV8ContextSource(ADVERSARIAL_PG_ROW, { asBigInt: true });
  assert.equal(asBi.posting_id, 1862483910482910213n);
  assert.equal(asBi.pg_int64_min, -9223372036854775808n);
});

test('Zero-dep lexical scanner matches V8 context.source accuracy across objects, arrays, and strings', () => {
  const parsed = parseLexicalSafeJson(ADVERSARIAL_PG_ROW);
  assert.equal(parsed.posting_id, '1862483910482910213');
  assert.equal(parsed.sibling_id, '1862483910482910212');
  assert.equal(parsed.pg_int64_max, '9223372036854775807');
  assert.equal(parsed.pg_int64_min, '-9223372036854775808');
  assert.equal(parsed.safe_max, 9007199254740991);
  assert.equal(parsed.unsafe_min_pos, '9007199254740993');
  assert.deepEqual(parsed.parent_ids, ['1862483910482910212', '1862483910482910213']);
  assert.equal(parsed.float_metric, 1.25e20);
  assert.equal(
    parsed.audit_note,
    'replay check {"account_id": 1862483910482910213, "ok": true} with "quote"'
  );

  // Also survives raw unescaped `: <digits>,` inside plain log strings where regex crashes
  const logRow = '{"id":1862483910482910213,"sql_log":"matched : 1862483910482910213, status=ok"}';
  const safeLog = parseLexicalSafeJson(logRow);
  assert.equal(safeLog.id, '1862483910482910213');
  assert.equal(safeLog.sql_log, 'matched : 1862483910482910213, status=ok');
});

test('Malformed JSON still throws standard SyntaxError across all strategies', () => {
  const broken = '{"id": 1862483910482910213, "unclosed": [1, 2}';
  assert.throws(() => parseV8ContextSource(broken), SyntaxError);
  assert.throws(() => parseLexicalSafeJson(broken), SyntaxError);
});
