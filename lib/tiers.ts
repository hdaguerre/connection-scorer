// Pure tier math. Runs in the browser on stored answers, so knob changes never
// trigger new Jev calls. explainTier also says which rule decided the tier.
import type { Contact, Knobs, Rubric, RowAnswers, Tier } from "./types";

export const TIER_ORDER: Tier[] = ["tier1", "tier2", "tier3", "rejected"];
export const TIER_LABEL: Record<Tier, string> = {
  tier1: "Tier 1",
  tier2: "Tier 2",
  tier3: "Tier 3",
  rejected: "Rejected",
};

const demote = (t: Tier): Tier => (t === "tier1" ? "tier2" : t === "tier2" ? "tier3" : t);
const pct = (n: number) => `${Math.round(n * 100)}%`;
const pretty = (s: string) => s.replaceAll("_", " ");

export interface TierExplanation {
  tier: Tier;
  reason: string;
}

export function explainTier(contact: Contact, a: RowAnswers, rubric: Rubric, k: Knobs): TierExplanation {
  // Empty title: Jev can't judge the role or disqualifiers, so park it for review.
  if (!contact.title.trim()) {
    return { tier: "tier2", reason: "No job title, so the role can't be judged. Parked in Tier 2 for a manual look." };
  }

  const disq = a.disqualified.noul;
  if (disq >= k.disqualified_reject) {
    return { tier: "rejected", reason: `Matches a never-target (${pct(disq)}, rejects at ${pct(k.disqualified_reject)}).` };
  }

  const role = a.role.choice;
  const p = a.role.probabilities[role] ?? a.role.confidence;
  const isTarget = rubric.target_roles.includes(role);
  const type = a.company_type.choice;
  const focus = k.industry_focus;
  const industryOk = focus.length === 0 || focus.includes(type) || type === "unclear";
  const big = a.is_big_public_brand.noul;
  const bigOk = !k.skip_big_brands || big < k.big_brand_max;

  let tier: Tier = "tier3";
  let reason: string;
  const misses: string[] = [];
  if (isTarget) {
    if (p < k.strictness) misses.push(`role confidence ${pct(p)} is under the ${pct(k.strictness)} strictness`);
    if (disq >= k.disqualified_max_tier1) misses.push(`never-target signal at ${pct(disq)}`);
    if (!bigOk) misses.push(`looks like a big public brand (${pct(big)})`);
    if (!industryOk) misses.push(`company type "${pretty(type)}" is outside the industry focus`);
  }

  if (isTarget && misses.length === 0) {
    tier = "tier1";
    reason = `Target role (${pretty(role)}, ${pct(p)}) at a ${type === "unclear" ? "company with no clear industry" : pretty(type) + " company"}, with no red flags.`;
  } else if (isTarget && p >= k.tier2_floor) {
    tier = "tier2";
    reason = `Target role (${pretty(role)}), but ${misses.join("; ")}.`;
  } else if (role === "unknown" && focus.includes(type)) {
    tier = "tier2";
    reason = `Role unclear from the title, but the company looks like ${pretty(type)}.`;
  } else if (k.include_adjacent_execs && role === "other_executive" && industryOk) {
    tier = "tier2";
    reason = `Adjacent executive (not a target title) at a company in focus.`;
  } else if (isTarget) {
    reason = `Target role but low confidence: ${misses.join("; ")}.`;
  } else {
    reason = `Role "${pretty(role)}" isn't a target${industryOk ? "" : `, and "${pretty(type)}" is outside the industry focus`}.`;
  }

  if (a.fit.score < k.min_fit && tier !== "tier3") {
    tier = demote(tier);
    reason += ` Dropped one tier: fit ${a.fit.score.toFixed(1)} is under the minimum ${k.min_fit}.`;
  }
  return { tier, reason };
}

export function tierFor(contact: Contact, a: RowAnswers, rubric: Rubric, k: Knobs): Tier {
  return explainTier(contact, a, rubric, k).tier;
}

export function rankKey(tier: Tier, a?: RowAnswers): [number, number] {
  return [TIER_ORDER.indexOf(tier), -(a?.fit.score ?? -1)];
}
