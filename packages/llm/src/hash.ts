import { createHash } from "crypto";
import type { PromptStrategy } from "@test-evals/shared";
import { getPromptContent } from "./strategies";

export function computePromptHash(strategy: PromptStrategy): string {
  const content = getPromptContent(strategy);
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}
