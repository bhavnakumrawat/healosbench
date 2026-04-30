import {
  pgTable,
  text,
  timestamp,
  integer,
  real,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

export const evalRuns = pgTable(
  "eval_runs",
  {
    id: text("id").primaryKey(),
    strategy: text("strategy").notNull(),
    model: text("model").notNull(),
    promptHash: text("prompt_hash").notNull(),
    status: text("status").notNull().default("pending"),
    totalCases: integer("total_cases").notNull().default(0),
    completedCases: integer("completed_cases").notNull().default(0),
    failedCases: integer("failed_cases").notNull().default(0),
    schemaInvalidCount: integer("schema_invalid_count").notNull().default(0),
    hallucinationCount: integer("hallucination_count").notNull().default(0),
    aggregateScores: jsonb("aggregate_scores"),
    totalInputTokens: integer("total_input_tokens").notNull().default(0),
    totalOutputTokens: integer("total_output_tokens").notNull().default(0),
    totalCacheReadTokens: integer("total_cache_read_tokens").notNull().default(0),
    totalCacheWriteTokens: integer("total_cache_write_tokens").notNull().default(0),
    totalCostUsd: real("total_cost_usd").notNull().default(0),
    wallTimeMs: integer("wall_time_ms").notNull().default(0),
    datasetFilter: jsonb("dataset_filter"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    completedAt: timestamp("completed_at"),
  },
  (table) => [
    index("eval_runs_strategy_idx").on(table.strategy),
    index("eval_runs_status_idx").on(table.status),
  ]
);

export const evalCases = pgTable(
  "eval_cases",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => evalRuns.id, { onDelete: "cascade" }),
    caseId: text("case_id").notNull(),
    status: text("status").notNull().default("pending"),
    predicted: jsonb("predicted"),
    gold: jsonb("gold").notNull(),
    scores: jsonb("scores"),
    hallucinations: jsonb("hallucinations"),
    attempts: jsonb("attempts"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    durationMs: integer("duration_ms").notNull().default(0),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    completedAt: timestamp("completed_at"),
  },
  (table) => [
    index("eval_cases_run_id_idx").on(table.runId),
    uniqueIndex("eval_cases_run_case_idx").on(table.runId, table.caseId),
  ]
);

export const evalRunsRelations = relations(evalRuns, ({ many }) => ({
  cases: many(evalCases),
}));

export const evalCasesRelations = relations(evalCases, ({ one }) => ({
  run: one(evalRuns, {
    fields: [evalCases.runId],
    references: [evalRuns.id],
  }),
}));
