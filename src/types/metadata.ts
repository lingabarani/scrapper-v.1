import type { FashionImageMetadata, MetadataCategory, MetadataPosition, MetadataSubcategory } from '../config/metadataSchema.js';

export type PortalKey =
  | 'asos'
  | 'hbx'
  | 'revolve'
  | 'zara'
  | 'hm'
  | 'vogue'
  | 'mango'
  | 'shein';

export type DownloadStatus = 'success' | 'failed';
export type Category = MetadataCategory;
export type Position = MetadataPosition;
export type Subcategory = MetadataSubcategory;

export interface CategoryEntryUrl {
  category: Category;
  url: string;
}

export interface ScrapeTarget {
  portal?: PortalKey;
  category: Category;
  url: string;
  maxImages?: number;
  selectors?: string[];
}

export interface PortalConfig {
  key: PortalKey;
  name: string;
  label: string;
  baseUrl: string;
  scrapeTargets: ScrapeTarget[];
  categoryEntryUrls: CategoryEntryUrl[];
  startUrls: string[];
  expectedHostnames: string[];
  productPathPatterns: RegExp[];
  fallbackSelectors: string[];
  blockedPageIndicators: string[];
  maxImagesPerPortal: number;
  sessionPoolSize?: number;
  sessionMaxUsageCount?: number;
  minDelayMs?: number;
  maxDelayMs?: number;
  maxScrollRounds?: number;
  imageStabilizationRounds?: number;
  defaultCategory?: Category;
  referer?: string;
}

export interface ImageCandidate {
  imageUrl: string;
  pageUrl: string;
  productUrl?: string;
  altText?: string;
  breadcrumbText?: string;
  productText?: string;
  categoryHint?: Category;
}

export type MetadataRecord = FashionImageMetadata;

export interface RunnerOptions {
  portal: PortalKey | 'all';
  startUrl?: string;
  maxImagesPerPortal: number;
}

export interface PortalRunSummary {
  portal: PortalKey;
  week: string;
  runId: string;
  total_candidates: number;
  imagesFound: number;
  records: number;
  downloaded: number;
  skipped_duplicates: number;
  failed_downloads: number;
  blocked_pages: number;
  out_of_scope_count: number;
  valid_in_scope_count: number;
  category_counts: Record<string, number>;
  completion_percentage: number;
  bucket_counts: Record<string, number>;
  failures: number;
  metadataPath: string;
}
