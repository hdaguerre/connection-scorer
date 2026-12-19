// Deterministic positioning → rubric, used when the n8n rubric webhook isn't
// configured or fails. n8n (Workflow B) writes better criteria; this keeps the
// app usable offline and defines the shape n8n must return.
import type { JevField, Knobs, Positioning, Rubric } from "../types";

export const slug = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "x";

export const DEFAULT_KNOBS: Knobs = {
  strictness: 0.7,
  tier2_floor: 0.5,
  include_adjacent_execs: true,
  skip_big_brands: true,
  big_brand_max: 0.5,
  disqualified_reject: 0.7,
  disqualified_max_tier1: 0.3,
  industry_focus: [],
  min_fit: 1,
};

const pick = (available: JevField[], wanted: JevField[]) => wanted.filter((f) => available.includes(f));

export function fallbackRubric(p: Positioning, available: JevField[]): Rubric {
  const roleCriteria: Record<string, string | null> = {};
  for (const t of p.target_titles) roleCriteria[slug(t)] = `The title is ${t} or a clear equivalent.`;
  roleCriteria.other_executive = "A senior executive or owner title that isn't one of the target roles.";
  roleCriteria.not_executive = "An individual contributor, manager, student, or other non-executive title.";
  roleCriteria.unknown = "Use when the title is empty or too vague to tell the role.";

  const typeCriteria: Record<string, string | null> = {};
  for (const i of p.target_industries) typeCriteria[slug(i)] = `The company works in ${i}.`;
  for (const [k, v] of Object.entries({
    professional_services: "Consulting, agencies, legal, accounting.",
    tech_or_software: "Software, SaaS, IT.",
    finance: "Banking, investment, insurance.",
    healthcare: "Hospitals, clinics, pharma, health tech.",
    education_or_nonprofit: "Schools, universities, non-profits, government.",
    other: "A clear industry that isn't listed.",
    unclear: "The company name and title carry no industry signal.",
  })) {
    if (!(k in typeCriteria)) typeCriteria[k] = v;
  }

  const roleFields = pick(available, ["title", "name_suffixes"]);
  const companyFields = pick(available, ["company", "title", "industry"]);
  const typeFields = pick(available, ["company", "title", "industry", "company_kind"]);
  const disqFields = pick(available, ["title", "name_suffixes", "company", "company_kind"]);
  const fitFields = pick(available, ["title", "company", "industry", "location", "name_suffixes", "company_kind"]);

  return {
    questions: {
      role: {
        type: "choice",
        instructions: "Which role does this person hold, judging only from their job title? Answer \"unknown\" when the title is empty or too vague.",
        criteria: roleCriteria,
        fields: roleFields.length ? roleFields : ["title"],
      },
      company_type: {
        type: "choice",
        instructions: "What kind of company is this, judging from the company name, job title, and company_kind when present? Answer \"unclear\" when there is no industry signal.",
        criteria: typeCriteria,
        fields: typeFields.length ? typeFields : ["title"],
      },
      disqualified: {
        type: "noul",
        instructions: `This person matches one of these disqualifiers: ${p.anti_targets.join("; ") || "none"}.`,
        fields: disqFields.length ? disqFields : ["title"],
      },
      is_big_public_brand: {
        type: "noul",
        instructions: "The company is a well-known large public corporation.",
        fields: companyFields.length ? companyFields : ["title"],
      },
      fit: {
        type: "score",
        instructions: `How well does this person match the buyer described here? Sender sells: ${p.what_they_sell}. Serves: ${p.who_they_serve}. Niche: ${p.niche}.`,
        criteria: ["No fit", "Weak fit", "Plausible buyer", "Strong fit", "Bullseye"],
        fields: fitFields.length ? fitFields : ["title"],
      },
    },
    target_roles: p.target_titles.map(slug),
    preferred_industries: p.target_industries.map(slug),
    knobs: { ...DEFAULT_KNOBS, industry_focus: p.target_industries.map(slug) },
  };
}
