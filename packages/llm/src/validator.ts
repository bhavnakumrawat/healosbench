import Ajv2020 from "ajv/dist/2020";
import type { ClinicalExtraction } from "@test-evals/shared";
import schemaJson from "../../../data/schema.json";

const ajv = new Ajv2020({ allErrors: true, strict: false });

const schemaCopy = { ...schemaJson } as Record<string, unknown>;
delete schemaCopy.$schema;

const validate = ajv.compile(schemaCopy);

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateExtraction(data: unknown): ValidationResult {
  const valid = validate(data);
  if (valid) {
    return { valid: true, errors: [] };
  }
  const errors = (validate.errors ?? []).map(
    (e) => `${e.instancePath || "/"}: ${e.message ?? "unknown error"}`
  );
  return { valid: false, errors };
}

export function isValidExtraction(data: unknown): data is ClinicalExtraction {
  return validateExtraction(data).valid;
}
