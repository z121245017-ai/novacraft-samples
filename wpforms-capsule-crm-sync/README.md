# WPForms → Capsule CRM Router & Post-Event Field Cleanup

Runnable Capsule CRM v2 routing verifier + importable Make.com blueprint skeletons for **WPForms + Capsule CRM + Transpond** event workflows.

## Covered Scenarios

1. **Scenario 1 — WPForms Submission Router (`scenario1_wpforms_to_capsule_router.blueprint.json`)**
   - Searches Capsule CRM (`/api/v2/parties/search?q=<email>&embed=tags,fields`) first to prevent duplicate contacts.
   - **Non-Destructive Tag Merging**: Preserves existing Capsule & Transpond tags when appending new event tags so Transpond project-creation automations fire cleanly without wiping prior client tags.
   - **Linked Second Person**: When a registration includes a second person with a distinct email, upserts that person and cross-links `linked_registration_party_id` (with anti-self-link protection).
   - **No WPForms Pro Webhooks Addon?**: Also supports lightweight WordPress `wpforms_process_complete` webhook forwarding if the client is on WPForms Basic/Plus.
   - Optional `/api/v2/kases` project creation toggle (disabled by default when Transpond tag automation handles project creation).

2. **Scenario 2 — Scheduled Post-Event Field Cleanup (`scenario2_post_event_field_cleanup.blueprint.json`)**
   - Runs daily against Capsule contacts whose `event_end_date` has passed, setting transient event fields (`dietary_requirements`, `session_track`, `seat_or_table`, `event_end_date`) to `null` while keeping permanent contact fields and historical tags untouched, ready to clone for next year's events.

## Quick Run & Tests

```bash
python3 capsule_sync_engine.py --demo
python3 -m unittest test_capsule_sync_engine.py -v
```
