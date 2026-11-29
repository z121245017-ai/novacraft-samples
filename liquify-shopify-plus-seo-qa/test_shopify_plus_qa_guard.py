import unittest
from shopify_plus_qa_guard import (
    DEMO_PAYLOAD,
    audit_liquid_seo_and_canonicals,
    audit_redirect_map,
    audit_variants_and_jsonld,
    run_shopify_audit,
)


class TestShopifyPlusQaGuard(unittest.TestCase):
    def test_clean_shopify_plus_page_passes(self) -> None:
        pages = [
            {
                "url": "https://brand-example.co.uk/collections/mens-boots",
                "html": (
                    "<html><head>"
                    '<link rel="canonical" href="https://brand-example.co.uk/collections/mens-boots" />'
                    '<script src="https://cdn.example.net/app.js" defer></script>'
                    "</head><body>"
                    '<a href="/products/goodyear-welt-chelsea">Chelsea Boot</a>'
                    "</body></html>"
                ),
            }
        ]
        self.assertEqual(audit_liquid_seo_and_canonicals(pages), [])

    def test_catches_collection_product_links_myshopify_leak_and_duplicate_canonicals(self) -> None:
        findings = audit_liquid_seo_and_canonicals(DEMO_PAYLOAD["pages"])
        codes = {f["code"] for f in findings}
        self.assertIn("COLLECTION_SCOPED_PRODUCT_URL", codes)
        self.assertIn("LEFTOVER_MYSHOPIFY_STAGING_LINK", codes)
        self.assertIn("DUPLICATE_CANONICAL_TAGS", codes)
        self.assertIn("RENDER_BLOCKING_LIQUID_SCRIPT", codes)

    def test_catches_redirect_chains_302_and_broken_404_targets(self) -> None:
        findings = audit_redirect_map(DEMO_PAYLOAD["redirects"])
        codes = {f["code"] for f in findings}
        self.assertIn("NON_PERMANENT_MIGRATION_REDIRECT", codes)
        self.assertIn("MULTI_HOP_REDIRECT_CHAIN", codes)
        self.assertIn("BROKEN_REDIRECT_DESTINATION", codes)

    def test_catches_zero_price_inverted_compare_at_and_jsonld_stock_drift(self) -> None:
        findings = audit_variants_and_jsonld(DEMO_PAYLOAD["products"])
        codes = {f["code"] for f in findings}
        self.assertIn("ZERO_PRICE_PURCHASABLE_VARIANT", codes)
        self.assertIn("INVERTED_COMPARE_AT_PRICE", codes)
        self.assertIn("JSONLD_AVAILABILITY_DRIFT", codes)

    def test_duplicate_sku_detection(self) -> None:
        findings = audit_variants_and_jsonld(
            [
                {
                    "handle": "tee-a",
                    "variants": [
                        {"sku": "DUP-SKU-1", "price": 29.0, "available": True},
                        {"sku": "DUP-SKU-1", "price": 29.0, "available": True},
                    ],
                }
            ]
        )
        self.assertEqual(findings[0]["code"], "DUPLICATE_CATALOG_SKU")

    def test_full_demo_summary_counts(self) -> None:
        res = run_shopify_audit(DEMO_PAYLOAD)
        self.assertFalse(res["passed"])
        self.assertGreaterEqual(res["counts"]["CRITICAL"], 3)


if __name__ == "__main__":
    unittest.main()
