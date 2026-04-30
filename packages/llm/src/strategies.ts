import type Anthropic from "@anthropic-ai/sdk";
import type { PromptStrategy } from "@test-evals/shared";

const BASE_SYSTEM = `You are a clinical data extraction assistant. Your job is to extract structured medical information from doctor-patient encounter transcripts.

You MUST call the record_clinical_extraction tool exactly once with the complete extraction. Do not output any text outside the tool call.

Extraction rules:
- chief_complaint: The patient's primary reason for the visit. Summarize concisely.
- vitals: Extract BP (as "systolic/diastolic"), HR, temp_f, and spo2. Use null for any vital not mentioned.
- medications: All medications discussed (new, continued, changed, or stopped). Include name, dose, frequency, and route. Use null for unknown fields. Route defaults are: pills/tablets = "PO", injections = "IM"/"IV"/"SQ", creams = "topical", inhalers = "inhaled".
- diagnoses: Working or confirmed diagnoses. Include ICD-10 codes if you can confidently assign them.
- plan: Each discrete action item as a separate string entry.
- follow_up: interval_days as integer (null if no specific timeframe), reason as string (null if no follow-up discussed).

Be precise. Only extract information explicitly stated in or clearly implied by the transcript. Do not hallucinate or infer information that is not present.`;

const FEW_SHOT_EXAMPLES: Anthropic.MessageParam[] = [
  {
    role: "user",
    content: `Extract structured data from this transcript:

[Visit type: in-person follow-up]
[Vitals taken at intake: BP 138/88, HR 76, Temp 98.6, SpO2 97%]

Doctor: Good morning, Mr. Davis. How are you doing with your blood pressure medication?
Patient: I've been taking the lisinopril like you said, but I still get headaches sometimes.
Doctor: Your BP today is 138/88, which is better than last time but still a bit high. Let's increase your lisinopril from 10 mg to 20 mg daily. Continue taking it in the morning with food.
Patient: OK, anything else?
Doctor: I'd also like you to reduce your sodium intake. Let's check back in 4 weeks to see how the higher dose is working. We may need to add a second medication if this doesn't get you to goal.`,
  },
  {
    role: "assistant",
    content: [
      {
        type: "tool_use",
        id: "example_tool_1",
        name: "record_clinical_extraction",
        input: {
          chief_complaint:
            "follow-up for blood pressure management, ongoing headaches",
          vitals: { bp: "138/88", hr: 76, temp_f: 98.6, spo2: 97 },
          medications: [
            {
              name: "lisinopril",
              dose: "20 mg",
              frequency: "daily",
              route: "PO",
            },
          ],
          diagnoses: [
            { description: "hypertension", icd10: "I10" },
          ],
          plan: [
            "increase lisinopril from 10 mg to 20 mg daily",
            "continue taking in the morning with food",
            "reduce sodium intake",
            "consider adding second antihypertensive if not at goal",
          ],
          follow_up: {
            interval_days: 28,
            reason: "reassess blood pressure on higher dose",
          },
        },
      },
    ],
  },
  {
    role: "user",
    content: [{ type: "tool_result", tool_use_id: "example_tool_1", content: "Extraction recorded successfully." }],
  },
];

const COT_ADDITION = `

Before calling the tool, think through each field step by step in a <thinking> block:
1. What is the chief complaint? Identify the main reason for the visit.
2. What vitals are mentioned? List each one. Use null for any not found.
3. What medications are discussed? For each, identify name, dose, frequency, route.
4. What diagnoses are stated or implied? Can you assign ICD-10 codes?
5. What are the plan items? List each discrete action.
6. Is follow-up discussed? What timeframe and reason?

After your thinking, call the tool with your extraction.`;

export interface StrategyOutput {
  system: Anthropic.TextBlockParam[];
  messages: Anthropic.MessageParam[];
}

export function buildPrompt(
  strategy: PromptStrategy,
  transcript: string
): StrategyOutput {
  const userMessage: Anthropic.MessageParam = {
    role: "user",
    content: `Extract structured data from this transcript:\n\n${transcript}`,
  };

  switch (strategy) {
    case "zero_shot":
      return {
        system: [
          {
            type: "text",
            text: BASE_SYSTEM,
            cache_control: { type: "ephemeral" },
          },
        ],
        messages: [userMessage],
      };

    case "few_shot":
      return {
        system: [
          {
            type: "text",
            text: BASE_SYSTEM,
            cache_control: { type: "ephemeral" },
          },
        ],
        messages: [...FEW_SHOT_EXAMPLES, userMessage],
      };

    case "cot":
      return {
        system: [
          {
            type: "text",
            text: BASE_SYSTEM + COT_ADDITION,
            cache_control: { type: "ephemeral" },
          },
        ],
        messages: [...FEW_SHOT_EXAMPLES, userMessage],
      };
  }
}

export function getPromptContent(strategy: PromptStrategy): string {
  const { system, messages } = buildPrompt(strategy, "<<PLACEHOLDER>>");
  return JSON.stringify({ system, messages });
}
