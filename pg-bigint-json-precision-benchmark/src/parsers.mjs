/**
 * PostgreSQL BIGINT (int8) & 64-bit Snowflake ID JSON Ingestion Strategies
 * Zero external dependencies — requires Node.js >= 21 (tested on Node.js v24.14.1 V8).
 */

export const MAX_SAFE_BI = 9007199254740991n;
export const MIN_SAFE_BI = -9007199254740991n;
const INTEGER_SOURCE_RE = /^-?\d+$/;

/**
 * Fast check whether an ASCII integer token exceeds IEEE-754 binary64 safe integer range
 * [-9007199254740991, 9007199254740991] without allocating BigInt for common small integers.
 */
export function isUnsafeIntegerLiteral(src) {
  const neg = src.charCodeAt(0) === 45; // '-'
  const digits = neg ? src.length - 1 : src.length;
  if (digits < 16) return false;
  if (digits > 16) return true;
  const absStr = neg ? src.slice(1) : src;
  return absStr > '9007199254740991';
}

/**
 * Strategy 1: Standard JSON.parse (IEEE-754 float64 silent rounding baseline).
 * Any PostgreSQL BIGINT outside ±(2^53 - 1) is silently rounded to the nearest representable float64.
 */
export function parseNaiveJson(raw) {
  return JSON.parse(raw);
}

/**
 * Strategy 2: Common Regex Pre-Quoting Workaround.
 * Rewrites `: <16+ digits>` into `:"<digits>"`.
 * Known defects demonstrated by tests & benchmarks:
 *   1) Corrupts string values that happen to contain `: <16+ digits>,` (e.g. SQL logs or nested JSON text).
 *   2) Misses bare PostgreSQL BIGINT[] array elements like `[1862483910482910212, 1862483910482910213]`.
 */
const NAIVE_BIGINT_REGEX = /:\s*(-?\d{16,})(?=\s*[,}\]])/g;
export function parseRegexPreQuote(raw) {
  const rewritten = raw.replace(NAIVE_BIGINT_REGEX, ':"$1"');
  return JSON.parse(rewritten);
}

/**
 * Strategy 3: V8 Native ES2026 JSON.parse Source Text Access (`context.source`).
 * Exact and immune to string-literal false positives, because V8 supplies `context.source`
 * only for primitive leaf tokens parsed as JSON values.
 * Trade-off: Invoking a JS reviver callback crosses the V8 C++ -> JS boundary for every property/element.
 */
export function parseV8ContextSource(raw, { asBigInt = false } = {}) {
  return JSON.parse(raw, (_key, value, context) => {
    if (
      typeof value === 'number' &&
      context !== undefined &&
      typeof context.source === 'string' &&
      INTEGER_SOURCE_RE.test(context.source) &&
      isUnsafeIntegerLiteral(context.source)
    ) {
      return asBigInt ? BigInt(context.source) : context.source;
    }
    return value;
  });
}

/**
 * Strategy 4: Zero-Dependency Single-Pass Lexical Scanner + Fast-Path JSON.parse (No Reviver).
 * Walks UTF-16 code units once, tracks JSON string state (including `\"` and `\\` escapes),
 * and quotes ONLY genuine numeric tokens outside strings that are pure integers exceeding ±(2^53 - 1).
 * Handles both object property values AND bare BIGINT[] array elements, then delegates to C++ JSON.parse
 * without a reviver callback.
 */
export function parseLexicalSafeJson(raw) {
  const len = raw.length;
  let inString = false;
  let chunks = null;
  let lastCopied = 0;
  let i = 0;

  while (i < len) {
    const ch = raw.charCodeAt(i);

    if (inString) {
      if (ch === 92) {
        // Backslash escape: skip next code unit safely
        i += 2;
        continue;
      }
      if (ch === 34) {
        inString = false;
      }
      i++;
      continue;
    }

    if (ch === 34) {
      inString = true;
      i++;
      continue;
    }

    // Potential start of a JSON number token outside a string: '-' (45) or '0'..'9' (48..57)
    if (ch === 45 || (ch >= 48 && ch <= 57)) {
      const start = i;
      let isFloatOrExp = false;
      if (ch === 45) i++;
      const digitStart = i;
      while (i < len) {
        const c = raw.charCodeAt(i);
        if (c >= 48 && c <= 57) {
          i++;
        } else if (c === 46 || c === 101 || c === 69 || c === 43 || c === 45) {
          // '.', 'e', 'E', '+', '-' -> float or exponent, not a pure BIGINT literal
          isFloatOrExp = true;
          i++;
        } else {
          break;
        }
      }
      const digitCount = i - digitStart;
      if (!isFloatOrExp && digitCount >= 16) {
        const token = raw.slice(start, i);
        if (isUnsafeIntegerLiteral(token)) {
          if (chunks === null) chunks = [];
          chunks.push(raw.slice(lastCopied, start), '"', token, '"');
          lastCopied = i;
        }
      }
      continue;
    }

    i++;
  }

  if (chunks === null) {
    return JSON.parse(raw);
  }
  chunks.push(raw.slice(lastCopied));
  return JSON.parse(chunks.join(''));
}
