import type {
  RunSummary,
  CaseResult,
  CompareResult,
  RunConfig,
} from "@test-evals/shared";

const API_BASE = process.env.NEXT_PUBLIC_SERVER_URL || "http://localhost:8787";

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options?.headers,
    },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API ${res.status}: ${body}`);
  }
  return res.json() as Promise<T>;
}

export async function fetchRuns(): Promise<RunSummary[]> {
  return apiFetch<RunSummary[]>("/api/v1/runs");
}

export async function fetchRun(id: string): Promise<RunSummary> {
  return apiFetch<RunSummary>(`/api/v1/runs/${id}`);
}

export async function fetchRunCases(id: string): Promise<CaseResult[]> {
  return apiFetch<CaseResult[]>(`/api/v1/runs/${id}/cases`);
}

export async function createRun(
  config: RunConfig
): Promise<{ run_id: string }> {
  return apiFetch<{ run_id: string }>("/api/v1/runs", {
    method: "POST",
    body: JSON.stringify(config),
  });
}

export async function resumeRun(id: string): Promise<void> {
  await apiFetch(`/api/v1/runs/${id}/resume`, { method: "POST" });
}

export async function fetchCompare(
  idA: string,
  idB: string
): Promise<CompareResult> {
  return apiFetch<CompareResult>(`/api/v1/runs/compare/${idA}/${idB}`);
}

export function streamRunProgress(
  id: string,
  onEvent: (event: { type: string; completed: number; total: number }) => void
): EventSource {
  const es = new EventSource(`${API_BASE}/api/v1/runs/${id}/stream`);

  es.addEventListener("progress", (e) => {
    onEvent(JSON.parse(e.data));
  });
  es.addEventListener("completed", (e) => {
    onEvent(JSON.parse(e.data));
    es.close();
  });
  es.addEventListener("failed", (e) => {
    onEvent(JSON.parse(e.data));
    es.close();
  });

  return es;
}
