# Runbook

## Daily or Weekly Local Execution

1. Pull the latest repository changes.
2. Run `npm install` if dependencies changed.
3. Run `npm run build`.
4. Run one portal first, usually `npm run scrape:hbx -- --maxImagesPerPortal=10`.
5. Confirm images exist under `data/raw-images/week=YYYY-WW/portal=hbx/category=<men_clothes|women_clothes|kids_clothes|other|unknown>/`.
6. Open `data/metadata/week=YYYY-WW/hbx_metadata.xlsx` and check success/failure records.
7. Run `npm run scrape:all -- --maxImagesPerPortal=25` when the smoke test is healthy.
8. Review `data/reports/week=YYYY-WW/coverage-audit.md` and `data/reports/week=YYYY-WW/ingestion-summary.md`.
9. If any portal records blocked pages, review `data/reports/week=YYYY-WW/diagnostics/portal=<portal>/`.

## Acceptance Test

```bash
npm install
npm run build
npm run scrape:hbx -- --maxImagesPerPortal=10
```

Expected result:

- Build passes.
- HBX opens in Chromium through Crawlee/Playwright.
- Images are written to `data/raw-images/week=YYYY-WW/portal=hbx/category=<men_clothes|women_clothes|kids_clothes|other|unknown>/`.
- Metadata is written to `data/metadata/week=YYYY-WW/hbx_metadata.xlsx`.
- Reports are written to `data/reports/week=YYYY-WW/`.

## Environment Controls

- `MAX_IMAGES_PER_PORTAL`: default image limit.
- `CRAWLER_MAX_CONCURRENCY`: default `1`.
- `CRAWLER_MAX_REQUEST_RETRIES`: page retry count before a failed metadata row is written.
- `CRAWLER_NAVIGATION_TIMEOUT_SECS`: page navigation timeout.
- `CRAWLER_REQUEST_TIMEOUT_SECS`: request handler timeout.
- `CRAWLER_SESSION_POOL_SIZE`: number of Crawlee browser sessions maintained for cookie continuity.
- `CRAWLER_SESSION_MAX_USAGE_COUNT`: maximum reuse count for each session before rotation.
- `CRAWLER_HEADLESS`: set to `false` for local visual debugging.
- `CRAWLER_MIN_DELAY_MS`: minimum page-level pacing delay before each request.
- `CRAWLER_MAX_DELAY_MS`: maximum page-level pacing delay before each request.
- `CRAWLER_SAME_DOMAIN_DELAY_MS`: minimum delay between requests to the same domain.
- `CRAWLER_RATE_LIMIT_BACKOFF_MS`: base backoff for `429` / rate-limited pages.
- `CRAWLER_ACCESS_DENIED_BACKOFF_MS`: base backoff for retryable `403` / access-denied pages.
- `CRAWLER_EMPTY_RESPONSE_BACKOFF_MS`: base backoff for empty responses.
- `CRAWLER_MAX_SCROLLS`: bounded scroll limit before image extraction.
- `CRAWLER_<PORTAL>_MAX_SCROLLS`: optional portal-specific scroll override, for example `CRAWLER_ZARA_MAX_SCROLLS`.
- Portal config also defines conservative defaults for session pool size, session usage count, min/max delay, scroll rounds, and image stabilization rounds.
- `DOWNLOAD_MIN_DELAY_MS` and `DOWNLOAD_MAX_DELAY_MS`: random delay range.
- `RESPECT_ROBOTS_TXT`: set to `false` only for controlled feasibility testing.

## Safe Resilience Behavior

- Blocked statuses are classified as `none`, `captcha`, `verification_page`, `access_denied`, `rate_limited`, `empty_response`, `bot_detected`, `cloudflare`, `akamai`, `datadome`, `imperva`, `perimeterx`, `fastly`, or `generic_waf`.
- WAF/vendor labels are diagnostic only. They do not trigger bypass logic.
- CAPTCHA and verification pages are recorded and stopped. The scraper does not solve or bypass challenges.
- `403`, `429`, and empty responses use bounded retry/backoff and then write failure metadata.
- Failure diagnostics are saved only on failure and may include screenshot, HTML, title, final URL, body snippet, blocked status, and timestamp.
- Selenium fallback is restricted to Zara and Shein only. Use `npm run scrape:zara:selenium -- --portal=zara` or `npx tsx src/fallbacks/sheinSeleniumScraper.ts` after building/installing dependencies.
- Selenium fallback must not be added to ASOS, Revolve, H&M, HBX, Vogue, or Mango.

## Data Scope

- The scraper collects category-level fashion imagery from configured category/listing URLs only.
- Allowed categories are `men_clothes`, `women_clothes`, `kids_clothes`, `other`, and `unknown`.
- Each portal target is 300 valid images by default.
- A valid target image has `download_status=success`, a readable local file path, and category `men_clothes`, `women_clothes`, or `kids_clothes`.
- `other` and `unknown` remain metadata categories but do not count toward the 300-image portal target.
- Obvious shoes, footwear, bags, accessories, jewelry, beauty, home, decor, cosmetics, watches, and sunglasses candidates are skipped before download when detectable.
- Skipped non-clothing rows are recorded as `download_status=skipped_out_of_scope`, `out_of_scope_for_ai_analysis=true`, `in_scope_for_trend_analysis=false`, and `counted_toward_portal_target=false`.
- Image filenames use the Windows-safe format `<portal>_<category>_<sha256short>_<timestamp>.<true_ext>`.
- It does not classify upper/lower/footwear, garment type, color, pattern, silhouette, neckline, sleeves, or design details during scraping. Detailed garment classification is deferred to the downstream AI/Bedrock analysis stage.
- `position`, `subcategory`, and `garment_type` remain in metadata for schema stability and are written as `unknown` scraper-side.

## Handoff Notes

For AWS deployment, package this scraper in a Docker image with Playwright browsers installed, run one ECS Fargate task per portal, and write raw images to the SOW S3 prefix structure.
