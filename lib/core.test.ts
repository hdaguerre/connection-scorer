import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { availableFields, CsvError, parseCsv, toContacts } from "./csv/detect";
import { mockAnswers, buildState } from "./jev";
import { fallbackRubric } from "./rubric/fallback";
import { validateRubric } from "./rubric/validate";
import { explainTier, tierFor } from "./tiers";
import type { Positioning, Rubric } from "./types";

const fx = (f: string) => readFileSync(join(__dirname, "..", "fixtures", f), "utf8");
const demo = JSON.parse(fx("demo-sender.json")) as { positioning: Positioning };
const NOW = new Date(2026, 8, 29);

describe("CSV detection", () => {
  it("skips the LinkedIn Notes preamble and maps every column", () => {
    const p = parseCsv(fx("linkedin-connections.csv"));
    expect(p.preset).toBe("LinkedIn Connections");
    expect(p.headerLine).toBe(3);
    expect(p.rows.length).toBe(p.rawDataLines);
    expect(p.rows.length).toBe(30);
    expect(p.mapping).toMatchObject({
      first_name: "First Name", last_name: "Last Name", title: "Position",
      company: "Company", url: "URL", email: "Email Address", connected_on: "Connected On",
    });
  });

  it("reads Apollo exports including industry and location", () => {
    const p = parseCsv(fx("apollo-export.csv"));
    expect(p.preset).toBe("Apollo");
    expect(p.mapping.url).toBe("Person Linkedin Url");
    expect(availableFields(p.mapping)).toEqual(["title", "company", "name_suffixes", "industry", "location"]);
  });

  it("maps scraper-style contactName/contactTitle/contactUrl exports", () => {
    const p = parseCsv("timestamp,contactName,contactTitle,contactCompany,contactLocation,contactUrl,score\n1,Ana Diaz,Head of IT @ Acme,,Austin,https://www.linkedin.com/in/x,40\n");
    expect(p.mapping).toMatchObject({ name: "contactName", title: "contactTitle", company: "contactCompany", location: "contactLocation", url: "contactUrl" });
    // company is mapped but empty on every row, so Jev isn't told it can read it
    expect(availableFields(p.mapping, toContacts(p.rows, p.mapping))).toEqual(["title", "name_suffixes", "location"]);
  });

  it("rejects a file with no name or title column", () => {
    expect(() => parseCsv(fx("junk.csv"))).toThrow(CsvError);
  });

  it("splits credentials and buckets connection age", () => {
    const p = parseCsv(fx("linkedin-connections.csv"));
    const c = toContacts(p.rows, p.mapping, NOW);
    const klein = c.find((x) => x.name.startsWith("Robert"))!;
    expect(klein.name).toBe("Robert Klein");
    expect(klein.name_suffixes).toBe("CPA");
    expect(klein.connected_for).toBe("3+ years");
    expect(c.find((x) => x.name === "Nina Petrova")!.connected_for).toBe("under 1 year");
  });
});

describe("rubric", () => {
  const avail = availableFields(parseCsv(fx("linkedin-connections.csv")).mapping);

  it("fallback rubric from the demo positioning is valid", () => {
    expect(validateRubric(fallbackRubric(demo.positioning, avail), avail)).toEqual([]);
  });

  it("rejects fields outside the contract or missing from the upload", () => {
    const r = fallbackRubric(demo.positioning, avail);
    const bad: Rubric = structuredClone(r);
    (bad.questions.fit.fields as string[]) = ["revenue"];
    bad.questions.role.fields = ["industry"]; // not in a LinkedIn export
    const errs = validateRubric(bad, avail);
    expect(errs.some((e) => e.includes('"revenue" is outside the contract'))).toBe(true);
    expect(errs.some((e) => e.includes(`"industry" isn't in this upload`))).toBe(true);
  });

  it("accepts the rubric shape n8n Workflow B returns (captured from a test run)", () => {
    const sample = JSON.parse(fx("n8n-rubric-sample.json")) as Rubric;
    expect(validateRubric(sample, avail)).toEqual([]);
  });

  it("requires unknown/unclear escape options", () => {
    const r = structuredClone(fallbackRubric(demo.positioning, avail));
    delete r.questions.role.criteria.unknown;
    expect(validateRubric(r, avail)).toContain(`role: must offer "unknown"`);
  });
});

describe("tiers", () => {
  const p = parseCsv(fx("linkedin-connections.csv"));
  const contacts = toContacts(p.rows, p.mapping, NOW);
  const avail = availableFields(p.mapping);
  const rubric = fallbackRubric(demo.positioning, avail);
  const scored = contacts.map((c) => ({ c, a: mockAnswers(buildState(c, rubric), rubric) }));
  const tiers = (k = rubric.knobs) => scored.map(({ c, a }) => tierFor(c, a, rubric, k));

  it("empty title lands in Tier 2, never Rejected", () => {
    const t = tiers();
    contacts.forEach((c, i) => {
      if (!c.title) expect(t[i]).toBe("tier2");
    });
  });

  it("recruiters and students are rejected", () => {
    const t = tiers();
    expect(t[contacts.findIndex((c) => c.name === "Kevin Brandt")]).toBe("rejected");
    expect(t[contacts.findIndex((c) => c.name === "Emily Chen")]).toBe("rejected");
  });

  it("explains every tier with a reason", () => {
    scored.forEach(({ c, a }) => {
      const e = explainTier(c, a, rubric, rubric.knobs);
      expect(e.tier).toBe(tierFor(c, a, rubric, rubric.knobs));
      expect(e.reason.length).toBeGreaterThan(10);
    });
    const kevin = scored.find(({ c }) => c.name === "Kevin Brandt")!;
    expect(explainTier(kevin.c, kevin.a, rubric, rubric.knobs).reason).toMatch(/never-target/);
  });

  it("knob changes recompute from stored answers (pure function)", () => {
    const loose = tiers();
    const strict = tiers({ ...rubric.knobs, strictness: 0.99, tier2_floor: 0.99 });
    const count = (t: string[]) => t.filter((x) => x === "tier1").length;
    expect(count(strict)).toBeLessThanOrEqual(count(loose));
    expect(count(loose)).toBeGreaterThan(0);
  });
});
