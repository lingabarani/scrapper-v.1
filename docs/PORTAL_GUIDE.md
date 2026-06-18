# Portal Guide

Portal settings live in `src/config/portals.ts`.

## Current Portals

| Key | Portal | Start area | Notes |
| --- | --- | --- | --- |
| `asos` | ASOS | women, men | Uses Playwright request context first for image downloads. |
| `hbx` | HBX / Hypebeast | men/women clothing | Good acceptance-test candidate from the prompt. |
| `revolve` | Revolve | women, mens | Product URL patterns can vary by campaign page. |
| `zara` | Zara | Spain storefront | Highly dynamic; selectors may change often. |
| `hm` | H&M | Spain storefront | Product pages usually include `productpage` paths. |
| `vogue` | Vogue | shopping/womens/clothing | Editorial pages may mix product and article imagery. |
| `mango` | Mango | GB English storefront | Dynamic catalog; validate regional redirects. |
| `shein` | Shein | home/catalog | Higher anti-bot risk; run slowly. |

## Adding or Updating a Portal

1. Add or edit its `PortalConfig`.
2. Include expected hostnames without protocol.
3. Add product path regexes that match real product links.
4. Create a crawler wrapper in `src/crawlers` if the portal is new.
5. Add a script to `package.json`.
6. Run a low-volume test with `--maxImagesPerPortal=5`.

## Debugging Product Matches

When no configured product URL regex matches, the runner logs a sample of discovered links and continues with image candidates from the page. Use that log to tighten `productPathPatterns`.
