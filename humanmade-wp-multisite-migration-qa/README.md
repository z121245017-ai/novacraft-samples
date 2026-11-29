# Enterprise WordPress Multisite, Headless REST & WCAG 2.1 AA Migration QA Guard

Zero-dependency Python CLI + interactive browser workbench built for **enterprise WordPress VIP / Multisite migrations, headless REST/Gutenberg parity checks, and WCAG 2.1 AA publisher accessibility audits**.

## What It Verifies

1. **Multisite PHP Serialization & Domain Hygiene (`BROKEN_PHP_SERIALIZED_LENGTH`, `MULTISITE_STAGING_HOST_LEAK`)**: Detects UTF-8 byte-length corruption (`s:<len>:"..."`) in `wp_options` / subsite exports caused by naive SQL string replacements, plus leftover staging/legacy hostnames.
2. **Headless WP REST & Gutenberg Content Parity (`UNRENDERED_SHORTCODE_IN_REST_PAYLOAD`, `MIXED_CONTENT_MEDIA_SRC`, `INVALID_OR_STAGING_YOAST_CANONICAL`)**: Audits `/wp-json/wp/v2/posts` payloads for unparsed `[shortcode]` leaks, insecure `http://` DAM/media assets, and `yoast_head_json` canonicals still pointing to staging environments.
3. **WCAG 2.1 AA Editorial Accessibility (`WCAG_MISSING_HTML_LANG`, `WCAG_IMAGE_MISSING_ALT`, `WCAG_HEADING_LEVEL_SKIP`)**: Catches missing `<html lang>` attributes across regional subsites, editorial images lacking `alt` attributes, and skipped heading hierarchies (`<h1>` -> `<h4>`).
4. **Multisite Regional `hreflang` Reciprocity (`BROKEN_HREFLANG_RECIPROCITY`)**: Verifies every regional subsite URL in a translation cluster links reciprocally to all sibling locales.

## Quick Run (Python 3.10+, Zero External Packages)

```bash
python3 wp_enterprise_migration_qa.py --demo
python3 -m unittest test_wp_enterprise_migration_qa.py -v
```

## Pilot Scope Reference

- **Fixed-Price Enterprise WordPress Migration / Accessibility QA Pilot (`$59 USD`, `$0` upfront)**: Read-only pre-launch or post-migration verification of 1 WordPress Multisite / headless staging property or sanitized export batch (REST/Gutenberg parity + redirect/canonical/hreflang check + WCAG 2.1 AA markup pass within 48 hours), explicitly including **1 full in-scope re-verification run** after fixes are applied.
