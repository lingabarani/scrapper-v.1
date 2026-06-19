import { delay, randomDelay } from '../utils/delay.js';
import type { BlockedPageStatus } from './blockedPageClassifier.js';

const lastDomainAccess = new Map<string, number>();

export interface PacingOptions {
  portal: string;
  minDelayMs?: number;
  maxDelayMs?: number;
  sameDomainDelayMs?: number;
}

export async function pacePortalRequest(url: string, options: PacingOptions): Promise<void> {
  const minDelayMs = options.minDelayMs ?? Number(process.env.CRAWLER_MIN_DELAY_MS ?? 1200);
  const maxDelayMs = options.maxDelayMs ?? Number(process.env.CRAWLER_MAX_DELAY_MS ?? Math.max(minDelayMs, minDelayMs + 800));
  const sameDomainDelayMs = options.sameDomainDelayMs ?? Number(process.env.CRAWLER_SAME_DOMAIN_DELAY_MS ?? 2500);
  if (minDelayMs > 0 || maxDelayMs > 0) await randomDelay(minDelayMs, Math.max(minDelayMs, maxDelayMs));

  const domain = domainFromUrl(url);
  if (!domain) return;

  const now = Date.now();
  const lastAccess = lastDomainAccess.get(domain) ?? 0;
  const waitMs = Math.max(0, lastAccess + sameDomainDelayMs - now);
  if (waitMs > 0) await delay(waitMs);
  lastDomainAccess.set(domain, Date.now());
}

export async function backoffForBlockedStatus(status: BlockedPageStatus, retryCount: number): Promise<void> {
  const base = status === 'rate_limited'
    ? Number(process.env.CRAWLER_RATE_LIMIT_BACKOFF_MS ?? 8000)
    : status === 'access_denied'
      ? Number(process.env.CRAWLER_ACCESS_DENIED_BACKOFF_MS ?? 5000)
      : status === 'empty_response'
        ? Number(process.env.CRAWLER_EMPTY_RESPONSE_BACKOFF_MS ?? 3000)
        : 0;
  if (base <= 0) return;
  const exponent = Math.min(Math.max(retryCount, 0), 4);
  const jitter = Math.floor(Math.random() * Math.max(500, base));
  await delay(base * 2 ** exponent + jitter);
}

function domainFromUrl(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}
