import { readdir, readFile } from "fs/promises";
import { join, resolve } from "path";
import type { ClinicalExtraction } from "@test-evals/shared";

const DATA_DIR = resolve(import.meta.dir, "../../../../data");

export interface DatasetCase {
  caseId: string;
  transcript: string;
  gold: ClinicalExtraction;
}

export async function loadDataset(
  filter?: string[]
): Promise<DatasetCase[]> {
  const transcriptDir = join(DATA_DIR, "transcripts");
  const goldDir = join(DATA_DIR, "gold");

  let files = await readdir(transcriptDir);
  files = files.filter((f) => f.endsWith(".txt")).sort();

  if (filter && filter.length > 0) {
    files = files.filter((f) => {
      const id = f.replace(".txt", "");
      return filter.includes(id);
    });
  }

  const cases: DatasetCase[] = [];
  for (const file of files) {
    const caseId = file.replace(".txt", "");
    const transcript = await readFile(join(transcriptDir, file), "utf-8");
    const goldRaw = await readFile(
      join(goldDir, `${caseId}.json`),
      "utf-8"
    );
    const gold: ClinicalExtraction = JSON.parse(goldRaw);
    cases.push({ caseId, transcript, gold });
  }

  return cases;
}

export async function loadTranscript(caseId: string): Promise<string> {
  return readFile(join(DATA_DIR, "transcripts", `${caseId}.txt`), "utf-8");
}

export async function loadGold(caseId: string): Promise<ClinicalExtraction> {
  const raw = await readFile(join(DATA_DIR, "gold", `${caseId}.json`), "utf-8");
  return JSON.parse(raw);
}
