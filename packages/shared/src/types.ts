export type PromptStrategy = "zero_shot" | "few_shot" | "cot";

export interface Vitals {
  bp: string | null;
  hr: number | null;
  temp_f: number | null;
  spo2: number | null;
}

export interface Medication {
  name: string;
  dose: string | null;
  frequency: string | null;
  route: string | null;
}

export interface Diagnosis {
  description: string;
  icd10?: string;
}

export interface FollowUp {
  interval_days: number | null;
  reason: string | null;
}

export interface ClinicalExtraction {
  chief_complaint: string;
  vitals: Vitals;
  medications: Medication[];
  diagnoses: Diagnosis[];
  plan: string[];
  follow_up: FollowUp;
}

export type RunStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

export interface RunConfig {
  strategy: PromptStrategy;
  model: string;
  dataset_filter?: string[];
  force?: boolean;
}

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

export interface LLMAttempt {
  attempt_number: number;
  request_messages: unknown[];
  response_raw: unknown;
  extracted: ClinicalExtraction | null;
  validation_errors: string[] | null;
  token_usage: TokenUsage;
  duration_ms: number;
}

export interface FieldScores {
  chief_complaint: number;
  vitals: number;
  medications_precision: number;
  medications_recall: number;
  medications_f1: number;
  diagnoses_precision: number;
  diagnoses_recall: number;
  diagnoses_f1: number;
  plan_precision: number;
  plan_recall: number;
  plan_f1: number;
  follow_up: number;
}

export interface CaseResult {
  case_id: string;
  status: "completed" | "failed" | "schema_invalid";
  predicted: ClinicalExtraction | null;
  gold: ClinicalExtraction;
  scores: FieldScores | null;
  hallucinations: HallucinationReport[];
  attempts: LLMAttempt[];
  token_usage: TokenUsage;
  duration_ms: number;
}

export interface HallucinationReport {
  field: string;
  predicted_value: string;
  grounded: boolean;
}

export interface RunSummary {
  id: string;
  strategy: PromptStrategy;
  model: string;
  status: RunStatus;
  prompt_hash: string;
  total_cases: number;
  completed_cases: number;
  failed_cases: number;
  schema_invalid_count: number;
  hallucination_count: number;
  aggregate_scores: FieldScores | null;
  total_tokens: TokenUsage;
  total_cost_usd: number;
  wall_time_ms: number;
  created_at: string;
  completed_at: string | null;
}

export interface CompareResult {
  run_a: RunSummary;
  run_b: RunSummary;
  per_field_deltas: Record<string, { a: number; b: number; delta: number; winner: "a" | "b" | "tie" }>;
  per_case_comparison: Array<{
    case_id: string;
    scores_a: FieldScores | null;
    scores_b: FieldScores | null;
  }>;
}

export interface SSEProgressEvent {
  type: "case_completed" | "run_completed" | "run_failed" | "progress";
  run_id: string;
  case_id?: string;
  completed: number;
  total: number;
  scores?: FieldScores;
  error?: string;
}
