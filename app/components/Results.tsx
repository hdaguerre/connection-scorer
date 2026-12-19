"use client";

import Papa from "papaparse";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { applyKinds, lookupKind, MAX_COMPANIES_PER_REQUEST, pickCompaniesToCheck } from "@/lib/company-check";
import { COST_PER_INPUT_TOKEN } from "@/lib/costs";
import { saveRun, type SavedRun } from "@/lib/store";
import { explainTier, rankKey, TIER_LABEL, TIER_ORDER, type TierExplanation } from "@/lib/tiers";
import type { CompanyInfo, Contact, JevField, Knobs, RowAnswers, ScoredRow, Tier } from "@/lib/types";
import { JEV_FIELDS } from "@/lib/types";

const BATCH = 50;
const CONCURRENT_BATCHES = 3;
const PAGE = 200;

const TIER_BADGE: Record<Tier, { text: string; cls: string }> = {
  tier1: { text: "1", cls: "bg-emerald-500/10 text-emerald-600 border border-emerald-500/20" },
  tier2: { text: "2", cls: "bg-amber-500/10 text-amber-600 border border-amber-500/20" },
  tier3: { text: "3", cls: "bg-slate-100 text-slate-400 border border-slate-200" },
  rejected: { text: "✕", cls: "bg-red-500/10 text-red-600 border border-red-500/20" },
};
const TIER_CARD: Record<Tier, { border: string; num: string; hint: string }> = {
  tier1: { border: "border-emerald-500", num: "text-emerald-600", hint: "Message first" },
  tier2: { border: "border-amber-500", num: "text-amber-600", hint: "Worth a look" },
  tier3: { border: "border-slate-400", num: "text-slate-500", hint: "Low priority" },
  rejected: { border: "border-red-500", num: "text-red-600", hint: "Never-targets" },
};

const pretty = (s: string) => s.replaceAll("_", " ");
const pct = (n: number) => `${Math.round(n * 100)}%`;

function onlyJevFields(c: Contact) {
  const out: Record<string, string> = { id: c.id };
  for (const f of JEV_FIELDS) out[f] = c[f as JevField];
  return out;
}

function Bar({ value, max = 1, tone = "bg-blue-500" }: { value: number; max?: number; tone?: string }) {
  return (
    <span className="inline-block h-1.5 w-16 overflow-hidden rounded-full bg-slate-100 align-middle">
      <span className={`block h-full rounded-full ${tone}`} style={{ width: `${Math.max(0, Math.min(1, value / max)) * 100}%` }} />
    </span>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="font-display text-xl font-bold tabular-nums text-slate-800">{value}</p>
      <p className="mt-0.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">{label}</p>
    </div>
  );
}

function AnswerLine({ label, answer, value, max = 1, tone }: { label: string; answer: string; value: number; max?: number; tone?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-xs text-slate-500">{label}</span>
      <span className="flex items-center gap-2 text-xs font-medium text-slate-700">
        {answer} <Bar value={value} max={max} tone={tone} />
      </span>
    </div>
  );
}

const SOURCE_LABEL: Record<string, string> = {
  knowledge: "Claude's knowledge",
  linkedin: "LinkedIn company page",
  unknown: "not identified",
};

function WhyPanel({ c, r, why, fitLevels, company }: { c: Contact; r: ScoredRow; why: TierExplanation; fitLevels: string[]; company?: CompanyInfo }) {
  const a = r.answers as RowAnswers;
  const roleP = a.role.probabilities[a.role.choice] ?? a.role.confidence;
  const typeP = a.company_type.probabilities[a.company_type.choice] ?? a.company_type.confidence;
  const level = fitLevels[Math.round(a.fit.score)] ?? "";
  const source = company ? company.source.replace(/^cache:/, "") : "";
  return (
    <div className="grid grid-cols-1 gap-4 py-3 lg:grid-cols-3">
      <div className="rounded-xl border border-slate-100 bg-white p-4 lg:col-span-2">
        <h4 className="label-caps mb-2">Why {TIER_LABEL[why.tier]}</h4>
        <p className="text-sm leading-relaxed text-slate-700">{why.reason}</p>
        {company && (
          <>
            <h4 className="label-caps mb-1 mt-4">Company check</h4>
            <p className="text-sm leading-relaxed text-slate-600">
              <span className="chip chip-on mr-1.5">{pretty(company.kind)}</span>
              {company.what_they_do}
              <span className="ml-1.5 text-xs text-slate-400">· {SOURCE_LABEL[source] ?? source}</span>
            </p>
          </>
        )}
        {level && (
          <>
            <h4 className="label-caps mb-1 mt-4">Fit · {a.fit.score.toFixed(1)} of {fitLevels.length - 1}</h4>
            <p className="text-sm leading-relaxed text-slate-600">{level}</p>
          </>
        )}
        {c.url && (
          <a href={c.url} target="_blank" rel="noreferrer" className="mt-4 inline-block text-xs font-semibold text-blue-500 hover:text-blue-600">
            Open LinkedIn profile →
          </a>
        )}
      </div>
      <div className="rounded-xl border border-slate-100 bg-white p-4">
        <h4 className="label-caps mb-2">Jev&apos;s answers</h4>
        <div className="divide-y divide-slate-50">
          <AnswerLine label="Role" answer={pretty(a.role.choice)} value={roleP} />
          <AnswerLine label="Company type" answer={pretty(a.company_type.choice)} value={typeP} />
          <AnswerLine label="Never-target" answer={pct(a.disqualified.noul)} value={a.disqualified.noul} tone="bg-red-400" />
          <AnswerLine label="Big public brand" answer={pct(a.is_big_public_brand.noul)} value={a.is_big_public_brand.noul} tone="bg-slate-400" />
          <AnswerLine label="Fit" answer={a.fit.score.toFixed(1)} value={a.fit.score} max={fitLevels.length - 1} tone="bg-emerald-500" />
        </div>
        <p className="mt-3 text-[11px] text-slate-400">
          {r.latency_ms ? `${r.latency_ms} ms · ` : ""}
          {Math.round(r.input_tokens).toLocaleString()} tokens
        </p>
      </div>
    </div>
  );
}

export default function Results({
  run,
  setRun,
  onNewRun,
  onRescore,
}: {
  run: SavedRun;
  setRun: (r: SavedRun) => void;
  onNewRun: () => void;
  onRescore: () => void;
}) {
  const [running, setRunning] = useState(false);
  const stopRef = useRef(false);
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  }, [run]);
  const [elapsed, setElapsed] = useState(0);
  const [knobs, setKnobs] = useState<Knobs>(run.rubric.knobs);
  const [tierFilter, setTierFilter] = useState<Tier | "all">("all");
  const [roleFilter, setRoleFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [emailOnly, setEmailOnly] = useState(false);
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<string | null>(null);
  const [tuningOpen, setTuningOpen] = useState(false);
  const [runError, setRunError] = useState("");

  const [phase, setPhase] = useState<"" | "scoring" | "companies" | "rescoring">("");

  const total = run.contacts.length;
  const scored = Object.values(run.results).filter((r) => r.answers);
  const failed = Object.values(run.results).filter((r) => r.error && !r.answers);
  const tokens = scored.reduce((s, r) => s + r.input_tokens, 0) + (run.extraInputTokens ?? 0);
  const needsCompanyPass = run.companyCheck && !run.companyCheckDone;
  const done = scored.length === total && !needsCompanyPass;
  // Pre-run estimate: ~1,050 tokens/row with the fallback rubric, ~1,800 with n8n's longer criteria (measured 2026-09-29).
  const perRow = run.rubricSource === "n8n" ? 1800 : 1050;
  const estimate = ((total - scored.length) * perRow * COST_PER_INPUT_TOKEN).toFixed(2);

  function commit(updated: SavedRun) {
    runRef.current = updated;
    setRun(updated);
    saveRun(updated);
  }

  /** Scores `list` through /api/score, 3 batches in flight. Returns false if stopped or failed. */
  async function scoreContacts(list: Contact[]): Promise<boolean> {
    const batches: Contact[][] = [];
    for (let i = 0; i < list.length; i += BATCH) batches.push(list.slice(i, i + BATCH));
    let next = 0;
    async function worker() {
      while (next < batches.length && !stopRef.current) {
        const batch = batches[next++];
        const res = await fetch("/api/score", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contacts: batch.map(onlyJevFields), rubric: runRef.current.rubric, available: runRef.current.available }),
        });
        const json = await res.json();
        if (!res.ok) {
          stopRef.current = true;
          setRunError(`${json.error}${json.details ? ": " + json.details.join("; ") : ""}`);
          return;
        }
        const cur = runRef.current;
        const merged = { ...cur.results };
        let replaced = 0; // tokens of answers being overwritten (re-scores), kept in the cost
        for (const r of json.results as ScoredRow[]) {
          if (merged[r.id]?.answers) replaced += merged[r.id].input_tokens;
          merged[r.id] = r;
        }
        commit({ ...cur, results: merged, mock: json.mock, extraInputTokens: (cur.extraInputTokens ?? 0) + replaced });
      }
    }
    await Promise.all(Array.from({ length: CONCURRENT_BATCHES }, worker));
    return !stopRef.current;
  }

  /** Company check: Tier 1+2 companies → n8n → company_kind on contacts → re-score those. */
  async function companyPass(): Promise<boolean> {
    setPhase("companies");
    const cur = runRef.current;
    const toCheck = pickCompaniesToCheck(cur.contacts, cur.results, cur.rubric);
    const kinds = { ...cur.companyKinds };
    for (let i = 0; i < toCheck.length && !stopRef.current; i += MAX_COMPANIES_PER_REQUEST) {
      const res = await fetch("/api/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companies: toCheck.slice(i, i + MAX_COMPANIES_PER_REQUEST) }),
      });
      const json = await res.json();
      if (!res.ok) {
        setRunError(`Company check failed: ${json.error}. The first-pass scores are kept; you can retry.`);
        return false;
      }
      Object.assign(kinds, json.companies);
    }
    if (stopRef.current) return false;
    const { contacts, changed } = applyKinds(runRef.current.contacts, kinds);
    commit({ ...runRef.current, contacts, companyKinds: kinds });
    if (changed.length) {
      setPhase("rescoring");
      const ids = new Set(changed);
      if (!(await scoreContacts(contacts.filter((c) => ids.has(c.id))))) return false;
    }
    commit({ ...runRef.current, companyCheckDone: true });
    return true;
  }

  async function start() {
    stopRef.current = false;
    setRunning(true);
    setRunError("");
    const t0 = Date.now() - elapsed * 1000;
    const timer = setInterval(() => setElapsed((Date.now() - t0) / 1000), 500);
    try {
      setPhase("scoring");
      const pending = runRef.current.contacts.filter((c) => !runRef.current.results[c.id]?.answers);
      const ok = await scoreContacts(pending);
      const allScored = runRef.current.contacts.every((c) => runRef.current.results[c.id]?.answers);
      if (ok && allScored && runRef.current.companyCheck && !runRef.current.companyCheckDone) await companyPass();
    } catch (e) {
      setRunError((e as Error).message);
    } finally {
      clearInterval(timer);
      setPhase("");
      setRunning(false);
    }
  }

  const kindCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const info of Object.values(run.companyKinds ?? {})) out[info.kind] = (out[info.kind] ?? 0) + 1;
    return out;
  }, [run.companyKinds]);

  const rows = useMemo(() => {
    const out = run.contacts.map((c) => {
      const r = run.results[c.id];
      const why = r?.answers ? explainTier(c, r.answers, run.rubric, knobs) : null;
      return { c, r, why };
    });
    return out.sort((a, b) => {
      if (!a.why || !b.why) return a.why ? -1 : b.why ? 1 : 0;
      const [ta, fa] = rankKey(a.why.tier, a.r?.answers);
      const [tb, fb] = rankKey(b.why.tier, b.r?.answers);
      return ta - tb || fa - fb;
    });
  }, [run, knobs]);

  const counts = useMemo(() => {
    const c: Record<Tier, number> = { tier1: 0, tier2: 0, tier3: 0, rejected: 0 };
    rows.forEach((r) => r.why && c[r.why.tier]++);
    return c;
  }, [rows]);

  const filtered = rows.filter(({ c, r, why }) => {
    if (tierFilter !== "all" && why?.tier !== tierFilter) return false;
    if (roleFilter && r?.answers?.role.choice !== roleFilter) return false;
    if (typeFilter && r?.answers?.company_type.choice !== typeFilter) return false;
    if (emailOnly && !c.email) return false;
    if (q && !`${c.name} ${c.title} ${c.company}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  function exportCsv() {
    const data = filtered.map(({ c, r, why }) => ({
      tier: why ? TIER_LABEL[why.tier] : "",
      why: why?.reason ?? "",
      name: c.name,
      title: c.title,
      company: c.company,
      company_kind: c.company_kind,
      url: c.url,
      email: c.email,
      location: c.location,
      connected_for: c.connected_for,
      role: r?.answers?.role.choice ?? "",
      role_probability: r?.answers ? (r.answers.role.probabilities[r.answers.role.choice] ?? 0).toFixed(2) : "",
      company_type: r?.answers?.company_type.choice ?? "",
      fit: r?.answers ? r.answers.fit.score.toFixed(2) : "",
      never_target: r?.answers ? r.answers.disqualified.noul.toFixed(2) : "",
      big_public_brand: r?.answers ? r.answers.is_big_public_brand.noul.toFixed(2) : "",
    }));
    const blob = new Blob([Papa.unparse(data, { escapeFormulae: true })], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${run.fileName.replace(/\.csv$/i, "")}-scored${tierFilter !== "all" ? "-" + tierFilter : ""}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const roleOpts = Object.keys(run.rubric.questions.role.criteria);
  const typeOpts = Object.keys(run.rubric.questions.company_type.criteria);
  const fitLevels = run.rubric.questions.fit.criteria;
  const setK = <K extends keyof Knobs>(k: K, v: Knobs[K]) => setKnobs((old) => ({ ...old, [k]: v }));
  const knobsChanged = JSON.stringify(knobs) !== JSON.stringify(run.rubric.knobs);
  const progress = total ? scored.length / total : 0;
  const clock = `${Math.floor(elapsed / 60)}:${String(Math.floor(elapsed % 60)).padStart(2, "0")}`;

  return (
    <section className="wizard-step space-y-4">
      {/* Run card */}
      <div className="glass-card rounded-2xl p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-800">
              {done
                ? `${counts.tier1.toLocaleString()} people worth messaging`
                : phase === "companies"
                  ? "Checking what the Tier 1 and 2 companies do…"
                  : phase === "rescoring"
                    ? "Re-scoring contacts with the company facts…"
                    : scored.length
                      ? "Scoring contacts"
                      : `${total.toLocaleString()} contacts ready to score`}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {run.fileName} · rules {run.rubricSource === "n8n" ? "written by Claude from the positioning" : "from the built-in fallback"}
              {run.companyCheck ? " · company check on" : ""}
              {run.mock && <span className="ml-2 rounded-md bg-amber-50 px-2 py-0.5 text-xs text-amber-700">Mock scores · add TYPESAFE_API_KEY</span>}
            </p>
          </div>
          {running ? (
            <button className="btn-secondary" onClick={() => (stopRef.current = true)}>Pause</button>
          ) : !done ? (
            <button className="btn-primary" onClick={start}>
              {scored.length < total ? `${scored.length ? "Resume" : "Run scoring"} · ~$${estimate}` : "Run company check"}
            </button>
          ) : null}
        </div>

        {(running || scored.length > 0) && (
          <div className="mt-5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full transition-all duration-500 ${running ? "progress-bar-active" : "bg-emerald-500"}`}
                style={{ width: `${progress * 100}%` }}
              />
            </div>
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Stat label="Rows scored" value={`${scored.length.toLocaleString()} / ${total.toLocaleString()}`} />
              <Stat label="Answers / sec" value={elapsed > 1 ? ((scored.length * 5) / elapsed).toFixed(0) : "–"} />
              <Stat label="Elapsed" value={clock} />
              <Stat label="Cost" value={`$${(tokens * COST_PER_INPUT_TOKEN).toFixed(2)}`} />
            </div>
          </div>
        )}
        {run.companyCheckDone && Object.keys(run.companyKinds).length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
            <span className="font-medium text-slate-600">Company check · {Object.keys(run.companyKinds).length} companies:</span>
            {Object.entries(kindCounts)
              .sort((x, y) => y[1] - x[1])
              .map(([k, n]) => (
                <span key={k} className="chip chip-off">
                  {pretty(k)} {n}
                </span>
              ))}
          </div>
        )}
        {runError && <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">Stopped: {runError}</div>}
        {failed.length > 0 && !running && (
          <div className="mt-4 flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 p-3">
            <p className="text-sm text-amber-700">{failed.length} rows failed ({failed[0].error}).</p>
            <button className="text-xs font-semibold text-amber-600 hover:text-amber-700" onClick={start}>Retry</button>
          </div>
        )}
      </div>

      {scored.length > 0 && (
        <>
          {/* Tier summary cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {TIER_ORDER.map((t) => (
              <button
                key={t}
                onClick={() => setTierFilter(tierFilter === t ? "all" : t)}
                className={`glass-card rounded-xl border-l-4 p-4 text-left transition-all hover:shadow-md ${TIER_CARD[t].border} ${tierFilter === t ? "ring-2 ring-blue-400/40" : ""}`}
              >
                <p className={`font-display text-2xl font-bold ${TIER_CARD[t].num}`}>{counts[t].toLocaleString()}</p>
                <p className="mt-1 text-xs font-medium uppercase tracking-wider text-slate-500">{TIER_LABEL[t]}</p>
                <p className="text-[11px] text-slate-400">{TIER_CARD[t].hint}</p>
              </button>
            ))}
          </div>

          {/* Tuning accordion */}
          <div className="glass-card overflow-hidden rounded-2xl shadow-sm">
            <button className="flex w-full items-center justify-between px-6 py-4 transition-colors hover:bg-slate-50/50" onClick={() => setTuningOpen((o) => !o)}>
              <div className="flex items-center gap-3 text-left">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50">
                  <svg className="h-4 w-4 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
                  </svg>
                </div>
                <div>
                  <p className="font-display text-sm font-semibold text-slate-700">Tuning {knobsChanged && <span className="ml-1 text-xs font-medium text-blue-500">· adjusted</span>}</p>
                  <p className="text-xs text-slate-400">Pre-set from the positioning. Changes re-sort instantly, no new Jev calls.</p>
                </div>
              </div>
              <svg className={`h-5 w-5 text-slate-300 transition-transform ${tuningOpen ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {tuningOpen && (
              <div className="space-y-5 border-t border-slate-100 px-6 pb-6 pt-5">
                <div className="grid gap-5 md:grid-cols-3">
                  <label className="block">
                    <span className="mb-1 flex justify-between text-xs font-medium text-slate-500">Tier 1 strictness <span className="text-slate-700">{pct(knobs.strictness)}</span></span>
                    <input type="range" min={0.5} max={0.95} step={0.05} value={knobs.strictness} className="w-full accent-blue-500" onChange={(e) => setK("strictness", Number(e.target.value))} />
                    <span className="text-[11px] text-slate-400">How sure Jev must be about a target role</span>
                  </label>
                  <label className="block">
                    <span className="mb-1 flex justify-between text-xs font-medium text-slate-500">Tier 2 floor <span className="text-slate-700">{pct(knobs.tier2_floor)}</span></span>
                    <input type="range" min={0.3} max={knobs.strictness} step={0.05} value={knobs.tier2_floor} className="w-full accent-blue-500" onChange={(e) => setK("tier2_floor", Number(e.target.value))} />
                    <span className="text-[11px] text-slate-400">Lower bound for a probable target role</span>
                  </label>
                  <label className="block">
                    <span className="mb-1 flex justify-between text-xs font-medium text-slate-500">Minimum fit <span className="text-slate-700">{knobs.min_fit} of {fitLevels.length - 1}</span></span>
                    <input type="range" min={0} max={fitLevels.length - 1} step={0.5} value={knobs.min_fit} className="w-full accent-blue-500" onChange={(e) => setK("min_fit", Number(e.target.value))} />
                    <span className="line-clamp-2 text-[11px] text-slate-400" title={fitLevels[Math.floor(knobs.min_fit)]}>{fitLevels[Math.floor(knobs.min_fit)]}</span>
                  </label>
                </div>
                <div className="flex flex-wrap gap-6">
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
                    <input type="checkbox" className="checkbox" checked={knobs.include_adjacent_execs} onChange={(e) => setK("include_adjacent_execs", e.target.checked)} />
                    Adjacent executives count as Tier 2
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-600">
                    <input type="checkbox" className="checkbox" checked={knobs.skip_big_brands} onChange={(e) => setK("skip_big_brands", e.target.checked)} />
                    Keep big public brands out of Tier 1
                  </label>
                </div>
                <div>
                  <p className="mb-2 text-xs font-medium text-slate-500">Industry focus <span className="text-slate-400">(none selected = any industry)</span></p>
                  <div className="flex flex-wrap gap-1.5">
                    {typeOpts.filter((t) => t !== "unclear").map((t) => {
                      const on = knobs.industry_focus.includes(t);
                      return (
                        <button key={t} className={`chip ${on ? "chip-on" : "chip-off"}`}
                          onClick={() => setK("industry_focus", on ? knobs.industry_focus.filter((x) => x !== t) : [...knobs.industry_focus, t])}>
                          {on && "✓ "}{pretty(t)}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {knobsChanged && (
                  <button className="text-xs font-semibold text-blue-500 hover:text-blue-600" onClick={() => setKnobs(run.rubric.knobs)}>Reset to preset</button>
                )}
              </div>
            )}
          </div>

          {/* Results table */}
          <div className="glass-card overflow-hidden rounded-2xl shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
              <h2 className="font-display text-lg font-semibold text-slate-800">
                {tierFilter === "all" ? "All contacts" : TIER_LABEL[tierFilter]} <span className="text-sm font-normal text-slate-400">{filtered.length.toLocaleString()}</span>
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <input className="input-sm w-48" placeholder="Search name, title, company" value={q} onChange={(e) => setQ(e.target.value)} />
                <select className="input-sm" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
                  <option value="">Any role</option>
                  {roleOpts.map((r) => <option key={r} value={r}>{pretty(r)}</option>)}
                </select>
                <select className="input-sm" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                  <option value="">Any company type</option>
                  {typeOpts.map((r) => <option key={r} value={r}>{pretty(r)}</option>)}
                </select>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-600">
                  <input type="checkbox" className="checkbox" checked={emailOnly} onChange={(e) => setEmailOnly(e.target.checked)} /> Has email
                </label>
                <button title="Export CSV" onClick={exportCsv} className="rounded-lg border border-green-200 bg-green-50 p-2 transition-all hover:bg-green-100">
                  <svg className="h-4 w-4 text-green-600" viewBox="0 0 24 24" fill="currentColor"><path d="M19.5 3h-15A1.5 1.5 0 003 4.5v15A1.5 1.5 0 004.5 21h15a1.5 1.5 0 001.5-1.5v-15A1.5 1.5 0 0019.5 3zM9 17H6v-2h3v2zm0-4H6v-2h3v2zm0-4H6V7h3v2zm9 8h-7v-2h7v2zm0-4h-7v-2h7v2zm0-4h-7V7h7v2z" /></svg>
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px]">
                <thead>
                  <tr className="bg-slate-50/80 text-left">
                    {["Tier", "Person", "Company", "Role", "Fit", "Connected"].map((h, i) => (
                      <th key={h} className={`label-caps py-3 ${i === 0 ? "w-16 px-5" : "px-3"} ${h === "Connected" ? "hidden md:table-cell" : ""}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {filtered.slice(0, shown).map(({ c, r, why }) => {
                    const a = r?.answers;
                    const roleP = a ? a.role.probabilities[a.role.choice] ?? a.role.confidence : 0;
                    const isOpen = open === c.id;
                    return (
                      <Fragment key={c.id}>
                        <tr
                          className={`cursor-pointer transition-colors hover:bg-slate-50/80 ${isOpen ? "bg-slate-50/80" : ""}`}
                          onClick={() => a && setOpen(isOpen ? null : c.id)}
                        >
                          <td className="px-5 py-3">
                            {why ? (
                              <span className={`inline-flex h-8 w-8 items-center justify-center rounded-lg font-display text-xs font-bold ${TIER_BADGE[why.tier].cls}`}>{TIER_BADGE[why.tier].text}</span>
                            ) : (
                              <span className="text-xs text-slate-300">{r?.error ? "error" : "…"}</span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <p className="text-sm font-medium text-slate-800">
                              {c.name || "—"}
                              {c.name_suffixes && <span className="font-normal text-slate-400">, {c.name_suffixes}</span>}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-400">{c.title || "No title"}</p>
                          </td>
                          <td className="px-3 py-3">
                            <p className="text-sm text-slate-700">{c.company || "—"}</p>
                            {a && <p className="mt-0.5 text-xs text-slate-400">{pretty(a.company_type.choice)}</p>}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600">
                            {a && <>{pretty(a.role.choice)} <span className="ml-1"><Bar value={roleP} /></span></>}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-500">
                            {a && <><Bar value={a.fit.score} max={fitLevels.length - 1} tone="bg-emerald-500" /> <span className="ml-1 font-display font-semibold text-slate-700">{a.fit.score.toFixed(1)}</span></>}
                          </td>
                          <td className="hidden px-3 py-3 text-xs text-slate-400 md:table-cell">{c.connected_for || "—"}</td>
                        </tr>
                        {isOpen && r && why && (
                          <tr>
                            <td colSpan={6} className="bg-slate-50/50 px-5">
                              <WhyPanel c={c} r={r} why={why} fitLevels={fitLevels} company={lookupKind(c.company, run.companyKinds)} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {filtered.length > shown && (
              <div className="border-t border-slate-100 p-4 text-center">
                <button className="btn-outline" onClick={() => setShown((s) => s + PAGE)}>
                  Show more · {(filtered.length - shown).toLocaleString()} left
                </button>
              </div>
            )}
          </div>

          <details className="glass-card rounded-2xl px-6 py-4 shadow-sm">
            <summary className="cursor-pointer text-sm font-medium text-slate-500">Methods · the scoring rules Jev used</summary>
            {run.rubric.rationale && <p className="mt-3 text-sm text-slate-600">{run.rubric.rationale}</p>}
            <pre className="mt-3 max-h-[420px] overflow-auto rounded-xl border border-slate-100 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-600">
              {JSON.stringify({ ...run.rubric, knobs }, null, 2)}
            </pre>
          </details>
        </>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button className="btn-secondary" onClick={onNewRun} disabled={running}>New run</button>
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn-outline" onClick={onRescore} disabled={running}>Edit positioning &amp; re-score</button>
          <button className="btn-primary" onClick={exportCsv} disabled={!scored.length}>Export CSV</button>
        </div>
      </div>
    </section>
  );
}
