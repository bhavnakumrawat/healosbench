"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import type { RunSummary, CaseResult, FieldScores, LLMAttempt } from "@test-evals/shared";
import { fetchRun, fetchRunCases } from "@/lib/api";

function ScoreBar({ score, label }: { score: number; label: string }) {
  const pct = (score * 100).toFixed(1);
  const color =
    score >= 0.8
      ? "bg-green-500"
      : score >= 0.5
        ? "bg-yellow-500"
        : "bg-red-500";
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-36 text-right">{label}</span>
      <div className="flex-1 bg-gray-200 dark:bg-gray-700 rounded h-4 overflow-hidden">
        <div className={`${color} h-full`} style={{ width: `${score * 100}%` }} />
      </div>
      <span className="w-14 font-mono">{pct}%</span>
    </div>
  );
}

function CaseModal({
  caseResult,
  onClose,
}: {
  caseResult: CaseResult;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"diff" | "trace">("diff");

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        className="bg-white dark:bg-gray-900 rounded-lg shadow-xl max-w-5xl w-full max-h-[90vh] overflow-auto m-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 bg-white dark:bg-gray-900 border-b px-6 py-4 flex justify-between items-center">
          <h2 className="font-bold text-lg">{caseResult.case_id}</h2>
          <div className="flex gap-2 items-center">
            <button
              onClick={() => setTab("diff")}
              className={`px-3 py-1 rounded text-sm ${tab === "diff" ? "bg-blue-600 text-white" : "bg-gray-100 dark:bg-gray-800"}`}
            >
              Diff
            </button>
            <button
              onClick={() => setTab("trace")}
              className={`px-3 py-1 rounded text-sm ${tab === "trace" ? "bg-blue-600 text-white" : "bg-gray-100 dark:bg-gray-800"}`}
            >
              LLM Trace
            </button>
            <button onClick={onClose} className="ml-4 text-gray-500 hover:text-gray-900">
              &times;
            </button>
          </div>
        </div>

        <div className="p-6">
          {tab === "diff" ? (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <h3 className="font-semibold mb-2 text-green-700 dark:text-green-400">Gold</h3>
                <pre className="text-xs bg-green-50 dark:bg-green-950 p-3 rounded overflow-auto max-h-96">
                  {JSON.stringify(caseResult.gold, null, 2)}
                </pre>
              </div>
              <div>
                <h3 className="font-semibold mb-2 text-blue-700 dark:text-blue-400">Predicted</h3>
                <pre className="text-xs bg-blue-50 dark:bg-blue-950 p-3 rounded overflow-auto max-h-96">
                  {JSON.stringify(caseResult.predicted, null, 2)}
                </pre>
              </div>
              {caseResult.hallucinations.length > 0 && (
                <div className="col-span-2 mt-4">
                  <h3 className="font-semibold mb-2 text-red-700 dark:text-red-400">
                    Hallucinations ({caseResult.hallucinations.length})
                  </h3>
                  <div className="space-y-1">
                    {caseResult.hallucinations.map((h, i) => (
                      <div key={i} className="text-xs bg-red-50 dark:bg-red-950 p-2 rounded">
                        <span className="font-mono">{h.field}</span>: &ldquo;{h.predicted_value}&rdquo;
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {(caseResult.attempts as LLMAttempt[]).map((attempt, i) => (
                <div key={i} className="border rounded p-3">
                  <div className="flex justify-between items-center mb-2">
                    <h4 className="font-semibold text-sm">Attempt {attempt.attempt_number}</h4>
                    <div className="text-xs text-gray-500 space-x-3">
                      <span>{attempt.duration_ms}ms</span>
                      <span>in: {attempt.token_usage.input_tokens}</span>
                      <span>out: {attempt.token_usage.output_tokens}</span>
                      <span>cache_read: {attempt.token_usage.cache_read_input_tokens}</span>
                    </div>
                  </div>
                  {attempt.validation_errors && (
                    <div className="text-xs bg-red-50 dark:bg-red-950 p-2 rounded mb-2">
                      <strong>Validation errors:</strong>
                      <ul className="ml-4 list-disc">
                        {attempt.validation_errors.map((e, j) => (
                          <li key={j}>{e}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <pre className="text-xs bg-gray-50 dark:bg-gray-800 p-2 rounded overflow-auto max-h-40">
                    {JSON.stringify(attempt.extracted, null, 2)}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [run, setRun] = useState<RunSummary | null>(null);
  const [cases, setCases] = useState<CaseResult[]>([]);
  const [selectedCase, setSelectedCase] = useState<CaseResult | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!id) return;
    Promise.all([fetchRun(id), fetchRunCases(id)])
      .then(([r, c]) => {
        setRun(r);
        setCases(c);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) return <div className="p-8 text-center">Loading...</div>;
  if (!run) return <div className="p-8 text-center">Run not found</div>;

  return (
    <div className="container mx-auto max-w-6xl px-4 py-6">
      <Link href="/" className="text-blue-600 hover:underline text-sm mb-4 block">
        &larr; Back to runs
      </Link>

      <h1 className="text-xl font-bold mb-1">Run: {run.id}</h1>
      <div className="text-sm text-gray-500 mb-6">
        {run.strategy} &middot; {run.model} &middot; hash: {run.prompt_hash}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="border rounded p-3">
          <div className="text-xs text-gray-500">Cases</div>
          <div className="text-lg font-bold">{run.completed_cases}/{run.total_cases}</div>
        </div>
        <div className="border rounded p-3">
          <div className="text-xs text-gray-500">Cost</div>
          <div className="text-lg font-bold">${run.total_cost_usd.toFixed(4)}</div>
        </div>
        <div className="border rounded p-3">
          <div className="text-xs text-gray-500">Duration</div>
          <div className="text-lg font-bold">{(run.wall_time_ms / 1000).toFixed(1)}s</div>
        </div>
        <div className="border rounded p-3">
          <div className="text-xs text-gray-500">Cache Read Tokens</div>
          <div className="text-lg font-bold">{run.total_tokens.cache_read_input_tokens.toLocaleString()}</div>
        </div>
      </div>

      {run.aggregate_scores && (
        <div className="mb-6 space-y-1.5 max-w-lg">
          <h2 className="font-semibold mb-2">Aggregate Scores</h2>
          <ScoreBar score={run.aggregate_scores.chief_complaint} label="Chief Complaint" />
          <ScoreBar score={run.aggregate_scores.vitals} label="Vitals" />
          <ScoreBar score={run.aggregate_scores.medications_f1} label="Medications F1" />
          <ScoreBar score={run.aggregate_scores.diagnoses_f1} label="Diagnoses F1" />
          <ScoreBar score={run.aggregate_scores.plan_f1} label="Plan F1" />
          <ScoreBar score={run.aggregate_scores.follow_up} label="Follow Up" />
        </div>
      )}

      <h2 className="font-semibold mb-2">Cases</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm border border-gray-200 dark:border-gray-700">
          <thead className="bg-gray-50 dark:bg-gray-800">
            <tr>
              <th className="px-3 py-2 text-left">Case</th>
              <th className="px-3 py-2 text-left">Status</th>
              <th className="px-3 py-2 text-right">CC</th>
              <th className="px-3 py-2 text-right">Vitals</th>
              <th className="px-3 py-2 text-right">Meds F1</th>
              <th className="px-3 py-2 text-right">Dx F1</th>
              <th className="px-3 py-2 text-right">Plan F1</th>
              <th className="px-3 py-2 text-right">Follow-up</th>
              <th className="px-3 py-2 text-right">Halluc</th>
              <th className="px-3 py-2 text-right">Attempts</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
            {cases.map((c) => (
              <tr
                key={c.case_id}
                className="hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer"
                onClick={() => setSelectedCase(c)}
              >
                <td className="px-3 py-2 font-mono text-xs">{c.case_id}</td>
                <td className="px-3 py-2">
                  <span
                    className={`px-1.5 py-0.5 rounded text-xs ${
                      c.status === "completed"
                        ? "bg-green-100 text-green-800"
                        : c.status === "failed"
                          ? "bg-red-100 text-red-800"
                          : "bg-yellow-100 text-yellow-800"
                    }`}
                  >
                    {c.status}
                  </span>
                </td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores ? (c.scores.chief_complaint * 100).toFixed(0) : "—"}
                </td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores ? (c.scores.vitals * 100).toFixed(0) : "—"}
                </td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores ? (c.scores.medications_f1 * 100).toFixed(0) : "—"}
                </td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores ? (c.scores.diagnoses_f1 * 100).toFixed(0) : "—"}
                </td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores ? (c.scores.plan_f1 * 100).toFixed(0) : "—"}
                </td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores ? (c.scores.follow_up * 100).toFixed(0) : "—"}
                </td>
                <td className="px-3 py-2 text-right">{c.hallucinations.length}</td>
                <td className="px-3 py-2 text-right">{c.attempts.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selectedCase && (
        <CaseModal caseResult={selectedCase} onClose={() => setSelectedCase(null)} />
      )}
    </div>
  );
}
