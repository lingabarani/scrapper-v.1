# Portal Gap Analysis

Generated: 2026-06-18

Scope: H&M, Mango, Shein in `Fashion_Trends_Project`.

This is an analysis-only report. No scraper code was modified.

## Executive Summary

H&M, Mango, and Shein are not failing because the 100-image target is too high, because the portals are naturally exhausted, or because accessories/unknown classifications consume the quota. They fail before product extraction begins.

The live Playwright diagnostic shows all three portals return protected edge responses before product DOM content loads:

- H&M: direct document-level `403 Access Denied` from `www2.hm.com`.
- Mango: mostly direct document-level `403 Access Denied` from `shop.mango.com`; two Mango men URLs also showed transient `ERR_NAME_NOT_RESOLVED`.
- Shein: `www.shein.com` redirects to India domains, then returns `403 Access Denied`.

Because the browser receives protected error pages, selectors return zero product images, no useful pagination controls are visible, no product XHR API calls are reached, and the scraper records failed rows instead of valid in-scope images.

## Current System Behavior

The current runner starts from configured category URLs only. It does not discover or enqueue pagination pages. It performs one `domcontentloaded` navigation, waits briefly, checks page text for blocking, runs a fixed slow scroll, extracts image candidates from DOM selectors, then attempts downloads.

Observed common behavior for these portals:

- Pagination strategy: none beyond the configured start URLs.
- Cookie popup handling: no explicit accept/reject/close workflow.
- Country selector handling: no explicit country or region selection workflow.
- Infinite-scroll support: one fixed slow-scroll pass only; no repeated scroll-until-network-idle loop.
- XHR network calls: not used as a fallback source for products.
- Session handling: Crawlee session pool is enabled and cookies persist per session, but no portal-specific session warmup exists.
- Stop condition reached: portal candidate pages are exhausted after configured targets fail; valid target count remains `0/100`.

## Portal Summary Table

| Portal | Issue | Severity | Recommendation | Estimated Fix Effort |
| --- | --- | --- | --- | --- |
| H&M | Akamai-style document `403 Access Denied` on every tested category URL before product DOM loads. | High | Add portal-specific access/session strategy or approved API/feed fallback; improve blocked-status detection for HTTP 403 responses. | Medium to High |
| Mango | Akamai-style document `403 Access Denied` on most category URLs, plus transient DNS/name-resolution failures on two men URLs. | High | Add session/country warmup and API fallback; validate current regional category URLs; improve blocked-status detection for HTTP 403 and DNS errors. | Medium to High |
| Shein | Geo redirect from `www.shein.com` to `www.shein.in` / `www.sheinindia.in`, followed by document `403 Access Denied`. | Critical | Add explicit region/domain strategy or use a permitted catalog/API source; handle geo redirect before scraping product pages. | High |

## H&M

### Visited URLs

Current configured category URLs tested live:

- `https://www2.hm.com/en_us/women/products/tops.html`
- `https://www2.hm.com/en_us/women/products/lingerie.html`
- `https://www2.hm.com/en_us/women/products/pants.html`
- `https://www2.hm.com/en_us/women/products/shoes.html`
- `https://www2.hm.com/en_us/men/products/shirts.html`
- `https://www2.hm.com/en_us/men/products/underwear.html`
- `https://www2.hm.com/en_us/men/products/pants.html`
- `https://www2.hm.com/en_us/men/products/shoes.html`
- `https://www2.hm.com/en_us/kids/products/clothing.html`
- `https://www2.hm.com/en_us/kids/products/shoes.html`

Historical week `2026-W25` metadata contains 9 failed H&M rows. That older workbook includes one legacy accessories URL, `https://www2.hm.com/en_us/women/products/accessories.html`; the current portal config no longer intentionally targets accessories.

### Findings

- Category pages visited: all configured H&M category start URLs were attempted.
- Pagination strategy: no page 2..N discovery exists; only start URLs are enqueued.
- Cookie popup handling: no cookie popup was reached; the edge error page appeared first.
- Country selector handling: no country selector was reached.
- Infinite-scroll support: scroll ran against a 403 error page; image count stayed `0`.
- XHR network calls: only document responses were observed; no useful product XHR/fetch calls were reached.
- Blocked pages: yes, live diagnostic found document-level `403`.
- Captcha events: no visible captcha text; this is access denial rather than an interactive captcha.
- HTTP 403 responses: every tested current H&M URL returned `403`.
- Session issues: current generic session pool did not prevent edge denial.
- Selectors found: none.
- Selectors failing: `.product-item img`, `[class*="product"] img`, and `img` all returned `0` because the page was `Access Denied`.
- Image candidates extracted: `0`.
- Rejected images: none; extraction never reached image download/eligibility.
- Unknown classifications: none from the current live run; historical workbook rows are failed page records with `subcategory=unknown`.
- Accessory filtering: not the cause; current config does not target accessories, and no products were extracted.
- Stop condition reached: candidate pages exhausted; `0/100` valid in-scope images.

### Determination

- Portal exhausted: no. The scraper is blocked before it can prove product exhaustion.
- Scraper blocked: yes.
- CSS selectors incorrect: unproven; selectors never get a real product DOM.
- Navigation broken: navigation reaches H&M, but receives edge `403`.
- Fallback strategy required: yes.

### Recommendation

Add H&M-specific access handling or an approved catalog/API fallback. At minimum, classify document `403` as blocked in metadata and reports. Pagination work should come after access is solved, because current failures occur before pagination or selectors matter.

## Mango

### Visited URLs

Current configured category URLs tested live:

- `https://shop.mango.com/us/en/c/women/t-shirts-and-tops_d10115875`
- `https://shop.mango.com/us/en/c/women/lingerie_d14563371`
- `https://shop.mango.com/us/en/c/women/trousers_d17841975`
- `https://shop.mango.com/us/en/c/women/shoes_d14563375`
- `https://shop.mango.com/us/en/c/men/shirts_d20262508`
- `https://shop.mango.com/us/en/c/men/underwear_d18577749`
- `https://shop.mango.com/us/en/c/men/trousers_d12278233`
- `https://shop.mango.com/us/en/c/men/shoes_d20262511`
- `https://shop.mango.com/us/en/c/kids/clothing_d12861027`

Historical week `2026-W25` metadata contains 8 failed Mango rows. That older workbook includes one legacy accessories URL, `https://shop.mango.com/us/en/c/women/accessories_d17345699`; the current portal config no longer intentionally targets accessories.

### Findings

- Category pages visited: all configured Mango category start URLs were attempted.
- Pagination strategy: no page 2..N discovery exists; only start URLs are enqueued.
- Cookie popup handling: no cookie popup was reached; the edge error page appeared first.
- Country selector handling: no country selector was reached.
- Infinite-scroll support: scroll ran against a 403 error page where applicable; image count stayed `0`.
- XHR network calls: only document responses were observed on successful navigations; no useful product XHR/fetch calls were reached.
- Blocked pages: yes, live diagnostic found document-level `403` on most URLs.
- Captcha events: no visible captcha text.
- HTTP 403 responses: most Mango URLs returned `403 Access Denied`.
- Session issues: current generic session pool did not prevent edge denial.
- Selectors found: none.
- Selectors failing: `a[href*="/p/"] img`, `[data-testid*="product"] img`, and `[class*="product"] img` all returned `0` because product DOM did not load.
- Image candidates extracted: `0`.
- Rejected images: none; extraction never reached image download/eligibility.
- Unknown classifications: none from the current live diagnostic; historical workbook rows are failed page records with `subcategory=unknown`.
- Accessory filtering: not the cause; current config does not target accessories, and no products were extracted.
- Stop condition reached: candidate pages exhausted; `0/100` valid in-scope images.

### Additional Mango Signal

Two current Mango men URLs returned transient `ERR_NAME_NOT_RESOLVED` during live diagnostics:

- `https://shop.mango.com/us/en/c/men/shirts_d20262508`
- `https://shop.mango.com/us/en/c/men/underwear_d18577749`

This is separate from the `403` issue. It suggests either intermittent DNS/network instability or edge behavior that sometimes fails before an HTTP response is available.

### Determination

- Portal exhausted: no. The scraper is blocked or fails before product content is reached.
- Scraper blocked: yes.
- CSS selectors incorrect: unproven; selectors never get a real product DOM.
- Navigation broken: partially. Most URLs navigate to `403`; two showed DNS/name-resolution failure during the diagnostic.
- Fallback strategy required: yes.

### Recommendation

Add Mango-specific session/country warmup and validate the regional URL set. If Mango continues to return protected pages, use an approved product-list API or feed fallback rather than DOM scraping. Add better blocked/error classification for document `403` and `ERR_NAME_NOT_RESOLVED`.

## Shein

### Visited URLs

Current configured category URLs tested live:

- `https://www.shein.com/Women-Tops-c-1766.html`
- `https://www.shein.com/Women-Lingerie-c-2203.html`
- `https://www.shein.com/Women-Bottoms-c-1767.html`
- `https://www.shein.com/Women-Shoes-c-1745.html`
- `https://www.shein.com/Men-Tops-c-1977.html`
- `https://www.shein.com/Men-Underwear-c-1979.html`
- `https://www.shein.com/Men-Bottoms-c-1978.html`
- `https://www.shein.com/Men-Shoes-c-2092.html`
- `https://www.shein.com/Kids-c-2031.html`

Historical week `2026-W25` metadata contains 7 failed Shein rows. No accessories target appears in Shein historical rows.

### Findings

- Category pages visited: all configured Shein category start URLs were attempted.
- Pagination strategy: no page 2..N discovery exists; only start URLs are enqueued.
- Cookie popup handling: no cookie popup was reached.
- Country selector handling: this is the main issue. Requests from the current environment are redirected away from `www.shein.com`.
- Infinite-scroll support: scroll ran against a 403 error page; image count stayed `0`.
- XHR network calls: only document redirects/responses were observed.
- Blocked pages: yes.
- Captcha events: no visible captcha text.
- HTTP 403 responses: every tested Shein URL redirected and ended in `403`.
- Session issues: current generic session pool did not prevent geo redirect or denial.
- Selectors found: none.
- Selectors failing: `.product-card img`, `[class*="product"] img`, and `img` all returned `0` because the final page was `Access Denied`.
- Image candidates extracted: `0`.
- Rejected images: none; extraction never reached image download/eligibility.
- Unknown classifications: none from the live diagnostic; historical workbook rows are failed page records with `subcategory=unknown`.
- Accessory filtering: not the cause.
- Stop condition reached: candidate pages exhausted; `0/100` valid in-scope images.

### Redirect Pattern

Observed network chain for Shein category URLs:

1. `https://www.shein.com/...` returns `302`.
2. Redirects to `https://www.shein.in/...?...`.
3. Redirects to `https://www.sheinindia.in/?cdn_rsite=ak&ref=www&rep=dir&ret=in`.
4. Final document returns `403 Access Denied`.

### Determination

- Portal exhausted: no.
- Scraper blocked: yes.
- CSS selectors incorrect: unproven; selectors never get a real product DOM.
- Navigation broken: yes for the current goal, because `.com` category URLs are redirected to India domains and denied.
- Fallback strategy required: yes.

### Recommendation

Add an explicit Shein region/domain strategy before scraping. If the project must collect US/global Shein catalog images, the scraper needs a permitted regional route or API/feed fallback. DOM selectors and pagination should be revisited only after the scraper can reach actual product listing pages.

## Cross-Portal Root Causes

### Not Portal Exhaustion

None of the three portals demonstrate true product exhaustion. The scraper exhausts its configured start URLs after every navigation fails or returns an access-denied page.

### Blocking Is the Primary Cause

The live diagnostic confirms edge-level blocking:

- H&M: `403 Access Denied`
- Mango: `403 Access Denied`, plus intermittent DNS/name-resolution failures
- Shein: geo redirect followed by `403 Access Denied`

### CSS Selectors Are Not Yet Testable

Selectors return zero matches because the DOM is an error page. There is not enough evidence to say the product selectors are wrong for real listing pages.

### Pagination Is Missing

The stated crawl goal says pages `1..N`, but the current runner only visits configured start URLs. Even after access is fixed, these portals will likely still require one of:

- next-page link discovery,
- query-parameter pagination,
- load-more button automation,
- product-list XHR/API pagination,
- repeated scroll-until-new-products-stop logic.

### Cookie and Country Handling Are Missing

Current behavior relies on default browser navigation plus session cookies. There is no portal-specific handling for:

- cookie consent modals,
- country/region selectors,
- shipping-region selection,
- Shein geo redirects,
- portal warmup homepage visits before category navigation.

### XHR/API Fallback Is Missing

No product-list XHR calls were reached in the blocked sessions. The scraper currently extracts product images from DOM only. For these three portals, an API/feed fallback is likely required if edge blocking remains.

## Recommended Fix Plan

1. Add blocked-response classification before product extraction.
   Document `403`, `Access Denied`, Akamai error pages, DNS failures, and geo redirects should be clearly reported as blocking/navigation failures.

2. Add portal-specific warmup flows.
   Visit homepage, resolve country/region, handle cookies, and preserve session before category pages.

3. Add pagination after access is solved.
   Support page `1..N`, load-more, or infinite-scroll until no new product cards appear.

4. Add API/feed fallback per portal.
   For H&M, Mango, and Shein, product-list API discovery or permitted feed ingestion is likely more reliable than direct DOM scraping.

5. Retest selectors only on real listing pages.
   Selector validation is currently blocked by error-page DOMs.

## Final Determination

| Portal | Exhausted? | Blocked? | CSS Selector Problem? | Navigation Problem? | Fallback Required? |
| --- | --- | --- | --- | --- | --- |
| H&M | No | Yes | Not proven | Edge `403` | Yes |
| Mango | No | Yes | Not proven | Edge `403` / DNS failures | Yes |
| Shein | No | Yes | Not proven | Geo redirect to denied India domain | Yes |
