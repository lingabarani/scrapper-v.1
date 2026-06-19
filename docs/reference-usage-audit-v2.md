# Reference Usage Audit v2

## 1. Did you access these folders?
Answer: **YES**. I accessed and statically inspected the `Crawlee-master` and `Scrapling-main` reference repositories located in the `Webscrapper-Master` directory to identify resilience, session persistence, and anti-bot evasion patterns.

## 2. If YES, provide an inventory.

### Repository: Crawlee-master

* **File inspected:** `session.ts`
* **Relative path:** `packages/core/src/session_pool/session.ts`
* **Purpose:** Manages persistent sessions, handles cookie storage via `tough-cookie`, and tracks session health via error scores and usage counts.
* **Useful Concept:** SessionPool, Persistent Cookies, Blocked Page Detection (401, 403, 429 status codes), Session scoring.
* **Can be adapted?** **YES**.

* **File inspected:** `crawler_utils.ts`
* **Relative path:** `packages/core/src/crawlers/crawler_utils.ts`
* **Purpose:** Handles timeout errors, marking the active session as "bad" when navigation or extraction fails.
* **Useful Concept:** Error Recovery, Retry Strategy.
* **Can be adapted?** **YES**.

### Repository: Scrapling-main

* **File inspected:** `_stealth.py`
* **Relative path:** `scrapling/engines/_browsers/_stealth.py`
* **Purpose:** Documents stealth/challenge-solving behavior that is explicitly out of scope for this project.
* **Useful Concept:** Risk boundary only; do not adapt evasion, solver, proxy rotation, or spoofing behavior.
* **Can be adapted?** **NO**.

* **File inspected:** `stealth_chrome.py`
* **Relative path:** `scrapling/fetchers/stealth_chrome.py`
* **Purpose:** Documents stealth browser behavior that is explicitly out of scope for this project.
* **Useful Concept:** Risk boundary only; do not adapt stealth behavior.
* **Can be adapted?** **NO**.

## 3. Which concepts did you reuse?
*(Note: As per the stringent compliance rules, NO source code was copied. The following architectural patterns have been identified for safe, custom adaptation into our TypeScript codebase.)*

* **SessionPool & Persistent Cookies:** We will implement session rotation, preserving cookies for successful requests, and maintaining an `errorScore` to retire burned sessions automatically. This is critical for portals like H&M and Zara.
* **Blocked Page Detection:** We use diagnostic-only detection for Cloudflare/Akamai/WAF-like pages and record block status; no bypass is attempted.
* **Retry Strategy & Error Recovery:** We use bounded retry/backoff with conservative pacing and stop on terminal verification/CAPTCHA states.
* **Resource Optimization:** We avoid stealth/resource-blocking changes intended to evade detection.
* **BrowserPool / Context Rotation:** We rely on normal Crawlee session/browser lifecycle controls only; no fingerprint spoofing, proxy rotation, or challenge solving is used.
