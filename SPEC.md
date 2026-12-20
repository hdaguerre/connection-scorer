# connection-scorer: POC spec (v2, sender-first)

Baseline: Ruben Hassid's "LinkedIn Radar" (jev.rubenhassid.ai).
v2 (2026-09-29): the user pastes the **sender's** LinkedIn URL (often a ghostwriting client). The app infers their positioning, the user edits it, and a hidden rubric scores **any** contacts CSV.

## What's different from Ruben's app

| | Ruben | This POC |
|---|---|---|
| ICP input | User fills a bracketed config by hand | Inferred from the sender's profile + company page (Apify + Claude in n8n), then edited on screen |
| Input list | LinkedIn Connections + Invitations only | Any CSV (LinkedIn, Sales Nav, Apollo, Clay, HubSpot, generic), auto-mapped |
| Rubric | Fully exposed Classifier Studio | Hidden, generated from the positioning. Read-only "Methods" drawer |
| Controls | Sliders for every rule | Knobs pre-set from the positioning, tucked into a collapsed "Tuning" panel |
| Ranking | Enrichment-based | `fit` Score question (5 levels) from who_they_serve + niche |
| Cut | — | Invitations tab, contact enrichment, Studio editor, avatar grid |

## Flow
1. **Sender**: profile URL → `/api/sender` → n8n Workflow A → `{sender, positioning}`. Cached in IndexedDB by URL. Without n8n: demo sender or fill by hand.
2. **Positioning**: editable who_they_are / what_they_sell / who_they_serve / niche, plus chips for target_titles, target_industries and anti_targets.
3. **Contacts**: drop any CSV. Finds the header row (skips LinkedIn's "Notes:" preamble), detects the preset, auto-maps columns, and shows a mapping bar to fix them. Title is required.
4. **Rubric**: `/api/rubric` → n8n Workflow B, or the deterministic fallback (`lib/rubric/fallback.ts`). Validated by `lib/rubric/validate.ts` either way.
5. **Run**: Run button with a cost estimate. `/api/score` takes batches of 50, the browser runs 3 at a time, and the server runs 8 in parallel per batch. Pause/Resume. Only Jev contract fields leave the browser.
6. **Results**: tiers, filters, table, CSV export. Knob changes recompute locally with no new Jev calls.

## Field contract
Jev may read only `title`, `company`, `name_suffixes`, `connected_for`, `industry`, `location`, and `company_kind` (filled by the company check), and only the ones this upload actually has. Names, emails and URLs never leave the browser. The company check sends only company names plus one sample title per company to n8n.

## Rubric contract (Workflow B must return exactly this shape)
See `lib/types.ts` → `Rubric`. Fixed question ids:
- `role`: choice over target titles + other_executive / not_executive / unknown
- `company_type`: choice over target industries + generic buckets + unclear
- `disqualified`: noul from anti_targets
- `is_big_public_brand`: noul
- `fit`: score, 2–10 levels

Plus `target_roles`, `preferred_industries` and `knobs`. Each question lists the `fields` it reads.

## Tiers (`lib/tiers.ts`)
- **Empty title**: always Tier 2.
- **Rejected**: disqualified ≥ 0.7.
- **Tier 1**: target role with p ≥ strictness, disqualified < 0.3, not a big brand, and industry in focus or unclear.
- **Tier 2**: target role with p ≥ tier2_floor, an unknown role at an in-focus industry, or an adjacent exec when that toggle is on.
- **Tier 3**: everything else.
- **fit below min_fit**: the row drops one tier.

## Architecture
- Next.js 16 App Router, TypeScript, Tailwind 4. No database; the browser keeps state in IndexedDB.
- Jev runs in `/api/score` via plain `fetch`, not in n8n. Two reasons: n8n would keep every client's contact list in its execution history, and the app route handles volume better. Mock mode when `TYPESAFE_API_KEY` is unset.
- The API routes reject cross-origin calls. **Before deploying to Vercel, add real access control** (a shared password or Vercel auth).
- n8n handles the once-per-sender thinking (Apify + Claude). See `n8n/README.md` at the repo root. Webhooks use no auth, matching Hernan's other local workflows. All executions are saved, since only positioning and profile data go through n8n.

## Env (`.env.local`, never committed)
- Required: `TYPESAFE_API_KEY`.
- Optional: `N8N_BASE_URL` (default `http://localhost:5678`), and `N8N_WEBHOOK_SECRET` (sent as `x-webhook-secret` once the webhooks get Header Auth before deploy).

## Status
- [x] Steps 1–2: scaffold, CSV detection, scoring (mock + real Jev), tiers, results, export, tuning.
- [x] Step 3: Workflow B live. Claude-written rubric in ~16 s. The 30 fixture contacts tier the way a human would; ~1,800 tokens per row ≈ $0.08 per 1k contacts.
- [x] Step 4: Workflow A live. Reuses LinkedIn Profile Fetch + HarvestAPI `linkedin-company`; ~50 s and <$0.01 per sender. Tested on a public profile.
- [x] Results UX: same look as my ABM targeting app (target list creation, enrichment, scoring, positioning and offer advice), a "why this tier" panel, re-score from Results, Tuning vs Filters.
- [x] Reliability checks (Sonnet 5.5, blind): 93% tier agreement on 170 Tier 1 CEOs. On a client's 505-contact list across all tiers: 77% exact / 94% within one step. Jev's main error: vendors, integrators and recruiters behind neutral company names.
- [x] Company check (toggle, default on): Tier 1+2 companies → n8n (cache → Sonnet knowledge → LinkedIn fallback) → `company_kind` → re-score those contacts. On that list it removed every vendor/integrator/recruiter leak (0 big disagreements of that type, down from 6). Never-target agreement rose 93% → 95% and within-one-step 94% → 97%. Exact tier agreement stayed at 77%: the remaining gap is rules wording (e.g. "Director … leading the whole function" can't be judged from a title).
- [x] Run history: every run kept in IndexedDB (Past runs on the Sender step), v1 "last" run migrated.
- [x] Rules prompt tightened (2026-09-30): criteria decidable from literal field text, explicit Director/Head/VP handling per role, anti-targets never widened. Same client benchmark (software vendors as prospects): **80% exact / 100% within one step / 0 big disagreements** (was 77% / 94% / 9). Tier 2 agreement 59% → 74%.
- [ ] Tier 2 is still the least stable (74%), and Jev rejects a little more than Sonnet (7 of 50 Rejected are Tier 3 for Sonnet). Next lever: fit-level wording, then a hand check of 20 rows.
- [ ] Step 5: 3 real senders + a real CSV, hand-check 20 rows, then Vercel (n8n reachable online + webhook auth)

## Run locally
```
npm install
npm run dev      # http://localhost:3000
npm test
```
