import {
  createAnthropicClient,
  extractFromTranscript,
} from "@test-evals/llm";
import type { PromptStrategy, CaseResult, FieldScores } from "@test-evals/shared";
import { evaluateCase } from "./evaluate.service";
import type { DatasetCase } from "./dataset.service";

export async function extractAndEvaluate(
  apiKey: string,
  datasetCase: DatasetCase,
  strategy: PromptStrategy,
  model: string
): Promise<CaseResult> {
  const client = createAnthropicClient(apiKey);
  const start = Date.now();

  try {
    const result = await extractFromTranscript(
      client,
      datasetCase.transcript,
      strategy,
      model
    );

    const duration = Date.now() - start;

    if (!result.success || !result.extraction) {
      return {
        case_id: datasetCase.caseId,
        status: "schema_invalid",
        predicted: result.extraction,
        gold: datasetCase.gold,
        scores: null,
        hallucinations: [],
        attempts: result.attempts,
        token_usage: result.totalTokens,
        duration_ms: duration,
      };
    }

    const { scores, hallucinations } = evaluateCase(
      result.extraction,
      datasetCase.gold,
      datasetCase.transcript
    );

    return {
      case_id: datasetCase.caseId,
      status: "completed",
      predicted: result.extraction,
      gold: datasetCase.gold,
      scores,
      hallucinations,
      attempts: result.attempts,
      token_usage: result.totalTokens,
      duration_ms: duration,
    };
  } catch (error) {
    const duration = Date.now() - start;
    return {
      case_id: datasetCase.caseId,
      status: "failed",
      predicted: null,
      gold: datasetCase.gold,
      scores: null,
      hallucinations: [],
      attempts: [],
      token_usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      duration_ms: duration,
    };
  }
}
