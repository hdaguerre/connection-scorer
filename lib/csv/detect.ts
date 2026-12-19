// Parse any contacts CSV in the browser: find the header row, recognise known
// export presets, and map columns onto our canonical fields.
import Papa from "papaparse";
import type { CanonicalField, Contact, JevField, Mapping } from "../types";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// First alias that matches wins, so order matters.
const ALIASES: Record<CanonicalField, string[]> = {
  name: ["name", "fullname", "contactname", "person", "prospect"],
  first_name: ["firstname", "first", "givenname"],
  last_name: ["lastname", "last", "surname", "familyname"],
  title: ["position", "title", "jobtitle", "currenttitle", "currentposition", "role", "headline", "contacttitle", "contactheadline"],
  company: ["company", "companyname", "currentcompany", "organization", "organizationname", "account", "accountname", "employer", "contactcompany"],
  url: ["url", "linkedinurl", "personlinkedinurl", "linkedinprofileurl", "linkedinprofile", "profileurl", "publicprofileurl", "linkedin", "contacturl"],
  email: ["emailaddress", "email", "workemail", "emails", "contactemail"],
  industry: ["industry", "companyindustry"],
  location: ["location", "personlocation", "city", "country", "geography", "contactlocation"],
  connected_on: ["connectedon"],
};

// Signature headers (normalised) that identify a known export.
const PRESETS: { name: string; signature: string[] }[] = [
  { name: "LinkedIn Connections", signature: ["firstname", "lastname", "url", "company", "position", "connectedon"] },
  { name: "Apollo", signature: ["firstname", "lastname", "title", "companyname", "personlinkedinurl"] },
  { name: "Sales Navigator", signature: ["firstname", "lastname", "title", "company", "linkedinurl"] },
  { name: "HubSpot", signature: ["firstname", "lastname", "jobtitle", "companyname"] },
  { name: "Clay", signature: ["fullname", "jobtitle", "companyname", "linkedinprofile"] },
];

export interface ParsedCsv {
  preset: string; // "Generic CSV" when nothing matched
  headers: string[];
  rows: Record<string, string>[];
  headerLine: number; // 0-based line index of the header row
  rawDataLines: number; // non-empty lines after the header
  mapping: Mapping;
}

export class CsvError extends Error {}

/** Header row = first of the first 30 lines that maps a title-ish or name-ish column. */
function findHeaderLine(lines: string[]): number {
  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    const cells = Papa.parse<string[]>(lines[i]).data[0] ?? [];
    if (cells.length < 2) continue;
    const m = autoMap(cells);
    if (m.title || m.name || m.first_name) return i;
  }
  return -1;
}

export function autoMap(headers: string[]): Mapping {
  const normed = headers.map(norm);
  const mapping: Mapping = {};
  const used = new Set<number>();
  for (const field of Object.keys(ALIASES) as CanonicalField[]) {
    for (const alias of ALIASES[field]) {
      const idx = normed.findIndex((h, i) => h === alias && !used.has(i));
      if (idx >= 0) {
        mapping[field] = headers[idx];
        used.add(idx);
        break;
      }
    }
  }
  return mapping;
}

export function detectPreset(headers: string[]): string {
  const set = new Set(headers.map(norm));
  const hit = PRESETS.find((p) => p.signature.every((s) => set.has(s)));
  return hit?.name ?? "Generic CSV";
}

export function parseCsv(text: string): ParsedCsv {
  const clean = text.replace(/^﻿/, "");
  const lines = clean.split(/\r?\n/);
  const headerLine = findHeaderLine(lines);
  if (headerLine < 0) {
    throw new CsvError(
      "Couldn't find a header row with a job title or name column. Expected something like: Name / First Name, Title / Position, Company, LinkedIn URL.",
    );
  }
  const body = lines.slice(headerLine).join("\n");
  const res = Papa.parse<Record<string, string>>(body, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });
  const headers = (res.meta.fields ?? []).filter(Boolean);
  const rawDataLines = lines.slice(headerLine + 1).filter((l) => l.trim() !== "").length;
  return {
    preset: detectPreset(headers),
    headers,
    rows: res.data,
    headerLine,
    rawDataLines,
    mapping: autoMap(headers),
  };
}

// ---- Rows → contacts ----

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** Parses "18 Sep 2026" (LinkedIn) or anything Date() understands. */
export function parseDate(s: string): Date | null {
  const m = s.trim().match(/^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) {
    return new Date(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]));
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

export function connectedForBucket(s: string, now = new Date()): string {
  if (!s) return "";
  const d = parseDate(s);
  if (!d) return "";
  const years = (now.getTime() - d.getTime()) / (365.25 * 24 * 3600 * 1000);
  if (years < 1) return "under 1 year";
  if (years < 3) return "1–3 years";
  return "3+ years";
}

/** "Jane Doe, CPA, MBA" → { name: "Jane Doe", suffixes: "CPA, MBA" } */
export function splitSuffixes(fullName: string): { name: string; suffixes: string } {
  const parts = fullName.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return { name: fullName.trim(), suffixes: "" };
  return { name: parts[0], suffixes: parts.slice(1).join(", ") };
}

export function toContacts(rows: Record<string, string>[], mapping: Mapping, now = new Date()): Contact[] {
  const get = (row: Record<string, string>, f: CanonicalField) =>
    mapping[f] ? (row[mapping[f]!] ?? "").trim() : "";
  return rows.map((row, i) => {
    const rawName =
      get(row, "name") || [get(row, "first_name"), get(row, "last_name")].filter(Boolean).join(" ");
    const { name, suffixes } = splitSuffixes(rawName);
    return {
      id: String(i),
      name,
      title: get(row, "title"),
      company: get(row, "company"),
      url: get(row, "url"),
      email: get(row, "email"),
      industry: get(row, "industry"),
      location: get(row, "location"),
      name_suffixes: suffixes,
      connected_for: connectedForBucket(get(row, "connected_on"), now),
      company_kind: "",
    };
  });
}

/** Which Jev-readable fields this upload actually provides. With contacts, a mapped
 *  column that is empty on every row is left out (e.g. scraper exports with no company).
 *  companyCheck adds company_kind, which the company check fills in later. */
export function availableFields(mapping: Mapping, contacts?: Contact[], opts: { companyCheck?: boolean } = {}): JevField[] {
  let out: JevField[] = [];
  if (mapping.title) out.push("title");
  if (mapping.company) out.push("company");
  if (mapping.name || mapping.last_name) out.push("name_suffixes");
  if (mapping.connected_on) out.push("connected_for");
  if (mapping.industry) out.push("industry");
  if (mapping.location) out.push("location");
  // Title always stays: it's required, and the validator needs it.
  if (contacts) out = out.filter((f) => f === "title" || f === "name_suffixes" || contacts.some((c) => c[f]));
  if (opts.companyCheck && out.includes("company")) out.push("company_kind");
  return out;
}

export interface UploadStats {
  parsed: number;
  rawDataLines: number;
  emptyTitle: number;
  emptyCompany: number;
  withEmail: number;
}

export function uploadStats(parsed: ParsedCsv, contacts: Contact[]): UploadStats {
  return {
    parsed: contacts.length,
    rawDataLines: parsed.rawDataLines,
    emptyTitle: contacts.filter((c) => !c.title).length,
    emptyCompany: contacts.filter((c) => !c.company).length,
    withEmail: contacts.filter((c) => c.email).length,
  };
}
