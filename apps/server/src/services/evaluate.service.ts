import type {
  ClinicalExtraction,
  FieldScores,
  HallucinationReport,
  Medication,
  Diagnosis,
} from "@test-evals/shared";

// --- Fuzzy string matching ---

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s.]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenSetRatio(a: string, b: string): number {
  const aNorm = normalize(a);
  const bNorm = normalize(b);
  if (aNorm === bNorm) return 1;

  const aTokens = new Set(aNorm.split(" "));
  const bTokens = new Set(bNorm.split(" "));

  const intersection = new Set([...aTokens].filter((t) => bTokens.has(t)));
  if (intersection.size === 0) return 0;

  const union = new Set([...aTokens, ...bTokens]);
  return intersection.size / union.size;
}

function levenshteinSimilarity(a: string, b: string): number {
  const aNorm = normalize(a);
  const bNorm = normalize(b);
  if (aNorm === bNorm) return 1;
  if (aNorm.length === 0 || bNorm.length === 0) return 0;

  const maxLen = Math.max(aNorm.length, bNorm.length);
  const matrix: number[][] = [];

  for (let i = 0; i <= aNorm.length; i++) {
    matrix[i] = [i];
  }
  for (let j = 0; j <= bNorm.length; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= aNorm.length; i++) {
    for (let j = 1; j <= bNorm.length; j++) {
      const cost = aNorm[i - 1] === bNorm[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }

  return 1 - matrix[aNorm.length][bNorm.length] / maxLen;
}

function fuzzyScore(a: string, b: string): number {
  return Math.max(tokenSetRatio(a, b), levenshteinSimilarity(a, b));
}

// --- Frequency normalization ---

const FREQUENCY_MAP: Record<string, string> = {
  "once daily": "daily",
  "once a day": "daily",
  qd: "daily",
  "every day": "daily",
  "twice daily": "bid",
  "twice a day": "bid",
  "two times daily": "bid",
  "2 times daily": "bid",
  "every 12 hours": "bid",
  "q12h": "bid",
  "three times daily": "tid",
  "three times a day": "tid",
  "3 times daily": "tid",
  "every 8 hours": "tid",
  "q8h": "tid",
  "four times daily": "qid",
  "four times a day": "qid",
  "4 times daily": "qid",
  "every 6 hours": "qid",
  "q6h": "qid",
  "as needed": "prn",
  "every 6 hours as needed": "q6h prn",
  "every 8 hours as needed": "q8h prn",
  "every 4 hours as needed": "q4h prn",
  "every 4-6 hours as needed": "q4-6h prn",
  "at bedtime": "qhs",
  "every night": "qhs",
  "every morning": "qam",
  "every week": "weekly",
  "once weekly": "weekly",
  "once a week": "weekly",
  "every 2 weeks": "biweekly",
  "every month": "monthly",
  "once monthly": "monthly",
};

function normalizeFrequency(freq: string | null): string {
  if (!freq) return "";
  const lower = freq.toLowerCase().trim();
  return FREQUENCY_MAP[lower] ?? lower;
}

function normalizeDose(dose: string | null): string {
  if (!dose) return "";
  return dose.toLowerCase().replace(/\s+/g, "").trim();
}

// --- Field evaluators ---

export function scoreChiefComplaint(
  predicted: string,
  gold: string
): number {
  return fuzzyScore(predicted, gold);
}

export function scoreVitals(
  predicted: ClinicalExtraction["vitals"],
  gold: ClinicalExtraction["vitals"]
): number {
  let matches = 0;
  let total = 0;

  // BP: exact match
  total++;
  if (predicted.bp === gold.bp) matches++;

  // HR: exact match
  total++;
  if (predicted.hr === gold.hr) matches++;

  // Temp: within ±0.2
  total++;
  if (predicted.temp_f === null && gold.temp_f === null) {
    matches++;
  } else if (
    predicted.temp_f !== null &&
    gold.temp_f !== null &&
    Math.abs(predicted.temp_f - gold.temp_f) <= 0.2
  ) {
    matches++;
  }

  // SpO2: exact
  total++;
  if (predicted.spo2 === gold.spo2) matches++;

  return matches / total;
}

function medsMatch(a: Medication, b: Medication): boolean {
  const nameScore = fuzzyScore(a.name, b.name);
  if (nameScore < 0.6) return false;

  const doseMatch =
    normalizeDose(a.dose) === normalizeDose(b.dose) ||
    (!a.dose && !b.dose);

  const freqMatch =
    normalizeFrequency(a.frequency) === normalizeFrequency(b.frequency) ||
    (!a.frequency && !b.frequency);

  return doseMatch && freqMatch;
}

function computeSetF1<T>(
  predicted: T[],
  gold: T[],
  matchFn: (a: T, b: T) => boolean
): { precision: number; recall: number; f1: number } {
  if (predicted.length === 0 && gold.length === 0) {
    return { precision: 1, recall: 1, f1: 1 };
  }
  if (predicted.length === 0) {
    return { precision: 1, recall: 0, f1: 0 };
  }
  if (gold.length === 0) {
    return { precision: 0, recall: 1, f1: 0 };
  }

  const goldMatched = new Set<number>();
  let truePositives = 0;

  for (const pred of predicted) {
    for (let i = 0; i < gold.length; i++) {
      if (!goldMatched.has(i) && matchFn(pred, gold[i])) {
        goldMatched.add(i);
        truePositives++;
        break;
      }
    }
  }

  const precision = truePositives / predicted.length;
  const recall = truePositives / gold.length;
  const f1 =
    precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : 0;

  return { precision, recall, f1 };
}

export function scoreMedications(
  predicted: Medication[],
  gold: Medication[]
): { precision: number; recall: number; f1: number } {
  return computeSetF1(predicted, gold, medsMatch);
}

function diagnosesMatch(a: Diagnosis, b: Diagnosis): boolean {
  return fuzzyScore(a.description, b.description) >= 0.6;
}

export function scoreDiagnoses(
  predicted: Diagnosis[],
  gold: Diagnosis[]
): { precision: number; recall: number; f1: number } {
  return computeSetF1(predicted, gold, diagnosesMatch);
}

function planItemsMatch(a: string, b: string): boolean {
  return fuzzyScore(a, b) >= 0.5;
}

export function scorePlan(
  predicted: string[],
  gold: string[]
): { precision: number; recall: number; f1: number } {
  return computeSetF1(predicted, gold, planItemsMatch);
}

export function scoreFollowUp(
  predicted: ClinicalExtraction["follow_up"],
  gold: ClinicalExtraction["follow_up"]
): number {
  let score = 0;
  let total = 0;

  // interval_days: exact match
  total++;
  if (predicted.interval_days === gold.interval_days) score++;

  // reason: fuzzy match
  total++;
  if (predicted.reason === null && gold.reason === null) {
    score++;
  } else if (predicted.reason && gold.reason) {
    score += fuzzyScore(predicted.reason, gold.reason);
  }

  return score / total;
}

// --- Hallucination detection ---

export function checkGrounding(
  value: string,
  transcript: string
): boolean {
  const normValue = normalize(value);
  const normTranscript = normalize(transcript);

  if (normValue.length < 2) return true;

  if (normTranscript.includes(normValue)) return true;

  const valueTokens = normValue.split(" ").filter((t) => t.length > 2);
  if (valueTokens.length === 0) return true;

  const matchedTokens = valueTokens.filter((t) => normTranscript.includes(t));
  return matchedTokens.length / valueTokens.length >= 0.5;
}

export function detectHallucinations(
  predicted: ClinicalExtraction,
  transcript: string
): HallucinationReport[] {
  const reports: HallucinationReport[] = [];

  if (!checkGrounding(predicted.chief_complaint, transcript)) {
    reports.push({
      field: "chief_complaint",
      predicted_value: predicted.chief_complaint,
      grounded: false,
    });
  }

  for (const med of predicted.medications) {
    if (!checkGrounding(med.name, transcript)) {
      reports.push({
        field: "medications.name",
        predicted_value: med.name,
        grounded: false,
      });
    }
  }

  for (const dx of predicted.diagnoses) {
    if (!checkGrounding(dx.description, transcript)) {
      reports.push({
        field: "diagnoses.description",
        predicted_value: dx.description,
        grounded: false,
      });
    }
  }

  for (const item of predicted.plan) {
    if (!checkGrounding(item, transcript)) {
      reports.push({
        field: "plan",
        predicted_value: item,
        grounded: false,
      });
    }
  }

  if (predicted.follow_up.reason && !checkGrounding(predicted.follow_up.reason, transcript)) {
    reports.push({
      field: "follow_up.reason",
      predicted_value: predicted.follow_up.reason,
      grounded: false,
    });
  }

  return reports;
}

// --- Full evaluation ---

export function evaluateCase(
  predicted: ClinicalExtraction,
  gold: ClinicalExtraction,
  transcript: string
): { scores: FieldScores; hallucinations: HallucinationReport[] } {
  const meds = scoreMedications(predicted.medications, gold.medications);
  const diag = scoreDiagnoses(predicted.diagnoses, gold.diagnoses);
  const plan = scorePlan(predicted.plan, gold.plan);

  const scores: FieldScores = {
    chief_complaint: scoreChiefComplaint(
      predicted.chief_complaint,
      gold.chief_complaint
    ),
    vitals: scoreVitals(predicted.vitals, gold.vitals),
    medications_precision: meds.precision,
    medications_recall: meds.recall,
    medications_f1: meds.f1,
    diagnoses_precision: diag.precision,
    diagnoses_recall: diag.recall,
    diagnoses_f1: diag.f1,
    plan_precision: plan.precision,
    plan_recall: plan.recall,
    plan_f1: plan.f1,
    follow_up: scoreFollowUp(predicted.follow_up, gold.follow_up),
  };

  const hallucinations = detectHallucinations(predicted, transcript);

  return { scores, hallucinations };
}

export function aggregateScores(allScores: FieldScores[]): FieldScores {
  if (allScores.length === 0) {
    return {
      chief_complaint: 0,
      vitals: 0,
      medications_precision: 0,
      medications_recall: 0,
      medications_f1: 0,
      diagnoses_precision: 0,
      diagnoses_recall: 0,
      diagnoses_f1: 0,
      plan_precision: 0,
      plan_recall: 0,
      plan_f1: 0,
      follow_up: 0,
    };
  }

  const sum = allScores.reduce((acc, s) => ({
    chief_complaint: acc.chief_complaint + s.chief_complaint,
    vitals: acc.vitals + s.vitals,
    medications_precision: acc.medications_precision + s.medications_precision,
    medications_recall: acc.medications_recall + s.medications_recall,
    medications_f1: acc.medications_f1 + s.medications_f1,
    diagnoses_precision: acc.diagnoses_precision + s.diagnoses_precision,
    diagnoses_recall: acc.diagnoses_recall + s.diagnoses_recall,
    diagnoses_f1: acc.diagnoses_f1 + s.diagnoses_f1,
    plan_precision: acc.plan_precision + s.plan_precision,
    plan_recall: acc.plan_recall + s.plan_recall,
    plan_f1: acc.plan_f1 + s.plan_f1,
    follow_up: acc.follow_up + s.follow_up,
  }));

  const n = allScores.length;
  return {
    chief_complaint: sum.chief_complaint / n,
    vitals: sum.vitals / n,
    medications_precision: sum.medications_precision / n,
    medications_recall: sum.medications_recall / n,
    medications_f1: sum.medications_f1 / n,
    diagnoses_precision: sum.diagnoses_precision / n,
    diagnoses_recall: sum.diagnoses_recall / n,
    diagnoses_f1: sum.diagnoses_f1 / n,
    plan_precision: sum.plan_precision / n,
    plan_recall: sum.plan_recall / n,
    plan_f1: sum.plan_f1 / n,
    follow_up: sum.follow_up / n,
  };
}
