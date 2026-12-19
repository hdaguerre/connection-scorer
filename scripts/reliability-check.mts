// Blind reliability check: a stratified sample of Jev-scored contacts is re-answered by
// Claude Sonnet 5.5 (via the n8n "reliability check" workflow) on the same rubric, then
// both sets of answers go through the same tier logic and are compared.
//
// Usage: npx tsx scripts/reliability-check.mts <scored-export.csv> <rubric.json> [perTier=50] [outDir=.]
// The export is the app's "Export CSV" with All selected (or scripts/score-file.mts output).
// Only title / company / location / connected_for are sent to n8n, never names or emails.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Papa from "papaparse";
import { explainTier, TIER_LABEL, TIER_ORDER } from "../lib/tiers";
import type { Contact, RowAnswers, Rubric, Tier } from "../lib/types";

const [csvPath, rubricPath, perTierArg = "50", outDir = "."] = process.argv.slice(2);
if (!csvPath || !rubricPath) {
  console.error("usage: reliability-check.mts <scored-export.csv> <rubric.json> [perTier] [outDir]");
  process.exit(1);
}
const PER_TIER = Number(perTierArg);
const WEBHOOK = (process.env.N8N_BASE_URL ?? "http://localhost:5678") + "/webhook/connection-scorer/eval";
const CHUNK = 25;

const rubric = JSON.parse(readFileSync(rubricPath, "utf8")) as Rubric;
const rows = Papa.parse<Record<string, string>>(readFileSync(csvPath, "utf8"), { header: true, skipEmptyLines: true }).data;
const LABEL_TO_TIER = Object.fromEntries(TIER_ORDER.map((t) => [TIER_LABEL[t], t])) as Record<string, Tier>;

// Deterministic shuffle so reruns pick the same sample.
function seeded(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
}
const rand = seeded(42);
const shuffle = <T,>(a: T[]) => a.map((x) => [rand(), x] as const).sort((p, q) => p[0] - q[0]).map(([, x]) => x);

const byTier: Record<string, Record<string, string>[]> = {};
for (const r of rows) (byTier[r.tier] ??= []).push(r);
const sample: Record<string, string>[] = TIER_ORDER.flatMap((t) => shuffle(byTier[TIER_LABEL[t]] ?? []).slice(0, PER_TIER)).map(
  (r, i) => ({ ...r, id: String(i) }),
);

// ---- Rubric → plain-text instructions for Sonnet ----
const q = rubric.questions;
const opts = (c: Record<string, string | null>) => Object.entries(c).map(([k, v]) => `  - ${k}: ${v ?? ""}`).join("\n");
const rubricText = `You classify ONE contact from a LinkedIn connections list, using only the title, company, location and connection age given.
Answer every field. Use only the option keys listed.

role: ${q.role.instructions}
${opts(q.role.criteria)}

company_type: ${q.company_type.instructions}
${opts(q.company_type.criteria)}

disqualified (true/false): ${q.disqualified.instructions}
  true = ${q.disqualified.criteria?.true}
  false = ${q.disqualified.criteria?.false}

big_public_brand (true/false): ${q.is_big_public_brand.instructions}

fit (integer 0-${q.fit.criteria.length - 1}): ${q.fit.instructions}
${q.fit.criteria.map((l, i) => `  ${i}: ${l}`).join("\n")}`;

// ---- Call n8n in chunks ----
interface ClaudeAnswer { id: string; role: string; company_type: string; disqualified: boolean; big_public_brand: boolean; fit: number }
async function ask(chunk: typeof sample): Promise<ClaudeAnswer[]> {
  const res = await fetch(WEBHOOK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      rubric_text: rubricText,
      rows: chunk.map((r) => ({ id: r.id, title: r.title, company: r.company, location: r.location ?? "", connected_for: r.connected_for })),
    }),
  });
  if (!res.ok) throw new Error(`n8n ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()).results;
}

const t0 = Date.now();
const claude: Record<string, ClaudeAnswer> = {};
const chunks: (typeof sample)[] = [];
for (let i = 0; i < sample.length; i += CHUNK) chunks.push(sample.slice(i, i + CHUNK));
let next = 0;
await Promise.all(
  Array.from({ length: 2 }, async () => {
    while (next < chunks.length) {
      const c = chunks[next++];
      for (const a of await ask(c)) claude[a.id] = a;
      process.stderr.write(`  ${Object.keys(claude).length}/${sample.length} answered\n`);
    }
  }),
);
const seconds = (Date.now() - t0) / 1000;

// ---- Compare ----
const roleOpts = Object.keys(q.role.criteria);
const typeOpts = Object.keys(q.company_type.criteria);
const toContact = (r: Record<string, string>): Contact => ({
  id: r.id, name: "", title: r.title ?? "", company: r.company ?? "", url: "", email: "",
  industry: "", location: r.location ?? "", name_suffixes: "", connected_for: r.connected_for ?? "",
  company_kind: r.company_kind ?? "",
});
const jevAnswers = (r: Record<string, string>): RowAnswers => {
  const p = Number(r.role_probability);
  return {
    role: { type: "choice", choice: r.role, probabilities: { [r.role]: p }, confidence: p },
    company_type: { type: "choice", choice: r.company_type, probabilities: { [r.company_type]: 1 }, confidence: 1 },
    disqualified: { type: "noul", noul: Number(r.never_target) },
    is_big_public_brand: { type: "noul", noul: Number(r.big_public_brand) },
    fit: { type: "score", score: Number(r.fit), legend: {}, probabilities: {}, confidence: 1 },
  };
};
const claudeAnswers = (a: ClaudeAnswer): RowAnswers => ({
  role: { type: "choice", choice: a.role, probabilities: { [a.role]: 1 }, confidence: 1 },
  company_type: { type: "choice", choice: a.company_type, probabilities: { [a.company_type]: 1 }, confidence: 1 },
  disqualified: { type: "noul", noul: a.disqualified ? 1 : 0 },
  is_big_public_brand: { type: "noul", noul: a.big_public_brand ? 1 : 0 },
  fit: { type: "score", score: a.fit, legend: {}, probabilities: {}, confidence: 1 },
});

const k = rubric.knobs;
const stats = { n: 0, role: 0, roleTarget: 0, type: 0, typeFocus: 0, disq: 0, big: 0, fit1: 0, tier: 0, tierNear: 0, invalid: 0, exportTierMismatch: 0 };
const confusion: Record<Tier, Record<Tier, number>> = Object.fromEntries(TIER_ORDER.map((t) => [t, Object.fromEntries(TIER_ORDER.map((u) => [u, 0]))])) as never;
const perTier: Record<Tier, { n: number; same: number }> = Object.fromEntries(TIER_ORDER.map((t) => [t, { n: 0, same: 0 }])) as never;
const disagreements: string[] = [];

for (const r of sample) {
  const a = claude[r.id];
  if (!a) continue;
  if (!roleOpts.includes(a.role) || !typeOpts.includes(a.company_type)) stats.invalid++;
  const c = toContact(r);
  const jev = jevAnswers(r);
  const jevTier = explainTier(c, jev, rubric, k).tier;
  if (LABEL_TO_TIER[r.tier] !== jevTier) stats.exportTierMismatch++;
  const cl = explainTier(c, claudeAnswers(a), rubric, k);
  stats.n++;
  if (a.role === r.role) stats.role++;
  if (rubric.target_roles.includes(a.role) === rubric.target_roles.includes(r.role)) stats.roleTarget++;
  if (a.company_type === r.company_type) stats.type++;
  if (k.industry_focus.includes(a.company_type) === k.industry_focus.includes(r.company_type)) stats.typeFocus++;
  if (a.disqualified === Number(r.never_target) >= 0.5) stats.disq++;
  if (a.big_public_brand === Number(r.big_public_brand) >= 0.5) stats.big++;
  if (Math.abs(a.fit - Number(r.fit)) <= 1) stats.fit1++;
  confusion[jevTier][cl.tier]++;
  perTier[jevTier].n++;
  if (jevTier === cl.tier) { stats.tier++; perTier[jevTier].same++; }
  if (Math.abs(TIER_ORDER.indexOf(jevTier) - TIER_ORDER.indexOf(cl.tier)) <= 1) stats.tierNear++;
  else disagreements.push(`| ${TIER_LABEL[jevTier]} | ${TIER_LABEL[cl.tier]} | ${r.title || "—"} | ${r.company || "—"} | ${r.role} / ${a.role} | ${r.never_target} / ${a.disqualified} | ${r.fit} / ${a.fit} |`);
}

const pct = (x: number) => `${Math.round((100 * x) / Math.max(1, stats.n))}%`;
const report = `# Reliability check: Jev vs Claude Sonnet 5.5 (blind)

Sample: ${stats.n} contacts, ${PER_TIER} per Jev tier, fixed seed. Sonnet saw the same rubric and the same fields (title, company, location, connection age), not Jev's answers.
Sonnet run: ${seconds.toFixed(0)} s for ${stats.n} contacts via n8n (effort low).${stats.exportTierMismatch ? `\nNote: ${stats.exportTierMismatch} exported tiers differ from the preset knobs (tuning was changed in the app); comparison uses the preset knobs for both.` : ""}${stats.invalid ? `\nSonnet returned ${stats.invalid} answers outside the allowed options.` : ""}

## Agreement

| Question | Agreement |
|---|---|
| **Tier (exact)** | **${pct(stats.tier)}** |
| Tier (within one step) | ${pct(stats.tierNear)} |
| Role: target vs not | ${pct(stats.roleTarget)} |
| Role: exact option | ${pct(stats.role)} |
| Company type: in focus vs not | ${pct(stats.typeFocus)} |
| Company type: exact option | ${pct(stats.type)} |
| Never-target (yes/no) | ${pct(stats.disq)} |
| Big public brand (yes/no) | ${pct(stats.big)} |
| Fit (within ±1 level) | ${pct(stats.fit1)} |

## Tier agreement by Jev tier

| Jev tier | Sample | Sonnet agrees |
|---|---|---|
${TIER_ORDER.map((t) => `| ${TIER_LABEL[t]} | ${perTier[t].n} | ${perTier[t].n ? Math.round((100 * perTier[t].same) / perTier[t].n) : 0}% |`).join("\n")}

## Confusion (rows = Jev, columns = Sonnet)

| | ${TIER_ORDER.map((t) => TIER_LABEL[t]).join(" | ")} |
|---|${TIER_ORDER.map(() => "---").join("|")}|
${TIER_ORDER.map((t) => `| ${TIER_LABEL[t]} | ${TIER_ORDER.map((u) => confusion[t][u]).join(" | ")} |`).join("\n")}

## Big disagreements (two or more tiers apart)

| Jev | Sonnet | Title | Company | Role (Jev / Sonnet) | Never-target (Jev / Sonnet) | Fit (Jev / Sonnet) |
|---|---|---|---|---|---|---|
${disagreements.join("\n") || "| — | — | none | | | | |"}
`;
const out = join(outDir, "reliability-report.md");
writeFileSync(out, report);
console.log(report);
console.error(`\nreport written to ${out}`);
