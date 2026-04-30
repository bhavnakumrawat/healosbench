# HEALOSBENCH — Implementation Notes

## Architecture

```
healosbench/
├── apps/
│   ├── server/          # Hono API server (:8787)
│   │   └── src/
│   │       ├── index.ts           # Entry point, CORS, routing
│   │       ├── routes/runs.ts     # REST API + SSE streaming
│   │       ├── services/
│   │       │   ├── runner.service.ts    # Orchestration, resumability, idempotency
│   │       │   ├── extract.service.ts   # LLM extraction + evaluation per case
│   │       │   ├── evaluate.service.ts  # Per-field metrics + hallucination detection
│   │       │   ├── dataset.service.ts   # Loads transcripts + gold from data/
│   │       │   ├── concurrency.ts       # Semaphore + rate-limit backoff
│   │       │   └── cost.ts             # Token-to-USD calculation
│   │       └── cli/eval.ts        # CLI eval command
│   └── web/             # Next.js 16 dashboard
│       └── src/app/
│           ├── page.tsx           # Runs list + create buttons
│           ├── runs/[id]/page.tsx # Run detail with case table + modal
│           └── compare/page.tsx   # Side-by-side compare view
├── packages/
│   ├── shared/          # TypeScript types shared between server + web
│   ├── llm/             # Anthropic SDK wrapper
│   │   └── src/
│   │       ├── client.ts          # Tool-use extraction + retry loop
│   │       ├── strategies.ts      # zero_shot / few_shot / cot prompt builders
│   │       ├── tool-schema.ts     # Anthropic tool definition (mirrors data/schema.json)
│   │       ├── validator.ts       # AJV-based JSON Schema validation
│   │       └── hash.ts            # SHA-256 content hashing for prompt versioning
│   ├── db/              # Drizzle ORM (eval_runs + eval_cases tables)
│   ├── env/             # T3-style env validation (includes ANTHROPIC_API_KEY)
│   └── ui/              # shadcn/Tailwind primitives
├── data/                # 50 transcripts + gold + schema (read-only)
└── tests/               # 26 tests across 11 test groups
```

## How Requirements Are Met

### Hard Requirements Checklist

| # | Requirement | How It's Met |
|---|------------|-------------|
| 1 | Tool use / structured output | `packages/llm/src/client.ts` — `tool_choice: { type: "tool", name: "record_clinical_extraction" }` forces the model to use the tool. No raw JSON.parse on model text. |
| 2 | Retry-with-error-feedback | `client.ts` retry loop sends validation errors as a `tool_result` with `is_error: true`, up to 3 attempts. All attempts logged in `LLMAttempt[]`. |
| 3 | Prompt caching | System prompt uses `cache_control: { type: "ephemeral" }`. `TokenUsage.cache_read_input_tokens` is tracked and surfaced in run summary + dashboard. |
| 4 | Concurrency control | `Semaphore` class in `concurrency.ts` limits to 5 in-flight. `withRateLimit` wraps each call with exponential backoff on 429s. |
| 5 | Resumable runs | `POST /api/v1/runs/:id/resume` loads completed case IDs from DB, only processes remaining. Server crash mid-run leaves partial state in DB. |
| 6 | Per-field metrics | `evaluate.service.ts` — fuzzy string (chief_complaint), exact+numeric-tolerant (vitals ±0.2°F), set-F1 (medications/diagnoses/plan), exact+fuzzy (follow_up). |
| 7 | Hallucination detection | `detectHallucinations()` checks each predicted value against transcript using token-level grounding (≥50% of tokens must appear in transcript). |
| 8 | Compare view | `/compare?a=...&b=...` — per-field deltas with winner badges, overall win count, and per-case breakdown table. |
| 9 | 8+ tests | 26 tests across 11 groups: fuzzy matching, set-F1, vitals tolerance, hallucination ±, prompt hash stability, schema validation, semaphore, rate-limit backoff. |
| 10 | No API key leaking | Browser talks to Hono only. `ANTHROPIC_API_KEY` lives in `apps/server/.env`, never in CORS-exposed headers or client-side code. |

### Three Prompt Strategies

1. **zero_shot**: System prompt with extraction rules. No examples. Cheapest, fastest.
2. **few_shot**: Same system prompt + one complete example (request/tool-use/tool-result). Teaches the model the expected output structure.
3. **cot** (chain-of-thought): Same as few_shot but adds a "think step by step in `<thinking>` blocks" instruction. Most expensive but best on complex cases.

### Key Design Decisions

- **Semaphore over token bucket**: Simpler, effective for ≤50 cases. Token bucket would be better at >1000 cases with mixed models.
- **AJV for validation**: Using the actual JSON Schema from `data/schema.json` for validation, not a Zod reimplementation. This ensures parity with the gold schema.
- **Frequency normalization**: Maps common frequency expressions (BID, twice daily, every 12 hours) to canonical forms for accurate medication matching.
- **Grounding threshold at 50%**: A predicted value is "grounded" if ≥50% of its meaningful tokens (>2 chars) appear in the transcript. This catches obvious hallucinations while allowing minor paraphrasing.

### Rate Limiting Strategy (429 handling)

When Anthropic returns a 429 (rate limit exceeded):
1. The `withRateLimit` wrapper catches the error
2. Applies exponential backoff: `min(1000 * 2^attempt, 30000)` + random jitter up to 1000ms
3. Retries up to 3 times before propagating the error
4. The semaphore (max 5 concurrent) prevents overwhelming the API in the first place

## What I'd Build Next

1. **Prompt diff view** — show character-level diff between prompt versions, cross-reference with regressions per case
2. **Active learning** — surface the 5 cases with highest inter-strategy disagreement for annotation priority
3. **Cost guardrail** — estimate token count before sending (tokenizer or heuristic) and refuse runs exceeding a configurable cap
4. **CI integration** — GitHub Action that runs `bun run eval -- --strategy=cot` on PR and posts the results table as a comment
5. **Better grounding** — use embedding similarity instead of token overlap for hallucination detection
6. **Streaming extraction** — stream partial results to the dashboard as they arrive from the LLM

## What I Cut

- Multi-user auth (Better Auth is wired but not used for eval flows)
- Deployment config (Docker, fly.io)
- Pretty UI polish beyond functional Tailwind
- ICD-10 validation scoring (bonus credit in spec, not implemented in evaluator)
- Second model comparison (stretch goal)
