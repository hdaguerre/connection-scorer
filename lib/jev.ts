// Server-only Jev client. Plain fetch against the documented REST shape
// (see ../../lib/JEV_API.md at the repo root). Mock mode when no key is set.
import type { ChoiceAnswer, Contact, JevField, Question, Rubric, RowAnswers, ScoreAnswer } from "./types";

const ENDPOINT = "https://api.typesafe.ai/v1/systemone";

/** State = the union of fields the questions read, empty values dropped. */
export function buildState(c: Pick<Contact, JevField>, rubric: Rubric): Record<string, string> {
  const fields = new Set<JevField>();
  for (const q of Object.values(rubric.questions) as Question[]) q.fields.forEach((f) => fields.add(f));
  const state: Record<string, string> = {};
  for (const f of fields) if (c[f]) state[f] = c[f];
  return state;
}

/** Strip our `fields` key: Jev only takes type / instructions / criteria. */
export function toJevQuestions(rubric: Rubric) {
  return Object.fromEntries(
    Object.entries(rubric.questions).map(([id, q]) => {
      const { fields: _fields, ...rest } = q;
      void _fields;
      return [id, rest];
    }),
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function callJev(
  state: Record<string, string>,
  questions: ReturnType<typeof toJevQuestions>,
  apiKey: string,
  maxTries = 5,
): Promise<{ answers: RowAnswers; input_tokens: number }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "jev-latest", state, questions }),
    });
    if (res.ok) {
      const json = await res.json();
      return { answers: json.answers as RowAnswers, input_tokens: json.usage?.input_tokens ?? 0 };
    }
    if ((res.status === 429 || res.status === 529) && attempt < maxTries - 1) {
      await sleep(500 * 2 ** attempt + Math.random() * 250);
      continue;
    }
    const detail = await res.text().catch(() => "");
    console.error(`Jev ${res.status}: ${detail.slice(0, 500)}`);
    throw new Error(`Jev returned ${res.status}`);
  }
}

// ---- Mock mode: deterministic, keyword-based, so tiers show realistic spread ----

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

function mockChoice(options: string[], pick: string, strength: number): ChoiceAnswer {
  const rest = (1 - strength) / Math.max(1, options.length - 1);
  const probabilities = Object.fromEntries(options.map((o) => [o, o === pick ? strength : rest]));
  return { type: "choice", choice: pick, probabilities, confidence: strength };
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);

export function mockAnswers(state: Record<string, string>, rubric: Rubric): RowAnswers {
  const title = (state.title ?? "").toLowerCase();
  const company = (state.company ?? "").toLowerCase();
  const h = hash(title + "|" + company);
  const q = rubric.questions;

  const roleOpts = Object.keys(q.role.criteria);
  const target = roleOpts.find((o) => o !== "unknown" && words(o.replace(/_/g, " ")).some((w) => title.includes(w)));
  const execRe = /\b(ceo|coo|cfo|cto|cmo|chief|founder|owner|president|vp|vice president|director|partner|head)\b/;
  const role = !title ? "unknown" : target ?? (execRe.test(title) ? "other_executive" : "not_executive");

  const typeOpts = Object.keys(q.company_type.criteria);
  const type =
    typeOpts.find((o) => !["unclear", "other"].includes(o) && words(o.replace(/_/g, " ")).some((w) => company.includes(w))) ??
    (h > 0.6 ? typeOpts[Math.floor(h * typeOpts.length) % typeOpts.length] : "unclear");

  const disqRe = /\b(student|intern|recruit\w*|talent|seeking|looking for|sales rep|account executive|sales development|sdr|bdr)\b/;
  const bigRe = /\b(google|microsoft|amazon|meta|apple|oracle|ibm|deloitte|accenture|salesforce|walmart)\b/;

  const fitLevel = role === "unknown" ? 2 : target ? (h > 0.3 ? 3 + (h > 0.75 ? 1 : 0) : 2) : role === "other_executive" ? 2 : h > 0.8 ? 1 : 0;
  const levels = q.fit.criteria;
  const fitP = Object.fromEntries(levels.map((_, i) => [String(i), i === fitLevel ? 0.8 : 0.2 / (levels.length - 1)]));
  const fit: ScoreAnswer = {
    type: "score",
    score: Math.min(levels.length - 1, fitLevel + (h - 0.5) * 0.4),
    legend: Object.fromEntries(levels.map((l, i) => [String(i), l])),
    probabilities: fitP,
    confidence: 0.8,
  };

  return {
    role: mockChoice(roleOpts, role, target ? 0.55 + h * 0.44 : 0.6 + h * 0.3),
    company_type: mockChoice(typeOpts, type, 0.5 + h * 0.4),
    disqualified: { type: "noul", noul: disqRe.test(title) ? 0.85 + h * 0.1 : h * 0.15 },
    is_big_public_brand: { type: "noul", noul: bigRe.test(company) ? 0.9 : h * 0.3 },
    fit,
  };
}
