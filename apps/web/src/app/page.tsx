"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { RunSummary, RunConfig } from "@test-evals/shared";
import { fetchRuns, createRun } from "@/lib/api";

function StatusBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    completed: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
    running: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200",
    failed: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200",
    pending: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200",
  };
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${colors[status] || "bg-gray-100"}`}>
      {status}
    </span>
  );
}

export default function Home() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [selectedRuns, setSelectedRuns] = useState<string[]>([]);

  useEffect(() => {
    fetchRuns()
      .then(setRuns)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  const handleCreate = async (strategy: RunConfig["strategy"]) => {
    setCreating(true);
    try {
      await createRun({ strategy, model: "claude-haiku-4-5-20251001" });
      const updated = await fetchRuns();
      setRuns(updated);
    } catch (e) {
      console.error(e);
    } finally {
      setCreating(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedRuns((prev) =>
      prev.includes(id)
        ? prev.filter((r) => r !== id)
        : prev.length < 2
          ? [...prev, id]
          : [prev[1], id]
    );
  };

  return (
    <div className="container mx-auto max-w-6xl px-4 py-6">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">HEALOSBENCH Eval Dashboard</h1>
        <div className="flex gap-2">
          {(["zero_shot", "few_shot", "cot"] as const).map((s) => (
            <button
              key={s}
              onClick={() => handleCreate(s)}
              disabled={creating}
              className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
            >
              Run {s.replace("_", " ")}
            </button>
          ))}
        </div>
      </div>

      {selectedRuns.length === 2 && (
        <div className="mb-4 p-3 bg-indigo-50 dark:bg-indigo-950 rounded-lg flex items-center justify-between">
          <span className="text-sm">
            Comparing: <code className="font-mono text-xs">{selectedRuns[0].slice(0, 12)}</code>{" "}
            vs <code className="font-mono text-xs">{selectedRuns[1].slice(0, 12)}</code>
          </span>
          <Link
            href={`/compare?a=${selectedRuns[0]}&b=${selectedRuns[1]}`}
            className="px-3 py-1 text-sm bg-indigo-600 text-white rounded-md hover:bg-indigo-700"
          >
            Compare
          </Link>
        </div>
      )}

      {loading ? (
        <div className="text-center py-12 text-gray-500">Loading runs...</div>
      ) : runs.length === 0 ? (
        <div className="text-center py-12 text-gray-500">
          No runs yet. Click a button above to start an eval.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm border border-gray-200 dark:border-gray-700">
            <thead className="bg-gray-50 dark:bg-gray-800">
              <tr>
                <th className="px-3 py-2 text-left">Select</th>
                <th className="px-3 py-2 text-left">Run ID</th>
                <th className="px-3 py-2 text-left">Strategy</th>
                <th className="px-3 py-2 text-left">Model</th>
                <th className="px-3 py-2 text-left">Status</th>
                <th className="px-3 py-2 text-right">Cases</th>
                <th className="px-3 py-2 text-right">Avg F1</th>
                <th className="px-3 py-2 text-right">Cost</th>
                <th className="px-3 py-2 text-right">Duration</th>
                <th className="px-3 py-2 text-right">Halluc.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {runs.map((run) => {
                const avgF1 = run.aggregate_scores
                  ? (
                      (run.aggregate_scores.medications_f1 +
                        run.aggregate_scores.diagnoses_f1 +
                        run.aggregate_scores.plan_f1) /
                      3
                    ).toFixed(3)
                  : "—";
                return (
                  <tr key={run.id} className="hover:bg-gray-50 dark:hover:bg-gray-800">
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={selectedRuns.includes(run.id)}
                        onChange={() => toggleSelect(run.id)}
                      />
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">
                      <Link href={`/runs/${run.id}`} className="text-blue-600 hover:underline">
                        {run.id.slice(0, 16)}
                      </Link>
                    </td>
                    <td className="px-3 py-2">{run.strategy}</td>
                    <td className="px-3 py-2 text-xs">{run.model.replace("claude-", "")}</td>
                    <td className="px-3 py-2">
                      <StatusBadge status={run.status} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      {run.completed_cases}/{run.total_cases}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{avgF1}</td>
                    <td className="px-3 py-2 text-right font-mono">
                      ${run.total_cost_usd.toFixed(4)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {(run.wall_time_ms / 1000).toFixed(1)}s
                    </td>
                    <td className="px-3 py-2 text-right">{run.hallucination_count}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
