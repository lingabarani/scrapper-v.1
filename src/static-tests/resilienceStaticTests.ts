import assert from 'node:assert/strict';
import type { ImageRegistry } from '../shared/imageRegistry.js';
import { classifyBlockedPage } from '../shared/blockedPageClassifier.js';
import { classifyCandidate } from '../shared/categoryClassifier.js';
import { metadataFields, type FashionImageMetadata } from '../config/metadataSchema.js';
import { portals } from '../config/portals.js';

export function testBlockedPageClassifier(): void {
  assert.equal(classifyBlockedPage({ http_status: 429, body_snippet: 'Too many requests' }), 'rate_limited');
  assert.equal(classifyBlockedPage({ http_status: 403, page_title: 'Access Denied' }), 'access_denied');
  assert.equal(classifyBlockedPage({ body_snippet: 'Please verify you are human' }), 'verification_page');
  assert.equal(classifyBlockedPage({ body_snippet: 'captcha required' }), 'captcha');
  assert.equal(classifyBlockedPage({ body_snippet: 'Cloudflare Ray ID cf-ray' }), 'cloudflare');
  assert.equal(classifyBlockedPage({ body_snippet: 'Akamai edgesuite access reference' }), 'akamai');
  assert.equal(classifyBlockedPage({ body_snippet: 'DataDome challenge page' }), 'datadome');
  assert.equal(classifyBlockedPage({ body_snippet: 'PerimeterX px-captcha' }), 'perimeterx');
  assert.equal(classifyBlockedPage({ page_title: '', body_snippet: '' }), 'empty_response');
  assert.equal(classifyBlockedPage({ page_title: 'Products', body_snippet: 'New arrivals' }), 'none');
}

export function testMetadataSchemaFields(): void {
  const requiredFields: Array<keyof FashionImageMetadata> = [
    'image_id',
    'portal',
    'category',
    'download_status',
    'blocked_status',
    'timestamp_downloaded',
  ];
  for (const field of requiredFields) {
    assert.ok(metadataFields.includes(field));
  }
}

export function testCategoryPathClassification(): void {
  assert.equal(
    classifyCandidate(
      {
        imageUrl: 'https://example.com/image.jpg',
        pageUrl: portals.asos.scrapeTargets[0].url,
        productText: 'women dress',
        categoryHint: 'women_clothes',
      },
      portals.asos,
    ).category,
    'women_clothes',
  );
  assert.equal(
    classifyCandidate(
      {
        imageUrl: 'https://example.com/image.jpg',
        pageUrl: portals.hm.scrapeTargets[2].url,
        productText: 'kids jacket',
      },
      portals.hm,
    ).category,
    'kids_clothes',
  );
}

export function testDuplicateRegistryShape(): void {
  const registry: ImageRegistry = {
    version: 1,
    images: {
      abc123: {
        image_id: 'abc123',
        sha256: 'abc123',
        first_seen_week: '2026-W25',
        first_seen_portal: 'asos',
        first_seen_image_url: 'https://example.com/a.jpg',
        original_local_path: 'data/raw-images/week=2026-W25/portal=asos/category=women_clothes/a.jpg',
        original_s3_key: 'raw-images/week=2026-W25/portal=asos/category=women_clothes/a.jpg',
        first_seen_timestamp: '2026-06-19T00:00:00.000Z',
      },
    },
  };
  assert.equal(registry.images.abc123.sha256, 'abc123');
}
