#!/usr/bin/env python3
"""Gravity Forms -> HubSpot <-> Salesforce Lead Sync & WP Update-Safety Guard.

Built as a deterministic, zero-dependency diagnostic sample for WordPress +
Elementor + Gravity Forms + WP Engine + HubSpot + Salesforce marketing stacks.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
from pathlib import Path
from typing import Any

LIFECYCLE_RANK: dict[str, int] = {
    "subscriber": 1,
    "lead": 2,
    "marketingqualifiedlead": 3,
    "mql": 3,
    "salesqualifiedlead": 4,
    "sql": 4,
    "opportunity": 5,
    "customer": 6,
}

VALID_SF_EXCHANGE_WINDOWS = {
    "under_45_days",
    "45_to_180_days",
    "researching_future_sale",
    "active_escrow",
}

ATTRIBUTION_KEYS = ("utm_source", "utm_medium", "utm_campaign", "gclid", "hubspotutk")


def normalize_email(raw: str | None) -> str:
    return (raw or "").strip().lower()


def normalize_us_phone(raw: str | None) -> str | None:
    digits = re.sub(r"\D+", "", raw or "")
    if len(digits) == 10:
        return f"+1{digits}"
    if len(digits) == 11 and digits.startswith("1"):
        return f"+{digits}"
    return None


def parse_usd_amount(raw: str | int | float | None) -> float | None:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        return round(float(raw), 2)
    cleaned = re.sub(r"[^0-9.\-]", "", str(raw))
    if not cleaned or cleaned in ("-", ".", "-."):
        return None
    try:
        return round(float(cleaned), 2)
    except ValueError:
        return None


def extract_query_attribution(source_url: str | None) -> dict[str, str]:
    if not source_url or "?" not in source_url:
        return {}
    query = source_url.split("?", 1)[1].split("#", 1)[0]
    found: dict[str, str] = {}
    for pair in query.split("&"):
        if "=" not in pair:
            continue
        k, v = pair.split("=", 1)
        k_low = k.strip().lower()
        if k_low in ATTRIBUTION_KEYS and v.strip():
            found[k_low] = v.strip()
    return found


def normalize_gf_submission(entry: dict[str, Any], field_map: dict[str, str]) -> dict[str, Any]:
    """Map raw Gravity Forms entry IDs into normalized CRM payload + warnings."""
    mapped: dict[str, Any] = {}
    for gf_field_id, crm_key in field_map.items():
        mapped[crm_key] = entry.get(gf_field_id)

    email = normalize_email(mapped.get("email"))
    phone_e164 = normalize_us_phone(mapped.get("phone"))
    est_sale_usd = parse_usd_amount(mapped.get("estimated_property_value"))
    source_url = str(entry.get("source_url") or "")
    url_attr = extract_query_attribution(source_url)

    warnings: list[str] = []
    if not email or "@" not in email:
        warnings.append("INVALID_EMAIL")
    if mapped.get("phone") and not phone_e164:
        warnings.append("UNPARSEABLE_US_PHONE")

    attribution: dict[str, str] = {}
    for k in ATTRIBUTION_KEYS:
        val = str(mapped.get(k) or "").strip()
        if val:
            attribution[k] = val
        elif k in url_attr:
            warnings.append(f"HIDDEN_FIELD_DROP:{k}")
            attribution[k] = url_attr[k]

    form_id = str(entry.get("form_id") or "unknown")
    entry_id = str(entry.get("id") or "")
    created_at = str(entry.get("date_created_utc") or "")
    idem_seed = f"gf:{form_id}:{entry_id}:{email}"
    idempotency_key = hashlib.sha256(idem_seed.encode("utf-8")).hexdigest()[:20]

    return {
        "gf_entry_id": entry_id,
        "form_id": form_id,
        "submitted_at_utc": created_at,
        "idempotency_key": idempotency_key,
        "email": email,
        "first_name": str(mapped.get("first_name") or "").strip(),
        "last_name": str(mapped.get("last_name") or "").strip(),
        "phone_e164": phone_e164,
        "estimated_property_value_usd": est_sale_usd,
        "exchange_window": str(mapped.get("exchange_window") or "").strip(),
        "accredited_investor": bool(
            str(mapped.get("accredited_investor") or "").strip().lower() in ("yes", "true", "1")
        ),
        "attribution": attribution,
        "warnings": warnings,
    }


def _parse_utc(ts: str) -> dt.datetime:
    return dt.datetime.fromisoformat(ts.replace("Z", "+00:00"))


def reconcile_hubspot_salesforce(
    gf_normalized: list[dict[str, Any]],
    hubspot_contacts: list[dict[str, Any]],
    salesforce_records: list[dict[str, Any]],
    now_utc: str,
    sla_minutes: int = 15,
) -> dict[str, Any]:
    """Cross-check Gravity Forms -> HubSpot <-> Salesforce sync integrity."""
    now_dt = _parse_utc(now_utc)
    hs_by_email = {normalize_email(c.get("email")): c for c in hubspot_contacts if c.get("email")}
    sf_by_email = {normalize_email(r.get("Email")): r for r in salesforce_records if r.get("Email")}

    findings: list[dict[str, Any]] = []
    seen_idem: set[str] = set()

    for lead in gf_normalized:
        email = lead["email"]
        idem = lead["idempotency_key"]
        if idem in seen_idem:
            findings.append({
                "code": "DUPLICATE_WEBHOOK_RETRY",
                "severity": "medium",
                "email": email,
                "gf_entry_id": lead["gf_entry_id"],
                "detail": f"Duplicate Gravity Forms delivery blocked via idempotency_key={idem}.",
            })
            continue
        seen_idem.add(idem)

        for w in lead.get("warnings", []):
            if w.startswith("HIDDEN_FIELD_DROP:"):
                dropped_key = w.split(":", 1)[1]
                findings.append({
                    "code": "MISSING_ATTRIBUTION_CHAIN",
                    "severity": "high",
                    "email": email,
                    "gf_entry_id": lead["gf_entry_id"],
                    "detail": (
                        f"Page URL carried `{dropped_key}` but Gravity Forms hidden field was empty; "
                        "recovered from source_url before CRM push."
                    ),
                })

        age_min = (now_dt - _parse_utc(lead["submitted_at_utc"])).total_seconds() / 60.0
        hs = hs_by_email.get(email)
        sf = sf_by_email.get(email)

        if age_min >= sla_minutes and hs is None:
            findings.append({
                "code": "ORPHANED_GF_LEAD",
                "severity": "critical",
                "email": email,
                "gf_entry_id": lead["gf_entry_id"],
                "detail": (
                    f"Gravity Forms entry #{lead['gf_entry_id']} submitted {int(age_min)} min ago "
                    "is absent from both HubSpot and Salesforce (check Zapier task history / GF webhook)."
                ),
            })
            continue

        if hs is not None and age_min >= sla_minutes and sf is None:
            ex_win = lead.get("exchange_window") or hs.get("exchange_window") or ""
            reason_hint = (
                f"unmapped picklist value `{ex_win}`"
                if ex_win and ex_win not in VALID_SF_EXCHANGE_WINDOWS
                else "missing Salesforce sync inclusion list or validation rule failure"
            )
            findings.append({
                "code": "SF_SYNC_MISSING_OR_REJECTED",
                "severity": "critical",
                "email": email,
                "gf_entry_id": lead["gf_entry_id"],
                "detail": f"Present in HubSpot (hs_object_id={hs.get('hs_object_id')}) but missing in Salesforce ({reason_hint}).",
            })
            continue

        if hs is not None and sf is not None:
            prev_stage = str(hs.get("previous_lifecyclestage") or "").lower()
            curr_stage = str(hs.get("lifecyclestage") or "").lower()
            if (
                prev_stage in LIFECYCLE_RANK
                and curr_stage in LIFECYCLE_RANK
                and LIFECYCLE_RANK[curr_stage] < LIFECYCLE_RANK[prev_stage]
            ):
                findings.append({
                    "code": "LIFECYCLE_REGRESSION",
                    "severity": "high",
                    "email": email,
                    "gf_entry_id": lead["gf_entry_id"],
                    "detail": (
                        f"HubSpot lifecyclestage regressed from `{prev_stage}` to `{curr_stage}` "
                        "after secondary guide/webinar form fill."
                    ),
                })

            hs_val = parse_usd_amount(hs.get("estimated_property_value"))
            sf_val = parse_usd_amount(sf.get("Estimated_Property_Value__c"))
            if hs_val is not None and sf_val != hs_val:
                findings.append({
                    "code": "SF_FIELD_MAPPING_DRIFT",
                    "severity": "medium",
                    "email": email,
                    "gf_entry_id": lead["gf_entry_id"],
                    "detail": (
                        f"Estimated property value mismatch between HubSpot ({hs_val}) "
                        f"and Salesforce Estimated_Property_Value__c ({sf_val})."
                    ),
                })

    return {
        "checked_entries": len(gf_normalized),
        "unique_entries": len(seen_idem),
        "findings_count": len(findings),
        "critical_count": sum(1 for f in findings if f["severity"] == "critical"),
        "findings": findings,
    }


def audit_wp_html_snapshot(before_html: str, after_html: str) -> dict[str, Any]:
    """Verify Gravity Forms, Elementor, GTM, GA4, and HubSpot tags survive WP updates."""
    def extract_markers(raw: str) -> dict[str, list[str]]:
        return {
            "gravity_forms_ids": sorted(set(re.findall(r'\bid=["\'](gform_\d+)["\']', raw))),
            "gtm_containers": sorted(set(re.findall(r"\bGTM-[A-Z0-9]{4,10}\b", raw))),
            "ga4_streams": sorted(set(re.findall(r"\bG-[A-Z0-9]{6,12}\b", raw))),
            "hubspot_portals": sorted(set(re.findall(r"js\.hs-scripts\.com/(\d+)\.js", raw))),
            "elementor_active": ["elementor"] if "elementor-section" in raw or "data-elementor-type" in raw else [],
        }

    before = extract_markers(before_html)
    after = extract_markers(after_html)
    regressions: list[dict[str, Any]] = []
    for key, before_vals in before.items():
        missing = [v for v in before_vals if v not in after[key]]
        if missing:
            regressions.append({
                "marker": key,
                "missing_after_update": missing,
                "severity": "critical" if key in ("gravity_forms_ids", "gtm_containers", "hubspot_portals") else "high",
            })

    return {
        "status": "PASS" if not regressions else "FAIL",
        "before_markers": before,
        "after_markers": after,
        "regressions": regressions,
    }


DEMO_DATA: dict[str, Any] = {
    "field_map": {
        "1.3": "first_name",
        "1.6": "last_name",
        "2": "email",
        "3": "phone",
        "4": "estimated_property_value",
        "5": "exchange_window",
        "6": "accredited_investor",
        "11": "utm_source",
        "12": "utm_campaign",
        "13": "gclid",
    },
    "now_utc": "2026-11-29T04:00:00Z",
    "gf_entries": [
        {
            "id": "4821",
            "form_id": "7",
            "date_created_utc": "2026-11-29T03:10:00Z",
            "source_url": "https://example-advisors.test/free-consultation/?utm_source=google&utm_campaign=1031_seattle_q4&gclid=EAIaIQobChMI_demo1",
            "1.3": "Margaret",
            "1.6": "Vance",
            "2": "MVance@ExampleFamilyOffice.test",
            "3": "(206) 555-0148",
            "4": "$2,450,000",
            "5": "under_45_days",
            "6": "Yes",
            "11": "google",
            "12": "1031_seattle_q4",
            "13": "",
        },
        {
            "id": "4822",
            "form_id": "9",
            "date_created_utc": "2026-11-29T03:20:00Z",
            "source_url": "https://example-advisors.test/free-guide-dsts/?utm_source=newsletter",
            "1.3": "Robert",
            "1.6": "Keane",
            "2": "rkeane@pacificcrestholdings.test",
            "3": "503-555-0192",
            "4": "$1,800,000",
            "5": "closing_next_week",
            "6": "Yes",
            "11": "newsletter",
            "12": "dst_guide_nov",
            "13": "",
        },
        {
            "id": "4823",
            "form_id": "12",
            "date_created_utc": "2026-11-29T03:25:00Z",
            "source_url": "https://example-advisors.test/webinars/mercer-island-lunch-learn/",
            "1.3": "Helen",
            "1.6": "Cho",
            "2": "hcho@northwestprop.test",
            "3": "4155550133",
            "4": "$3,100,000",
            "5": "45_to_180_days",
            "6": "Yes",
            "11": "direct",
            "12": "lunch_learn_dec2",
            "13": "",
        },
    ],
    "hubspot_contacts": [
        {
            "hs_object_id": "900101",
            "email": "mvance@examplefamilyoffice.test",
            "previous_lifecyclestage": "sql",
            "lifecyclestage": "subscriber",
            "estimated_property_value": "2450000",
            "exchange_window": "under_45_days",
        },
        {
            "hs_object_id": "900102",
            "email": "rkeane@pacificcrestholdings.test",
            "previous_lifecyclestage": "lead",
            "lifecyclestage": "mql",
            "estimated_property_value": "1800000",
            "exchange_window": "closing_next_week",
        },
    ],
    "salesforce_records": [
        {
            "Id": "00Q8b00001DemoAA",
            "Email": "mvance@examplefamilyoffice.test",
            "Status": "Working - Contacted",
            "Estimated_Property_Value__c": None,
        }
    ],
}


def run_demo() -> dict[str, Any]:
    normalized = [normalize_gf_submission(e, DEMO_DATA["field_map"]) for e in DEMO_DATA["gf_entries"]]
    recon = reconcile_hubspot_salesforce(
        normalized,
        DEMO_DATA["hubspot_contacts"],
        DEMO_DATA["salesforce_records"],
        now_utc=DEMO_DATA["now_utc"],
        sla_minutes=15,
    )
    before_html = (
        '<div data-elementor-type="wp-page"><form id="gform_7"></form>'
        '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-7X91031"></script>'
        '<script>gtag("config", "G-RETS1031QA");</script>'
        '<script id="hs-script-loader" src="//js.hs-scripts.com/8421905.js"></script></div>'
    )
    after_html = (
        '<div data-elementor-type="wp-page"><form id="gform_7"></form>'
        '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-7X91031"></script></div>'
    )
    smoke = audit_wp_html_snapshot(before_html, after_html)
    return {"normalized_leads": normalized, "crm_reconciliation": recon, "wp_update_smoke": smoke}


def main() -> None:
    parser = argparse.ArgumentParser(description="Gravity Forms -> HubSpot <-> Salesforce Sync & WP Smoke Guard")
    parser.add_argument("--demo", action="store_true", help="Run synthetic 1031/DST advisory diagnostic demo")
    parser.add_argument("--input-json", type=Path, help="Optional custom JSON bundle to audit")
    args = parser.parse_args()

    if args.input_json:
        bundle = json.loads(args.input_json.read_text(encoding="utf-8"))
        norm = [normalize_gf_submission(e, bundle["field_map"]) for e in bundle["gf_entries"]]
        out = reconcile_hubspot_salesforce(
            norm,
            bundle.get("hubspot_contacts", []),
            bundle.get("salesforce_records", []),
            now_utc=bundle["now_utc"],
            sla_minutes=int(bundle.get("sla_minutes", 15)),
        )
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return

    print(json.dumps(run_demo(), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
