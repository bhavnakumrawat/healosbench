import { db } from "@test-evals/db";
import { evalRuns, evalCases } from "@test-evals/db/schema/evals";
import { computePromptHash } from "@test-evals/llm";
import type {
  PromptStrategy,
  RunConfig,
  TokenUsage,
  FieldScores,
  CaseResult,
  SSEProgressEvent,
  RunSummary,
} from "@test-evals/shared";
import { eq, and } from "drizzle-orm";
import { loadDataset } from "./dataset.service";
import { extractAndEvaluate } from "./extract.service";
import { aggregateScores } from "./evaluate.service";
import { Semaphore, withRateLimit } from "./concurrency";
import { calculateCost } from "./cost";

const CONCURRENCY = 5;

type SSECallback = (event: SSEProgressEvent) => void;

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function createRun(
  config: RunConfig,
  apiKey: string,
  onProgress?: SSECallback
): Promise<string> {
  const promptHash = computePromptHash(config.strategy);
  const dataset = await loadDataset(config.dataset_filter);
  const runId = generateId();

  await db.insert(evalRuns).values({
    id: runId,
    strategy: config.strategy,
    model: config.model,
    promptHash,
    status: "pending",
    totalCases: dataset.length,
    completedCases: 0,
    failedCases: 0,
  });

  for (const c of dataset) {
    await db.insert(evalCases).values({
      id: `${runId}-${c.caseId}`,
      runId,
      caseId: c.caseId,
      status: "pending",
      gold: c.gold,
    });
  }

  runEval(runId, config, dataset, apiKey, onProgress).catch((err) => {
    console.error(`Run ${runId} failed:`, err);
  });

  return runId;
}

export async function resumeRun(
  runId: string,
  apiKey: string,
  onProgress?: SSECallback
): Promise<void> {
  const run = await db.query.evalRuns.findFirst({
    where: eq(evalRuns.id, runId),
  });
  if (!run) throw new Error(`Run ${runId} not found`);
  if (run.status === "completed") throw new Error("Run already completed");

  const config: RunConfig = {
    strategy: run.strategy as PromptStrategy,
    model: run.model,
    dataset_filter: (run.datasetFilter as string[]) ?? undefined,
  };

  const dataset = await loadDataset(config.dataset_filter);
  const cases = await db.query.evalCases.findMany({
    where: eq(evalCases.runId, runId),
  });

  const completedIds = new Set(
    cases.filter((c) => c.status === "completed").map((c) => c.caseId)
  );
  const remaining = dataset.filter((d) => !completedIds.has(d.caseId));

  if (remaining.length === 0) {
    await db
      .update(evalRuns)
      .set({ status: "completed", completedAt: new Date() })
      .where(eq(evalRuns.id, runId));
    return;
  }

  await db
    .update(evalRuns)
    .set({ status: "running" })
    .where(eq(evalRuns.id, runId));

  await executeRun(runId, config, remaining, dataset.length, apiKey, onProgress);
}

async function runEval(
  runId: string,
  config: RunConfig,
  dataset: Awaited<ReturnType<typeof loadDataset>>,
  apiKey: string,
  onProgress?: SSECallback
): Promise<void> {
  await db
    .update(evalRuns)
    .set({ status: "running" })
    .where(eq(evalRuns.id, runId));

  try {
    await executeRun(runId, config, dataset, dataset.length, apiKey, onProgress);
  } catch (error) {
    await db
      .update(evalRuns)
      .set({ status: "failed" })
      .where(eq(evalRuns.id, runId));
    onProgress?.({
      type: "run_failed",
      run_id: runId,
      completed: 0,
      total: dataset.length,
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
}

async function executeRun(
  runId: string,
  config: RunConfig,
  remaining: Awaited<ReturnType<typeof loadDataset>>,
  totalCases: number,
  apiKey: string,
  onProgress?: SSECallback
): Promise<void> {
  const semaphore = new Semaphore(CONCURRENCY);
  const startTime = Date.now();
  let completed = 0;
  let failed = 0;
  let schemaInvalid = 0;
  let hallucinationCount = 0;
  const allScores: FieldScores[] = [];
  const totalTokens: TokenUsage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  };

  const existingCases = await db.query.evalCases.findMany({
    where: and(eq(evalCases.runId, runId), eq(evalCases.status, "completed")),
  });
  for (const ec of existingCases) {
    if (ec.scores) allScores.push(ec.scores as FieldScores);
    completed++;
    totalTokens.input_tokens += ec.inputTokens;
    totalTokens.output_tokens += ec.outputTokens;
    totalTokens.cache_read_input_tokens += ec.cacheReadTokens;
    totalTokens.cache_creation_input_tokens += ec.cacheWriteTokens;
  }

  const promises = remaining.map((datasetCase) =>
    withRateLimit(semaphore, async () => {
      const existing = await db.query.evalCases.findFirst({
        where: and(
          eq(evalCases.runId, runId),
          eq(evalCases.caseId, datasetCase.caseId),
          eq(evalCases.status, "completed")
        ),
      });
      if (existing && !config.force) return;

      const result = await extractAndEvaluate(
        apiKey,
        datasetCase,
        config.strategy,
        config.model
      );

      await db
        .update(evalCases)
        .set({
          status: result.status,
          predicted: result.predicted,
          scores: result.scores,
          hallucinations: result.hallucinations,
          attempts: result.attempts,
          inputTokens: result.token_usage.input_tokens,
          outputTokens: result.token_usage.output_tokens,
          cacheReadTokens: result.token_usage.cache_read_input_tokens,
          cacheWriteTokens: result.token_usage.cache_creation_input_tokens,
          durationMs: result.duration_ms,
          completedAt: new Date(),
        })
        .where(
          and(
            eq(evalCases.runId, runId),
            eq(evalCases.caseId, datasetCase.caseId)
          )
        );

      completed++;
      totalTokens.input_tokens += result.token_usage.input_tokens;
      totalTokens.output_tokens += result.token_usage.output_tokens;
      totalTokens.cache_read_input_tokens +=
        result.token_usage.cache_read_input_tokens;
      totalTokens.cache_creation_input_tokens +=
        result.token_usage.cache_creation_input_tokens;

      if (result.status === "failed") failed++;
      if (result.status === "schema_invalid") schemaInvalid++;
      hallucinationCount += result.hallucinations.length;
      if (result.scores) allScores.push(result.scores);

      onProgress?.({
        type: "case_completed",
        run_id: runId,
        case_id: datasetCase.caseId,
        completed,
        total: totalCases,
        scores: result.scores ?? undefined,
      });
    })
  );

  await Promise.all(promises);

  const wallTime = Date.now() - startTime;
  const aggScores = allScores.length > 0 ? aggregateScores(allScores) : null;
  const cost = calculateCost(totalTokens, config.model);

  await db
    .update(evalRuns)
    .set({
      status: "completed",
      completedCases: completed,
      failedCases: failed,
      schemaInvalidCount: schemaInvalid,
      hallucinationCount,
      aggregateScores: aggScores,
      totalInputTokens: totalTokens.input_tokens,
      totalOutputTokens: totalTokens.output_tokens,
      totalCacheReadTokens: totalTokens.cache_read_input_tokens,
      totalCacheWriteTokens: totalTokens.cache_creation_input_tokens,
      totalCostUsd: cost,
      wallTimeMs: wallTime,
      completedAt: new Date(),
    })
    .where(eq(evalRuns.id, runId));

  onProgress?.({
    type: "run_completed",
    run_id: runId,
    completed,
    total: totalCases,
  });
}

export async function getRunSummary(runId: string): Promise<RunSummary | null> {
  const run = await db.query.evalRuns.findFirst({
    where: eq(evalRuns.id, runId),
  });
  if (!run) return null;

  return {
    id: run.id,
    strategy: run.strategy as PromptStrategy,
    model: run.model,
    status: run.status as RunSummary["status"],
    prompt_hash: run.promptHash,
    total_cases: run.totalCases,
    completed_cases: run.completedCases,
    failed_cases: run.failedCases,
    schema_invalid_count: run.schemaInvalidCount,
    hallucination_count: run.hallucinationCount,
    aggregate_scores: run.aggregateScores as FieldScores | null,
    total_tokens: {
      input_tokens: run.totalInputTokens,
      output_tokens: run.totalOutputTokens,
      cache_read_input_tokens: run.totalCacheReadTokens,
      cache_creation_input_tokens: run.totalCacheWriteTokens,
    },
    total_cost_usd: run.totalCostUsd,
    wall_time_ms: run.wallTimeMs,
    created_at: run.createdAt.toISOString(),
    completed_at: run.completedAt?.toISOString() ?? null,
  };
}

export async function listRuns(): Promise<RunSummary[]> {
  const runs = await db.query.evalRuns.findMany({
    orderBy: (runs, { desc }) => [desc(runs.createdAt)],
  });

  return runs.map((run) => ({
    id: run.id,
    strategy: run.strategy as PromptStrategy,
    model: run.model,
    status: run.status as RunSummary["status"],
    prompt_hash: run.promptHash,
    total_cases: run.totalCases,
    completed_cases: run.completedCases,
    failed_cases: run.failedCases,
    schema_invalid_count: run.schemaInvalidCount,
    hallucination_count: run.hallucinationCount,
    aggregate_scores: run.aggregateScores as FieldScores | null,
    total_tokens: {
      input_tokens: run.totalInputTokens,
      output_tokens: run.totalOutputTokens,
      cache_read_input_tokens: run.totalCacheReadTokens,
      cache_creation_input_tokens: run.totalCacheWriteTokens,
    },
    total_cost_usd: run.totalCostUsd,
    wall_time_ms: run.wallTimeMs,
    created_at: run.createdAt.toISOString(),
    completed_at: run.completedAt?.toISOString() ?? null,
  }));
}

export async function getRunCases(runId: string): Promise<CaseResult[]> {
  const cases = await db.query.evalCases.findMany({
    where: eq(evalCases.runId, runId),
    orderBy: (cases, { asc }) => [asc(cases.caseId)],
  });

  return cases.map((c) => ({
    case_id: c.caseId,
    status: c.status as CaseResult["status"],
    predicted: c.predicted as CaseResult["predicted"],
    gold: c.gold as CaseResult["gold"],
    scores: c.scores as CaseResult["scores"],
    hallucinations: (c.hallucinations ?? []) as CaseResult["hallucinations"],
    attempts: (c.attempts ?? []) as CaseResult["attempts"],
    token_usage: {
      input_tokens: c.inputTokens,
      output_tokens: c.outputTokens,
      cache_read_input_tokens: c.cacheReadTokens,
      cache_creation_input_tokens: c.cacheWriteTokens,
    },
    duration_ms: c.durationMs,
  }));
}

export async function compareRuns(
  runIdA: string,
  runIdB: string
): Promise<{
  run_a: RunSummary;
  run_b: RunSummary;
  per_field_deltas: Record<string, { a: number; b: number; delta: number; winner: "a" | "b" | "tie" }>;
  per_case_comparison: Array<{ case_id: string; scores_a: FieldScores | null; scores_b: FieldScores | null }>;
}> {
  const [runA, runB] = await Promise.all([
    getRunSummary(runIdA),
    getRunSummary(runIdB),
  ]);
  if (!runA || !runB) throw new Error("One or both runs not found");

  const [casesA, casesB] = await Promise.all([
    getRunCases(runIdA),
    getRunCases(runIdB),
  ]);

  const casesAMap = new Map(casesA.map((c) => [c.case_id, c]));
  const casesBMap = new Map(casesB.map((c) => [c.case_id, c]));
  const allCaseIds = [...new Set([...casesAMap.keys(), ...casesBMap.keys()])].sort();

  const per_case_comparison = allCaseIds.map((id) => ({
    case_id: id,
    scores_a: casesAMap.get(id)?.scores ?? null,
    scores_b: casesBMap.get(id)?.scores ?? null,
  }));

  const scoreFields: (keyof FieldScores)[] = [
    "chief_complaint",
    "vitals",
    "medications_f1",
    "diagnoses_f1",
    "plan_f1",
    "follow_up",
  ];

  const per_field_deltas: Record<string, { a: number; b: number; delta: number; winner: "a" | "b" | "tie" }> = {};
  for (const field of scoreFields) {
    const a = runA.aggregate_scores?.[field] ?? 0;
    const b = runB.aggregate_scores?.[field] ?? 0;
    const delta = a - b;
    per_field_deltas[field] = {
      a,
      b,
      delta,
      winner: Math.abs(delta) < 0.001 ? "tie" : delta > 0 ? "a" : "b",
    };
  }

  return { run_a: runA, run_b: runB, per_field_deltas, per_case_comparison };
}

export async function checkIdempotency(
  strategy: string,
  model: string,
  caseId: string
): Promise<CaseResult | null> {
  const existing = await db.query.evalCases.findFirst({
    where: and(
      eq(evalCases.caseId, caseId),
      eq(evalCases.status, "completed")
    ),
  });

  if (!existing) return null;

  const run = await db.query.evalRuns.findFirst({
    where: and(
      eq(evalRuns.id, existing.runId),
      eq(evalRuns.strategy, strategy),
      eq(evalRuns.model, model)
    ),
  });

  if (!run) return null;

  return {
    case_id: existing.caseId,
    status: existing.status as CaseResult["status"],
    predicted: existing.predicted as CaseResult["predicted"],
    gold: existing.gold as CaseResult["gold"],
    scores: existing.scores as CaseResult["scores"],
    hallucinations: (existing.hallucinations ?? []) as CaseResult["hallucinations"],
    attempts: (existing.attempts ?? []) as CaseResult["attempts"],
    token_usage: {
      input_tokens: existing.inputTokens,
      output_tokens: existing.outputTokens,
      cache_read_input_tokens: existing.cacheReadTokens,
      cache_creation_input_tokens: existing.cacheWriteTokens,
    },
    duration_ms: existing.durationMs,
  };
}
