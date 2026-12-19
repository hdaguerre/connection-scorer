"use client";

import { Fragment, useEffect, useState } from "react";
import ContactsStep, { type ContactsReady } from "./components/ContactsStep";
import PositioningStep from "./components/PositioningStep";
import Results from "./components/Results";
import SenderStep from "./components/SenderStep";
import { loadLatestRun, loadRun, loadSender, newRunId, saveRun, type SavedRun, type SavedSender } from "@/lib/store";

type Step = "sender" | "positioning" | "contacts" | "results";
const STEPS: { key: Step; label: string }[] = [
  { key: "sender", label: "Sender" },
  { key: "positioning", label: "Positioning" },
  { key: "contacts", label: "Contacts" },
  { key: "results", label: "Results" },
];

export default function Home() {
  const [step, setStep] = useState<Step>("sender");
  const [sender, setSender] = useState<SavedSender | null>(null);
  const [run, setRun] = useState<SavedRun | null>(null);
  const [rescoring, setRescoring] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function showRun(r: SavedRun | undefined) {
    if (!r) return;
    setRun(r);
    setRescoring(false);
    setStep("results");
    const s = await loadSender(r.senderUrl);
    setSender(s ?? null);
  }

  // Reopen the most recent run (and its sender) after a reload.
  useEffect(() => {
    loadLatestRun().then(showRun);
  }, []);

  async function buildRun(c: ContactsReady, s: SavedSender) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/rubric", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ positioning: s.positioning, available: c.available }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(`${json.error}${json.details ? ": " + json.details.join("; ") : ""}`);
      const r: SavedRun = {
        id: newRunId(),
        createdAt: Date.now(),
        senderUrl: s.url,
        senderName: s.sender.name,
        fileName: c.fileName,
        contacts: c.contacts,
        available: c.available,
        rubric: json.rubric,
        rubricSource: json.source,
        results: {},
        mock: false,
        companyCheck: c.companyCheck,
        companyCheckDone: false,
        companyKinds: {},
      };
      await saveRun(r);
      setRun(r);
      setRescoring(false);
      setStep("results");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Past runs stay in history; this just starts a fresh one.
  function newRun() {
    setRun(null);
    setRescoring(false);
    setStep(sender ? "contacts" : "sender");
  }

  function rescore() {
    if (!sender) return setError("Sender details weren't saved for this run. Start a new run instead.");
    setRescoring(true);
    setStep("positioning");
  }

  const idx = STEPS.findIndex((s) => s.key === step);
  const canGo = (i: number) => i < idx && !busy && !(STEPS[i].key === "positioning" && !sender);

  return (
    <div className="min-h-screen">
      <header className="bg-navy-800 header-grain relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-navy-900 via-navy-800 to-navy-700 opacity-95" />
        <div className="relative mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
          <div className="flex items-center gap-4">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-emerald-400 shadow-lg shadow-blue-500/20">
              <svg className="h-5 w-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
            </div>
            <div>
              <h1 className="font-display text-xl font-bold tracking-tight text-white">Connection Scorer</h1>
              <p className="mt-0.5 text-xs text-slate-400">Qualify any contact list against a sender&apos;s positioning, scored by Jev</p>
            </div>
          </div>
          {sender && (
            <span className="hidden items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-400 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> {sender.sender.name}
            </span>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        <nav className="flex items-center justify-center py-2">
          {STEPS.map((s, i) => (
            <Fragment key={s.key}>
              {i > 0 && <div className={`step-line mx-2 ${i <= idx ? "done" : "pending"}`} />}
              <div className="flex flex-col items-center gap-1.5">
                <button
                  className={`step-dot ${i === idx ? "current" : i < idx ? "done" : "future"}`}
                  disabled={!canGo(i)}
                  onClick={() => canGo(i) && setStep(s.key)}
                  aria-label={s.label}
                >
                  {i < idx ? "✓" : i + 1}
                </button>
                <span className={`text-[11px] font-medium ${i === idx ? "text-blue-600" : "text-slate-400"}`}>{s.label}</span>
              </div>
            </Fragment>
          ))}
        </nav>

        {step === "sender" && (
          <SenderStep
            onDone={(s) => {
              setSender(s);
              setStep("positioning");
            }}
            onOpenRun={async (id) => showRun(await loadRun(id))}
          />
        )}
        {step === "positioning" && sender && (
          <PositioningStep
            saved={sender}
            rescoring={rescoring && !!run}
            busy={busy}
            onBack={() => (rescoring ? (setRescoring(false), setStep("results")) : setStep("sender"))}
            onDone={(s) => {
              setSender(s);
              if (rescoring && run)
                buildRun({ fileName: run.fileName, contacts: run.contacts, available: run.available, companyCheck: run.companyCheck }, s);
              else setStep("contacts");
            }}
          />
        )}
        {step === "contacts" && sender && (
          <ContactsStep busy={busy} onBack={() => setStep("positioning")} onDone={(c) => buildRun(c, sender)} />
        )}
        {step === "results" && run && <Results key={run.id} run={run} setRun={setRun} onNewRun={newRun} onRescore={rescore} />}

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
        )}
      </main>
    </div>
  );
}
