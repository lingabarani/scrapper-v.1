export type MetadataCategory = 'men_clothes' | 'women_clothes' | 'kids_clothes' | 'other' | 'unknown';
export type MetadataPosition = 'unknown';
export type MetadataSubcategory = 'unknown';
export type MetadataGarmentType = 'unknown';
export type MetadataDownloadStatus =
  | 'success'
  | 'failed'
  | 'blocked'
  | 'skipped_out_of_scope'
  | 'skipped_duplicate'
  | 'skipped_duplicate_current_run'
  | 'skipped_previous_week_duplicate';
export type MetadataBlockedStatus =
  | 'none'
  | 'captcha'
  | 'verification_page'
  | 'access_denied'
  | 'rate_limited'
  | 'empty_response'
  | 'bot_detected'
  | 'cloudflare'
  | 'akamai'
  | 'datadome'
  | 'imperva'
  | 'perimeterx'
  | 'fastly'
  | 'generic_waf';

export interface FashionImageMetadata {
  image_id: string;
  scraper_run_id: string;
  week: string;
  portal: string;
  category: MetadataCategory;
  position: MetadataPosition;
  subcategory: MetadataSubcategory;
  garment_type: MetadataGarmentType;
  product_name: string;
  brand: string;
  source_page_url: string;
  image_url: string;
  local_file_path: string;
  s3_image_key: string;
  file_name: string;
  file_extension: string;
  file_size_bytes: number;
  image_width_pixels: number;
  image_height_pixels: number;
  resolution_check_pass: boolean;
  download_status: MetadataDownloadStatus;
  http_status: number;
  is_duplicate: boolean;
  is_new_image: boolean;
  already_seen_previous_week: boolean;
  duplicate_of: string;
  first_seen_week: string;
  retry_count: number;
  blocked_status: MetadataBlockedStatus;
  out_of_scope_for_ai_analysis: boolean;
  target_bucket?: string;
  counted_toward_portal_target?: boolean;
  in_scope_for_trend_analysis?: boolean;
  ai_eligible: boolean;
  ai_ineligibility_reason: string;
  ai_exclusion_reason: string;
  error_message: string;
  date_downloaded: string;
  timestamp_downloaded: string;
}

export const metadataFields = [
  'image_id',
  'scraper_run_id',
  'week',
  'portal',
  'category',
  'position',
  'subcategory',
  'garment_type',
  'product_name',
  'brand',
  'source_page_url',
  'image_url',
  'local_file_path',
  's3_image_key',
  'file_name',
  'file_extension',
  'file_size_bytes',
  'image_width_pixels',
  'image_height_pixels',
  'resolution_check_pass',
  'download_status',
  'http_status',
  'is_duplicate',
  'is_new_image',
  'already_seen_previous_week',
  'duplicate_of',
  'first_seen_week',
  'retry_count',
  'blocked_status',
  'out_of_scope_for_ai_analysis',
  'target_bucket',
  'counted_toward_portal_target',
  'in_scope_for_trend_analysis',
  'ai_eligible',
  'ai_ineligibility_reason',
  'ai_exclusion_reason',
  'error_message',
  'date_downloaded',
  'timestamp_downloaded',
] as const satisfies ReadonlyArray<keyof FashionImageMetadata>;

export type MetadataField = (typeof metadataFields)[number];
