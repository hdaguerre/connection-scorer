// Score a contacts CSV with Jev outside the browser, the same way the app does
// (same parser, same /api/score and /api/companies routes, same tier logic), and
// write it in the app's Export CSV format plus location/company_kind columns.
// Needs the dev server running.
//
// Usage: npx tsx scripts/score-file.mts <contacts.csv> <rubric.json> <out.csv> [--company-check]
// With --company-check, a rubric built without company_kind gets it added to its
// fields (same criteria text), which isolates the effect of the company check.
import { readFileSync, writeFileSync } from "node:fs";
import Papa from "papaparse";
import { applyKinds, MAX_COMPANIES_PER_REQUEST, pickCompaniesToCheck, withCompanyKind } from "../lib/company-check";
import { availableFields, parseCsv, toContacts } from "../lib/csv/detect";
import { COST_PER_INPUT_TOKEN } from "../lib/costs";
import { explainTier, TIER_LABEL } from "../lib/tiers";
import type { CompanyInfo, Contact, Rubric, ScoredRow } from "../lib/types";

const args = process.argv.slice(2);
const companyCheck = args.includes("--company-check");
const [inPath, rubricPath, outPath] = args.filter((a) => !a.startsWith("--"));
if (!inPath || !rubricPath || !outPath) {
  console.error("usage: score-file.mts <contacts.csv> <rubric.json> <out.csv> [--company-check]");
  process.exit(1);
}
const APP = process.env.APP_URL ?? "http://localhost:3137";
const BATCH = 50;

const parsed = parseCsv(readFileSync(inPath, "utf8"));
let contacts = toContacts(parsed.rows, parsed.mapping);
const available = availableFields(parsed.mapping, contacts, { companyCheck });
let rubric = JSON.parse(readFileSync(rubricPath, "utf8")) as Rubric;
if (companyCheck && available.includes("company_kind")) rubric = withCompanyKind(rubric);

const results: Record<string, ScoredRow> = {};
let mock = false;
let tokens = 0;

async function score(list: Contact[]) {
  const batches: Contact[][] = [];
  for (let i = 0; i < list.length; i += BATCH) batches.push(list.slice(i, i + BATCH));
  let next = 0;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (next < batches.length) {
        const b = batches[next++];
        const res = await fetch(`${APP}/api/score`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contacts: b.map((c) => ({ id: c.id, title: c.title, company: c.company, name_suffixes: c.name_suffixes, connected_for: c.connected_for, industry: c.industry, location: c.location, company_kind: c.company_kind })),
            rubric,
            available,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(`${res.status}: ${JSON.stringify(json).slice(0, 300)}`);
        mock ||= json.mock;
        for (const r of json.results as ScoredRow[]) {
          results[r.id] = r;
          tokens += r.input_tokens;
        }
      }
    }),
  );
}

const t0 = Date.now();
await score(contacts);
const tierCounts = () =>
  contacts.reduce<Record<string, number>>((m, c) => {
    const a = results[c.id]?.answers;
    const t = a ? TIER_LABEL[explainTier(c, a, rubric, rubric.knobs).tier] : "error";
    return ((m[t] = (m[t] ?? 0) + 1), m);
  }, {});
const before = tierCounts();

let companyNote = "";
if (companyCheck) {
  const toCheck = pickCompaniesToCheck(contacts, results, rubric);
  const kinds: Record<string, CompanyInfo> = {};
  const c0 = Date.now();
  for (let i = 0; i < toCheck.length; i += MAX_COMPANIES_PER_REQUEST) {
    const res = await fetch(`${APP}/api/companies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companies: toCheck.slice(i, i + MAX_COMPANIES_PER_REQUEST) }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`companies ${res.status}: ${JSON.stringify(json).slice(0, 300)}`);
    Object.assign(kinds, json.companies);
  }
  const applied = applyKinds(contacts, kinds);
  contacts = applied.contacts;
  const ids = new Set(applied.changed);
  await score(contacts.filter((c) => ids.has(c.id)));
  const kindCounts = Object.values(kinds).reduce<Record<string, number>>((m, k) => ((m[k.kind] = (m[k.kind] ?? 0) + 1), m), {});
  companyNote =
    `\ncompany check: ${toCheck.length} companies in ${((Date.now() - c0) / 1000).toFixed(0)} s, ${applied.changed.length} contacts re-scored` +
    `\nkinds: ${JSON.stringify(kindCounts)}\ntiers before: ${JSON.stringify(before)}`;
}

const rows = contacts.map((c) => {
  const r = results[c.id];
  const a = r?.answers;
  const why = a ? explainTier(c, a, rubric, rubric.knobs) : null;
  return {
    tier: why ? TIER_LABEL[why.tier] : "",
    why: why?.reason ?? r?.error ?? "",
    name: c.name,
    title: c.title,
    company: c.company,
    company_kind: c.company_kind,
    location: c.location,
    url: c.url,
    connected_for: c.connected_for,
    role: a?.role.choice ?? "",
    role_probability: a ? (a.role.probabilities[a.role.choice] ?? 0).toFixed(2) : "",
    company_type: a?.company_type.choice ?? "",
    fit: a ? a.fit.score.toFixed(2) : "",
    never_target: a ? a.disqualified.noul.toFixed(2) : "",
    big_public_brand: a ? a.is_big_public_brand.noul.toFixed(2) : "",
  };
});
writeFileSync(outPath, Papa.unparse(rows, { escapeFormulae: true }));

console.log(
  `${contacts.length} contacts · fields ${available.join(", ")} · ${((Date.now() - t0) / 1000).toFixed(0)} s · ` +
    `Jev ${tokens.toLocaleString()} tokens ($${(tokens * COST_PER_INPUT_TOKEN).toFixed(3)}) · mock=${mock}` +
    `\ntiers: ${JSON.stringify(tierCounts())}${companyNote}`,
);
