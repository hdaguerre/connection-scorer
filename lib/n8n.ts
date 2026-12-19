// Server-only n8n webhook client. Webhooks follow the same pattern as Hernan's
// other n8n workflows (e.g. Visual Assets): no auth, n8n on localhost.
// Before deploying, set N8N_WEBHOOK_SECRET and turn on Header Auth in n8n.

const BASE = process.env.N8N_BASE_URL ?? "http://localhost:5678";

export const WEBHOOKS = {
  sender: "/webhook/connection-scorer/sender",
  rubric: "/webhook/connection-scorer/rubric",
  companies: "/webhook/connection-scorer/companies",
} as const;

export class N8nUnavailable extends Error {}

export async function postWebhook<T>(hook: keyof typeof WEBHOOKS, body: unknown, timeoutMs = 120_000): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (process.env.N8N_WEBHOOK_SECRET) headers["x-webhook-secret"] = process.env.N8N_WEBHOOK_SECRET;
  let res: Response;
  try {
    res = await fetch(BASE + WEBHOOKS[hook], {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    console.error(`n8n not reachable at ${BASE}:`, (e as Error).message);
    throw new N8nUnavailable("n8n not reachable");
  }
  // 404 = workflow not published / path unknown.
  if (res.status === 404) throw new N8nUnavailable(`n8n workflow for "${hook}" isn't published`);
  if (!res.ok) {
    console.error(`n8n "${hook}" ${res.status}: ${(await res.text().catch(() => "")).slice(0, 500)}`);
    throw new Error(`n8n "${hook}" workflow returned ${res.status}`);
  }
  // n8n answers 200 with an empty body when a node fails before "Respond to Webhook"
  // (e.g. an unpublished sub-workflow). Say so instead of surfacing a JSON parse error.
  const text = await res.text();
  if (!text.trim()) {
    throw new Error(`n8n "${hook}" workflow returned an empty response. A node probably failed; check its last execution in n8n`);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    console.error(`n8n "${hook}" non-JSON: ${text.slice(0, 500)}`);
    throw new Error(`n8n "${hook}" workflow returned non-JSON`);
  }
}

/** Reject cross-site calls so other sites can't spend the Jev/Apify budget. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  return !origin || origin === new URL(req.url).origin;
}
