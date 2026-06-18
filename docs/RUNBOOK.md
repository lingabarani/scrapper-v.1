# Runbook

## Daily or Weekly Local Execution

1. Pull the latest repository changes.
2. Run `npm install` if dependencies changed.
3. Run `npm run build`.
4. Run one portal first, usually `npm run scrape:hbx -- --maxImagesPerPortal=10`.
5. Confirm images exist under `data/raw-images/week=YYYY-WW/portal=hbx/category=<category>/position=<position>/`.
6. Open `data/metadata/week=YYYY-WW/hbx_metadata.xlsx` and check success/failure records.
7. Run `npm run scrape:all -- --maxImagesPerPortal=25` when the smoke test is healthy.
8. Review `data/reports/week=YYYY-WW/coverage-audit.md` and `data/reports/week=YYYY-WW/ingestion-summary.md`.

## Acceptance Test

```bash
npm install
npm run build
npm run scrape:hbx -- --maxImagesPerPortal=10
```

Expected result:

- Build passes.
- HBX opens in Chromium through Crawlee/Playwright.
- Images are written to `data/raw-images/week=YYYY-WW/portal=hbx/category=<category>/position=<position>/`.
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
- `DOWNLOAD_MIN_DELAY_MS` and `DOWNLOAD_MAX_DELAY_MS`: random delay range.
- `RESPECT_ROBOTS_TXT`: set to `false` only for controlled feasibility testing.

## Handoff Notes

For AWS deployment, package this scraper in a Docker image with Playwright browsers installed, run one ECS Fargate task per portal, and write raw images to the SOW S3 prefix structure.
