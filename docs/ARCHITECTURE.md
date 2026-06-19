# Architecture

## Local Scraper Flow

```text
src/main.ts
  -> src/config/portals.ts
  -> src/utils/portalRunner.ts
  -> Crawlee PlaywrightCrawler
  -> Playwright browser
  -> DOM extraction
  -> imageExtractor.ts
  -> imageDownloader.ts
  -> imageRegistry.ts
  -> metadataWriter.ts
  -> data/raw-images/week=YYYY-WW/portal=<portal>/category=<men_clothes|women_clothes|kids_clothes|other|unknown>/
  -> data/metadata/week=YYYY-WW/<portal>_metadata.xlsx
  -> data/reports/week=YYYY-WW/
```

## SOW Target AWS Flow

```text
EventBridge Scheduler
  -> Lambda orchestrator
  -> ECS Fargate scraper tasks
  -> S3 raw-images/{week}/{portal}/{category}/
  -> Step Functions
  -> Lambda image processor
  -> Amazon Bedrock Nova Pro 2
  -> S3 Parquet partitions
  -> Glue Catalog
  -> Athena
  -> Bedrock Agent Action Group
```

## Design Choices

- ECS Fargate is the SOW deployment target because Playwright scraping can exceed Lambda browser and runtime limits.
- The scraper is portal-config driven so product patterns and start URLs can change without rewriting runner logic.
- Crawlee owns browser lifecycle, request queue processing, retries, and session pooling through the npm package.
- Browser cookies are carried into image download fallbacks to improve asset access on session-sensitive portals.
- Local Excel output is weekly partitioned, with one workbook per portal plus `all_portals_metadata.xlsx` for combined audit review.
- Local raw image output is category-only. The scraper does not create `position=` folders and does not classify garment position/type during scraping.
- Coverage and ingestion reports are generated in `data/reports/week=YYYY-WW/` after full runner execution and by explicit report scripts.
- Image validation rejects invalid response classes such as HTML, JSON, SVG, empty bodies, and placeholder-like URLs. It does not enforce a minimum 10 KB size.

## Trend Processing Model

The downstream SOW processing layer should emit records containing week, portal, category, position, subcategory, garment type, predominant color, pattern, multi-value design attributes, image reference, and confidence. Weekly aggregations should normalize by portal, compare against a 3-4 week window, and label trends as emerging, uptrend, stable, downtrend, or strong downtrend.
