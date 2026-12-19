// Browser-only persistence (IndexedDB). Senders are cached by profile URL so a
// rerun for the same client skips Apify. Every run is kept: full data in
// "history", a small summary in "history_meta" so the Past runs list stays fast.
import { openDB, type IDBPDatabase } from "idb";
import { COST_PER_INPUT_TOKEN } from "./costs";
import { explainTier } from "./tiers";
import type { CompanyInfo, Contact, JevField, Positioning, Rubric, ScoredRow, SenderProfile } from "./types";

export interface SavedSender {
  url: string;
  sender: SenderProfile;
  positioning: Positioning;
  updatedAt: number;
}

export interface SavedRun {
  id: string;
  createdAt: number;
  senderUrl: string;
  senderName: string;
  fileName: string;
  contacts: Contact[];
  available: JevField[];
  rubric: Rubric;
  rubricSource: string;
  results: Record<string, ScoredRow>;
  mock: boolean;
  companyCheck: boolean;
  companyCheckDone: boolean;
  companyKinds: Record<string, CompanyInfo>;
  extraInputTokens?: number; // tokens of first-pass answers replaced by company-check re-scores
}

export interface RunSummary {
  id: string;
  createdAt: number;
  senderName: string;
  fileName: string;
  total: number;
  scored: number;
  tier1: number;
  cost: number;
  companyCheck: boolean;
}

export const newRunId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `run-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Fills fields added after v1 so runs saved by older builds still open. */
export function normalizeRun(r: Partial<SavedRun> & Pick<SavedRun, "contacts" | "rubric" | "results">): SavedRun {
  return {
    id: r.id ?? newRunId(),
    createdAt: r.createdAt ?? Date.now(),
    senderUrl: r.senderUrl ?? "",
    senderName: r.senderName ?? "",
    fileName: r.fileName ?? "contacts.csv",
    contacts: r.contacts.map((c) => ({ ...c, company_kind: c.company_kind ?? "" })),
    available: r.available ?? ["title"],
    rubric: r.rubric,
    rubricSource: r.rubricSource ?? "fallback",
    results: r.results,
    mock: r.mock ?? false,
    companyCheck: r.companyCheck ?? false,
    companyCheckDone: r.companyCheckDone ?? false,
    companyKinds: r.companyKinds ?? {},
    extraInputTokens: r.extraInputTokens ?? 0,
  };
}

export function summarizeRun(r: SavedRun): RunSummary {
  let scored = 0;
  let tier1 = 0;
  let tokens = 0;
  for (const c of r.contacts) {
    const res = r.results[c.id];
    if (!res?.answers) continue;
    scored++;
    tokens += res.input_tokens;
    if (explainTier(c, res.answers, r.rubric, r.rubric.knobs).tier === "tier1") tier1++;
  }
  return {
    id: r.id,
    createdAt: r.createdAt,
    senderName: r.senderName,
    fileName: r.fileName,
    total: r.contacts.length,
    scored,
    tier1,
    cost: (tokens + (r.extraInputTokens ?? 0)) * COST_PER_INPUT_TOKEN,
    companyCheck: r.companyCheck,
  };
}

let db: Promise<IDBPDatabase> | null = null;
function getDb() {
  db ??= openDB("connection-scorer", 2, {
    upgrade(d, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        d.createObjectStore("senders", { keyPath: "url" });
        d.createObjectStore("runs"); // v1: only the last run, under key "last"
      }
      if (oldVersion < 2) {
        const history = d.createObjectStore("history", { keyPath: "id" });
        const meta = d.createObjectStore("history_meta", { keyPath: "id" });
        // Carry the v1 "last" run into history.
        tx.objectStore("runs")
          .get("last")
          .then((legacy) => {
            if (!legacy) return;
            const run = normalizeRun(legacy);
            history.put(run);
            meta.put(summarizeRun(run));
          });
      }
    },
  });
  return db;
}

// Every call is best-effort: private windows can block IndexedDB, and the app still works without it.
async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export const saveSender = (s: SavedSender) => safe(async () => void (await getDb()).put("senders", s), undefined);
export const loadSender = (url: string) => safe(async () => (await getDb()).get("senders", url) as Promise<SavedSender | undefined>, undefined);
export const listSenders = () => safe(async () => (await getDb()).getAll("senders") as Promise<SavedSender[]>, []);

export const saveRun = (r: SavedRun) =>
  safe(async () => {
    const tx = (await getDb()).transaction(["history", "history_meta"], "readwrite");
    await Promise.all([tx.objectStore("history").put(r), tx.objectStore("history_meta").put(summarizeRun(r)), tx.done]);
  }, undefined);

export const loadRun = (id: string) =>
  safe(async () => {
    const r = (await (await getDb()).get("history", id)) as SavedRun | undefined;
    return r ? normalizeRun(r) : undefined;
  }, undefined);

export const listRuns = () =>
  safe(async () => ((await (await getDb()).getAll("history_meta")) as RunSummary[]).sort((a, b) => b.createdAt - a.createdAt), []);

export const loadLatestRun = async () => {
  const [latest] = await listRuns();
  return latest ? loadRun(latest.id) : undefined;
};

export const deleteRun = (id: string) =>
  safe(async () => {
    const tx = (await getDb()).transaction(["history", "history_meta"], "readwrite");
    await Promise.all([tx.objectStore("history").delete(id), tx.objectStore("history_meta").delete(id), tx.done]);
  }, undefined);
