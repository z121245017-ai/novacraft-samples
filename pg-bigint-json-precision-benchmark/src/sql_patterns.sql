-- Companion PostgreSQL 16/17 SQL Serialization Reference
-- Demonstrates why raw row_to_json / to_jsonb emits bare 64-bit JSON numbers
-- that exceed IEEE-754 safe integers in JavaScript/TypeScript consumers.

CREATE TABLE IF NOT EXISTS ledger_postings (
    posting_id       BIGINT PRIMARY KEY,          -- 64-bit Snowflake ID, e.g. 1862483910482910213
    account_id       BIGINT NOT NULL,
    parent_ids       BIGINT[] NOT NULL DEFAULT '{}',
    amount_minor     BIGINT NOT NULL,             -- minor currency units (fits <= 2^53 for normal sums)
    audit_note       TEXT NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 1. UNSAFE FOR NAIVE JS CONSUMERS:
-- PostgreSQL emits valid RFC 8259 JSON numbers without quotes:
-- {"posting_id":1862483910482910213,"parent_ids":[1862483910482910212,1862483910482910213]}
-- Calling standard JSON.parse() in Node.js rounds BOTH 212 and 213 to 1862483910482910200!
SELECT row_to_json(t) AS unsafe_raw_json
FROM ledger_postings t
WHERE posting_id IN (1862483910482910212, 1862483910482910213);

-- 2. SQL-SIDE EXPLICIT TEXT PROJECTION (Safe when you control the query, not CDC/wal2json):
SELECT jsonb_build_object(
    'posting_id', posting_id::text,
    'account_id', account_id::text,
    'parent_ids', ARRAY(SELECT x::text FROM unnest(parent_ids) AS x),
    'amount_minor', amount_minor,
    'audit_note', audit_note,
    'created_at', created_at
) AS safe_jsonb_payload
FROM ledger_postings;
