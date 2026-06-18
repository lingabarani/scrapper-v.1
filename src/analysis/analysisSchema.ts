export interface AiAnalysisInputRecord {
  image_id: string;
  week: string;
  portal: string;
  category: string;
  position: string;
  subcategory: string;
  garment_type: string;
  image_url: string;
  local_file_path: string;
  s3_image_key: string;
  product_name: string;
  brand: string;
  predominant_color: string;
  pattern_type: string;
  design_attributes: string;
  ai_confidence_score: string;
  ai_model: string;
  ai_processed_at: string;
  ai_status: string;
}

export interface AiAnalysisRejectedRecord extends AiAnalysisInputRecord {
  rejection_reason: string;
}

export const analysisInputFields = [
  'image_id',
  'week',
  'portal',
  'category',
  'position',
  'subcategory',
  'garment_type',
  'image_url',
  'local_file_path',
  's3_image_key',
  'product_name',
  'brand',
  'predominant_color',
  'pattern_type',
  'design_attributes',
  'ai_confidence_score',
  'ai_model',
  'ai_processed_at',
  'ai_status',
] as const satisfies ReadonlyArray<keyof AiAnalysisInputRecord>;

export const analysisRejectedFields = [
  ...analysisInputFields,
  'rejection_reason',
] as const satisfies ReadonlyArray<keyof AiAnalysisRejectedRecord>;

export type AnalysisInputField = (typeof analysisInputFields)[number];
export type AnalysisRejectedField = (typeof analysisRejectedFields)[number];
