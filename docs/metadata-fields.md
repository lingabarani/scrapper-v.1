# Metadata Fields

Metadata workbooks are written to `data/metadata/week=YYYY-WW/`. Column order matches `src/config/metadataSchema.ts`.

| Field | Datatype | Example | Description | Required | Phase Used |
| --- | --- | --- | --- | --- | --- |
| image_id | string | `a91f23c9...` | SHA256 hash of the downloaded image bytes. | Yes | Download, dedupe, AI handoff |
| scraper_run_id | string | `6f0f3a3a-...` | Unique scraper run identifier. | Yes | Scrape audit |
| week | string | `2026-W25` | ISO week partition. | Yes | Storage, reporting |
| portal | string | `asos` | Portal key/name. | Yes | Storage, reporting |
| category | string | `women_clothes` | One of `men_clothes`, `women_clothes`, `kids_clothes`, `other`, `unknown`. | Yes | Classification, AI routing |
| position | string | `unknown` | Set as `unknown` scraper-side. | Yes | Classification, AI routing |
| subcategory | string | `unknown` | Set as `unknown` scraper-side. | Yes | Classification |
| garment_type | string | `unknown` | Set as `unknown` scraper-side. | Yes | AI handoff |
| product_name | string | `Oversized jacket` | Product/title/alt text when available. | No | Review, enrichment |
| brand | string | `ASOS` | Portal label or brand text when known. | No | Review, enrichment |
| source_page_url | string | `https://www.asos.com/...` | Page or product URL where the image was found. | Yes | Traceability |
| image_url | string | `https://images.asos-media.com/...` | Original remote image URL. | Yes | Traceability |
| local_file_path | string | `E:\...\data\raw-images\...jpg` | Local saved image path. | Yes for successful downloads | Storage |
| s3_image_key | string | `raw-images/week=2026-W25/portal=asos/category=women_clothes/asos_women_clothes_a91f23c9_20260617T103000.jpg` | S3-ready object key. | Yes | Cloud storage |
| file_name | string | `asos_women_clothes_a91f23c9_20260617T103000.jpg` | Local/S3 image filename. | Yes for successful downloads | Storage |
| file_extension | string | `jpg` | Saved file extension. | Yes | Storage |
| file_size_bytes | number | `184220` | Downloaded byte size. | Yes | Quality checks |
| image_width_pixels | number | `1200` | Extracted image width, `0` if unavailable. | Yes | Quality checks |
| image_height_pixels | number | `1600` | Extracted image height, `0` if unavailable. | Yes | Quality checks |
| resolution_check_pass | boolean | `true` | True when dimensions meet minimum scraper quality threshold. | Yes | Quality checks |
| download_status | string | `success` | One of `success`, `failed`, `blocked`, `skipped_out_of_scope`, `skipped_duplicate`, `skipped_duplicate_current_run`, `skipped_previous_week_duplicate`. | Yes | Download audit |
| http_status | number | `200` | HTTP status from image/page request, `0` if unavailable. | Yes | Download audit |
| is_duplicate | boolean | `false` | True when SHA256 was already seen in the run. | Yes | Dedupe |
| is_new_image | boolean | `true` | True only when the image is saved and added to `data/index/image_registry.json`. | Yes | Cross-week dedupe |
| already_seen_previous_week | boolean | `false` | True when SHA256 exists in the registry from another week. | Yes | Cross-week dedupe |
| duplicate_of | string | `a91f23c9...` | Original image_id for duplicates, blank otherwise. | No | Dedupe |
| first_seen_week | string | `2026-W25` | Registry week for the original image, blank for failed rows. | No | Cross-week dedupe |
| retry_count | number | `1` | Download attempt count for the final metadata row. | Yes | Download audit |
| blocked_status | string | `none` | One of `none`, `captcha`, `verification_page`, `access_denied`, `rate_limited`, `empty_response`, `bot_detected`, `cloudflare`, `akamai`, `datadome`, `imperva`, `perimeterx`, `fastly`, or `generic_waf`. | Yes | Blocking audit |
| out_of_scope_for_ai_analysis | boolean | `false` | True for obvious non-clothing rows such as shoes, accessories, beauty, home, decor, watches, or sunglasses. | Yes | AI routing |
| ai_eligible | boolean | `true` | True when a successful row or duplicate has a valid category and no blocked/failed/error state. | Yes | AI routing |
| ai_ineligibility_reason | string | `blocked` | Blank for eligible rows. Otherwise one of `missing_image_url`, `missing_image_path`, `unsupported_download_status`, `blocked`, `download_failed`, `out_of_scope`, or `error_detected`. | Yes | AI routing, audit |
| ai_exclusion_reason | string | `blocked` | Alias populated with the same value as `ai_ineligibility_reason`. | Yes | AI routing, audit |
| error_message | string | `HTTP 403` | Error detail for failed rows. | No | Debugging |
| date_downloaded | string | `2026-06-17` | UTC date when the row was produced. | Yes | Audit |
| timestamp_downloaded | string | `2026-06-17T10:30:00.000Z` | UTC timestamp when the row was produced. | Yes | Audit |

The scraper intentionally targets men, women, and kids clothing/apparel pages only. Target progress counts only successful `men_clothes`, `women_clothes`, and `kids_clothes` records. Obvious non-clothing candidates are skipped when URL, breadcrumb, alt text, product title, or page URL indicates shoes, footwear, bags, accessories, jewelry, beauty, home, decor, cosmetics, watches, or sunglasses.

Position-related fields (`position`, `subcategory`, `garment_type`) are set to `unknown` on the scraper side. AI/Bedrock Phase-3 is responsible for garment position, garment type, color, pattern, silhouette, neckline, sleeves, and design details.
