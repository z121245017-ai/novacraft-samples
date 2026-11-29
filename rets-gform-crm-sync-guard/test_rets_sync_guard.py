#!/usr/bin/env python3
"""Unit tests for rets_sync_guard.py."""
from __future__ import annotations

import unittest

from rets_sync_guard import (
    DEMO_DATA,
    audit_wp_html_snapshot,
    normalize_gf_submission,
    normalize_us_phone,
    parse_usd_amount,
    reconcile_hubspot_salesforce,
    run_demo,
)


class RetsSyncGuardTests(unittest.TestCase):
    def test_phone_and_usd_normalization(self) -> None:
        self.assertEqual(normalize_us_phone("(206) 555-0148"), "+12065550148")
        self.assertEqual(normalize_us_phone("1-503-555-0192"), "+15035550192")
        self.assertIsNone(normalize_us_phone("12345"))
        self.assertEqual(parse_usd_amount("$2,450,000"), 2450000.0)
        self.assertEqual(parse_usd_amount("1800000.50"), 1800000.5)
        self.assertIsNone(parse_usd_amount("TBD"))

    def test_hidden_attribution_recovery_and_idempotency(self) -> None:
        entry = DEMO_DATA["gf_entries"][0]
        norm1 = normalize_gf_submission(entry, DEMO_DATA["field_map"])
        norm2 = normalize_gf_submission(entry, DEMO_DATA["field_map"])
        self.assertEqual(norm1["idempotency_key"], norm2["idempotency_key"])
        self.assertEqual(norm1["email"], "mvance@examplefamilyoffice.test")
        self.assertEqual(norm1["attribution"]["gclid"], "EAIaIQobChMI_demo1")
        self.assertIn("HIDDEN_FIELD_DROP:gclid", norm1["warnings"])

    def test_reconcile_catches_all_four_crm_failure_modes(self) -> None:
        out = run_demo()
        codes = [f["code"] for f in out["crm_reconciliation"]["findings"]]
        self.assertIn("MISSING_ATTRIBUTION_CHAIN", codes)
        self.assertIn("LIFECYCLE_REGRESSION", codes)
        self.assertIn("SF_FIELD_MAPPING_DRIFT", codes)
        self.assertIn("SF_SYNC_MISSING_OR_REJECTED", codes)
        self.assertIn("ORPHANED_GF_LEAD", codes)
        self.assertEqual(out["crm_reconciliation"]["critical_count"], 2)

    def test_duplicate_webhook_retry_is_flagged_once(self) -> None:
        entry = DEMO_DATA["gf_entries"][0]
        n1 = normalize_gf_submission(entry, DEMO_DATA["field_map"])
        n2 = normalize_gf_submission(entry, DEMO_DATA["field_map"])
        recon = reconcile_hubspot_salesforce(
            [n1, n2],
            DEMO_DATA["hubspot_contacts"],
            DEMO_DATA["salesforce_records"],
            now_utc=DEMO_DATA["now_utc"],
        )
        self.assertEqual(recon["unique_entries"], 1)
        self.assertTrue(any(f["code"] == "DUPLICATE_WEBHOOK_RETRY" for f in recon["findings"]))

    def test_fresh_entry_within_sla_is_not_false_positive_orphan(self) -> None:
        fresh = dict(DEMO_DATA["gf_entries"][2])
        fresh["date_created_utc"] = "2026-11-29T03:52:00Z"  # 8 min ago (< 15 min SLA)
        norm = normalize_gf_submission(fresh, DEMO_DATA["field_map"])
        recon = reconcile_hubspot_salesforce([norm], [], [], now_utc="2026-11-29T04:00:00Z", sla_minutes=15)
        self.assertEqual(recon["findings_count"], 0)

    def test_wp_update_smoke_pass_and_fail(self) -> None:
        html_ok = (
            '<div data-elementor-type="wp-page"><form id="gform_7"></form>'
            '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234"></script>'
            '<script>gtag("config", "G-STREAM99");</script>'
            '<script src="//js.hs-scripts.com/123456.js"></script></div>'
        )
        self.assertEqual(audit_wp_html_snapshot(html_ok, html_ok)["status"], "PASS")

        html_missing_hs_and_gf = (
            '<div data-elementor-type="wp-page">'
            '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234"></script></div>'
        )
        res = audit_wp_html_snapshot(html_ok, html_missing_hs_and_gf)
        self.assertEqual(res["status"], "FAIL")
        missing_markers = {r["marker"] for r in res["regressions"]}
        self.assertEqual(missing_markers, {"gravity_forms_ids", "ga4_streams", "hubspot_portals"})


if __name__ == "__main__":
    unittest.main()
