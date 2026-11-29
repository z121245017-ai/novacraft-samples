#!/usr/bin/env python3
"""Unit tests for capsule_sync_engine.py."""
from __future__ import annotations

import unittest

from capsule_sync_engine import (
    build_party_upsert_operation,
    build_post_event_cleanup_plan,
    merge_capsule_tags,
    route_wpforms_submission,
    run_demo,
)


class CapsuleSyncEngineTests(unittest.TestCase):
    def test_non_destructive_tag_merge_preserves_transpond_and_vip_tags(self) -> None:
        existing = [{"name": "VIP-Client"}, {"name": "Transpond-Nurture"}]
        merged = merge_capsule_tags(existing, ["transpond-nurture", "Event-2026", "Transpond-Setup-Project"])
        self.assertEqual(
            [t["name"] for t in merged],
            ["VIP-Client", "Transpond-Nurture", "Event-2026", "Transpond-Setup-Project"],
        )

    def test_existing_contact_update_never_wipes_non_event_fields_or_names(self) -> None:
        existing = {
            "id": 501,
            "firstName": "Karen",
            "lastName": "Evans",
            "tags": [{"name": "Existing-Tag"}],
            "fields": [{"definition": {"name": "client_code"}, "value": "C-88"}],
        }
        op = build_party_upsert_operation(
            existing_party=existing,
            first_name="",
            last_name="",
            email="KAREN@EXAMPLE.TEST",
            phone=None,
            tags_to_add=["Event-Trigger"],
            custom_fields={"session_track": "Track A"},
        )
        self.assertEqual(op["action"], "UPDATE_PARTY")
        self.assertEqual(op["endpoint"], "/api/v2/parties/501")
        party = op["body"]["party"]
        self.assertEqual(party["firstName"], "Karen")
        self.assertEqual(party["lastName"], "Evans")
        field_map = {f["definition"]["name"]: f["value"] for f in party["fields"]}
        self.assertEqual(field_map["client_code"], "C-88")
        self.assertEqual(field_map["session_track"], "Track A")

    def test_two_person_registration_creates_and_links_secondary_contact(self) -> None:
        demo = run_demo()
        s1 = demo["scenario_1_wpforms_router"]
        self.assertEqual(len(s1), 2)
        self.assertEqual(s1[0]["action"], "CREATE_PARTY")
        self.assertEqual(s1[1]["action"], "UPDATE_PARTY")
        sec_fields = {f["definition"]["name"]: f["value"] for f in s1[0]["body"]["party"]["fields"]}
        self.assertEqual(sec_fields["linked_registration_party_id"], "70412")
        sec_tags = [t["name"] for t in s1[0]["body"]["party"]["tags"]]
        prim_tags = [t["name"] for t in s1[1]["body"]["party"]["tags"]]
        self.assertNotIn("Transpond-Setup-Project", sec_tags)
        self.assertIn("Transpond-Setup-Project", prim_tags)

    def test_same_email_secondary_contact_prevents_self_link(self) -> None:
        ops = route_wpforms_submission(
            {
                "first_name": "Sam",
                "last_name": "Cole",
                "email": "sam@example.test",
                "secondary_email": "SAM@example.test",
                "tags": ["Event-2026"],
            },
            {},
        )
        self.assertEqual(len(ops), 1)
        self.assertEqual(ops[0]["action"], "CREATE_PARTY")

    def test_optional_capsule_project_kase_branch(self) -> None:
        ops = route_wpforms_submission(
            {
                "first_name": "Nina",
                "last_name": "Bell",
                "email": "nina@example.test",
                "tags": ["Event-2026"],
                "event_fields": {"event_name": "Winter Forum"},
            },
            {},
            create_capsule_project=True,
        )
        self.assertEqual([o["action"] for o in ops], ["CREATE_PARTY", "CREATE_PROJECT_KASE"])

    def test_post_event_cleanup_clears_only_finished_events_and_keeps_permanent_fields(self) -> None:
        parties = [
            {
                "id": 101,
                "tags": [{"name": "Event-Past"}],
                "fields": [
                    {"definition": {"name": "account_tier"}, "value": "Gold"},
                    {"definition": {"name": "event_end_date"}, "value": "2026-11-20"},
                    {"definition": {"name": "dietary_requirements"}, "value": "Gluten-free"},
                ],
            },
            {
                "id": 102,
                "tags": [{"name": "Event-Upcoming"}],
                "fields": [
                    {"definition": {"name": "event_end_date"}, "value": "2026-12-10"},
                    {"definition": {"name": "dietary_requirements"}, "value": "Vegan"},
                ],
            },
        ]
        cleanup = build_post_event_cleanup_plan(parties, reference_date_iso="2026-11-29")
        self.assertEqual(len(cleanup), 1)
        self.assertEqual(cleanup[0]["party_id"], 101)
        cleared_names = {f["definition"]["name"] for f in cleanup[0]["body"]["party"]["fields"]}
        self.assertEqual(cleared_names, {"event_end_date", "dietary_requirements"})
        self.assertNotIn("account_tier", cleared_names)


if __name__ == "__main__":
    unittest.main()
