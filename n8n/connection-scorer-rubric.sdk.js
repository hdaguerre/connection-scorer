// n8n Workflow SDK source for "Connection Scorer · positioning → rubric".
// Matches the published version: webhook auth none, Claude with adaptive thinking, company_kind aware.
import { workflow, node, trigger, languageModel, outputParser, expr } from '@n8n/workflow-sdk';

const webhook = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {
    name: 'Webhook',
    parameters: { httpMethod: 'POST', path: 'connection-scorer/rubric', responseMode: 'responseNode', options: {} }
  }
});

const model = languageModel({
  type: '@n8n/n8n-nodes-langchain.lmChatAnthropic',
  version: 1.5,
  config: {
    name: 'Claude',
    parameters: {
      model: { __rl: true, mode: 'id', value: 'claude-sonnet-5-5' },
      options: { maxTokensToSample: 8000, thinkingMode: 'adaptive', effort: 'low' }
    },
    credentials: { anthropicApi: { id: 'YOUR_ANTHROPIC_CREDENTIAL_ID', name: 'Anthropic account' } }
  }
});

const parser = outputParser({
  type: '@n8n/n8n-nodes-langchain.outputParserStructured',
  version: 1.3,
  config: {
    name: 'Rubric Draft Schema',
    parameters: {
      schemaType: 'manual',
      inputSchema: `{
  "type": "object",
  "required": ["roles", "other_executive", "not_executive", "unknown", "industries", "disqualified_instruction", "disqualified_true", "disqualified_false", "fit_instruction", "fit_levels", "knobs", "rationale"],
  "properties": {
    "roles": { "type": "array", "minItems": 1, "maxItems": 20, "items": { "type": "object", "required": ["label", "criterion"], "properties": { "label": { "type": "string" }, "criterion": { "type": "string" } } } },
    "other_executive": { "type": "string" },
    "not_executive": { "type": "string" },
    "unknown": { "type": "string" },
    "industries": { "type": "array", "maxItems": 20, "items": { "type": "object", "required": ["label", "criterion"], "properties": { "label": { "type": "string" }, "criterion": { "type": "string" } } } },
    "disqualified_instruction": { "type": "string" },
    "disqualified_true": { "type": "string" },
    "disqualified_false": { "type": "string" },
    "fit_instruction": { "type": "string" },
    "fit_levels": { "type": "array", "minItems": 5, "maxItems": 5, "items": { "type": "string" } },
    "knobs": {
      "type": "object",
      "required": ["strictness", "include_adjacent_execs", "skip_big_brands", "min_fit"],
      "properties": {
        "strictness": { "type": "number" },
        "include_adjacent_execs": { "type": "boolean" },
        "skip_big_brands": { "type": "boolean" },
        "min_fit": { "type": "number" }
      }
    },
    "rationale": { "type": "string" }
  }
}`
    }
  }
});

const draft = node({
  type: '@n8n/n8n-nodes-langchain.chainLlm',
  version: 1.9,
  config: {
    name: 'Draft Rubric',
    parameters: {
      promptType: 'define',
      text: expr('Sender positioning:\n{{ JSON.stringify($json.body.positioning, null, 2) }}'),
      hasOutputParser: true,
      messages: {
        messageValues: [
          {
            type: 'SystemMessagePromptTemplate',
            message: expr(`You design scoring rubrics for Jev, a classifier that reads ONE contact row at a time and answers typed questions with probabilities.
Jev will see only these fields of each contact, nothing else: {{ $json.body.available_fields.join(", ") }}.
Every criterion you write must be judgeable from those fields alone. Never refer to revenue, headcount, funding, tenure, activity or anything not in that list. If "industry" or "location" is absent, do not use them.
If "company_kind" is in the list, it is a verified label of what the contact's company does, e.g. "software_product_vendor: data platform for wealth managers" or "operating_company: regional bank". Kinds: software_product_vendor, it_services_or_dev_shop, consulting_or_integrator, marketing_or_lead_gen_agency, staffing_or_recruiting, investor_or_vc, government_or_public, nonprofit_or_education, operating_company, unknown. It is only present for some contacts. Use it in the industries, disqualified and fit criteria, and say what to do when it is absent.

Hard rules for every criterion:
- Decidable from the literal words of the fields. Never use conditions a title cannot show: scope of responsibility ("leading the whole function", "owns the budget"), team size, reporting line, company size, or how senior someone "really" is.
- For each target role, state explicitly whether Director-level titles count (e.g. "Director of Data Engineering counts" or "Director-level titles do not count; they are other_executive or not_executive"). Same for Head of X, VP of X and Lead titles when relevant.
- Anti-targets come only from the positioning's anti_targets list. Do not widen them. Map a company_kind to disqualified only when an anti_target clearly names that kind of company (e.g. "Competing consultancies and systems integrators" means consulting_or_integrator; it does not mean software_product_vendor). A narrower anti_target such as "data and AI software vendors" stays narrow: use what_they_do in company_kind to judge it, and never reject all software vendors because of it.

Given the sender positioning, produce:
- roles: one entry per target title the sender should reach. Merge obvious synonyms into one entry (e.g. "CEO" covers "Chief Executive Officer", "Founder & CEO"). label is short (e.g. "CEO"); criterion lists the title patterns that count, and near-misses that do not.
- other_executive / not_executive / unknown: criteria for the escape options. unknown = title empty, a slogan, or too vague to tell.
- industries: one entry per target industry; criterion says what company names, titles or company_kind values signal it.
- disqualified_instruction: one yes/no statement, phrased so YES means the contact matches an anti-target. Plus disqualified_true / disqualified_false descriptions.
- fit_instruction and 5 fit_levels ordered worst to best, each level concrete and specific to THIS sender (who would buy what they sell).
- knobs: strictness 0.6-0.85 (higher when titles are very specific), include_adjacent_execs (true when other senior leaders could plausibly buy), skip_big_brands (true unless the sender sells to enterprises), min_fit 0-2.
- rationale: two sentences on the choices, plain English.
Write criteria in plain, specific English. No marketing language.`)
          }
        ]
      }
    },
    subnodes: { model: model, outputParser: parser }
  }
});

const assemble = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Assemble Rubric',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `// Claude wrote the criteria text; this node owns the structure the app validates.
const body = $('Webhook').first().json.body || {};
const available = Array.isArray(body.available_fields) ? body.available_fields : ['title'];
const d = $input.first().json.output;

const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'x';
const pick = (wanted) => { const f = wanted.filter((x) => available.includes(x)); return f.length ? f : ['title']; };
const clamp = (n, lo, hi, dflt) => (typeof n === 'number' && isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt);
const RESERVED_ROLES = ['other_executive', 'not_executive', 'unknown'];

const roleCriteria = {};
const targetRoles = [];
for (const r of d.roles || []) {
  const k = slug(r.label);
  if (RESERVED_ROLES.includes(k) || roleCriteria[k]) continue;
  roleCriteria[k] = r.criterion;
  targetRoles.push(k);
}
roleCriteria.other_executive = d.other_executive;
roleCriteria.not_executive = d.not_executive;
roleCriteria.unknown = d.unknown;

const GENERIC = {
  professional_services: 'Consulting, agencies, legal, accounting.',
  tech_or_software: 'Software, SaaS, IT.',
  finance: 'Banking, investment, insurance.',
  healthcare: 'Hospitals, clinics, pharma, health tech.',
  education_or_nonprofit: 'Schools, universities, non-profits, government.',
  other: 'A clear industry that is not listed.',
  unclear: 'The company name and title carry no industry signal.'
};
const typeCriteria = {};
const preferred = [];
for (const i of d.industries || []) {
  const k = slug(i.label);
  if (k in GENERIC || typeCriteria[k]) continue;
  typeCriteria[k] = i.criterion;
  preferred.push(k);
}
for (const [k, v] of Object.entries(GENERIC)) typeCriteria[k] = v;

const levels = (d.fit_levels || []).slice(0, 10);
const rubric = {
  questions: {
    role: {
      type: 'choice',
      instructions: 'Which role does this person hold, judging only from their job title? Answer "unknown" when the title is empty or too vague.',
      criteria: roleCriteria,
      fields: pick(['title', 'name_suffixes'])
    },
    company_type: {
      type: 'choice',
      instructions: 'What kind of company is this, judging from the company name and job title' + (available.includes('industry') ? ' and the industry field' : '') + (available.includes('company_kind') ? ', and company_kind when present (it describes what the company does)' : '') + '? Answer "unclear" when there is no industry signal.',
      criteria: typeCriteria,
      fields: pick(['company', 'title', 'industry', 'company_kind'])
    },
    disqualified: {
      type: 'noul',
      instructions: d.disqualified_instruction,
      criteria: { true: d.disqualified_true, false: d.disqualified_false },
      fields: pick(['title', 'company', 'name_suffixes', 'company_kind'])
    },
    is_big_public_brand: {
      type: 'noul',
      instructions: 'The company is a well-known large public corporation.',
      fields: pick(['company'])
    },
    fit: {
      type: 'score',
      instructions: d.fit_instruction,
      criteria: levels,
      fields: pick(['title', 'company', 'industry', 'location', 'name_suffixes', 'company_kind'])
    }
  },
  target_roles: targetRoles,
  preferred_industries: preferred,
  knobs: {
    strictness: clamp(d.knobs && d.knobs.strictness, 0.5, 0.95, 0.7),
    tier2_floor: 0.5,
    include_adjacent_execs: !!(d.knobs && d.knobs.include_adjacent_execs),
    skip_big_brands: d.knobs ? d.knobs.skip_big_brands !== false : true,
    big_brand_max: 0.5,
    disqualified_reject: 0.7,
    disqualified_max_tier1: 0.3,
    industry_focus: preferred,
    min_fit: clamp(d.knobs && d.knobs.min_fit, 0, Math.max(0, levels.length - 1), 1)
  },
  rationale: d.rationale || ''
};
rubric.knobs.tier2_floor = Math.min(rubric.knobs.tier2_floor, rubric.knobs.strictness);
return [{ json: rubric }];`
    }
  }
});

const respond = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: { name: 'Respond', parameters: { respondWith: 'firstIncomingItem', options: {} } }
});

export default workflow('connection-scorer-rubric', 'Connection Scorer · positioning → rubric')
  .add(webhook)
  .to(draft)
  .to(assemble)
  .to(respond);
