# BRIDGE Phase 2 Coverage Audit

Generated: 2026-06-17T12:56:21.668Z
Week: 2026-W25

| Portal | Status | Total Records | Success | Failed | Blocked | Duplicates | AI Eligible | Out of Scope | Low Resolution | Metadata File | Notes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| asos | PARTIAL | 40 | 0 | 0 | 0 | 40 | 30 | 10 | 40 | data\metadata\week=2026-W25\asos_metadata_20260617T122951.xlsx | configured targets without successful downloads: women_upper, women_lower, women_footwear, men_upper, men_lower, men_footwear; not configured for SOW target(s): kids_upper, kids_lower, kids_footwear; AI ineligibility: accessories=10 |
| hbx | PARTIAL | 28 | 0 | 4 | 0 | 24 | 16 | 8 | 24 | data\metadata\week=2026-W25\hbx_metadata.xlsx | configured targets without successful downloads: women_upper, women_lower, women_footwear, men_upper, men_lower, men_footwear; not configured for SOW target(s): kids_upper, kids_lower, kids_footwear; AI ineligibility: download_failed=4, accessories=8 |
| revolve | PARTIAL | 39 | 9 | 0 | 0 | 30 | 33 | 6 | 33 | data\metadata\week=2026-W25\revolve_metadata.xlsx | configured targets without successful downloads: women_upper, women_footwear, men_upper, men_lower; not configured for SOW target(s): kids_upper, kids_lower, kids_footwear; AI ineligibility: accessories=6 |
| zara | BLOCKED | 10 | 0 | 10 | 10 | 0 | 0 | 1 | 0 | data\metadata\week=2026-W25\zara_metadata.xlsx | blocked statuses observed: bot_detected, verification_page; configured targets without successful downloads: women_upper, women_lower, women_footwear, men_upper, men_lower, men_footwear, kids_upper, kids_lower, kids_footwear; AI ineligibility: download_failed=10 |
| hm | BLOCKED | 9 | 0 | 9 | 9 | 0 | 0 | 1 | 0 | data\metadata\week=2026-W25\hm_metadata.xlsx | blocked statuses observed: bot_detected; configured targets without successful downloads: women_upper, women_lower, women_footwear, men_upper, men_lower, men_footwear, kids_upper, kids_footwear; not configured for SOW target(s): kids_lower; AI ineligibility: download_failed=9 |
| vogue | BLOCKED | 3 | 0 | 3 | 3 | 0 | 0 | 1 | 0 | data\metadata\week=2026-W25\vogue_metadata.xlsx | blocked statuses observed: bot_detected; configured targets without successful downloads: women_upper, women_lower, women_footwear; not configured for SOW target(s): men_upper, men_lower, men_footwear, kids_upper, kids_lower, kids_footwear; AI ineligibility: download_failed=3; editorial-heavy portal; only product/catalog image rows count toward SOW coverage |
| mango | BLOCKED | 8 | 0 | 8 | 8 | 0 | 0 | 1 | 0 | data\metadata\week=2026-W25\mango_metadata.xlsx | blocked statuses observed: bot_detected; configured targets without successful downloads: women_upper, women_lower, women_footwear, men_upper, men_lower, men_footwear, kids_upper; not configured for SOW target(s): kids_lower, kids_footwear; AI ineligibility: download_failed=8 |
| shein | BLOCKED | 7 | 0 | 7 | 7 | 0 | 0 | 0 | 0 | data\metadata\week=2026-W25\shein_metadata.xlsx | blocked statuses observed: bot_detected; configured targets without successful downloads: women_upper, women_lower, women_footwear, men_upper, men_lower, men_footwear, kids_upper; not configured for SOW target(s): kids_lower, kids_footwear; AI ineligibility: download_failed=7 |

## SOW Target Coverage

| Portal | Women Upper | Women Lower | Women Footwear | Men Upper | Men Lower | Men Footwear | Kids Upper | Kids Lower | Kids Footwear | Accessories Out Of Scope |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| asos | PARTIAL (0/0/0/5) | PARTIAL (0/0/0/5) | PARTIAL (0/0/0/5) | PARTIAL (0/0/0/5) | PARTIAL (0/0/0/5) | PARTIAL (0/0/0/5) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | PARTIAL (0/0/0/10) |
| hbx | PARTIAL (0/0/0/4) | FAIL (0/2/0/0) | PARTIAL (0/0/0/4) | PARTIAL (0/0/0/4) | FAIL (0/2/0/0) | PARTIAL (0/0/0/4) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | PARTIAL (0/0/0/8) |
| revolve | PARTIAL (0/0/0/6) | PASS (3/0/0/0) | PARTIAL (0/0/0/6) | PARTIAL (0/0/0/6) | PARTIAL (0/0/0/6) | PASS (6/0/0/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | PARTIAL (0/0/0/6) |
| zara | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) |
| hm | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | LIMITED (0/0/0/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) |
| vogue | BLOCKED (0/1/1/0) | PARTIAL (0/0/0/0) | BLOCKED (0/1/1/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | BLOCKED (0/1/1/0) |
| mango | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | BLOCKED (0/1/1/0) |
| shein | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | BLOCKED (0/1/1/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) | LIMITED (0/0/0/0) |
