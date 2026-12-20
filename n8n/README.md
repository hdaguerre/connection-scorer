# n8n workflows

The source of the four workflows the app calls, written with the n8n Workflow SDK.

| File | Webhook | What it does |
|---|---|---|
| `connection-scorer-sender.sdk.js` | `POST /webhook/connection-scorer/sender` | Fetches the sender's LinkedIn profile and company page (Apify), then Claude infers the positioning. About 50 seconds and under $0.01 per sender |
| `connection-scorer-rubric.sdk.js` | `POST /webhook/connection-scorer/rubric` | Claude writes the scoring criteria; a Code node assembles the exact rubric shape the app validates. About 16 seconds |
| `connection-scorer-companies.sdk.js` | `POST /webhook/connection-scorer/companies` | Works out what each Tier 1 and 2 company does: cache (n8n Data Table), then Claude from knowledge in batches of 25, then a LinkedIn lookup for the ones it doesn't know. Results are cached and shared across senders |
| `connection-scorer-eval.sdk.js` | `POST /webhook/connection-scorer/eval` | Claude Sonnet answers the rubric blind for a sample. Driven by `scripts/reliability-check.mts` |

Contact lists never go through n8n. These workflows only receive the sender's public profile, the positioning, and company names with one sample title each.

## Set up

1. Create each workflow from its file (n8n MCP: `validate_workflow`, then `create_workflow_from_code`).
2. Replace the placeholders: `YOUR_ANTHROPIC_CREDENTIAL_ID`, `YOUR_APIFY_CREDENTIAL_ID`, `YOUR_DATA_TABLE_ID` (a Data Table for the company cache) and `YOUR_PROFILE_FETCH_WORKFLOW_ID`.
3. The sender workflow calls a separate "LinkedIn Profile Fetch" sub-workflow that isn't in this repo. Any workflow that takes a profile URL and returns the profile works.
4. Before putting n8n online, turn on Header Auth on the webhooks and set `N8N_WEBHOOK_SECRET` in the app.

## Gotchas

- **Claude Sonnet in n8n:** set Thinking Mode to Adaptive and leave temperature unset, or the model rejects the call.
- **Sub-workflows must be published** before a workflow that calls them can be published.
- **Company kinds are sender-neutral on purpose**, so the cache is shared. Whether a kind is a never-target is decided by each sender's rules.
