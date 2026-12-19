// One validator for rubrics from n8n, from the fallback builder, and from the
// browser before /api/score. Returns a list of errors; empty = valid.
import { JEV_FIELDS, QUESTION_IDS, type JevField, type Question, type Rubric } from "../types";

const EXPECTED_TYPES: Record<(typeof QUESTION_IDS)[number], Question["type"]> = {
  role: "choice",
  company_type: "choice",
  disqualified: "noul",
  is_big_public_brand: "noul",
  fit: "score",
};

function validateQuestion(id: string, q: Question, available: JevField[]): string[] {
  const errs: string[] = [];
  if (!q.instructions || typeof q.instructions !== "string") errs.push(`${id}: instructions missing`);
  if (!Array.isArray(q.fields) || q.fields.length === 0) errs.push(`${id}: must read at least one field`);
  for (const f of q.fields ?? []) {
    if (!(JEV_FIELDS as readonly string[]).includes(f)) errs.push(`${id}: field "${f}" is outside the contract`);
    else if (!available.includes(f)) errs.push(`${id}: field "${f}" isn't in this upload`);
  }
  if (q.type === "choice") {
    const n = Object.keys(q.criteria ?? {}).length;
    if (n < 2 || n > 255) errs.push(`${id}: choice needs 2–255 options (has ${n})`);
  } else if (q.type === "score") {
    const n = Array.isArray(q.criteria) ? q.criteria.length : 0;
    if (n < 2 || n > 10) errs.push(`${id}: score needs 2–10 levels (has ${n})`);
  } else if (q.type === "noul") {
    if (q.criteria && (typeof q.criteria.true !== "string" || typeof q.criteria.false !== "string")) {
      errs.push(`${id}: noul criteria must be {true, false}`);
    }
  } else {
    errs.push(`${id}: unknown type`);
  }
  return errs;
}

export function validateRubric(r: Rubric, available: JevField[]): string[] {
  if (!r || !r.questions) return ["rubric: missing questions"];
  const errs: string[] = [];
  for (const id of QUESTION_IDS) {
    const q = r.questions[id] as Question | undefined;
    if (!q) {
      errs.push(`${id}: missing`);
      continue;
    }
    if (q.type !== EXPECTED_TYPES[id]) errs.push(`${id}: must be ${EXPECTED_TYPES[id]}`);
    errs.push(...validateQuestion(id, q, available));
  }
  const roleOpts = Object.keys(r.questions.role?.criteria ?? {});
  const typeOpts = Object.keys(r.questions.company_type?.criteria ?? {});
  if (roleOpts.length && !roleOpts.includes("unknown")) errs.push(`role: must offer "unknown"`);
  if (typeOpts.length && !typeOpts.includes("unclear")) errs.push(`company_type: must offer "unclear"`);
  if (!r.target_roles?.length) errs.push("target_roles: empty");
  for (const t of r.target_roles ?? []) if (!roleOpts.includes(t)) errs.push(`target_roles: "${t}" isn't a role option`);
  for (const t of r.preferred_industries ?? []) if (!typeOpts.includes(t)) errs.push(`preferred_industries: "${t}" isn't a company_type option`);
  const k = r.knobs;
  if (!k) errs.push("knobs: missing");
  else {
    for (const key of ["strictness", "tier2_floor", "big_brand_max", "disqualified_reject", "disqualified_max_tier1"] as const) {
      if (typeof k[key] !== "number" || k[key] < 0 || k[key] > 1) errs.push(`knobs.${key}: must be 0–1`);
    }
    if (k.tier2_floor > k.strictness) errs.push("knobs: tier2_floor must be ≤ strictness");
  }
  return errs;
}
