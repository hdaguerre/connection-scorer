import { MAX_COMPANIES_PER_REQUEST } from "@/lib/company-check";
import { N8nUnavailable, postWebhook, sameOrigin } from "@/lib/n8n";
import type { CompanyInfo } from "@/lib/types";

export const maxDuration = 300; // LinkedIn lookups for unknown companies can take a minute or two

interface CompaniesResponse {
  companies: Record<string, CompanyInfo>;
  stats?: { requested: number; answered: number; from_cache: number };
}

// Company names (+ one sample title each) → what each company does. n8n workflow
// "company check": cache → Claude from knowledge → LinkedIn lookup for unknowns.
// Only company names and titles leave the browser, never names or emails.
export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "forbidden" }, { status: 403 });
  const { companies } = (await req.json()) as { companies: { name: string; sample_title?: string }[] };
  if (!Array.isArray(companies) || companies.length === 0 || companies.length > MAX_COMPANIES_PER_REQUEST) {
    return Response.json({ error: `send 1–${MAX_COMPANIES_PER_REQUEST} companies per request` }, { status: 400 });
  }
  const clean = companies
    .filter((c) => typeof c?.name === "string" && c.name.trim())
    .map((c) => ({ name: c.name.trim().slice(0, 120), sample_title: String(c.sample_title ?? "").slice(0, 120) }));
  try {
    const r = await postWebhook<CompaniesResponse>("companies", { companies: clean }, 290_000);
    if (!r || typeof r.companies !== "object") return Response.json({ error: "n8n returned an unexpected shape" }, { status: 502 });
    return Response.json(r);
  } catch (e) {
    if (e instanceof N8nUnavailable) return Response.json({ error: `Company check unavailable: ${e.message}` }, { status: 503 });
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
