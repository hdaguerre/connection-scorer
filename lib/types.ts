// Shared types. Browser and server both import from here.

/** Columns we try to find in any contacts CSV. */
export type CanonicalField =
  | "name"
  | "first_name"
  | "last_name"
  | "title"
  | "company"
  | "url"
  | "email"
  | "industry"
  | "location"
  | "connected_on";

export type Mapping = Partial<Record<CanonicalField, string>>;

/** Fields Jev is allowed to read. Everything else is computed in code or never sent. */
export const JEV_FIELDS = [
  "title",
  "company",
  "name_suffixes",
  "connected_for",
  "industry",
  "location",
  "company_kind", // filled by the company check (n8n), never read from the CSV
] as const;
export type JevField = (typeof JEV_FIELDS)[number];

export interface Contact {
  id: string;
  name: string;
  title: string;
  company: string;
  url: string;
  email: string;
  industry: string;
  location: string;
  name_suffixes: string;
  connected_for: string; // "under 1 year" | "1–3 years" | "3+ years" | ""
  company_kind: string; // e.g. "software_product_vendor: data platform for wealth managers"
}

/** One company's answer from the n8n company check. */
export interface CompanyInfo {
  kind: string;
  what_they_do: string;
  source: string; // knowledge | linkedin | unknown | cache:<source>
}

export interface Positioning {
  who_they_are: string;
  what_they_sell: string;
  who_they_serve: string;
  niche: string;
  target_titles: string[];
  target_industries: string[];
  anti_targets: string[];
}

export interface SenderProfile {
  url: string;
  name: string;
  headline: string;
  company_name: string;
  company_url?: string;
  company_description?: string;
  company_only_from_profile?: boolean; // true when no company page was found
}

// ---- Jev question spec (our superset: `fields` is ours, stripped before sending) ----

export interface ChoiceQuestion {
  type: "choice";
  instructions: string;
  criteria: Record<string, string | null>;
  fields: JevField[];
}
export interface ScoreQuestion {
  type: "score";
  instructions: string;
  criteria: string[];
  fields: JevField[];
}
export interface NoulQuestion {
  type: "noul";
  instructions: string;
  criteria?: { true: string; false: string };
  fields: JevField[];
}
export type Question = ChoiceQuestion | ScoreQuestion | NoulQuestion;

export interface RubricQuestions {
  role: ChoiceQuestion;
  company_type: ChoiceQuestion;
  disqualified: NoulQuestion;
  is_big_public_brand: NoulQuestion;
  fit: ScoreQuestion;
}
export const QUESTION_IDS = [
  "role",
  "company_type",
  "disqualified",
  "is_big_public_brand",
  "fit",
] as const;

export interface Knobs {
  strictness: number; // Tier 1 min probability of a target role
  tier2_floor: number; // Tier 2 min probability of a target role
  include_adjacent_execs: boolean;
  skip_big_brands: boolean;
  big_brand_max: number;
  disqualified_reject: number;
  disqualified_max_tier1: number;
  industry_focus: string[]; // company_type option keys; empty = no filter
  min_fit: number; // fit score floor (0..levels-1); rows below drop one tier
}

export interface Rubric {
  questions: RubricQuestions;
  target_roles: string[]; // role option keys that count as targets
  preferred_industries: string[]; // company_type option keys
  knobs: Knobs;
  rationale?: string; // n8n's two-sentence explanation, shown in Methods
}

// ---- Jev answers ----

export interface ChoiceAnswer {
  type: "choice";
  choice: string;
  probabilities: Record<string, number>;
  confidence: number;
}
export interface ScoreAnswer {
  type: "score";
  score: number;
  legend: Record<string, string>;
  probabilities: Record<string, number>;
  confidence: number;
}
export interface NoulAnswer {
  type: "noul";
  noul: number;
}

export interface RowAnswers {
  role: ChoiceAnswer;
  company_type: ChoiceAnswer;
  disqualified: NoulAnswer;
  is_big_public_brand: NoulAnswer;
  fit: ScoreAnswer;
}

export interface ScoredRow {
  id: string;
  answers?: RowAnswers;
  latency_ms: number;
  input_tokens: number;
  error?: string;
}

export type Tier = "tier1" | "tier2" | "tier3" | "rejected";
