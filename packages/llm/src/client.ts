import Anthropic from "@anthropic-ai/sdk";
import type {
  ClinicalExtraction,
  PromptStrategy,
  LLMAttempt,
  TokenUsage,
} from "@test-evals/shared";
import { buildPrompt } from "./strategies";
import { EXTRACTION_TOOL } from "./tool-schema";
import { validateExtraction } from "./validator";

const MAX_RETRIES = 3;

export interface ExtractionResult {
  extraction: ClinicalExtraction | null;
  attempts: LLMAttempt[];
  totalTokens: TokenUsage;
  success: boolean;
}

function emptyTokenUsage(): TokenUsage {
  return {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  };
}

function addTokenUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    input_tokens: a.input_tokens + b.input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
    cache_read_input_tokens:
      a.cache_read_input_tokens + b.cache_read_input_tokens,
    cache_creation_input_tokens:
      a.cache_creation_input_tokens + b.cache_creation_input_tokens,
  };
}

export function createAnthropicClient(apiKey: string): Anthropic {
  return new Anthropic({ apiKey });
}

export async function extractFromTranscript(
  client: Anthropic,
  transcript: string,
  strategy: PromptStrategy,
  model: string
): Promise<ExtractionResult> {
  const { system, messages: baseMessages } = buildPrompt(strategy, transcript);
  const attempts: LLMAttempt[] = [];
  const totalTokens = emptyTokenUsage();
  let currentMessages = [...baseMessages];

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const start = Date.now();

    const response = await client.messages.create({
      model,
      max_tokens: 4096,
      system,
      messages: currentMessages,
      tools: [EXTRACTION_TOOL],
      tool_choice: { type: "tool", name: "record_clinical_extraction" },
    });

    const duration = Date.now() - start;
    const usage: TokenUsage = {
      input_tokens: response.usage.input_tokens,
      output_tokens: response.usage.output_tokens,
      cache_read_input_tokens:
        (response.usage as Record<string, number>).cache_read_input_tokens ?? 0,
      cache_creation_input_tokens:
        (response.usage as Record<string, number>).cache_creation_input_tokens ?? 0,
    };

    const toolBlock = response.content.find(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
    );

    if (!toolBlock) {
      attempts.push({
        attempt_number: attempt,
        request_messages: currentMessages,
        response_raw: response,
        extracted: null,
        validation_errors: ["No tool_use block in response"],
        token_usage: usage,
        duration_ms: duration,
      });
      addTokenUsage(totalTokens, usage);
      break;
    }

    const extracted = toolBlock.input as ClinicalExtraction;
    const validation = validateExtraction(extracted);

    const attemptRecord: LLMAttempt = {
      attempt_number: attempt,
      request_messages: currentMessages,
      response_raw: response,
      extracted,
      validation_errors: validation.valid ? null : validation.errors,
      token_usage: usage,
      duration_ms: duration,
    };
    attempts.push(attemptRecord);

    totalTokens.input_tokens += usage.input_tokens;
    totalTokens.output_tokens += usage.output_tokens;
    totalTokens.cache_read_input_tokens += usage.cache_read_input_tokens;
    totalTokens.cache_creation_input_tokens += usage.cache_creation_input_tokens;

    if (validation.valid) {
      return { extraction: extracted, attempts, totalTokens, success: true };
    }

    if (attempt < MAX_RETRIES) {
      currentMessages = [
        ...currentMessages,
        { role: "assistant", content: response.content },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: toolBlock.id,
              is_error: true,
              content: `Validation failed with errors:\n${validation.errors.join("\n")}\n\nPlease fix these issues and call the tool again with corrected data.`,
            },
          ],
        },
      ];
    }
  }

  const lastAttempt = attempts[attempts.length - 1];
  return {
    extraction: lastAttempt?.extracted ?? null,
    attempts,
    totalTokens,
    success: false,
  };
}
