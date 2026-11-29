# Gravity Forms → HubSpot ↔ Salesforce Sync & WP Update-Safety Guard

Zero-dependency Python CLI + interactive browser preview built for **WordPress + Elementor + Gravity Forms + WP Engine + HubSpot + Salesforce** marketing stacks.

## What It Verifies

1. **Orphaned Gravity Forms Leads (`ORPHANED_GF_LEAD`)**: Flags WordPress form submissions (`wp_gf_entry`) past the SLA window (`15 min` default) that silently failed to land in HubSpot or Salesforce due to Zapier webhook or REST API errors.
2. **HubSpot → Salesforce Sync Rejections (`SF_SYNC_MISSING_OR_REJECTED`)**: Identifies contacts present in HubSpot that failed Salesforce `Lead`/`Contact` sync (e.g., unmapped picklist values or validation rules) and flags `Estimated_Property_Value__c` field drift.
3. **Lifecycle Regression Guard (`LIFECYCLE_REGRESSION`)**: Detects existing `SQL` / `Opportunity` contacts accidentally downgraded back to `Subscriber` / `Lead` after downloading a secondary guide or registering for a webinar.
4. **GTM / GA4 Attribution Recovery (`MISSING_ATTRIBUTION_CHAIN`)**: Catches dropped `utm_*` / `gclid` / `hubspotutk` hidden fields when Elementor or Gravity Forms embeds are edited, plus deterministic `idempotency_key` deduplication for Zapier retries.
5. **WP Engine Pre/Post-Update HTML Smoke Check (`audit_wp_html_snapshot`)**: Compares staging vs. post-update page HTML to confirm every `gform_*` form ID, `GTM-*` container, `G-*` GA4 stream, `js.hs-scripts.com` portal script, and Elementor wrapper survives core/plugin updates.

## Quick Run (Python 3.10+, Zero External Packages)

```bash
python3 rets_sync_guard.py --demo
python3 -m unittest test_rets_sync_guard.py -v
```

## Pilot Scope Reference

- **Fixed-Price Initial Diagnostic Pilot (`$49 USD`)**: Read-only / staging audit of 1 Gravity Forms → Zapier → HubSpot ↔ Salesforce lead flow + GTM/GA4 attribution check + reusable WP Engine pre/post-update smoke script, delivered as a written root-cause & field-mapping remediation report within 48 hours (`$0` upfront, includes **1 in-scope re-verification/re-test** after approved fixes are applied).
