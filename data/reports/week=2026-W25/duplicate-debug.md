# Duplicate Debug Report

Generated: 2026-06-18T12:43:38.616Z
Week: 2026-W25

## Findings

- SHA-256 is calculated from downloaded bytes before any image is written.
- Current-run duplicates are checked by byte hash before registry duplicates.
- Registry duplicates are checked by byte hash before saving.
- The legacy src/utils/imageDownloader.ts only re-exports the shared downloader; it is not a separate save path.
- Duplicate rows may contain local_file_path because they reference the original saved file, not because the duplicate was saved again.
- If the same visual appears through a different CDN resize/transformation, the bytes can differ and the SHA-256 will differ; those variants are treated as distinct images.

## Portal Summary

| Portal | Records | Downloaded | Current-Run Duplicates | Previous-Week Duplicates | Duplicate Rows | Duplicate Rows With Path | Duplicate Rows Marked New | Duplicate Rows With Success | Unique Duplicate Hashes | Metadata File | Notes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| asos | 196 | 25 | 140 | 24 | 164 | 24 | 0 | 0 | 31 | data\metadata\week=2026-W25\asos_metadata.xlsx | duplicate metadata indicates skip-before-save behavior |
| hbx | 82 | 36 | 6 | 34 | 40 | 34 | 0 | 0 | 39 | data\metadata\week=2026-W25\hbx_metadata.xlsx | duplicate metadata indicates skip-before-save behavior |
| revolve | 7 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | data\metadata\week=2026-W25\revolve_metadata.xlsx | none |
| zara | 10 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | data\metadata\week=2026-W25\zara_metadata.xlsx | none |
| hm | 9 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | data\metadata\week=2026-W25\hm_metadata.xlsx | none |
| vogue | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | data\metadata\week=2026-W25\vogue_metadata.xlsx | none |
| mango | 10 | 10 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | data\metadata\week=2026-W25\mango_metadata.xlsx | none |
| shein | 7 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | data\metadata\week=2026-W25\shein_metadata.xlsx | none |

## Totals

- Total records: 324
- Downloaded: 71
- Current-run duplicates: 146
- Previous-week duplicates: 58
- Duplicate rows: 204
- Duplicate rows with local_file_path: 58
- Duplicate rows marked is_new_image=true: 0
- Duplicate rows with download_status=success: 0
