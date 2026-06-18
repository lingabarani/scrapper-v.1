# Portal AI Eligibility Debug

Week: `2026-W25`

Source reviewed:
- `data/metadata/week=2026-W25/all_portals_metadata.xlsx`
- Per-portal metadata workbooks in `data/metadata/week=2026-W25/`
- Local file paths referenced by metadata
- Current AI prep outputs in `data/processed/week=2026-W25/`

Current AI preparation rule:
- `download_status` must be `success`
- `out_of_scope_for_ai_analysis` must be `false`
- `local_file_path` must not be empty
- the local file must exist on disk
- image dimensions and `resolution_check_pass` are not required

## Executive Summary

Only `revolve` has AI-eligible records because only Revolve has rows in `all_portals_metadata.xlsx` where:

- `download_status = success`
- `out_of_scope_for_ai_analysis = false`
- `local_file_path` is populated
- the referenced file exists

All other portals are blocked by either duplicate statuses, failed downloads, missing local paths, out-of-scope flags, or a combination of those fields.

## Portal Eligibility Overview

| Portal | Total rows | Eligible | Main blocker | Files exist | Empty local paths |
| --- | ---: | ---: | --- | ---: | ---: |
| asos | 40 | 0 | `download_status=skipped_previous_week_duplicate` | 40 | 0 |
| hbx | 28 | 0 | duplicate rows plus 4 failed rows | 24 | 4 |
| hm | 9 | 0 | failed downloads / blocked pages | 0 | 9 |
| mango | 8 | 0 | failed downloads / 403 blocked | 0 | 8 |
| revolve | 39 | 9 | 30 duplicate rows rejected; 9 success rows eligible | 39 | 0 |
| shein | 7 | 0 | failed downloads / 403 blocked | 0 | 7 |
| vogue | 3 | 0 | failed downloads / bad pages | 0 | 3 |
| zara | 10 | 0 | failed downloads / blocked or bad pages | 0 | 10 |

## Combined Metadata Counts

| Portal | `download_status` | Count |
| --- | --- | ---: |
| asos | `skipped_previous_week_duplicate` | 40 |
| hbx | `skipped_previous_week_duplicate` | 24 |
| hbx | `failed` | 4 |
| hm | `failed` | 9 |
| mango | `failed` | 8 |
| revolve | `skipped_previous_week_duplicate` | 30 |
| revolve | `success` | 9 |
| shein | `failed` | 7 |
| vogue | `failed` | 3 |
| zara | `failed` | 10 |

## ASOS

Why ASOS has 0 eligible records:

- In `all_portals_metadata.xlsx`, all 40 ASOS rows have `download_status=skipped_previous_week_duplicate`.
- All 40 rows have `is_duplicate=true`.
- All 40 rows have `already_seen_previous_week=true`.
- All 40 rows have files present on disk.
- 10 of the 40 rows are also marked `out_of_scope_for_ai_analysis=true`.

Blocking fields:

- Primary: `download_status`
- Secondary for 10 rows: `out_of_scope_for_ai_analysis`

Portal-wise save paths:

- `data/raw-images/week=2026-W25/portal=asos/category=women/position=upper_garment/`
- `data/raw-images/week=2026-W25/portal=asos/category=women/position=lower_garment/`
- `data/raw-images/week=2026-W25/portal=asos/category=women/position=footwear/`
- `data/raw-images/week=2026-W25/portal=asos/category=women/position=accessories/`
- `data/raw-images/week=2026-W25/portal=asos/category=men/position=upper_garment/`
- `data/raw-images/week=2026-W25/portal=asos/category=men/position=lower_garment/`
- `data/raw-images/week=2026-W25/portal=asos/category=men/position=footwear/`
- `data/raw-images/week=2026-W25/portal=asos/category=men/position=accessories/`

Expected or bug:

- Mostly expected if prior duplicate images should be excluded from AI analysis.
- There is a metadata consistency issue: `asos_metadata.xlsx` has 10 `success` rows with stale/nonexistent file paths, while `asos_metadata_20260617T122951.xlsx` and `all_portals_metadata.xlsx` have 40 duplicate rows. The AI prep uses `all_portals_metadata.xlsx`, so the duplicate rows are the active source of truth.

Exact fix needed:

- If duplicate images should remain excluded, no AI-prep fix is needed for ASOS.
- If existing duplicate files should still be analyzed, change the eligibility rule to allow `download_status=skipped_previous_week_duplicate` when `local_file_path` exists and `out_of_scope_for_ai_analysis=false`.
- Clean up the stale `asos_metadata.xlsx` or regenerate per-portal metadata so `asos_metadata.xlsx` and `all_portals_metadata.xlsx` agree.
- If ASOS should produce new eligible images, clear/reset the duplicate registry for the intended test scope or scrape new ASOS URLs/images that are not already marked `already_seen_previous_week=true`.

## HBX

Why HBX has 0 eligible records:

- 24 rows have `download_status=skipped_previous_week_duplicate`.
- Those 24 rows have files on disk, but are blocked by `download_status`.
- 4 rows have `download_status=failed`.
- The 4 failed rows have empty `local_file_path`.
- Error message for the failed rows: `No valid product images found for target`.
- 8 duplicate rows are also marked `out_of_scope_for_ai_analysis=true`.

Blocking fields:

- Primary for 24 rows: `download_status`
- Primary for 4 rows: `download_status` plus missing `local_file_path`
- Secondary for 8 rows: `out_of_scope_for_ai_analysis`

Portal-wise save paths:

- `data/raw-images/week=2026-W25/portal=hbx/category=men/position=upper_garment/`
- `data/raw-images/week=2026-W25/portal=hbx/category=men/position=footwear/`
- `data/raw-images/week=2026-W25/portal=hbx/category=men/position=accessories/`
- `data/raw-images/week=2026-W25/portal=hbx/category=women/position=upper_garment/`
- `data/raw-images/week=2026-W25/portal=hbx/category=women/position=footwear/`
- `data/raw-images/week=2026-W25/portal=hbx/category=women/position=accessories/`

Expected or bug:

- Duplicate rejection is expected if prior-week duplicates should not be analyzed.
- The 4 failed rows are crawler/extraction misses, not an AI-prep bug.

Exact fix needed:

- For duplicate rows, either scrape new HBX images or allow `skipped_previous_week_duplicate` rows with existing files if duplicates should be AI-analyzed.
- For failed rows, improve HBX target URLs/selectors/image extraction so each target finds product images and writes `local_file_path`.

## H&M

Why H&M has 0 eligible records:

- All 9 rows have `download_status=failed`.
- All 9 rows have empty `local_file_path`.
- No referenced files exist.
- 1 row is also marked `out_of_scope_for_ai_analysis=true`.
- Error messages include:
  - `Bad or unavailable page detected` for 6 rows
  - `Request blocked - received 403 status code.` for 3 rows

Blocking fields:

- Primary: `download_status`
- Primary: missing `local_file_path`
- Secondary for 1 row: `out_of_scope_for_ai_analysis`

Portal-wise save paths:

- No H&M image save paths were populated because no image downloads succeeded.

Expected or bug:

- Expected from blocked/unavailable pages during scraping, not an AI-prep bug.

Exact fix needed:

- Fix H&M crawling before AI prep: improve browser session handling, waits, headers/cookies, and blocked-page recovery.
- Re-run H&M scraping until rows have `download_status=success` and populated `local_file_path`.

## Mango

Why Mango has 0 eligible records:

- All 8 rows have `download_status=failed`.
- All 8 rows have empty `local_file_path`.
- No referenced files exist.
- 1 row is also marked `out_of_scope_for_ai_analysis=true`.
- Error message for all rows: `Request blocked - received 403 status code.`

Blocking fields:

- Primary: `download_status`
- Primary: missing `local_file_path`
- Secondary for 1 row: `out_of_scope_for_ai_analysis`

Portal-wise save paths:

- No Mango image save paths were populated because no image downloads succeeded.

Expected or bug:

- Expected from a 403 block during scraping, not an AI-prep bug.

Exact fix needed:

- Fix Mango scraping/block handling first: use stronger browser-like request headers, session/cookie persistence, Playwright page rendering, or proxy/session rotation if permitted.
- Re-run Mango scraping and regenerate metadata after successful image downloads.

## Vogue

Why Vogue has 0 eligible records:

- All 3 rows have `download_status=failed`.
- All 3 rows have empty `local_file_path`.
- No referenced files exist.
- 1 row is also marked `out_of_scope_for_ai_analysis=true`.
- Error message for all rows: `Bad or unavailable page detected`.

Blocking fields:

- Primary: `download_status`
- Primary: missing `local_file_path`
- Secondary for 1 row: `out_of_scope_for_ai_analysis`

Portal-wise save paths:

- No Vogue image save paths were populated because no image downloads succeeded.

Expected or bug:

- Expected from unavailable/bad source pages or blocked page detection, not an AI-prep bug.

Exact fix needed:

- Review Vogue start URLs and page availability.
- Update Vogue extraction selectors and blocked-page detection if valid fashion pages are being misclassified.
- Re-run Vogue scraping after valid image candidates are found and downloaded.

## Zara

Why Zara has 0 eligible records:

- All 10 rows have `download_status=failed`.
- All 10 rows have empty `local_file_path`.
- No referenced files exist.
- 1 row is also marked `out_of_scope_for_ai_analysis=true`.
- Error messages include:
  - `Bad or unavailable page detected` for 7 rows
  - `Blocked or verification page detected: Access Denied` for 2 rows
  - `Request blocked - received 403 status code.` for 1 row

Blocking fields:

- Primary: `download_status`
- Primary: missing `local_file_path`
- Secondary for 1 row: `out_of_scope_for_ai_analysis`

Portal-wise save paths:

- No Zara image save paths were populated because no image downloads succeeded.

Expected or bug:

- Expected from blocked/verification pages during scraping, not an AI-prep bug.

Exact fix needed:

- Use or improve the existing Zara Selenium fallback flow.
- Improve Zara session handling, waits, and blocked-page recovery.
- Re-run Zara scraping until product image downloads succeed and `local_file_path` is populated.

## Shein

Why Shein has 0 eligible records:

- All 7 rows have `download_status=failed`.
- All 7 rows have empty `local_file_path`.
- No referenced files exist.
- No Shein rows are marked out of scope.
- Error message for all rows: `Request blocked - received 403 status code.`

Blocking fields:

- Primary: `download_status`
- Primary: missing `local_file_path`

Portal-wise save paths:

- No Shein image save paths were populated because no image downloads succeeded.

Expected or bug:

- Expected from a 403 block during scraping, not an AI-prep bug.

Exact fix needed:

- Fix Shein scraping/block handling first: browser-rendered scraping, valid session cookies, headers, and allowed retry/proxy strategy if permitted.
- Re-run Shein scraping and regenerate metadata after successful downloads.

## Why Revolve Works

Revolve has 39 rows:

- 9 rows have `download_status=success`.
- Those 9 rows have `out_of_scope_for_ai_analysis=false`.
- Those 9 rows have populated `local_file_path`.
- All 9 referenced files exist on disk.
- The remaining 30 rows are `skipped_previous_week_duplicate` and are rejected by the current eligibility rule.

One note: the 9 eligible Revolve rows still have `ai_exclusion_reason=dimension_unreadable` in the metadata, but the current AI preparation rule intentionally does not require readable dimensions or `resolution_check_pass=true`. That is why those rows are now eligible.

## Overall Diagnosis

This is not primarily an AI preparation bug anymore. The AI-prep eligibility rule is doing what it was asked to do.

The zero-eligible portals fall into two groups:

1. Duplicate-but-file-exists portals:
   - ASOS
   - HBX, partially

   These are blocked by `download_status=skipped_previous_week_duplicate`. The files exist, but the current rule requires `download_status=success`.

2. Failed/no-file portals:
   - H&M
   - Mango
   - Vogue
   - Zara
   - Shein
   - HBX, partially

   These are blocked because scraping failed, so there is no usable local image path for AI analysis.

## Recommended Fix Order

1. Decide duplicate policy for AI analysis.
   - If duplicates with existing local files should be analyzed, allow `skipped_previous_week_duplicate` rows when the file exists and the row is not out of scope.
   - If duplicates should stay excluded, keep the current rule and scrape fresh images.

2. Fix blocked/failed portal crawlers.
   - Prioritize Zara, H&M, Mango, Shein, and Vogue because they currently produce no local files.

3. Regenerate metadata after crawler fixes.
   - Run the scraper again.
   - Re-run `npm run analysis:prepare`.
   - Re-run `npm run analysis:rejection-report`.

4. Clean up ASOS metadata consistency.
   - `asos_metadata.xlsx` and `all_portals_metadata.xlsx` do not currently tell the same story.
   - Regenerate or replace the stale ASOS workbook so per-portal and combined metadata are aligned.
