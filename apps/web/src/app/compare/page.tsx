"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import type { CompareResult, FieldScores } from "@test-evals/shared";
import { fetchCompare } from "@/lib/api";

function DeltaCell({ delta, format = "pct" }: { delta: number; format?: "pct" | "raw" }) {
  const value = format === "pct" ? `${(delta * 100).toFixed(1)}%` : delta.toFixed(4);
  const sign = delta > 0.001 ? "+" : delta < -0.001 ? "" : "";
  const color =
    delta > 0.001
      ? "text-green-600 dark:text-green-400"
      : delta < -0.001
        ? "text-red-600 dark:text-red-400"
        : "text-gray-500";
  return <span className={`font-mono ${color}`}>{sign}{value}</span>;
}

function WinnerBadge({ winner, labelA, labelB }: { winner: "a" | "b" | "tie"; labelA: string; labelB: string }) {
  if (winner === "tie") return <span className="text-xs text-gray-500 bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded">TIE</span>;
  const label = winner === "a" ? labelA : labelB;
  const color = winner === "a" ? "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200" : "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200";
  return <span className={`text-xs px-2 py-0.5 rounded ${color}`}>{label}</span>;
}

const FIELD_LABELS: Record<string, string> = {
  chief_complaint: "Chief Complaint",
  vitals: "Vitals",
  medications_f1: "Medications F1",
  diagnoses_f1: "Diagnoses F1",
  plan_f1: "Plan F1",
  follow_up: "Follow Up",
};

export default function ComparePage() {
  const params = useSearchParams();
  const idA = params.get("a");
  const idB = params.get("b");
  const [result, setResult] = useState<CompareResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!idA || !idB) {
      setError("Two run IDs required (?a=...&b=...)");
      setLoading(false);
      return;
    }
    fetchCompare(idA, idB)
      .then(setResult)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [idA, idB]);

  if (loading) return <div className="p-8 text-center">Loading comparison...</div>;
  if (error) return <div className="p-8 text-center text-red-600">{error}</div>;
  if (!result) return null;

  const { run_a, run_b, per_field_deltas, per_case_comparison } = result;
  const labelA = `${run_a.strategy} (${run_a.id.slice(0, 10)})`;
  const labelB = `${run_b.strategy} (${run_b.id.slice(0, 10)})`;

  const winsA = Object.values(per_field_deltas).filter((d) => d.winner === "a").length;
  const winsB = Object.values(per_field_deltas).filter((d) => d.winner === "b").length;
  const ties = Object.values(per_field_deltas).filter((d) => d.winner === "tie").length;

  return (
    <div className="container mx-auto max-w-6xl px-4 py-6">
      <Link href="/" className="text-blue-600 hover:underline text-sm mb-4 block">
        &larr; Back to runs
      </Link>

      <h1 className="text-2xl font-bold mb-2">Compare Runs</h1>

      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-4 mb-6">
        <div className="border rounded p-4 bg-blue-50 dark:bg-blue-950">
          <div className="text-xs text-gray-500 mb-1">Run A</div>
          <div className="font-bold">{run_a.strategy}</div>
          <div className="text-xs text-gray-500 mt-1">{run_a.model}</div>
          <div className="text-xs mt-1">Cost: ${run_a.total_cost_usd.toFixed(4)}</div>
        </div>
        <div className="border rounded p-4 flex items-center justify-center">
          <div className="text-center">
            <div className="text-2xl font-bold">{winsA} - {ties} - {winsB}</div>
            <div className="text-xs text-gray-500">A wins - Ties - B wins</div>
          </div>
        </div>
        <div className="border rounded p-4 bg-purple-50 dark:bg-purple-950">
          <div className="text-xs text-gray-500 mb-1">Run B</div>
          <div className="font-bold">{run_b.strategy}</div>
          <div className="text-xs text-gray-500 mt-1">{run_b.model}</div>
          <div className="text-xs mt-1">Cost: ${run_b.total_cost_usd.toFixed(4)}</div>
        </div>
      </div>

      {/* Per-field deltas */}
      <h2 className="font-semibold mb-3">Per-Field Comparison</h2>
      <div className="overflow-x-auto mb-8">
        <table className="w-full text-sm border border-gray-200 dark:border-gray-700">
          <thead className="bg-gray-50 dark:bg-gray-800">
            <tr>
              <th className="px-4 py-2 text-left">Field</th>
              <th className="px-4 py-2 text-right">A Score</th>
              <th className="px-4 py-2 text-right">B Score</th>
              <th className="px-4 py-2 text-right">Delta (A-B)</th>
              <th className="px-4 py-2 text-center">Winner</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
            {Object.entries(per_field_deltas).map(([field, d]) => (
              <tr key={field} className="hover:bg-gray-50 dark:hover:bg-gray-800">
                <td className="px-4 py-2 font-medium">{FIELD_LABELS[field] || field}</td>
                <td className="px-4 py-2 text-right font-mono">{(d.a * 100).toFixed(1)}%</td>
                <td className="px-4 py-2 text-right font-mono">{(d.b * 100).toFixed(1)}%</td>
                <td className="px-4 py-2 text-right">
                  <DeltaCell delta={d.delta} />
                </td>
                <td className="px-4 py-2 text-center">
                  <WinnerBadge winner={d.winner} labelA="A" labelB="B" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Per-case breakdown */}
      <h2 className="font-semibold mb-3">Per-Case Breakdown</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm border border-gray-200 dark:border-gray-700">
          <thead className="bg-gray-50 dark:bg-gray-800">
            <tr>
              <th className="px-3 py-2 text-left">Case</th>
              <th className="px-3 py-2 text-right">A Meds F1</th>
              <th className="px-3 py-2 text-right">B Meds F1</th>
              <th className="px-3 py-2 text-right">A Dx F1</th>
              <th className="px-3 py-2 text-right">B Dx F1</th>
              <th className="px-3 py-2 text-right">A Plan F1</th>
              <th className="px-3 py-2 text-right">B Plan F1</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
            {per_case_comparison.map((c) => (
              <tr key={c.case_id} className="hover:bg-gray-50 dark:hover:bg-gray-800">
                <td className="px-3 py-2 font-mono text-xs">{c.case_id}</td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores_a ? (c.scores_a.medications_f1 * 100).toFixed(0) : "—"}
                </td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores_b ? (c.scores_b.medications_f1 * 100).toFixed(0) : "—"}
                </td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores_a ? (c.scores_a.diagnoses_f1 * 100).toFixed(0) : "—"}
                </td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores_b ? (c.scores_b.diagnoses_f1 * 100).toFixed(0) : "—"}
                </td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores_a ? (c.scores_a.plan_f1 * 100).toFixed(0) : "—"}
                </td>
                <td className="px-3 py-2 text-right font-mono">
                  {c.scores_b ? (c.scores_b.plan_f1 * 100).toFixed(0) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
