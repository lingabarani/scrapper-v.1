import type { MetadataBlockedStatus } from '../config/metadataSchema.js';
import type { PortalConfig } from '../types/metadata.js';

export type BlockedPageStatus = MetadataBlockedStatus;

export interface BlockedPageClassifierInput {
  http_status?: number;
  page_title?: string;
  final_url?: string;
  body_snippet?: string;
  portal?: Pick<PortalConfig, 'blockedPageIndicators' | 'key' | 'name'> | string;
}

const captchaPattern = /\b(captcha|hcaptcha|recaptcha|turnstile)\b/i;
const verificationPattern = /\b(verify you are human|verification|checking your browser|security check|are you a human|human verification)\b/i;
const accessDeniedPattern = /\b(access denied|forbidden|request blocked|not authorized|unauthorized|permission denied)\b/i;
const rateLimitedPattern = /\b(rate limited|too many requests|temporarily blocked|slow down|try again later)\b/i;
const botPattern = /\b(bot detected|unusual traffic|automated traffic|suspicious activity)\b/i;
const wafSignatures: Array<[BlockedPageStatus, RegExp]> = [
  ['cloudflare', /\b(cloudflare|cf-ray|cf_chl|cf-browser-verification|challenges\.cloudflare\.com)\b/i],
  ['akamai', /\b(akamai|akamai bot manager|akamai ghost|edgesuite|edgekey|akamaihd)\b/i],
  ['datadome', /\b(datadome|dd_cookie|ddcaptcha|x-datadome)\b/i],
  ['imperva', /\b(imperva|incapsula|_incapsula_resource|visid_incap|incap_ses)\b/i],
  ['perimeterx', /\b(perimeterx|px-captcha|_pxvid|pxvid|px3|pxhd)\b/i],
  ['fastly', /\b(fastly|fastly error|guru meditation|varnish cache server)\b/i],
  ['generic_waf', /\b(waf|web application firewall|request rejected|security policy|blocked by security|bot protection)\b/i],
];

export function classifyBlockedPage(input: BlockedPageClassifierInput): BlockedPageStatus {
  const status = input.http_status ?? 0;
  const title = input.page_title ?? '';
  const url = input.final_url ?? '';
  const body = input.body_snippet ?? '';
  const haystack = `${title} ${url} ${body}`.toLowerCase();

  if (status === 429 || rateLimitedPattern.test(haystack)) return 'rate_limited';
  if (captchaPattern.test(haystack)) return 'captcha';
  if (verificationPattern.test(haystack)) return 'verification_page';
  const wafStatus = wafSignatures.find(([, pattern]) => pattern.test(haystack))?.[0];
  if (wafStatus) return wafStatus;
  if (status === 401 || status === 403 || status === 407 || accessDeniedPattern.test(haystack)) return 'access_denied';
  if (isEmptyResponse(status, title, body)) return 'empty_response';
  if (botPattern.test(haystack) || portalIndicatorsMatch(input.portal, haystack)) return 'bot_detected';
  return 'none';
}

export function isTerminalBlockedStatus(status: BlockedPageStatus): boolean {
  return status === 'captcha' || status === 'verification_page';
}

function isEmptyResponse(status: number, title: string, body: string): boolean {
  return status !== 204 && title.trim().length === 0 && body.trim().length === 0;
}

function portalIndicatorsMatch(
  portal: BlockedPageClassifierInput['portal'],
  haystack: string,
): boolean {
  if (!portal || typeof portal === 'string') return false;
  return portal.blockedPageIndicators.some((indicator) => {
    const normalized = indicator.trim().toLowerCase();
    if (!normalized) return false;
    if (['403', '429', 'captcha', 'access denied', 'verify you are human', 'blocked'].includes(normalized)) {
      return false;
    }
    return haystack.includes(normalized);
  });
}
