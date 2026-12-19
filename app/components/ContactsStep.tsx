"use client";

import { useState } from "react";
import { availableFields, CsvError, parseCsv, toContacts, uploadStats, type ParsedCsv } from "@/lib/csv/detect";
import type { CanonicalField, Contact, JevField, Mapping } from "@/lib/types";
import BusyBar from "./BusyBar";

const MAP_FIELDS: { key: CanonicalField; label: string }[] = [
  { key: "title", label: "Title *" },
  { key: "company", label: "Company" },
  { key: "name", label: "Full name" },
  { key: "first_name", label: "First name" },
  { key: "last_name", label: "Last name" },
  { key: "url", label: "Profile URL" },
  { key: "email", label: "Email" },
  { key: "industry", label: "Industry" },
  { key: "location", label: "Location" },
  { key: "connected_on", label: "Connected on" },
];

export interface ContactsReady {
  fileName: string;
  contacts: Contact[];
  available: JevField[];
  companyCheck: boolean;
}

function Stat({ label, value, tone = "slate" }: { label: string; value: string; tone?: "slate" | "amber" | "emerald" }) {
  const border = { slate: "border-slate-400", amber: "border-amber-500", emerald: "border-emerald-500" }[tone];
  return (
    <div className={`glass-card rounded-xl border-l-4 p-4 ${border}`}>
      <p className="font-display text-2xl font-bold text-slate-700">{value}</p>
      <p className="mt-1 text-xs font-medium uppercase tracking-wider text-slate-500">{label}</p>
    </div>
  );
}

export default function ContactsStep({ onBack, onDone, busy }: { onBack: () => void; onDone: (c: ContactsReady) => void; busy: boolean }) {
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState<ParsedCsv | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const [companyCheck, setCompanyCheck] = useState(true);

  async function load(file: File) {
    setError("");
    setParsed(null);
    try {
      const p = parseCsv(await file.text());
      setFileName(file.name);
      setParsed(p);
      setMapping(p.mapping);
    } catch (e) {
      setError(e instanceof CsvError ? e.message : `Couldn't read ${file.name}: ${(e as Error).message}`);
    }
  }

  const contacts = parsed ? toContacts(parsed.rows, mapping) : [];
  const stats = parsed ? uploadStats(parsed, contacts) : null;
  const hasCompanies = availableFields(mapping, contacts).includes("company");
  const checkOn = companyCheck && hasCompanies;
  const available = availableFields(mapping, contacts, { companyCheck: checkOn });

  return (
    <section className="wizard-step space-y-4">
      <div className="glass-card rounded-2xl p-6 shadow-sm">
        <h2 className="font-display text-lg font-semibold text-slate-800">Drop the list to qualify</h2>
        <p className="mt-1 text-sm text-slate-500">
          Any CSV: LinkedIn Connections, Sales Navigator, Apollo, Clay, HubSpot. A job title column is required. The file stays in
          your browser; only titles, companies and similar fields are sent for scoring, never names or emails.
        </p>

        <label
          className={`mt-5 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-10 text-center transition-all ${drag ? "border-blue-400 bg-blue-50" : "border-slate-200 bg-slate-50/50 hover:border-slate-300"}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            const f = e.dataTransfer.files[0];
            if (f) load(f);
          }}
        >
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} />
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50">
            <svg className="h-5 w-5 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
            </svg>
          </div>
          <span className="font-display text-sm font-semibold text-slate-700">{fileName || "Drop a CSV here or click to choose"}</span>
          <span className="mt-1 text-xs text-slate-400">LinkedIn: Settings → Data privacy → Get a copy of your data → Connections</span>
        </label>
        {error && <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      </div>

      {parsed && stats && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label={parsed.preset} value={stats.parsed.toLocaleString()} tone="emerald" />
            <Stat label="No title" value={stats.emptyTitle.toLocaleString()} tone="amber" />
            <Stat label="No company" value={stats.emptyCompany.toLocaleString()} tone="amber" />
            <Stat label="With email" value={stats.withEmail.toLocaleString()} />
          </div>

          <div className="glass-card rounded-2xl p-6 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-slate-700">Column mapping</h3>
              <span className="text-xs text-slate-400">Auto-detected. Fix anything that&apos;s wrong.</span>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {MAP_FIELDS.map(({ key, label }) => (
                <label key={key} className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-500">{label}</span>
                  <select
                    className="input-sm w-full"
                    value={mapping[key] ?? ""}
                    onChange={(e) => setMapping((m) => ({ ...m, [key]: e.target.value || undefined }))}
                  >
                    <option value="">—</option>
                    {parsed.headers.map((h) => (
                      <option key={h} value={h}>{h}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
              <span>Jev will read:</span>
              {available.length ? available.map((f) => <span key={f} className="chip chip-on">{f.replaceAll("_", " ")}</span>) : <span>nothing yet</span>}
            </div>
            {stats.parsed !== stats.rawDataLines && (
              <p className="mt-2 text-xs text-slate-400">{stats.parsed.toLocaleString()} rows parsed from {stats.rawDataLines.toLocaleString()} lines (multi-line cells are normal).</p>
            )}
          </div>

          <label
            className={`glass-card flex items-start gap-3 rounded-2xl p-5 shadow-sm ${hasCompanies ? "cursor-pointer" : "cursor-not-allowed opacity-60"}`}
          >
            <input
              type="checkbox"
              className="checkbox mt-0.5"
              checked={checkOn}
              disabled={!hasCompanies}
              onChange={(e) => setCompanyCheck(e.target.checked)}
            />
            <span>
              <span className="block font-display text-sm font-semibold text-slate-700">Check what each company does</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">
                {hasCompanies
                  ? "After scoring, the companies of Tier 1 and 2 contacts are identified (vendor, consultancy, recruiter, end customer…) and those contacts are re-scored with that fact. Catches vendors and competitors hiding behind neutral names. About $0.01 per company; companies seen before are free."
                  : "Not available: this file has no company names."}
              </span>
            </span>
          </label>
        </>
      )}

      {busy && <BusyBar label="Turning the positioning into scoring rules. Usually 10–20 seconds." expectSec={20} />}

      <div className="flex items-center justify-between">
        <button className="btn-secondary" onClick={onBack} disabled={busy}>Back to positioning</button>
        <button className="btn-primary" disabled={!parsed || !mapping.title || busy} onClick={() => onDone({ fileName, contacts, available, companyCheck: checkOn })}>
          {busy ? "Building scoring rules…" : `Build rules for ${contacts.length ? contacts.length.toLocaleString() + " contacts" : "contacts"}`}
        </button>
      </div>
    </section>
  );
}
