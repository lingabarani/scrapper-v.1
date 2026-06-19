import type { ImageCandidate, MetadataRecord } from '../types/metadata.js';

export function outOfScopeReasonForCandidate(candidate: ImageCandidate): string {
  // Scope filtering is intentionally disabled at scrape time.
  // The product card text on listing pages contains noisy navigation text
  // (e.g. "shoes", "bags", "accessories" from site nav) which causes false
  // positives and rejects valid clothing images (up to 99% rejection rate).
  // Actual category/scope classification will be done by the AI analysis pipeline.
  void candidate; // suppress unused warning
  return '';
}

export function isOutOfScopeCandidate(candidate: ImageCandidate): boolean {
  return outOfScopeReasonForCandidate(candidate) !== '';
}

export function isSkippedOutOfScopeRecord(record: MetadataRecord): boolean {
  return record.download_status === 'skipped_out_of_scope' || record.out_of_scope_for_ai_analysis === true;
}
