#!/usr/bin/env python3
"""
wp_enterprise_migration_qa.py
Zero-dependency Enterprise WordPress Multisite Migration, Headless REST/Gutenberg
Block Parity, Publisher Hreflang/Canonical, and WCAG 2.1 AA Editorial QA Guard.
"""
from __future__ import annotations

import argparse
import json
import re
from typing import Any, Dict, List


def audit_multisite_serialized_and_domain_hygiene(
    subsites: List[Dict[str, Any]], forbidden_hosts: List[str]
) -> List[Dict[str, str]]:
    findings: List[Dict[str, str]] = []
    for site in subsites:
        blog_id = site.get("blog_id", "unknown")
        prod_host = site.get("production_host", "")

        # 1. Check PHP serialized option strings s:<byte_len>:"<value>";
        for opt_name, raw_val in (site.get("serialized_options") or {}).items():
            for m in re.finditer(r's:(\d+):"(.*?)";', str(raw_val), flags=re.S):
                declared_len = int(m.group(1))
                actual_bytes = len(m.group(2).encode("utf-8"))
                if declared_len != actual_bytes:
                    findings.append(
                        {
                            "severity": "CRITICAL",
                            "code": "BROKEN_PHP_SERIALIZED_LENGTH",
                            "target": f"blog_{blog_id}:{opt_name}",
                            "detail": (
                                f"Serialized string byte length mismatch (declared s:{declared_len}, actual {actual_bytes} bytes) "
                                "after search-replace; causes wp_options unserialize() corruption."
                            ),
                        }
                    )
                for bad in forbidden_hosts:
                    if bad.lower() in m.group(2).lower():
                        findings.append(
                            {
                                "severity": "CRITICAL",
                                "code": "MULTISITE_STAGING_HOST_LEAK",
                                "target": f"blog_{blog_id}:{opt_name}",
                                "detail": f"Unreplaced staging/legacy host '{bad}' inside option '{opt_name}' (expected '{prod_host}').",
                            }
                        )
    return findings


def audit_headless_rest_and_gutenberg_parity(posts: List[Dict[str, Any]]) -> List[Dict[str, str]]:
    findings: List[Dict[str, str]] = []
    for post in posts:
        slug = post.get("slug", "post")
        rendered = post.get("content_rendered", "")
        canonical = str(post.get("yoast_canonical") or "")

        # 1. Unrendered legacy shortcodes leaking into REST content.rendered
        shortcodes = re.findall(r"\[/?[a-zA-Z_][a-zA-Z0-9_-]*(?:\s[^\]]*)?\]", rendered)
        if shortcodes:
            findings.append(
                {
                    "severity": "HIGH",
                    "code": "UNRENDERED_SHORTCODE_IN_REST_PAYLOAD",
                    "target": slug,
                    "detail": f"Legacy shortcode '{shortcodes[0]}' leaked unparsed into WP REST API content.rendered.",
                }
            )

        # 2. HTTP insecure media or canonical drift
        insecure_media = re.findall(r'src=["\'](http://[^"\']+)["\']', rendered, flags=re.I)
        if insecure_media:
            findings.append(
                {
                    "severity": "HIGH",
                    "code": "MIXED_CONTENT_MEDIA_SRC",
                    "target": slug,
                    "detail": f"Insecure HTTP media asset '{insecure_media[0]}' causes mixed-content block on HTTPS publisher pages.",
                }
            )

        if not canonical.startswith("https://") or any(k in canonical.lower() for k in ("staging.", ".vipdev.", "wpenginepowered.com")):
            findings.append(
                {
                    "severity": "CRITICAL",
                    "code": "INVALID_OR_STAGING_YOAST_CANONICAL",
                    "target": slug,
                    "detail": f"REST yoast_head_json canonical '{canonical}' is missing HTTPS or points to a non-production environment.",
                }
            )
    return findings


def audit_wcag_aa_editorial_markup(pages: List[Dict[str, Any]]) -> List[Dict[str, str]]:
    findings: List[Dict[str, str]] = []
    for page in pages:
        url = page.get("url", "")
        html = page.get("html", "")

        # 1. <html lang="..."> check for Multisite regional accessibility
        if not re.search(r'<html\b[^>]*\blang=["\'][a-zA-Z]{2}(?:-[a-zA-Z0-9]+)?["\']', html, flags=re.I):
            findings.append(
                {
                    "severity": "HIGH",
                    "code": "WCAG_MISSING_HTML_LANG",
                    "target": url,
                    "detail": "WCAG 3.1.1 violation: <html> root element is missing a valid lang attribute.",
                }
            )

        # 2. <img> without alt attribute (decorative images must explicitly set alt="")
        for img_tag in re.findall(r"<img\b[^>]*>", html, flags=re.I):
            if not re.search(r'\balt\s*=\s*["\'][^"\']*["\']', img_tag, flags=re.I):
                findings.append(
                    {
                        "severity": "HIGH",
                        "code": "WCAG_IMAGE_MISSING_ALT",
                        "target": url,
                        "detail": f"WCAG 1.1.1 violation: editorial <img> lacks alt attribute: {img_tag[:85]}",
                    }
                )

        # 3. Skipped heading levels (e.g. h1 -> h4)
        headings = [int(lv) for lv in re.findall(r"<h([1-6])\b", html, flags=re.I)]
        for prev, curr in zip(headings, headings[1:]):
            if curr > prev + 1:
                findings.append(
                    {
                        "severity": "MEDIUM",
                        "code": "WCAG_HEADING_LEVEL_SKIP",
                        "target": url,
                        "detail": f"Heading hierarchy jumped from <h{prev}> directly to <h{curr}> without <h{prev + 1}>.",
                    }
                )
    return findings


def audit_hreflang_reciprocity(clusters: List[Dict[str, Dict[str, List[str]]]]) -> List[Dict[str, str]]:
    findings: List[Dict[str, str]] = []
    for idx, cluster in enumerate(clusters, start=1):
        # cluster maps locale_url -> list of declared alternate hrefs
        all_urls = set(cluster.keys())
        for page_url, declared_hrefs in cluster.items():
            missing = sorted(all_urls - set(declared_hrefs))
            if missing:
                findings.append(
                    {
                        "severity": "HIGH",
                        "code": "BROKEN_HREFLANG_RECIPROCITY",
                        "target": f"cluster_{idx}:{page_url}",
                        "detail": f"Multisite locale page omits reciprocal hreflang link(s) to: {', '.join(missing)}.",
                    }
                )
    return findings


def run_wp_enterprise_audit(payload: Dict[str, Any]) -> Dict[str, Any]:
    findings = (
        audit_multisite_serialized_and_domain_hygiene(
            payload.get("subsites", []),
            payload.get("forbidden_hosts", ["staging.publisher-example.com", "legacy-cms.publisher-example.com"]),
        )
        + audit_headless_rest_and_gutenberg_parity(payload.get("rest_posts", []))
        + audit_wcag_aa_editorial_markup(payload.get("rendered_pages", []))
        + audit_hreflang_reciprocity(payload.get("hreflang_clusters", []))
    )
    counts = {"CRITICAL": 0, "HIGH": 0, "MEDIUM": 0}
    for f in findings:
        counts[f["severity"]] = counts.get(f["severity"], 0) + 1
    return {
        "passed": len(findings) == 0,
        "total_findings": len(findings),
        "counts": counts,
        "findings": findings,
    }


DEMO_PAYLOAD: Dict[str, Any] = {
    "forbidden_hosts": ["staging.publisher-example.com", "cms-old.publisher-example.com"],
    "subsites": [
        {
            "blog_id": 2,
            "production_host": "uk.publisher-example.com",
            "serialized_options": {
                # Raw naive SQL replace changed 'staging.publisher-example.com' (29) -> 'uk.publisher-example.com' (24) without updating s:29!
                "theme_mods_enterprise": 'a:1:{s:8:"cta_link";s:42:"https://uk.publisher-example.com/news";}',
                "editorial_webhook": 'a:1:{s:8:"endpoint";s:41:"https://staging.publisher-example.com/api";}',
            },
        }
    ],
    "rest_posts": [
        {
            "slug": "q4-global-rates-outlook",
            "content_rendered": '<p>Lead summary.</p>[legacy_pullquote author="Desk"]<img src="http://cdn.publisher-example.com/chart.png" alt="Rates chart" />',
            "yoast_canonical": "https://staging.publisher-example.com/2026/11/q4-global-rates-outlook/",
        }
    ],
    "rendered_pages": [
        {
            "url": "https://uk.publisher-example.com/2026/11/q4-global-rates-outlook/",
            "html": '<html><head><title>Q4 Global Rates</title></head><body><h1>Q4 Global Rates</h1><h4>Key Takeaways</h4><img src="https://cdn.publisher-example.com/hero.jpg" /></body></html>',
        }
    ],
    "hreflang_clusters": [
        {
            "https://uk.publisher-example.com/rates/": [
                "https://uk.publisher-example.com/rates/",
                "https://us.publisher-example.com/rates/",
            ],
            "https://us.publisher-example.com/rates/": [
                "https://us.publisher-example.com/rates/",
            ],
        }
    ],
}


def main() -> None:
    parser = argparse.ArgumentParser(description="Enterprise WordPress Multisite, Headless REST & WCAG AA QA Guard")
    parser.add_argument("--demo", action="store_true", help="Run built-in synthetic enterprise WordPress migration audit")
    parser.add_argument("--input", type=str, help="Path to JSON snapshot payload")
    args = parser.parse_args()

    if args.input:
        with open(args.input, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    else:
        data = DEMO_PAYLOAD

    print(json.dumps(run_wp_enterprise_audit(data), indent=2))


if __name__ == "__main__":
    main()
