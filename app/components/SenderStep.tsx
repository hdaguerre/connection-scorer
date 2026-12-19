"use client";

import { useEffect, useState } from "react";
import demo from "@/fixtures/demo-sender.json";
import { deleteRun, listRuns, listSenders, loadSender, saveSender, type RunSummary, type SavedSender } from "@/lib/store";
import type { Positioning, SenderProfile } from "@/lib/types";
import BusyBar from "./BusyBar";

const EMPTY: Positioning = {
  who_they_are: "",
  what_they_sell: "",
  who_they_serve: "",
  niche: "",
  target_titles: [],
  target_industries: [],
  anti_targets: [],
};

export async function lookupSender(url: string): Promise<{ sender: SenderProfile; positioning: Positioning }> {
  const res = await fetch("/api/sender", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sender_url: url }),
  });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json.error ?? "lookup failed"), { status: res.status });
  return json;
}

function PastRuns({ onOpen }: { onOpen: (id: string) => void }) {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);
  useEffect(() => {
    listRuns().then(setRuns);
  }, []);
  if (!runs.length) return null;

  async function remove(id: string) {
    await deleteRun(id);
    setConfirming(null);
    setRuns(await listRuns());
  }

  return (
    <div className="glass-card overflow-hidden rounded-2xl shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
        <h3 className="label-caps">Past runs</h3>
        <span className="text-xs text-slate-400">Stored in this browser</span>
      </div>
      <ul className="divide-y divide-slate-50">
        {runs.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-4 px-6 py-3.5 transition-colors hover:bg-slate-50/80">
            <button className="min-w-0 flex-1 text-left" onClick={() => onOpen(r.id)}>
              <p className="text-sm font-medium text-slate-800">
                {r.senderName || "Unknown sender"} <span className="font-normal text-slate-400">· {r.fileName}</span>
              </p>
              <p className="mt-0.5 text-xs text-slate-400">
                {new Date(r.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} ·{" "}
                {r.scored < r.total ? `${r.scored.toLocaleString()} of ${r.total.toLocaleString()} scored` : `${r.total.toLocaleString()} contacts`} ·{" "}
                <span className="text-emerald-600">{r.tier1.toLocaleString()} Tier 1</span> · ${r.cost.toFixed(2)}
                {r.companyCheck && " · company check"}
              </p>
            </button>
            {confirming === r.id ? (
              <span className="flex shrink-0 items-center gap-3 text-xs">
                <button className="font-semibold text-red-600 hover:text-red-700" onClick={() => remove(r.id)}>Delete run</button>
                <button className="text-slate-400 hover:text-slate-600" onClick={() => setConfirming(null)}>Keep</button>
              </span>
            ) : (
              <span className="flex shrink-0 items-center gap-3 text-xs">
                <button className="font-semibold text-blue-500 hover:text-blue-600" onClick={() => onOpen(r.id)}>Open</button>
                <button className="text-slate-400 hover:text-red-600" onClick={() => setConfirming(r.id)}>Delete</button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function SenderStep({ onDone, onOpenRun }: { onDone: (s: SavedSender) => void; onOpenRun: (id: string) => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<SavedSender[]>([]);

  useEffect(() => {
    listSenders().then((s) => setSaved(s.sort((a, b) => b.updatedAt - a.updatedAt)));
  }, []);

  async function run() {
    setBusy(true);
    setError("");
    try {
      const cached = await loadSender(url.trim());
      if (cached) return onDone(cached);
      const r = await lookupSender(url.trim());
      const s: SavedSender = { url: url.trim(), ...r, updatedAt: Date.now() };
      await saveSender(s);
      onDone(s);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const useDemo = () => onDone({ url: demo.sender.url, sender: demo.sender, positioning: demo.positioning, updatedAt: Date.now() });
  const byHand = () =>
    onDone({
      url: url.trim() || "manual",
      sender: { url: url.trim(), name: "Manual sender", headline: "", company_name: "" },
      positioning: EMPTY,
      updatedAt: Date.now(),
    });

  return (
    <section className="wizard-step space-y-4">
      <div className="glass-card rounded-2xl p-6 shadow-sm">
        <h2 className="font-display text-lg font-semibold text-slate-800">Whose outreach is this for?</h2>
        <p className="mt-1 text-sm text-slate-500">
          Paste the sender&apos;s LinkedIn profile. We read the profile and their current company, then draft who they sell to.
          You can edit everything in the next step.
        </p>
        <form
          className="mt-5 flex flex-col gap-3 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            run();
          }}
        >
          <input className="input flex-1" placeholder="https://www.linkedin.com/in/…" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button className="btn-primary" disabled={busy || !url.trim()}>
            {busy ? "Reading profile…" : "Read profile"}
          </button>
        </form>

        {busy && (
          <div className="mt-5">
            <BusyBar label="Reading the profile and company page, then drafting the positioning. Takes about a minute." expectSec={60} />
          </div>
        )}

        {error && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <p className="text-sm text-amber-700">{error}</p>
            <div className="flex gap-2">
              <button className="text-xs font-semibold text-amber-600 hover:text-amber-700" onClick={byHand}>Fill by hand</button>
              <button className="text-xs font-semibold text-amber-600 hover:text-amber-700" onClick={useDemo}>Use demo sender</button>
            </div>
          </div>
        )}

        {!error && !busy && (
          <button className="mt-4 text-xs font-semibold text-blue-500 hover:text-blue-600" onClick={useDemo}>
            Try it with a demo sender
          </button>
        )}
      </div>

      {saved.length > 0 && (
        <div className="glass-card overflow-hidden rounded-2xl shadow-sm">
          <div className="border-b border-slate-100 px-6 py-4">
            <h3 className="label-caps">Recent senders</h3>
          </div>
          <ul className="divide-y divide-slate-50">
            {saved.slice(0, 6).map((s) => (
              <li key={s.url}>
                <button className="flex w-full items-center justify-between gap-4 px-6 py-3.5 text-left transition-colors hover:bg-slate-50/80" onClick={() => onDone(s)}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-800">{s.sender.name}</p>
                    <p className="mt-0.5 truncate text-xs text-slate-400">{s.sender.headline}</p>
                  </div>
                  <span className="shrink-0 text-xs text-slate-400">{s.sender.company_name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <PastRuns onOpen={onOpenRun} />
    </section>
  );
}
