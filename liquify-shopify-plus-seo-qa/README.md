# Shopify & Shopify Plus Migration, Liquid Theme & Technical SEO QA Guard

Zero-dependency Python CLI + interactive browser audit workbench built for **Shopify & Shopify Plus store migrations, custom Liquid theme launches, and technical SEO audits**.

## What It Verifies

1. **Liquid Internal Link & Canonical Hygiene (`COLLECTION_SCOPED_PRODUCT_URL`, `DUPLICATE_CANONICAL_TAGS`, `NON_ROOT_PRODUCT_CANONICAL`)**: Catches `{{ product.url | within: collection }}` duplicate `/collections/.../products/...` links, duplicate canonical tags injected by competing SEO apps, and hardcoded `.myshopify.com` staging links (`LEFTOVER_MYSHOPIFY_STAGING_LINK`).
2. **Magento / WooCommerce → Shopify 301 Redirect Integrity (`MULTI_HOP_REDIRECT_CHAIN`, `BROKEN_REDIRECT_DESTINATION`, `NON_PERMANENT_MIGRATION_REDIRECT`)**: Verifies legacy URL maps resolve in a single permanent `301` hop to a `200 OK` Shopify handle without `302` leaks or `404` drops.
3. **Catalog Variant & JSON-LD Merchant Schema Parity (`ZERO_PRICE_PURCHASABLE_VARIANT`, `INVERTED_COMPARE_AT_PRICE`, `JSONLD_AVAILABILITY_DRIFT`)**: Flags `$0.00` live SKUs, inverted `compare_at_price <= price` sale badges, duplicate SKUs, and `schema.org/InStock` mismatches against Liquid variant inventory.
4. **Theme Core Web Vitals Hygiene (`RENDER_BLOCKING_LIQUID_SCRIPT`)**: Detects synchronous `<head>` third-party app scripts missing `defer`/`async`.

## Quick Run (Python 3.10+, Zero External Packages)

```bash
python3 shopify_plus_qa_guard.py --demo
python3 -m unittest test_shopify_plus_qa_guard.py -v
```

## Pilot Scope Reference

- **Fixed-Price Store Migration / SEO QA Pilot (`$45 USD`, `$0` upfront)**: Read-only pre-launch or post-migration audit of 1 Shopify / Shopify Plus staging or live store (Liquid canonical/link hygiene + legacy 301 redirect map verification + variant/JSON-LD parity + Markdown/CSV report within 24 hours), explicitly including **1 full in-scope re-verification run** after fixes are applied.
