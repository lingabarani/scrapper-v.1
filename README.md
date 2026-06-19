# Fashion Trends Project

Client-ready TypeScript scraper for the Blacksmith Research Fashion Trends Analytics POC. The repository implements the local ingestion portion of the SOW: weekly-capable image extraction from 8 fashion portals, local image storage, and per-portal Excel metadata.

## Scope

Implemented in this repository:

- Crawlee + Playwright browser scraping for ASOS, HBX/Hypebeast, Revolve, Zara, H&M, Vogue, Mango, and Shein.
- Browser-rendered DOM extraction for lazy-loaded catalog images.
- Product URL matching using portal-specific patterns.
- Clothing-only category page targeting, image download retries, browser-style headers, validation, and failure logging.
- Weekly partitioned storage under `data/raw-images/week=YYYY-WW/` and `data/metadata/week=YYYY-WW/`.
- Metadata for successful, failed, duplicate, blocked, out-of-scope, and AI-ineligible rows.
- Weekly coverage and ingestion reports under `data/reports/week=YYYY-WW/`.
- Safe resilience utilities for blocked-page diagnostics, bounded retry/backoff, request pacing, dedupe, and portal session tuning.
- Selenium fallback is restricted to Zara and Shein only.

Documented for the broader SOW:

- AWS ingestion, processing, data lake, and conversational-agent architecture.
- Bedrock visual analysis and Athena query path.
- Operations, troubleshooting, and portal extension guidance.

## Setup

```bash
npm install
npx playwright install chromium
npm run build
```

Copy `.env.example` to `.env` when you need local overrides.

## Run

```bash
npm run scrape:hbx -- --maxImagesPerPortal=10
npm run scrape:asos -- --maxImagesPerPortal=25
npm run scrape:all -- --maxImagesPerPortal=10
```

CLI options:

- `--portal=asos|hbx|revolve|zara|hm|vogue|mango|shein|all`
- `--startUrl="https://example.com/category"`
- `--maxImagesPerPortal=10`

## Output

Each run writes to weekly partitions:

```text
data/raw-images/week=YYYY-WW/portal=<asos|revolve|zara|hm|hbx|vogue|mango|shein>/category=<men_clothes|women_clothes|kids_clothes|other|unknown>/
data/metadata/week=YYYY-WW/<portal>_metadata.xlsx
data/metadata/week=YYYY-WW/all_portals_metadata.xlsx
data/reports/week=YYYY-WW/coverage-audit.md
data/reports/week=YYYY-WW/ingestion-summary.md
```

The scraper intentionally targets only men, women, and kids clothing/apparel category pages. It does not intentionally target shoes, footwear, bags, accessories, jewelry, beauty, home, decor, cosmetics, watches, or sunglasses.

Metadata category values remain `men_clothes`, `women_clothes`, `kids_clothes`, `other`, or `unknown`, but portal target progress counts only successful men/women/kids clothing images. Obvious non-clothing candidates are skipped before download when detectable and recorded as `download_status=skipped_out_of_scope`.

The scraper does not classify upper/lower/footwear, garment type, color, pattern, silhouette, neckline, sleeves, or design details during scraping. The workbook keeps `position`, `subcategory`, and `garment_type` for schema stability and writes them as `unknown` for AI/Bedrock Phase-3 enrichment.

Image filenames use `<portal>_<category>_<sha256short>_<timestamp>.<true_ext>`, for example `asos_men_clothes_a84f92cd_20260619T154212.jpg`.

The workbook includes category, source URL, image URL, local/S3-ready path, SHA256 identity, duplicate status, blocked status, resolution validation, AI eligibility, exclusion reason, error message, and scrape timestamp.

Useful validation commands:

```bash
npm run cleanup:current-week
npm run scrape:all -- --maxImagesPerPortal=40
npm run report:coverage
npm run report:ingestion
```

## SOW Alignment

The SOW describes a 4-layer AWS platform: ingestion, Bedrock processing, S3/Parquet/Athena data storage, and a Bedrock conversational agent. This repository is the reusable TypeScript ingestion foundation requested by the build prompt and can be containerized for ECS Fargate in the next delivery step.
