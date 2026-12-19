# Connection Scorer

Give it a sender and any contact list. It tells you who on the list is worth messaging first.

The sender is the person doing the outreach (often a client I ghostwrite for). The app reads their LinkedIn profile and company page, works out who they sell to, and turns that into a scoring rubric. Every contact in the list is then scored against that rubric and sorted into tiers.

Inspired by Ruben Hassid's LinkedIn Radar (jev.rubenhassid.ai). This version starts from the sender, not from a hand-filled ICP, and accepts any CSV.

## Walkthrough

The screenshots below are a real run (live Jev scoring, Claude-written rubric) with the built-in fictional sender and the fictional contacts in `fixtures/linkedin-connections.csv`.

### 1. Sender

Paste the sender's LinkedIn profile URL. An n8n workflow (Apify + Claude) reads the profile and their current company page. No n8n? Use the demo sender or type the positioning by hand.

![Sender step](docs/1-sender.png)

### 2. Positioning

The app drafts who the sender is, what they sell, who they serve and their niche, plus target titles, target industries and never-targets. Everything is editable. The scoring rules are built from these fields.

![Positioning step](docs/2-positioning.png)

### 3. Contacts

Drop any CSV: LinkedIn Connections, Sales Navigator, Apollo, Clay, HubSpot, or a generic file. The app finds the header row, maps the columns and shows exactly which fields Jev will read. A job title column is the only requirement. The file stays in the browser.

![Contacts step](docs/3-contacts.png)

Then a second n8n workflow has Claude turn the positioning into a scoring rubric. The app validates it (`lib/rubric/validate.ts`) and falls back to a deterministic rubric (`lib/rubric/fallback.ts`) if n8n is down or returns something invalid.

### 4. Results

[Jev](https://typesafe.ai) answers five fixed questions per contact: role, company type, never-target, big public brand, and fit. Tiers come from those answers in plain code (`lib/tiers.ts`). Here: 30 contacts scored in 23 seconds, with Jev costing under a cent.

The optional company check works out what each Tier 1 and 2 company actually does (catching software vendors, consultancies and recruiters behind neutral names) and re-scores those rows. Tuning sliders re-sort locally with no new model calls, and the list exports to CSV.

![Results](docs/4-results.png)

Every row explains its tier, with Jev's raw answers next to it:

![Why this tier](docs/5-why-this-tier.png)

## What data leaves the browser

Jev only ever sees `title`, `company`, `industry`, `location`, `connected_for`, `name_suffixes` and `company_kind`, and only the ones the uploaded file has. **Names, emails and profile URLs never leave the browser.** The company check sends company names and one sample title per company.

Jev runs inside this app's `/api/score` route, not in n8n, so contact lists never land in n8n's execution history. Run history is kept in the browser (IndexedDB). There is no database.

## Run it locally

Node 20.9+.

```bash
npm install
npm run dev   # http://localhost:3000
```

With no environment variables, it runs end to end in **mock mode**: the "Use demo sender" button fills the positioning, the fallback rubric is used, and scoring returns deterministic mock answers. Try it with `fixtures/linkedin-connections.csv` (30 fictional contacts).

For real scoring, create `.env.local`:

| Variable | Needed for |
|---|---|
| `TYPESAFE_API_KEY` | Real Jev scoring (otherwise mock mode) |
| `N8N_BASE_URL` | Sender lookup, Claude-written rubric, company check (default `http://localhost:5678`) |
| `N8N_WEBHOOK_SECRET` | Sent as `x-webhook-secret` when the webhooks use Header Auth |

The n8n workflows aren't in this repo yet. Without them, use the demo sender or type the positioning by hand. The fallback rubric covers the rest.

## Cost and speed

- Scoring: about 1,800 tokens per contact, roughly **$0.08 per 1,000 contacts** on Jev. The app shows an estimate before each run.
- Sender lookup: about 50 seconds and under $0.01 per sender (Apify + Claude). Cached per URL in the browser.
- Throughput: batches of 50, three batches at a time from the browser, eight parallel Jev calls per batch.

## Does it score correctly?

`scripts/reliability-check.mts` re-answers a stratified sample of Jev-scored contacts with Claude Sonnet, blind, on the same rubric, and compares the tiers. On a client's 505-contact list: 80% exact tier agreement, 100% within one tier, and no contact two or more tiers apart. Details are in [SPEC.md](SPEC.md).

## Tests

```bash
npm test   # vitest: CSV detection, tiers, rubric validation, company check
```

## Stack

Next.js 16 (App Router), TypeScript, Tailwind 4, Jev (TypeSafe.ai), n8n with Apify and Claude.

## Status

Proof of concept. The API routes reject cross-site calls, but there is no rate limiting or auth yet, so don't deploy it publicly with a real Jev key as is.
