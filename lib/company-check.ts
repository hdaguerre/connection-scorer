// Company check: find the Tier 1 and Tier 2 companies, and write what n8n says
// they do back onto the contacts as `company_kind`, so Jev can re-decide.
// Pure functions, shared by the app and scripts/score-file.mts.
import { explainTier } from "./tiers";
import type { CompanyInfo, Contact, JevField, Rubric, ScoredRow } from "./types";

// Must match the name_key normalisation in the n8n "company check" workflow.
export function normalizeCompany(s: string): string {
  return String(s || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[.,'"()&]/g, " ")
    .replace(/\b(inc|llc|ltd|corp|corporation|co|company|gmbh|sa|s a|plc|limited|srl|sas|bv|ag)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const MAX_COMPANIES_PER_REQUEST = 300;

/** Unique companies of the contacts that land in Tier 1 or 2 under the preset knobs. */
export function pickCompaniesToCheck(
  contacts: Contact[],
  results: Record<string, ScoredRow>,
  rubric: Rubric,
): { name: string; sample_title: string }[] {
  const seen = new Set<string>();
  const out: { name: string; sample_title: string }[] = [];
  for (const c of contacts) {
    const a = results[c.id]?.answers;
    if (!a || !c.company.trim()) continue;
    const tier = explainTier(c, a, rubric, rubric.knobs).tier;
    if (tier !== "tier1" && tier !== "tier2") continue;
    const key = normalizeCompany(c.company);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ name: c.company.trim(), sample_title: c.title.slice(0, 120) });
  }
  return out;
}

export const kindLabel = (i: CompanyInfo) =>
  i.kind === "unknown" ? "" : i.what_they_do ? `${i.kind}: ${i.what_they_do}` : i.kind;

/** Sets company_kind on every contact whose company was checked. Returns the updated
 *  contacts and the ids whose company_kind changed (those need re-scoring). */
export function applyKinds(contacts: Contact[], kinds: Record<string, CompanyInfo>) {
  const byKey = new Map<string, string>();
  for (const [name, info] of Object.entries(kinds)) {
    const label = kindLabel(info);
    if (label) byKey.set(normalizeCompany(name), label);
  }
  const changed: string[] = [];
  const updated = contacts.map((c) => {
    const label = c.company ? byKey.get(normalizeCompany(c.company)) : undefined;
    if (!label || label === c.company_kind) return c;
    changed.push(c.id);
    return { ...c, company_kind: label };
  });
  return { contacts: updated, changed };
}

export function lookupKind(company: string, kinds: Record<string, CompanyInfo> | undefined): CompanyInfo | undefined {
  if (!kinds || !company) return undefined;
  const key = normalizeCompany(company);
  for (const [name, info] of Object.entries(kinds)) if (normalizeCompany(name) === key) return info;
  return undefined;
}

/** Lets a rubric built without the company check read company_kind (same criteria text).
 *  Used by the benchmark to isolate the effect of the company check. */
export function withCompanyKind(rubric: Rubric): Rubric {
  const add = (fields: JevField[]) => (fields.includes("company_kind") ? fields : [...fields, "company_kind" as JevField]);
  const q = rubric.questions;
  return {
    ...rubric,
    questions: {
      ...q,
      company_type: { ...q.company_type, fields: add(q.company_type.fields) },
      disqualified: { ...q.disqualified, fields: add(q.disqualified.fields) },
      fit: { ...q.fit, fields: add(q.fit.fields) },
    },
  };
}
