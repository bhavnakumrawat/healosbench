import { describe, expect, test } from "bun:test";
import {
  scoreChiefComplaint,
  scoreVitals,
  scoreMedications,
  scoreDiagnoses,
  scorePlan,
  scoreFollowUp,
  checkGrounding,
  detectHallucinations,
  aggregateScores,
} from "../apps/server/src/services/evaluate.service";
import type { ClinicalExtraction, Medication, Diagnosis, FieldScores } from "@test-evals/shared";

// Test 1: Fuzzy medication matching
describe("Fuzzy medication matching", () => {
  test("matches medications with normalized dose and frequency", () => {
    const predicted: Medication[] = [
      { name: "lisinopril", dose: "10mg", frequency: "daily", route: "PO" },
    ];
    const gold: Medication[] = [
      { name: "lisinopril", dose: "10 mg", frequency: "once daily", route: "PO" },
    ];
    const result = scoreMedications(predicted, gold);
    expect(result.f1).toBe(1);
    expect(result.precision).toBe(1);
    expect(result.recall).toBe(1);
  });

  test("does not match medications with different names", () => {
    const predicted: Medication[] = [
      { name: "aspirin", dose: "81 mg", frequency: "daily", route: "PO" },
    ];
    const gold: Medication[] = [
      { name: "lisinopril", dose: "10 mg", frequency: "daily", route: "PO" },
    ];
    const result = scoreMedications(predicted, gold);
    expect(result.f1).toBe(0);
  });

  test("handles empty medication lists", () => {
    const result = scoreMedications([], []);
    expect(result.f1).toBe(1);
  });

  test("handles predicted-only medications (precision loss)", () => {
    const predicted: Medication[] = [
      { name: "aspirin", dose: "81 mg", frequency: "daily", route: "PO" },
      { name: "lisinopril", dose: "10 mg", frequency: "daily", route: "PO" },
    ];
    const gold: Medication[] = [
      { name: "lisinopril", dose: "10 mg", frequency: "daily", route: "PO" },
    ];
    const result = scoreMedications(predicted, gold);
    expect(result.precision).toBe(0.5);
    expect(result.recall).toBe(1);
  });
});

// Test 2: Set-F1 correctness on synthetic case
describe("Set-F1 correctness", () => {
  test("computes correct F1 for diagnoses", () => {
    const predicted: Diagnosis[] = [
      { description: "type 2 diabetes mellitus", icd10: "E11.9" },
      { description: "essential hypertension", icd10: "I10" },
    ];
    const gold: Diagnosis[] = [
      { description: "type 2 diabetes", icd10: "E11.9" },
      { description: "essential hypertension", icd10: "I10" },
      { description: "obesity", icd10: "E66.9" },
    ];
    const result = scoreDiagnoses(predicted, gold);
    expect(result.precision).toBe(1);
    expect(result.recall).toBeCloseTo(2 / 3, 2);
    expect(result.f1).toBeCloseTo(0.8, 2);
  });

  test("plan F1 with partial matches", () => {
    const predicted = [
      "start metformin 500 mg twice daily",
      "check HbA1c in 3 months",
    ];
    const gold = [
      "begin metformin 500 mg twice daily",
      "order HbA1c in 3 months",
      "dietary counseling referral",
    ];
    const result = scorePlan(predicted, gold);
    expect(result.precision).toBe(1);
    expect(result.recall).toBeCloseTo(2 / 3, 2);
  });
});

// Test 3: Vitals scoring with numeric tolerance
describe("Vitals scoring", () => {
  test("exact match scores 1.0", () => {
    const vitals = { bp: "120/80", hr: 72, temp_f: 98.6, spo2: 98 };
    expect(scoreVitals(vitals, vitals)).toBe(1);
  });

  test("temp_f within tolerance scores correctly", () => {
    const predicted = { bp: "120/80", hr: 72, temp_f: 98.7, spo2: 98 };
    const gold = { bp: "120/80", hr: 72, temp_f: 98.6, spo2: 98 };
    expect(scoreVitals(predicted, gold)).toBe(1); // 0.1 < 0.2 tolerance
  });

  test("temp_f outside tolerance reduces score", () => {
    const predicted = { bp: "120/80", hr: 72, temp_f: 99.0, spo2: 98 };
    const gold = { bp: "120/80", hr: 72, temp_f: 98.6, spo2: 98 };
    expect(scoreVitals(predicted, gold)).toBe(0.75); // 3/4 match
  });

  test("null vitals match null gold", () => {
    const vitals = { bp: null, hr: null, temp_f: null, spo2: null };
    expect(scoreVitals(vitals, vitals)).toBe(1);
  });
});

// Test 4: Chief complaint fuzzy matching
describe("Chief complaint scoring", () => {
  test("exact match", () => {
    expect(scoreChiefComplaint("sore throat", "sore throat")).toBe(1);
  });

  test("case insensitive fuzzy match", () => {
    const score = scoreChiefComplaint("Sore Throat", "sore throat");
    expect(score).toBe(1);
  });

  test("similar but not identical scores high", () => {
    const score = scoreChiefComplaint(
      "sore throat and nasal congestion for four days",
      "sore throat and nasal congestion lasting four days"
    );
    expect(score).toBeGreaterThan(0.7);
  });
});

// Test 5: Hallucination detection positive and negative
describe("Hallucination detection", () => {
  const transcript =
    "Doctor: Your blood pressure is 120/80 today. Let's continue lisinopril 10 mg daily. You have type 2 diabetes.";

  test("grounded values pass check", () => {
    expect(checkGrounding("lisinopril", transcript)).toBe(true);
    expect(checkGrounding("type 2 diabetes", transcript)).toBe(true);
    expect(checkGrounding("blood pressure", transcript)).toBe(true);
  });

  test("hallucinated values fail check", () => {
    expect(checkGrounding("amoxicillin 500 mg", transcript)).toBe(false);
    expect(checkGrounding("coronary artery disease", transcript)).toBe(false);
  });

  test("full hallucination detection on extraction", () => {
    const predicted: ClinicalExtraction = {
      chief_complaint: "blood pressure follow up",
      vitals: { bp: "120/80", hr: null, temp_f: null, spo2: null },
      medications: [
        { name: "lisinopril", dose: "10 mg", frequency: "daily", route: "PO" },
        { name: "amoxicillin", dose: "500 mg", frequency: "tid", route: "PO" },
      ],
      diagnoses: [
        { description: "type 2 diabetes" },
        { description: "coronary artery disease" },
      ],
      plan: ["continue lisinopril"],
      follow_up: { interval_days: null, reason: null },
    };

    const hallucinations = detectHallucinations(predicted, transcript);
    const hallFields = hallucinations.map((h) => h.predicted_value);
    expect(hallFields).toContain("amoxicillin");
    expect(hallFields).toContain("coronary artery disease");
    expect(hallFields).not.toContain("lisinopril");
  });
});

// Test 6: Follow-up scoring
describe("Follow-up scoring", () => {
  test("exact match", () => {
    const fu = { interval_days: 14, reason: "reassess blood pressure" };
    expect(scoreFollowUp(fu, fu)).toBe(1);
  });

  test("mismatched interval_days", () => {
    const predicted = { interval_days: 7, reason: "follow up" };
    const gold = { interval_days: 14, reason: "follow up" };
    const score = scoreFollowUp(predicted, gold);
    expect(score).toBeLessThan(1);
    expect(score).toBeGreaterThan(0);
  });

  test("both null", () => {
    expect(scoreFollowUp({ interval_days: null, reason: null }, { interval_days: null, reason: null })).toBe(1);
  });
});

// Test 7: Prompt hash stability
describe("Prompt hash stability", () => {
  test("same strategy produces same hash", async () => {
    const { computePromptHash } = await import("../packages/llm/src/hash");
    const hash1 = computePromptHash("zero_shot");
    const hash2 = computePromptHash("zero_shot");
    expect(hash1).toBe(hash2);
    expect(hash1.length).toBe(16);
  });

  test("different strategies produce different hashes", async () => {
    const { computePromptHash } = await import("../packages/llm/src/hash");
    const zs = computePromptHash("zero_shot");
    const fs = computePromptHash("few_shot");
    const cot = computePromptHash("cot");
    expect(zs).not.toBe(fs);
    expect(fs).not.toBe(cot);
    expect(zs).not.toBe(cot);
  });
});

// Test 8: Schema validation
describe("Schema validation", () => {
  test("valid extraction passes", async () => {
    const { validateExtraction } = await import("../packages/llm/src/validator");
    const valid: ClinicalExtraction = {
      chief_complaint: "headache for 3 days",
      vitals: { bp: "120/80", hr: 72, temp_f: 98.6, spo2: 98 },
      medications: [{ name: "ibuprofen", dose: "400 mg", frequency: "q6h", route: "PO" }],
      diagnoses: [{ description: "tension headache" }],
      plan: ["take ibuprofen as needed"],
      follow_up: { interval_days: null, reason: null },
    };
    const result = validateExtraction(valid);
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  test("invalid extraction fails with errors", async () => {
    const { validateExtraction } = await import("../packages/llm/src/validator");
    const invalid = {
      chief_complaint: "",
      vitals: { bp: "invalid", hr: 72, temp_f: 98.6, spo2: 98 },
      medications: [],
      diagnoses: [],
      plan: [],
      follow_up: { interval_days: null, reason: null },
    };
    const result = validateExtraction(invalid);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});

// Test 9: Aggregate scores
describe("Score aggregation", () => {
  test("aggregates correctly", () => {
    const scores: FieldScores[] = [
      {
        chief_complaint: 0.8, vitals: 1.0,
        medications_precision: 1, medications_recall: 0.5, medications_f1: 0.667,
        diagnoses_precision: 1, diagnoses_recall: 1, diagnoses_f1: 1,
        plan_precision: 0.5, plan_recall: 1, plan_f1: 0.667,
        follow_up: 1,
      },
      {
        chief_complaint: 0.6, vitals: 0.75,
        medications_precision: 0.5, medications_recall: 1, medications_f1: 0.667,
        diagnoses_precision: 1, diagnoses_recall: 0.5, diagnoses_f1: 0.667,
        plan_precision: 1, plan_recall: 0.5, plan_f1: 0.667,
        follow_up: 0.5,
      },
    ];
    const agg = aggregateScores(scores);
    expect(agg.chief_complaint).toBeCloseTo(0.7, 2);
    expect(agg.vitals).toBeCloseTo(0.875, 2);
    expect(agg.medications_f1).toBeCloseTo(0.667, 2);
  });
});

// Test 10: Semaphore concurrency control
describe("Semaphore", () => {
  test("limits concurrent access", async () => {
    const { Semaphore } = await import("../apps/server/src/services/concurrency");
    const sem = new Semaphore(2);
    let concurrent = 0;
    let maxConcurrent = 0;

    const tasks = Array.from({ length: 10 }, () => async () => {
      await sem.acquire();
      concurrent++;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise((r) => setTimeout(r, 50));
      concurrent--;
      sem.release();
    });

    await Promise.all(tasks.map((t) => t()));
    expect(maxConcurrent).toBeLessThanOrEqual(2);
  });
});

// Test 11: Rate limit backoff (mock)
describe("Rate limit backoff", () => {
  test("retries on 429 errors", async () => {
    const { withRateLimit, Semaphore } = await import("../apps/server/src/services/concurrency");
    const sem = new Semaphore(1);
    let attempts = 0;

    const result = await withRateLimit(
      sem,
      async () => {
        attempts++;
        if (attempts < 3) {
          const err = new Error("429 Too Many Requests");
          (err as Record<string, unknown>).status = 429;
          throw err;
        }
        return "success";
      },
      3
    );

    expect(result).toBe("success");
    expect(attempts).toBe(3);
  });
});
