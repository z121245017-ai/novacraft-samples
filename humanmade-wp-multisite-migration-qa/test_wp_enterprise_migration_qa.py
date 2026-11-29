import unittest
from wp_enterprise_migration_qa import (
    DEMO_PAYLOAD,
    audit_headless_rest_and_gutenberg_parity,
    audit_hreflang_reciprocity,
    audit_multisite_serialized_and_domain_hygiene,
    audit_wcag_aa_editorial_markup,
    run_wp_enterprise_audit,
)


class TestWpEnterpriseMigrationQa(unittest.TestCase):
    def test_valid_multisite_serialized_option_passes(self) -> None:
        val = "https://uk.publisher-example.com/news"
        subsites = [
            {
                "blog_id": 2,
                "production_host": "uk.publisher-example.com",
                "serialized_options": {
                    "theme_mods": f'a:1:{{s:8:"cta_link";s:{len(val.encode("utf-8"))}:"{val}";}}'
                },
            }
        ]
        self.assertEqual(
            audit_multisite_serialized_and_domain_hygiene(subsites, ["staging.publisher-example.com"]),
            [],
        )

    def test_catches_corrupted_php_serialized_byte_length_and_staging_host_leak(self) -> None:
        findings = audit_multisite_serialized_and_domain_hygiene(
            DEMO_PAYLOAD["subsites"], DEMO_PAYLOAD["forbidden_hosts"]
        )
        codes = {f["code"] for f in findings}
        self.assertIn("BROKEN_PHP_SERIALIZED_LENGTH", codes)
        self.assertIn("MULTISITE_STAGING_HOST_LEAK", codes)

    def test_catches_unrendered_shortcode_mixed_content_and_staging_canonical(self) -> None:
        findings = audit_headless_rest_and_gutenberg_parity(DEMO_PAYLOAD["rest_posts"])
        codes = {f["code"] for f in findings}
        self.assertIn("UNRENDERED_SHORTCODE_IN_REST_PAYLOAD", codes)
        self.assertIn("MIXED_CONTENT_MEDIA_SRC", codes)
        self.assertIn("INVALID_OR_STAGING_YOAST_CANONICAL", codes)

    def test_catches_wcag_missing_lang_missing_alt_and_heading_skip(self) -> None:
        findings = audit_wcag_aa_editorial_markup(DEMO_PAYLOAD["rendered_pages"])
        codes = {f["code"] for f in findings}
        self.assertIn("WCAG_MISSING_HTML_LANG", codes)
        self.assertIn("WCAG_IMAGE_MISSING_ALT", codes)
        self.assertIn("WCAG_HEADING_LEVEL_SKIP", codes)

    def test_catches_broken_multisite_hreflang_reciprocity(self) -> None:
        findings = audit_hreflang_reciprocity(DEMO_PAYLOAD["hreflang_clusters"])
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["code"], "BROKEN_HREFLANG_RECIPROCITY")

    def test_full_demo_audit_summary(self) -> None:
        res = run_wp_enterprise_audit(DEMO_PAYLOAD)
        self.assertFalse(res["passed"])
        self.assertGreaterEqual(res["counts"]["CRITICAL"], 3)


if __name__ == "__main__":
    unittest.main()
