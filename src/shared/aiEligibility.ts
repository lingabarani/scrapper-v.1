import type { MetadataRecord } from '../types/metadata.js';

export type AiIneligibilityReason =
  | ''
  | 'accessories'
  | 'unknown_category'
  | 'unknown_position'
  | 'missing_image_url'
  | 'missing_image_path'
  | 'unsupported_download_status'
  | 'blocked'
  | 'download_failed'
  | 'error_detected';

export type AiExclusionReason = AiIneligibilityReason;

export function applyAiEligibility(record: MetadataRecord): MetadataRecord {
  const reason = aiIneligibilityReason(record);
  return {
    ...record,
    ai_eligible: reason === '',
    ai_ineligibility_reason: reason,
    ai_exclusion_reason: reason,
  };
}

export function aiIneligibilityReason(record: MetadataRecord): AiIneligibilityReason {
  if (record.download_status === 'failed') return 'download_failed';
  if (record.blocked_status && record.blocked_status !== 'none') return 'blocked';
  if (record.out_of_scope_for_ai_analysis || record.position === 'accessories') return 'accessories';
  if (!record.category || record.category === 'unknown') return 'unknown_category';
  if (!record.position || record.position === 'unknown') return 'unknown_position';
  if (!record.image_url) return 'missing_image_url';
  if (!isAiEligibleStatus(record.download_status)) return 'unsupported_download_status';
  if (!record.local_file_path) return 'missing_image_path';
  if (record.error_message) return 'error_detected';
  return '';
}

export const aiExclusionReason = aiIneligibilityReason;

function isAiEligibleStatus(status: MetadataRecord['download_status']): boolean {
  return status === 'success' || status === 'skipped_previous_week_duplicate';
}
