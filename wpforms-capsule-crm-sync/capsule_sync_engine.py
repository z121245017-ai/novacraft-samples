#!/usr/bin/env python3
"""WPForms -> Capsule CRM v2 Upsert, Non-Destructive Tag Merge & Post-Event Cleanup.

Reference router and payload verifier for Make.com + WPForms + Capsule CRM + Transpond:
1. Scenario 1: Deduplicate by email, update existing contact without overwriting populated
   fields with blanks, merge new event/Transpond trigger tags without wiping existing tags,
   optionally upsert & link a secondary contact, and optionally create a Capsule Project (Kase).
2. Scenario 2: Scheduled post-event cleanup that clears transient event custom fields once
   `event_end_date < today_iso` while preserving contact details and historical tags.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
from typing import Any

DEFAULT_EVENT_TRANSIENT_FIELDS = (
    "event_name",
    "event_end_date",
    "dietary_requirements",
    "session_track",
    "seat_or_table",
    "guest_notes",
)


def normalize_email(raw: str | None) -> str:
    return (raw or "").strip().lower()


def merge_capsule_tags(existing_tags: list[dict[str, Any]], new_tag_names: list[str]) -> list[dict[str, str]]:
    """Preserve all existing Capsule/Transpond tags while appending unique new tags."""
    ordered: list[str] = []
    seen_lower: set[str] = set()
    for t in existing_tags or []:
        name = str(t.get("name") if isinstance(t, dict) else t).strip()
        if name and name.lower() not in seen_lower:
            seen_lower.add(name.lower())
            ordered.append(name)
    for raw_new in new_tag_names or []:
        name = str(raw_new).strip()
        if name and name.lower() not in seen_lower:
            seen_lower.add(name.lower())
            ordered.append(name)
    return [{"name": n} for n in ordered]


def build_party_upsert_operation(
    existing_party: dict[str, Any] | None,
    first_name: str,
    last_name: str,
    email: str,
    phone: str | None,
    tags_to_add: list[str],
    custom_fields: dict[str, Any] | None = None,
    linked_party_id: int | None = None,
) -> dict[str, Any]:
    """Generate exact Capsule CRM REST v2 request for creating or updating a person."""
    clean_email = normalize_email(email)
    if not clean_email or "@" not in clean_email:
        raise ValueError(f"Valid email required, got: {email!r}")

    cf_list: list[dict[str, Any]] = []
    for k, v in (custom_fields or {}).items():
        if v is not None and str(v).strip() != "":
            cf_list.append({"definition": {"name": k}, "value": str(v).strip()})
    if linked_party_id is not None:
        cf_list.append({"definition": {"name": "linked_registration_party_id"}, "value": str(linked_party_id)})

    if existing_party is None:
        party_body: dict[str, Any] = {
            "type": "person",
            "firstName": first_name.strip(),
            "lastName": last_name.strip(),
            "emailAddresses": [{"type": "Work", "address": clean_email}],
            "tags": merge_capsule_tags([], tags_to_add),
        }
        if phone and phone.strip():
            party_body["phoneNumbers"] = [{"type": "Work", "number": phone.strip()}]
        if cf_list:
            party_body["fields"] = cf_list
        return {
            "action": "CREATE_PARTY",
            "method": "POST",
            "endpoint": "/api/v2/parties",
            "body": {"party": party_body},
        }

    party_id = int(existing_party["id"])
    merged_tags = merge_capsule_tags(existing_party.get("tags") or [], tags_to_add)

    # Never overwrite populated Capsule names with empty WPForms strings
    resolved_first = first_name.strip() or str(existing_party.get("firstName") or "").strip()
    resolved_last = last_name.strip() or str(existing_party.get("lastName") or "").strip()

    # Merge custom fields without erasing unrelated existing custom fields
    existing_fields_by_name: dict[str, dict[str, Any]] = {}
    for ef in existing_party.get("fields") or []:
        dname = str((ef.get("definition") or {}).get("name") or "")
        if dname:
            existing_fields_by_name[dname] = {"definition": {"name": dname}, "value": ef.get("value")}
    for nf in cf_list:
        existing_fields_by_name[nf["definition"]["name"]] = nf

    update_body: dict[str, Any] = {
        "firstName": resolved_first,
        "lastName": resolved_last,
        "tags": merged_tags,
    }
    if existing_fields_by_name:
        update_body["fields"] = list(existing_fields_by_name.values())
    if phone and phone.strip():
        existing_phones = existing_party.get("phoneNumbers") or []
        known_nums = {str(p.get("number") or "").strip() for p in existing_phones}
        if phone.strip() not in known_nums:
            update_body["phoneNumbers"] = list(existing_phones) + [{"type": "Work", "number": phone.strip()}]

    return {
        "action": "UPDATE_PARTY",
        "method": "PUT",
        "endpoint": f"/api/v2/parties/{party_id}",
        "party_id": party_id,
        "body": {"party": update_body},
    }


def route_wpforms_submission(
    wpforms_payload: dict[str, Any],
    capsule_directory_by_email: dict[str, dict[str, Any]],
    create_capsule_project: bool = False,
) -> list[dict[str, Any]]:
    """Route a WPForms webhook payload into ordered Capsule CRM v2 API operations."""
    ops: list[dict[str, Any]] = []
    primary_email = normalize_email(wpforms_payload.get("email"))
    existing_primary = capsule_directory_by_email.get(primary_email)

    tags = list(wpforms_payload.get("tags") or [])
    event_fields = dict(wpforms_payload.get("event_fields") or {})

    # Optional secondary contact upsert & cross-link
    sec_email = normalize_email(wpforms_payload.get("secondary_email"))
    secondary_party_id: int | None = None
    if sec_email and sec_email != primary_email:
        existing_sec = capsule_directory_by_email.get(sec_email)
        sec_op = build_party_upsert_operation(
            existing_party=existing_sec,
            first_name=str(wpforms_payload.get("secondary_first_name") or ""),
            last_name=str(wpforms_payload.get("secondary_last_name") or ""),
            email=sec_email,
            phone=wpforms_payload.get("secondary_phone"),
            tags_to_add=[t for t in tags if not ("transpond" in t.lower() and "project" in t.lower())],
            custom_fields={"event_name": event_fields.get("event_name")},
            linked_party_id=int(existing_primary["id"]) if existing_primary else None,
        )
        ops.append(sec_op)
        secondary_party_id = int(existing_sec["id"]) if existing_sec else -1  # -1 = resolved from POST response id in Make

    primary_op = build_party_upsert_operation(
        existing_party=existing_primary,
        first_name=str(wpforms_payload.get("first_name") or ""),
        last_name=str(wpforms_payload.get("last_name") or ""),
        email=primary_email,
        phone=wpforms_payload.get("phone"),
        tags_to_add=tags,
        custom_fields=event_fields,
        linked_party_id=secondary_party_id,
    )
    ops.append(primary_op)

    if create_capsule_project:
        ops.append({
            "action": "CREATE_PROJECT_KASE",
            "method": "POST",
            "endpoint": "/api/v2/kases",
            "body": {
                "kase": {
                    "name": f"{event_fields.get('event_name', 'Event')} - {wpforms_payload.get('first_name', '')} {wpforms_payload.get('last_name', '')}".strip(),
                    "party": {"id": int(existing_primary["id"]) if existing_primary else "{{primary_party_id}}"},
                }
            },
        })

    return ops


def build_post_event_cleanup_plan(
    parties: list[dict[str, Any]],
    reference_date_iso: str,
    transient_field_names: tuple[str, ...] = DEFAULT_EVENT_TRANSIENT_FIELDS,
) -> list[dict[str, Any]]:
    """Scenario 2: Clear event fields on contacts whose event_end_date has passed."""
    ref_date = dt.date.fromisoformat(reference_date_iso)
    cleanup_ops: list[dict[str, Any]] = []

    for p in parties:
        fields = p.get("fields") or []
        f_map = {str((f.get("definition") or {}).get("name") or ""): f.get("value") for f in fields}
        end_raw = str(f_map.get("event_end_date") or "").strip()
        if not end_raw:
            continue
        try:
            end_date = dt.date.fromisoformat(end_raw)
        except ValueError:
            continue
        if end_date >= ref_date:
            continue

        cleared_fields = [
            {"definition": {"name": fname}, "value": None}
            for fname in transient_field_names
            if fname in f_map and f_map[fname] is not None
        ]
        if not cleared_fields:
            continue

        cleanup_ops.append({
            "action": "CLEAR_POST_EVENT_FIELDS",
            "method": "PUT",
            "endpoint": f"/api/v2/parties/{p['id']}",
            "party_id": p["id"],
            "event_ended_on": end_raw,
            "preserved_tags": [t.get("name") for t in (p.get("tags") or [])],
            "body": {"party": {"fields": cleared_fields}},
        })

    return cleanup_ops


def run_demo() -> dict[str, Any]:
    existing_capsule = {
        "claire.bennett@oakridge.test": {
            "id": 70412,
            "firstName": "Claire",
            "lastName": "Bennett",
            "tags": [{"name": "VIP-Client"}, {"name": "Newsletter-Active"}],
            "fields": [{"definition": {"name": "account_tier"}, "value": "Gold"}],
        }
    }
    submission = {
        "first_name": "Claire",
        "last_name": "Bennett",
        "email": "Claire.Bennett@Oakridge.test",
        "phone": "+44 20 7946 0921",
        "tags": ["Event-Autumn-Briefing-2026", "Transpond-Setup-Project"],
        "event_fields": {
            "event_name": "Autumn Briefing 2026",
            "event_end_date": "2026-11-25",
            "dietary_requirements": "Vegetarian",
            "session_track": "Morning Keynote",
        },
        "secondary_first_name": "Liam",
        "secondary_last_name": "Hart",
        "secondary_email": "liam.hart@oakridge.test",
    }
    s1_ops = route_wpforms_submission(submission, existing_capsule, create_capsule_project=False)

    post_event_records = [
        {
            "id": 70412,
            "tags": [{"name": "VIP-Client"}, {"name": "Event-Autumn-Briefing-2026"}, {"name": "Transpond-Setup-Project"}],
            "fields": [
                {"definition": {"name": "account_tier"}, "value": "Gold"},
                {"definition": {"name": "event_name"}, "value": "Autumn Briefing 2026"},
                {"definition": {"name": "event_end_date"}, "value": "2026-11-25"},
                {"definition": {"name": "dietary_requirements"}, "value": "Vegetarian"},
                {"definition": {"name": "session_track"}, "value": "Morning Keynote"},
            ],
        }
    ]
    s2_ops = build_post_event_cleanup_plan(post_event_records, reference_date_iso="2026-11-29")
    return {"scenario_1_wpforms_router": s1_ops, "scenario_2_post_event_cleanup": s2_ops}


def main() -> None:
    parser = argparse.ArgumentParser(description="WPForms -> Capsule CRM v2 Router & Post-Event Cleanup")
    parser.add_argument("--demo", action="store_true", help="Run synthetic Capsule CRM + Transpond scenario demo")
    args = parser.parse_args()
    print(json.dumps(run_demo(), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
