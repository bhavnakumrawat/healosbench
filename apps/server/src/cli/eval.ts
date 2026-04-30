import "dotenv/config";
import { db } from "@test-evals/db";
import { evalRuns, evalCases } from "@test-evals/db/schema/evals";
import { computePromptHash } from "@test-evals/llm";
import type { PromptStrategy, FieldScores, TokenUsage, CaseResult } from "@test-evals/shared";
import { eq } from "drizzle-orm";
import { loadDataset } from "../services/dataset.service";
import { extractAndEvaluate } from "../services/extract.service";
import { aggregateScores } from "../services/evaluate.service";
import { Semaphore, withRateLimit } from "../services/concurrency";
import { calculateCost } from "../services/cost";

const CONCURRENCY = 5;

function parseArgs(): { strategy: PromptStrategy; model: string; filter?: string[] } {
  const args = process.argv.slice(2);
  let strategy: PromptStrategy = "zero_shot";
  let model = "claude-haiku-4-5-20251001";
  let filter: string[] | undefined;

  for (const arg of args) {
    if (arg.startsWith("--strategy=")) {
      strategy = arg.split("=")[1] as PromptStrategy;
    } else if (arg.startsWith("--model=")) {
      model = arg.split("=")[1];
    } else if (arg.startsWith("--filter=")) {
      filter = arg.split("=")[1].split(",");
    }
  }

  return { strategy, model, filter };
}

function printTable(scores: FieldScores) {
  const fields = [
    ["chief_complaint", scores.chief_complaint],
    ["vitals", scores.vitals],
    ["medications_f1", scores.medications_f1],
    ["medications_precision", scores.medications_precision],
    ["medications_recall", scores.medications_recall],
    ["diagnoses_f1", scores.diagnoses_f1],
    ["diagnoses_precision", scores.diagnoses_precision],
    ["diagnoses_recall", scores.diagnoses_recall],
    ["plan_f1", scores.plan_f1],
    ["plan_precision", scores.plan_precision],
    ["plan_recall", scores.plan_recall],
    ["follow_up", scores.follow_up],
  ] as const;

  console.log("\n┌─────────────────────────┬────────┐");
  console.log("│ Field                   │ Score  │");
  console.log("├─────────────────────────┼────────┤");
  for (const [name, score] of fields) {
    console.log(
      `│ ${name.padEnd(23)} │ ${(score * 100).toFixed(1).padStart(5)}% │`
    );
  }
  console.log("└─────────────────────────┴────────┘");
}

async function main() {
  const { strategy, model, filter } = parseArgs();
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("ANTHROPIC_API_KEY not set in environment");
    process.exit(1);
  }

  const promptHash = computePromptHash(strategy);

  console.log(`\nHEALOSBENCH CLI Eval`);
  console.log(`Strategy:    ${strategy}`);
  console.log(`Model:       ${model}`);
  console.log(`Prompt hash: ${promptHash}`);
  console.log(`---`);

  const dataset = await loadDataset(filter);
  console.log(`Dataset:     ${dataset.length} cases\n`);

  const runId = `cli-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  await db.insert(evalRuns).values({
    id: runId,
    strategy,
    model,
    promptHash,
    status: "running",
    totalCases: dataset.length,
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

  const promises = dataset.map((datasetCase) =>
    withRateLimit(semaphore, async () => {
      const result = await extractAndEvaluate(apiKey, datasetCase, strategy, model);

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
        .where(eq(evalCases.id, `${runId}-${datasetCase.caseId}`));

      completed++;
      totalTokens.input_tokens += result.token_usage.input_tokens;
      totalTokens.output_tokens += result.token_usage.output_tokens;
      totalTokens.cache_read_input_tokens += result.token_usage.cache_read_input_tokens;
      totalTokens.cache_creation_input_tokens += result.token_usage.cache_creation_input_tokens;

      if (result.status === "failed") failed++;
      if (result.status === "schema_invalid") schemaInvalid++;
      hallucinationCount += result.hallucinations.length;
      if (result.scores) allScores.push(result.scores);

      const pct = ((completed / dataset.length) * 100).toFixed(0);
      process.stdout.write(
        `\r  [${completed}/${dataset.length}] ${pct}% — ${datasetCase.caseId} ${result.status}`
      );
    })
  );

  await Promise.all(promises);

  const wallTime = Date.now() - startTime;
  const aggScores = allScores.length > 0 ? aggregateScores(allScores) : null;
  const cost = calculateCost(totalTokens, model);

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

  console.log("\n\n═══ RESULTS ═══");
  console.log(`Run ID:              ${runId}`);
  console.log(`Status:              completed`);
  console.log(`Completed:           ${completed}/${dataset.length}`);
  console.log(`Failed:              ${failed}`);
  console.log(`Schema invalid:      ${schemaInvalid}`);
  console.log(`Hallucinations:      ${hallucinationCount}`);
  console.log(`Wall time:           ${(wallTime / 1000).toFixed(1)}s`);
  console.log(`Total cost:          $${cost.toFixed(4)}`);
  console.log(`Input tokens:        ${totalTokens.input_tokens.toLocaleString()}`);
  console.log(`Output tokens:       ${totalTokens.output_tokens.toLocaleString()}`);
  console.log(`Cache read tokens:   ${totalTokens.cache_read_input_tokens.toLocaleString()}`);
  console.log(`Cache write tokens:  ${totalTokens.cache_creation_input_tokens.toLocaleString()}`);

  if (aggScores) {
    printTable(aggScores);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
