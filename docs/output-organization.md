# Output Organization

Scraped assets are organized by ISO week, portal, category, and garment position.

```text
data/
  raw-images/
    week=YYYY-WW/
      portal=<portal_name>/
        category=<men|women|kids|unknown>/
          position=<upper_garment|lower_garment|footwear|accessories|unknown>/
            <portal>_<category>_<position>_<sha256short>_<timestamp>.<detected_extension>
  metadata/
    week=YYYY-WW/
      <portal>_metadata.xlsx
      all_portals_metadata.xlsx
  reports/
    week=YYYY-WW/
      coverage-audit.md
      coverage-audit.json
      ingestion-summary.md
      ingestion-summary.json
  logs/
```

The generated `s3_image_key` mirrors the raw image path without the local `data/` prefix:

```text
raw-images/week=YYYY-WW/portal=<portal>/category=<category>/position=<position>/<filename>
```

Image names use the BRIDGE SOW convention with an eight-character SHA256 prefix, UTC timestamp, and the extension detected from the response content type, for example:

```text
asos_women_upper_garment_a91f23c9_20260617T103000.jpg
```

The filename extension is restored from content type when available, falling back to the image URL extension and then `.jpg`.

Accessories are stored under `position=accessories` and included in metadata, but their rows are marked `out_of_scope_for_ai_analysis=true`.

Rows that are not usable for BRIDGE AI analysis are also marked with `ai_eligible=false` and a specific `ai_ineligibility_reason`. Previous-week registry duplicates can still be AI eligible when they point to the original local file path and have valid category/position metadata.

Cross-week image dedupe is tracked in `data/index/image_registry.json`. The registry stores `image_id`, `sha256`, `first_seen_week`, `first_seen_portal`, `first_seen_image_url`, `original_local_path`, `original_s3_key`, and `first_seen_timestamp`. When a SHA256 image hash already exists in the registry, the downloader does not save another image, writes `download_status=skipped_previous_week_duplicate`, sets `is_new_image=false`, sets `already_seen_previous_week=true`, fills `duplicate_of` with the original `image_id`, and keeps a skipped row in Excel.

Duplicates found again within the same scraper process are not saved and are written as `download_status=skipped_duplicate_current_run`.

Run examples:

```bash
npm run build
npm run scrape:hbx -- --maxImagesPerPortal=10
npm run scrape:asos -- --maxImagesPerPortal=10
npm run scrape:mango -- --maxImagesPerPortal=10
npm run report:coverage
npm run report:ingestion
```
