# HEALOSBENCH — Eval Harness for Structured Clinical Extraction

> **Take-home assessment** · target ~8–12 focused hours · synthetic data only

LLM-powered evaluation harness that turns clinical transcripts into structured JSON and measures extraction quality with repeatable, per-field metrics.

---

## Quick Start

```bash
# 1. Install
bun install

# 2. Configure
echo "ANTHROPIC_API_KEY=sk-ant-..." > apps/server/.env
echo "DATABASE_URL=postgres://postgres:postgres@localhost:5432/healosbench" >> apps/server/.env

# 3. Database (Postgres)
bun run db:push

# 4. Dev (web + server)
bun run dev

# 5. CLI eval (in another shell)
bun run eval -- --strategy=zero_shot
bun run eval -- --strategy=few_shot
bun run eval -- --strategy=cot

# 6. Run tests
bun test
```

## Architecture

See [NOTES.md](./NOTES.md) for full architecture details, design decisions, and requirements checklist.

```
healosbench/
├── apps/server/       Hono API (:8787) — extraction, evaluation, runner
├── apps/web/          Next.js 16 dashboard — runs list, detail, compare
├── packages/llm/      Anthropic SDK wrapper — tool use, retry, caching
├── packages/shared/   Shared TypeScript types
├── packages/db/       Drizzle ORM — eval_runs + eval_cases
├── data/              50 transcripts + gold labels + schema
└── tests/             26 tests across 11 groups
```

## Key Features

- **3 prompt strategies**: zero_shot, few_shot, chain-of-thought
- **Anthropic tool use** for structured output (no raw JSON.parse)
- **Retry with feedback**: validation errors sent back to model (max 3 attempts)
- **Prompt caching**: system prompt + examples cached, verified via cache_read_input_tokens
- **Per-field metrics**: fuzzy string, exact, numeric-tolerant (±0.2°F), set-based F1
- **Hallucination detection**: token-level grounding check against transcript
- **Concurrency control**: semaphore (max 5) + exponential backoff on 429
- **Resumable runs**: crash mid-run, restart, resume from last completed case
- **Compare view**: per-field deltas with winner badges
- **CLI + dashboard**: `bun run eval` for CI, web UI for exploration
