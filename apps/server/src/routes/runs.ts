import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { SSEProgressEvent } from "@test-evals/shared";
import {
  createRun,
  resumeRun,
  listRuns,
  getRunSummary,
  getRunCases,
  compareRuns,
} from "../services/runner.service";

const runsRouter = new Hono();

const CreateRunSchema = z.object({
  strategy: z.enum(["zero_shot", "few_shot", "cot"]),
  model: z.string().default("claude-haiku-4-5-20251001"),
  dataset_filter: z.array(z.string()).optional(),
  force: z.boolean().optional(),
});

runsRouter.post("/", async (c) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return c.json({ error: "ANTHROPIC_API_KEY not configured" }, 500);

  const body = await c.req.json();
  const parsed = CreateRunSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }

  const runId = await createRun(parsed.data, apiKey);
  return c.json({ run_id: runId }, 201);
});

runsRouter.get("/", async (c) => {
  const runs = await listRuns();
  return c.json(runs);
});

runsRouter.get("/:id", async (c) => {
  const run = await getRunSummary(c.req.param("id"));
  if (!run) return c.json({ error: "Run not found" }, 404);
  return c.json(run);
});

runsRouter.get("/:id/cases", async (c) => {
  const cases = await getRunCases(c.req.param("id"));
  return c.json(cases);
});

runsRouter.post("/:id/resume", async (c) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return c.json({ error: "ANTHROPIC_API_KEY not configured" }, 500);

  try {
    await resumeRun(c.req.param("id"), apiKey);
    return c.json({ status: "resumed" });
  } catch (error) {
    return c.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      400
    );
  }
});

runsRouter.get("/:id/stream", async (c) => {
  const runId = c.req.param("id");
  const run = await getRunSummary(runId);
  if (!run) return c.json({ error: "Run not found" }, 404);

  return streamSSE(c, async (stream) => {
    let lastCompleted = run.completed_cases;

    const checkInterval = setInterval(async () => {
      const current = await getRunSummary(runId);
      if (!current) {
        clearInterval(checkInterval);
        return;
      }

      if (current.completed_cases > lastCompleted) {
        await stream.writeSSE({
          data: JSON.stringify({
            type: "progress",
            run_id: runId,
            completed: current.completed_cases,
            total: current.total_cases,
          } satisfies SSEProgressEvent),
          event: "progress",
        });
        lastCompleted = current.completed_cases;
      }

      if (current.status === "completed" || current.status === "failed") {
        await stream.writeSSE({
          data: JSON.stringify({
            type: current.status === "completed" ? "run_completed" : "run_failed",
            run_id: runId,
            completed: current.completed_cases,
            total: current.total_cases,
          } satisfies SSEProgressEvent),
          event: current.status,
        });
        clearInterval(checkInterval);
      }
    }, 1000);

    stream.onAbort(() => clearInterval(checkInterval));

    while (true) {
      const current = await getRunSummary(runId);
      if (
        current?.status === "completed" ||
        current?.status === "failed"
      ) {
        break;
      }
      await stream.sleep(1000);
    }
  });
});

runsRouter.get("/compare/:idA/:idB", async (c) => {
  try {
    const result = await compareRuns(
      c.req.param("idA"),
      c.req.param("idB")
    );
    return c.json(result);
  } catch (error) {
    return c.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      400
    );
  }
});

export { runsRouter };
