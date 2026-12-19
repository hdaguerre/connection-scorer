"use client";

import { useState } from "react";
import { saveSender, type SavedSender } from "@/lib/store";
import type { Positioning } from "@/lib/types";
import { lookupSender } from "./SenderStep";
import BusyBar from "./BusyBar";

type Tone = "blue" | "emerald" | "red";
const CHIP_TONE: Record<Tone, string> = {
  blue: "bg-blue-50 text-blue-700 border-blue-200",
  emerald: "bg-emerald-50 text-emerald-700 border-emerald-200",
  red: "bg-red-50 text-red-700 border-red-200",
};

function Chips({ label, hint, value, tone, onChange }: { label: string; hint: string; value: string[]; tone: Tone; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const parts = draft.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length) onChange([...value, ...parts.filter((p) => !value.includes(p))]);
    setDraft("");
  };
  return (
    <div>
      <p className="mb-1.5 block text-xs font-medium text-slate-500">{label}</p>
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-2 focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-50">
        {value.map((v) => (
          <span key={v} className={`chip ${CHIP_TONE[tone]}`}>
            {v}
            <button aria-label={`Remove ${v}`} className="opacity-50 hover:opacity-100" onClick={() => onChange(value.filter((x) => x !== v))}>
              ×
            </button>
          </span>
        ))}
        <input
          className="min-w-32 flex-1 bg-transparent px-1 py-1 text-sm outline-none"
          placeholder={hint}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add();
            }
          }}
          onBlur={add}
        />
      </div>
    </div>
  );
}

function Text({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-slate-500">{label}</span>
      <textarea className="input min-h-24 leading-relaxed" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export default function PositioningStep({
  saved,
  rescoring,
  busy,
  onBack,
  onDone,
}: {
  saved: SavedSender;
  rescoring: boolean;
  busy: boolean;
  onBack: () => void;
  onDone: (s: SavedSender) => void;
}) {
  const [p, setP] = useState<Positioning>(saved.positioning);
  const [regen, setRegen] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof Positioning>(k: K) => (v: Positioning[K]) => setP((old) => ({ ...old, [k]: v }));

  async function regenerate() {
    setRegen(true);
    setError("");
    try {
      const r = await lookupSender(saved.url);
      setP(r.positioning);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRegen(false);
    }
  }

  async function next() {
    const s = { ...saved, positioning: p, updatedAt: Date.now() };
    if (saved.url !== "manual") await saveSender(s);
    onDone(s);
  }

  const { sender } = saved;
  const ready = p.target_titles.length > 0;
  const canRegen = saved.url.startsWith("https://") && !saved.url.includes("fixture-");

  return (
    <section className="wizard-step space-y-4">
      <div className="glass-card rounded-2xl p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-slate-800">{sender.name}</h2>
            {sender.headline && <p className="mt-0.5 text-sm text-slate-500">{sender.headline}</p>}
            {sender.company_name && (
              <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
                {sender.company_name}
                {sender.company_only_from_profile && <span className="text-amber-600">· no company page, inferred from profile</span>}
              </p>
            )}
          </div>
          {canRegen && (
            <button className="text-xs font-semibold text-blue-500 hover:text-blue-600 disabled:opacity-40" disabled={regen} onClick={regenerate}>
              {regen ? "Regenerating…" : "Regenerate from profile"}
            </button>
          )}
        </div>

        {rescoring && (
          <div className="mt-5 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-700">
            Edit the positioning, then re-score. The same contact list is scored again with new rules, no re-upload.
          </div>
        )}

        <p className="mt-5 text-sm text-slate-500">
          Our read of who {sender.name.split(" ")[0]} sells to. Fix anything that&apos;s off. The scoring rules are built from these fields.
        </p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Text label="Who they are" value={p.who_they_are} onChange={set("who_they_are")} />
          <Text label="What they sell" value={p.what_they_sell} onChange={set("what_they_sell")} />
          <Text label="Who they serve" value={p.who_they_serve} onChange={set("who_they_serve")} />
          <Text label="Niche" value={p.niche} onChange={set("niche")} />
        </div>
      </div>

      <div className="glass-card space-y-4 rounded-2xl p-6 shadow-sm">
        <h3 className="font-display text-sm font-semibold text-slate-700">Targeting</h3>
        <Chips label="Target titles" hint="Add a title, press Enter" tone="blue" value={p.target_titles} onChange={set("target_titles")} />
        <Chips label="Target industries" hint="Add an industry" tone="emerald" value={p.target_industries} onChange={set("target_industries")} />
        <Chips label="Never target" hint="e.g. recruiters, students" tone="red" value={p.anti_targets} onChange={set("anti_targets")} />
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {busy && <BusyBar label="Turning the positioning into scoring rules. Usually 10–20 seconds." expectSec={20} />}

      <div className="flex items-center justify-between">
        <button className="btn-secondary" onClick={onBack} disabled={busy}>{rescoring ? "Back to results" : "Change sender"}</button>
        <div className="flex items-center gap-3">
          {!ready && <span className="text-xs text-slate-400">Add at least one target title</span>}
          <button className="btn-primary" disabled={!ready || busy} onClick={next}>
            {busy ? "Building scoring rules…" : rescoring ? "Re-score contacts" : "Continue to contacts"}
          </button>
        </div>
      </div>
    </section>
  );
}
