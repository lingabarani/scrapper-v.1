import type { Category, MetadataRecord, Position, Subcategory } from '../types/metadata.js';

export const targetTotalDefault = 100;

export const targetBuckets = [
  'men_outerwear',
  'men_underwear',
  'men_footwear',
  'women_outerwear',
  'women_underwear',
  'women_footwear',
  'kids_outerwear',
  'kids_underwear',
  'kids_footwear',
] as const;

export type TargetBucket = (typeof targetBuckets)[number];
export type NonTargetBucket = 'accessories_out_of_scope' | 'unknown_out_of_scope';
export type AnyTargetBucket = TargetBucket | NonTargetBucket;

export interface PortalTargetProgress {
  portal: string;
  target_total: number;
  valid_in_scope_count: number;
  accessories_count: number;
  unknown_count: number;
  failed_count: number;
  skipped_duplicate_count: number;
  bucket_counts: Record<TargetBucket, number>;
}

export interface PortalTargetTracker {
  progress: PortalTargetProgress;
  update(record: MetadataRecord): void;
  isComplete(): boolean;
}

export function createPortalTargetTracker(portal: string, targetTotal = targetTotalDefault): PortalTargetTracker {
  const progress: PortalTargetProgress = {
    portal,
    target_total: targetTotal,
    valid_in_scope_count: 0,
    accessories_count: 0,
    unknown_count: 0,
    failed_count: 0,
    skipped_duplicate_count: 0,
    bucket_counts: emptyBucketCounts(),
  };

  return {
    progress,
    update(record) {
      if (record.download_status === 'failed') progress.failed_count += 1;
      if (isDuplicateStatus(record.download_status)) progress.skipped_duplicate_count += 1;
      const bucket = record.target_bucket ?? 'unknown_out_of_scope';
      if (bucket === 'accessories_out_of_scope') progress.accessories_count += 1;
      if (bucket === 'unknown_out_of_scope') progress.unknown_count += 1;
      if (isSuccessfulInScopeRecord(record)) {
        progress.valid_in_scope_count += 1;
        if (isTargetBucket(bucket)) {
          progress.bucket_counts[bucket] += 1;
        }
      }
    },
    isComplete() {
      return progress.valid_in_scope_count >= progress.target_total;
    },
  };
}

export function emptyBucketCounts(): Record<TargetBucket, number> {
  return Object.fromEntries(targetBuckets.map((bucket) => [bucket, 0])) as Record<TargetBucket, number>;
}

export function targetBucketFor(category: Category, position: Position, subcategory: Subcategory): AnyTargetBucket {
  if (position === 'accessories') return 'accessories_out_of_scope';
  if (!isTargetCategory(category)) return 'unknown_out_of_scope';
  if (position === 'footwear' || subcategory === 'footwear') return `${category}_footwear`;
  if (subcategory === 'underwear' && (position === 'upper_garment' || position === 'lower_garment')) return `${category}_underwear`;
  if (subcategory === 'outerwear' && (position === 'upper_garment' || position === 'lower_garment')) return `${category}_outerwear`;
  return 'unknown_out_of_scope';
}

export function inScopeForTrendAnalysis(category: Category, position: Position, subcategory: Subcategory): boolean {
  return isTargetBucket(targetBucketFor(category, position, subcategory));
}

export function isSuccessfulInScopeRecord(record: MetadataRecord): boolean {
  return (
    record.download_status === 'success' &&
    Boolean(record.local_file_path) &&
    record.in_scope_for_trend_analysis === true &&
    record.counted_toward_portal_target === true
  );
}

export function isDuplicateStatus(status: MetadataRecord['download_status']): boolean {
  return status === 'skipped_duplicate' || status === 'skipped_duplicate_current_run' || status === 'skipped_previous_week_duplicate';
}

export function isTargetBucket(bucket: string): bucket is TargetBucket {
  return (targetBuckets as readonly string[]).includes(bucket);
}

function isTargetCategory(category: Category): category is Exclude<Category, 'unknown'> {
  return category === 'men' || category === 'women' || category === 'kids';
}
