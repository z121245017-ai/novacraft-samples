#!/usr/bin/env python3
"""
shopify_plus_qa_guard.py
Zero-dependency Shopify & Shopify Plus Migration, Liquid Canonical/SEO,
Variant Pricing/Schema, and Legacy 301 Redirect Pre-Launch QA Guard.
"""
from __future__ import annotations

import argparse
import json
import re
from typing import Any, Dict, List


def audit_liquid_seo_and_canonicals(pages: List[Dict[str, Any]]) -> List[Dict[str, str]]:
    findings: List[Dict[str, str]] = []
    for p in pages:
        url = p.get("url", "")
        html = p.get("html", "")

        # 1. Detect /collections/<handle>/products/<slug> non-canonical internal links
        collection_prod_links = re.findall(
            r'href=["\']((?:https?://[^"\']+)?/collections/[^"\'/]+/products/[^"\'?#]+)["\']',
            html,
            flags=re.I,
        )
        if collection_prod_links:
            findings.append(
                {
                    "severity": "HIGH",
                    "code": "COLLECTION_SCOPED_PRODUCT_URL",
                    "target": url,
                    "detail": (
                        f"Found {len(collection_prod_links)} collection-scoped product href(s) "
                        f"(e.g. '{collection_prod_links[0]}') diluting crawl equity; render '{{{{ product.url }}}}' instead of '| within: collection'."
                    ),
                }
            )

        # 2. Leftover .myshopify.com or staging host links
        staging_refs = re.findall(
            r"https?://[a-z0-9-]+\.myshopify\.com[^\s\"'<>]*",
            html,
            flags=re.I,
        )
        # Filter out legitimate cdn.shopify.com asset URLs (already excluded by .myshopify.com)
        if staging_refs:
            findings.append(
                {
                    "severity": "CRITICAL",
                    "code": "LEFTOVER_MYSHOPIFY_STAGING_LINK",
                    "target": url,
                    "detail": f"Hardcoded staging/myshopify domain leaked in storefront markup: '{staging_refs[0]}'.",
                }
            )

        # 3. Canonical tag presence & mismatch check
        canon_matches = re.findall(
            r'<link[^>]+rel=["\']canonical["\'][^>]+href=["\']([^"\']+)["\']',
            html,
            flags=re.I,
        )
        if len(canon_matches) == 0:
            findings.append(
                {
                    "severity": "HIGH",
                    "code": "MISSING_CANONICAL_TAG",
                    "target": url,
                    "detail": "Page markup is missing a <link rel='canonical'> tag.",
                }
            )
        elif len(canon_matches) > 1:
            findings.append(
                {
                    "severity": "HIGH",
                    "code": "DUPLICATE_CANONICAL_TAGS",
                    "target": url,
                    "detail": f"Multiple canonical tags ({len(canon_matches)}) emitted by theme.liquid and SEO app snippet.",
                }
            )
        elif "/collections/" in canon_matches[0] and "/products/" in canon_matches[0]:
            findings.append(
                {
                    "severity": "CRITICAL",
                    "code": "NON_ROOT_PRODUCT_CANONICAL",
                    "target": url,
                    "detail": f"Canonical URL '{canon_matches[0]}' points to collection path instead of '/products/<handle>'.",
                }
            )

        # 4. Render-blocking third-party script tags in <head> without defer/async
        head_match = re.search(r"<head[^>]*>(.*?)</head>", html, flags=re.I | re.S)
        if head_match:
            script_tags = re.findall(r"<script\b[^>]*src=[^>]*>", head_match.group(1), flags=re.I)
            for tag in script_tags:
                if not re.search(r"\b(?:defer|async)\b", tag, flags=re.I) and "type=\"application/ld+json\"" not in tag.lower():
                    findings.append(
                        {
                            "severity": "MEDIUM",
                            "code": "RENDER_BLOCKING_LIQUID_SCRIPT",
                            "target": url,
                            "detail": f"Synchronous <head> script without defer/async slows LCP: {tag[:90]}",
                        }
                    )
    return findings


def audit_redirect_map(redirects: List[Dict[str, Any]]) -> List[Dict[str, str]]:
    findings: List[Dict[str, str]] = []
    target_lookup = {r.get("from_path"): r.get("to_path") for r in redirects}

    for r in redirects:
        src = r.get("from_path", "")
        dst = r.get("to_path", "")
        status = int(r.get("observed_status", 301))
        final_status = int(r.get("destination_status", 200))

        if status not in (301, 308):
            findings.append(
                {
                    "severity": "HIGH",
                    "code": "NON_PERMANENT_MIGRATION_REDIRECT",
                    "target": f"{src} -> {dst}",
                    "detail": f"Legacy URL returned HTTP {status} instead of permanent 301/308.",
                }
            )

        if final_status >= 400:
            findings.append(
                {
                    "severity": "CRITICAL",
                    "code": "BROKEN_REDIRECT_DESTINATION",
                    "target": f"{src} -> {dst}",
                    "detail": f"Redirect target resolved to HTTP {final_status} (lost organic landing page).",
                }
            )

        if dst in target_lookup and target_lookup[dst] != dst:
            findings.append(
                {
                    "severity": "HIGH",
                    "code": "MULTI_HOP_REDIRECT_CHAIN",
                    "target": f"{src} -> {dst} -> {target_lookup[dst]}",
                    "detail": "Multi-hop redirect chain detected; flatten directly to final Shopify handle.",
                }
            )
    return findings


def audit_variants_and_jsonld(products: List[Dict[str, Any]]) -> List[Dict[str, str]]:
    findings: List[Dict[str, str]] = []
    seen_skus = set()

    for prod in products:
        handle = prod.get("handle", "unknown-product")
        schema_offers = {str(o.get("sku")): o for o in prod.get("jsonld_offers", [])}

        for v in prod.get("variants", []):
            sku = str(v.get("sku") or "").strip()
            price = float(v.get("price", 0))
            compare_at = v.get("compare_at_price")
            available = bool(v.get("available", True))

            if not sku:
                findings.append(
                    {
                        "severity": "HIGH",
                        "code": "MISSING_VARIANT_SKU",
                        "target": handle,
                        "detail": f"Variant '{v.get('title', '')}' has an empty SKU.",
                    }
                )
            elif sku in seen_skus:
                findings.append(
                    {
                        "severity": "HIGH",
                        "code": "DUPLICATE_CATALOG_SKU",
                        "target": f"{handle}:{sku}",
                        "detail": f"Duplicate SKU '{sku}' across catalog import.",
                    }
                )
            else:
                seen_skus.add(sku)

            if price <= 0 and available and not v.get("allow_zero_price_gift", False):
                findings.append(
                    {
                        "severity": "CRITICAL",
                        "code": "ZERO_PRICE_PURCHASABLE_VARIANT",
                        "target": f"{handle}:{sku}",
                        "detail": f"Live available variant '{sku}' has price={price:.2f}.",
                    }
                )

            if compare_at is not None and float(compare_at) <= price:
                findings.append(
                    {
                        "severity": "MEDIUM",
                        "code": "INVERTED_COMPARE_AT_PRICE",
                        "target": f"{handle}:{sku}",
                        "detail": f"compare_at_price ({compare_at}) <= price ({price}); breaks Liquid sale badge logic.",
                    }
                )

            if sku and sku in schema_offers:
                so = schema_offers[sku]
                schema_in_stock = "instock" in str(so.get("availability", "")).lower()
                if schema_in_stock != available:
                    findings.append(
                        {
                            "severity": "HIGH",
                            "code": "JSONLD_AVAILABILITY_DRIFT",
                            "target": f"{handle}:{sku}",
                            "detail": (
                                f"Liquid variant available={available} contradicts JSON-LD Offer availability='{so.get('availability')}' "
                                "(Google Merchant Center disapproval risk)."
                            ),
                        }
                    )
    return findings


def run_shopify_audit(payload: Dict[str, Any]) -> Dict[str, Any]:
    findings = (
        audit_liquid_seo_and_canonicals(payload.get("pages", []))
        + audit_redirect_map(payload.get("redirects", []))
        + audit_variants_and_jsonld(payload.get("products", []))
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
    "pages": [
        {
            "url": "https://brand-example.co.uk/collections/mens-boots",
            "html": (
                "<html><head>"
                '<link rel="canonical" href="https://brand-example.co.uk/collections/mens-boots" />'
                '<link rel="canonical" href="https://brand-example.co.uk/collections/mens-boots?page=1" />'
                '<script src="https://legacy-reviews-app.example.net/widget.js"></script>'
                "</head><body>"
                '<a href="/collections/mens-boots/products/goodyear-welt-chelsea">Chelsea Boot</a>'
                '<a href="https://brand-staging-uk.myshopify.com/pages/size-guide">Size Guide</a>'
                "</body></html>"
            ),
        }
    ],
    "redirects": [
        {
            "from_path": "/catalog/product/view/id/412",
            "to_path": "/ footwear/chelsea-old".replace(" ", ""),
            "observed_status": 302,
            "destination_status": 301,
        },
        {
            "from_path": "/footwear/chelsea-old",
            "to_path": "/products/goodyear-welt-chelsea",
            "observed_status": 301,
            "destination_status": 200,
        },
        {
            "from_path": "/shipping-returns.html",
            "to_path": "/policies/refund-policy-typo",
            "observed_status": 301,
            "destination_status": 404,
        },
    ],
    "products": [
        {
            "handle": "goodyear-welt-chelsea",
            "variants": [
                {"sku": "BOOT-BLK-09", "title": "UK 9 / Black", "price": 245.0, "compare_at_price": 220.0, "available": False},
                {"sku": "BOOT-BRN-10", "title": "UK 10 / Espresso", "price": 0.0, "compare_at_price": None, "available": True},
            ],
            "jsonld_offers": [
                {"sku": "BOOT-BLK-09", "price": "245.00", "availability": "https://schema.org/InStock"},
            ],
        }
    ],
}


def main() -> None:
    parser = argparse.ArgumentParser(description="Shopify Plus Migration & Technical SEO Pre-Launch QA Guard")
    parser.add_argument("--demo", action="store_true", help="Run built-in synthetic Shopify Plus migration audit")
    parser.add_argument("--input", type=str, help="Path to JSON snapshot payload")
    args = parser.parse_args()

    if args.input:
        with open(args.input, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    else:
        data = DEMO_PAYLOAD

    print(json.dumps(run_shopify_audit(data), indent=2))


if __name__ == "__main__":
    main()
