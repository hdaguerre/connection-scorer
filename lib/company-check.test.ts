import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyKinds, kindLabel, lookupKind, normalizeCompany, pickCompaniesToCheck, withCompanyKind } from "./company-check";
import { availableFields, parseCsv, toContacts } from "./csv/detect";
import { buildState, mockAnswers } from "./jev";
import { fallbackRubric } from "./rubric/fallback";
import { validateRubric } from "./rubric/validate";
import { explainTier } from "./tiers";
import type { Positioning, ScoredRow } from "./types";

const fx = (f: string) => readFileSync(join(__dirname, "..", "fixtures", f), "utf8");
const demo = JSON.parse(fx("demo-sender.json")) as { positioning: Positioning };
const p = parseCsv(fx("linkedin-connections.csv"));
const contacts = toContacts(p.rows, p.mapping);

describe("normalizeCompany", () => {
  it("matches the n8n cache key rules", () => {
    expect(normalizeCompany("Invesco Ltd.")).toBe("invesco");
    expect(normalizeCompany("Built for Leaders, LLC")).toBe("built for leaders");
    expect(normalizeCompany("Ostrowski & Sons Manufacturing")).toBe("ostrowski sons manufacturing");
    expect(normalizeCompany("Gestión Ágil S.A.")).toBe("gestion agil");
  });
});

describe("company check flow", () => {
  const available = availableFields(p.mapping, contacts, { companyCheck: true });
  const rubric = fallbackRubric(demo.positioning, available);
  const results: Record<string, ScoredRow> = Object.fromEntries(
    contacts.map((c) => [c.id, { id: c.id, answers: mockAnswers(buildState(c, rubric), rubric), latency_ms: 0, input_tokens: 0 }]),
  );

  it("offers company_kind only with the toggle on and a company column", () => {
    expect(available).toContain("company_kind");
    expect(availableFields(p.mapping, contacts)).not.toContain("company_kind");
    expect(validateRubric(rubric, available)).toEqual([]);
    expect(rubric.questions.disqualified.fields).toContain("company_kind");
  });

  it("picks each Tier 1/2 company once, and nothing else", () => {
    const picked = pickCompaniesToCheck(contacts, results, rubric);
    const keys = picked.map((x) => normalizeCompany(x.name));
    expect(new Set(keys).size).toBe(keys.length);
    for (const x of picked) {
      const c = contacts.find((k) => k.company.trim() === x.name)!;
      const t = explainTier(c, results[c.id].answers!, rubric, rubric.knobs).tier;
      expect(["tier1", "tier2"]).toContain(t);
    }
  });

  it("applies kinds by normalized name and reports which contacts changed", () => {
    const kinds = {
      "Ostrowski & Sons Manufacturing Inc.": { kind: "operating_company", what_they_do: "family-owned metal parts maker", source: "knowledge" },
      "TalentBridge Recruiting": { kind: "staffing_or_recruiting", what_they_do: "tech recruiting agency", source: "knowledge" },
      "Nowhere Corp": { kind: "unknown", what_they_do: "", source: "unknown" },
    };
    const { contacts: out, changed } = applyKinds(contacts, kinds);
    const ostrowski = out.find((c) => c.company.startsWith("Ostrowski"))!;
    expect(ostrowski.company_kind).toBe("operating_company: family-owned metal parts maker");
    expect(changed).toContain(ostrowski.id);
    expect(changed).toHaveLength(2); // unknown kinds are not written
    expect(lookupKind("TalentBridge Recruiting", kinds)?.kind).toBe("staffing_or_recruiting");
    expect(kindLabel(kinds["Nowhere Corp"])).toBe("");
    // company_kind reaches Jev's state once set
    expect(buildState(ostrowski, rubric).company_kind).toContain("operating_company");
  });

  it("withCompanyKind adds the field without touching criteria", () => {
    const plain = fallbackRubric(demo.positioning, availableFields(p.mapping, contacts));
    const aug = withCompanyKind(plain);
    expect(aug.questions.fit.fields).toContain("company_kind");
    expect(aug.questions.fit.instructions).toBe(plain.questions.fit.instructions);
    expect(aug.questions.role.fields).toEqual(plain.questions.role.fields);
  });
});
