# Output Organization

Scraped assets are organized by ISO week, portal, and category.

```text
data/
  raw-images/
    week=YYYY-WW/
      portal=<portal_name>/
        category=<men_clothes|women_clothes|kids_clothes|other|unknown>/
          <portal>_<category>_<sha256short>_<timestamp>.<true_ext>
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
raw-images/week=YYYY-WW/portal=<portal>/category=<category>/<filename>
```

Image names use underscores between portal/category/hash, an eight-character SHA256 prefix, UTC timestamp, and the true extension detected from the response content type. This keeps filenames valid on Windows. Example:

```text
asos_women_clothes_a91f23c9_20260617T103000.jpg
```

The filename extension is restored from content type when available, falling back to the image URL extension and then `.jpg`.

Scraping intentionally targets clothing/apparel category pages only. The scraper targets men, women, and kids clothing pages and does not intentionally target shoes, footwear, bags, accessories, jewelry, beauty, home, decor, cosmetics, watches, or sunglasses.

The only possible category folders are `men_clothes`, `women_clothes`, `kids_clothes`, `other`, and `unknown`; no `position=` folders are created. Portal target progress counts only successful `men_clothes`, `women_clothes`, and `kids_clothes` images.

Obvious non-clothing candidates are skipped before download when URL, breadcrumb, alt text, product title, or page URL indicates shoes/accessories/beauty/home. These rows are retained in metadata as `download_status=skipped_out_of_scope` and are not counted toward target progress.

Scraper-side position, subcategory, and garment type classification are removed. They are set as unknown in the metadata:
- `position = unknown`
- `subcategory = unknown`
- `garment_type = unknown`

Rows that are not usable for BRIDGE AI analysis are marked with `ai_eligible=false` and a specific `ai_ineligibility_reason`. Previous-week registry duplicates can still be AI eligible when they point to the original local file path and have valid category metadata.

Cross-week image dedupe is tracked in `data/index/image_registry.json`. The registry stores `image_id`, `sha256`, `first_seen_week`, `first_seen_portal`, `first_seen_image_url`, `original_local_path`, `original_s3_key`, and `first_seen_timestamp`. When a SHA256 image hash already exists in the registry, the downloader does not save another image, writes `download_status=skipped_previous_week_duplicate`, sets `is_new_image=false`, sets `already_seen_previous_week=true`, fills `duplicate_of` with the original `image_id`, and keeps a skipped row in Excel.

Duplicates found again within the same scraper process are not saved and are written as `download_status=skipped_duplicate_current_run`.

Failure diagnostics, when available, are stored under `data/reports/week=YYYY-WW/diagnostics/portal=<portal>/` and may include screenshot, HTML, page title, final URL, body snippet, blocked status, portal, timestamp, and retry count. Cookies and secrets are not saved.

Run examples:

```bash
npm run build
npm run scrape:hbx -- --maxImagesPerPortal=10
npm run scrape:asos -- --maxImagesPerPortal=10
npm run scrape:mango -- --maxImagesPerPortal=10
npm run report:coverage
npm run report:ingestion
```
