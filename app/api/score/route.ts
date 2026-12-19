import { buildState, callJev, mockAnswers, toJevQuestions } from "@/lib/jev";
import { sameOrigin } from "@/lib/n8n";
import { validateRubric } from "@/lib/rubric/validate";
import type { Contact, JevField, Rubric, ScoredRow } from "@/lib/types";

export const maxDuration = 60;

const MAX_ROWS = 50;
const PARALLEL = 8;

interface Body {
  contacts: (Pick<Contact, JevField> & { id: string })[];
  rubric: Rubric;
  available: JevField[];
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "forbidden" }, { status: 403 });
  let body: Body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON" }, { status: 400 });
  }
  const { contacts, rubric, available } = body;
  if (!Array.isArray(contacts) || contacts.length === 0 || contacts.length > MAX_ROWS) {
    return Response.json({ error: `send 1–${MAX_ROWS} contacts per batch` }, { status: 400 });
  }
  const errors = validateRubric(rubric, available ?? []);
  if (errors.length) return Response.json({ error: "invalid rubric", details: errors }, { status: 422 });

  const apiKey = process.env.TYPESAFE_API_KEY;
  const mock = !apiKey;
  const questions = toJevQuestions(rubric);

  const results: ScoredRow[] = new Array(contacts.length);
  let next = 0;
  async function worker() {
    while (next < contacts.length) {
      const i = next++;
      const c = contacts[i];
      const state = buildState(c, rubric);
      const t0 = Date.now();
      try {
        if (mock) {
          results[i] = {
            id: c.id,
            answers: mockAnswers(state, rubric),
            latency_ms: 0,
            input_tokens: 40 + JSON.stringify(state).length / 4,
          };
        } else {
          const r = await callJev(state, questions, apiKey);
          results[i] = { id: c.id, answers: r.answers, input_tokens: r.input_tokens, latency_ms: Date.now() - t0 };
        }
      } catch (e) {
        results[i] = { id: c.id, latency_ms: Date.now() - t0, input_tokens: 0, error: (e as Error).message };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, contacts.length) }, worker));

  return Response.json({ mock, results });
}
