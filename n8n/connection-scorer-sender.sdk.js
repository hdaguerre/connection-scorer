// n8n Workflow SDK source for "Connection Scorer · sender → positioning".
// Reuses a "LinkedIn Profile Fetch" sub-workflow (YOUR_PROFILE_FETCH_WORKFLOW_ID) unchanged.
import { workflow, node, trigger, ifElse, languageModel, outputParser, expr } from '@n8n/workflow-sdk';

const webhook = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {
    name: 'Webhook',
    parameters: { httpMethod: 'POST', path: 'connection-scorer/sender', responseMode: 'responseNode', options: {} }
  }
});

const fetchProfile = node({
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.3,
  config: {
    name: 'Fetch Sender Profile',
    parameters: {
      source: 'database',
      workflowId: { __rl: true, mode: 'id', value: 'YOUR_PROFILE_FETCH_WORKFLOW_ID', cachedResultName: 'LinkedIn Profile Fetch' },
      workflowInputs: {
        mappingMode: 'defineBelow',
        value: {
          query: expr('{{ $json.body.sender_url }}'),
          fields: expr('{{ ["firstName","lastName","headline","about","currentPosition","experience","location","topSkills","recentActivity"] }}')
        },
        matchingColumns: [],
        schema: [
          { id: 'query', displayName: 'query', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'string' },
          { id: 'fields', displayName: 'fields', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true, type: 'array' }
        ]
      },
      mode: 'once',
      options: { waitForSubWorkflow: true }
    }
  }
});

const found = ifElse({
  version: 2.3,
  config: {
    name: 'Profile Found?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [{ leftValue: expr('{{ $json.found }}'), rightValue: true, operator: { type: 'boolean', operation: 'true' } }],
        combinator: 'and'
      }
    }
  }
});

const notFound = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Not Found',
    parameters: {
      respondWith: 'json',
      responseBody: '{ "error": "Could not read that LinkedIn profile. Check the URL, or fill the positioning by hand." }',
      options: { responseCode: 422 }
    }
  }
});

const fetchCompany = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Fetch Company',
    alwaysOutputData: true, // no company found must still reach Claude, which infers from the profile alone
    onError: 'continueRegularOutput',
    parameters: {
      method: 'POST',
      url: 'https://api.apify.com/v2/acts/harvestapi~linkedin-company/run-sync-get-dataset-items',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpQueryAuth',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ $json.currentPosition && $json.currentPosition.companyLinkedinUrl ? { companies: [$json.currentPosition.companyLinkedinUrl] } : { searches: [($json.currentPosition && $json.currentPosition.company) || $json.headline || "unknown"] } }}'),
      options: { timeout: 120000, response: { response: { neverError: true } } }
    },
    credentials: { httpQueryAuth: { id: 'YOUR_APIFY_CREDENTIAL_ID', name: 'Apify API' } }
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
    name: 'Positioning Schema',
    parameters: {
      schemaType: 'manual',
      inputSchema: `{
  "type": "object",
  "required": ["who_they_are", "what_they_sell", "who_they_serve", "niche", "target_titles", "target_industries", "anti_targets"],
  "properties": {
    "who_they_are": { "type": "string" },
    "what_they_sell": { "type": "string" },
    "who_they_serve": { "type": "string" },
    "niche": { "type": "string" },
    "target_titles": { "type": "array", "minItems": 2, "maxItems": 10, "items": { "type": "string" } },
    "target_industries": { "type": "array", "maxItems": 8, "items": { "type": "string" } },
    "anti_targets": { "type": "array", "minItems": 3, "maxItems": 10, "items": { "type": "string" } }
  }
}`
    }
  }
});

const infer = node({
  type: '@n8n/n8n-nodes-langchain.chainLlm',
  version: 1.9,
  config: {
    name: 'Infer Positioning',
    executeOnce: true,
    parameters: {
      promptType: 'define',
      text: expr(`SENDER PROFILE:
{{ JSON.stringify($('Fetch Sender Profile').first().json, null, 1).slice(0, 12000) }}

SENDER'S CURRENT COMPANY (may be empty if not found):
{{ (() => { const c = $('Fetch Company').first().json || {}; return JSON.stringify({ name: c.name, tagline: c.tagline, description: c.description, industries: c.industries, specialities: c.specialities, employeeCount: c.employeeCount, companyType: c.companyType, website: c.website, hq: ((c.locations || []).find(l => l.headquarter) || {}).parsed }, null, 1).slice(0, 6000); })() }}`),
      hasOutputParser: true,
      messages: {
        messageValues: [
          {
            type: 'SystemMessagePromptTemplate',
            message: `You read a LinkedIn sender's profile and current company, and infer who they sell to, so their contact list can be qualified.
Write from the sender's commercial point of view:
- who_they_are: one sentence, their role and background.
- what_they_sell: one sentence, the concrete offer (service, product, engagement type).
- who_they_serve: one sentence, the buyer: role, company type, size or stage, geography when evident.
- niche: one sentence, the specific situation or trigger that makes someone buy.
- target_titles: the job titles of the BUYERS (not the sender's own title), 2-10 short titles, most important first.
- target_industries: industries the buyers work in, short labels. Empty if the sender is industry-agnostic.
- anti_targets: kinds of contacts to exclude: typically recruiters, students, job seekers, vendors or agencies pitching the sender, and the sender's own competitors or peers. Add ones specific to this sender.
Base everything on evidence in the profile and company. When evidence is thin, make the most plausible inference and keep it specific. Plain English, no marketing language.`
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
    name: 'Assemble Response',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const body = $('Webhook').first().json.body || {};
const p = $('Fetch Sender Profile').first().json || {};
const co = $('Fetch Company').first().json || {};
const cp = p.currentPosition || {};
const hasCompany = !!(co && co.name);
return [{ json: {
  sender: {
    url: body.sender_url,
    name: [p.firstName, p.lastName].filter(Boolean).join(' ') || 'Unknown sender',
    headline: p.headline || '',
    company_name: co.name || cp.company || '',
    company_url: co.linkedinUrl || cp.companyLinkedinUrl || '',
    company_description: String(co.description || '').slice(0, 600),
    company_only_from_profile: !hasCompany
  },
  positioning: $input.first().json.output
} }];`
    }
  }
});

const respond = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: { name: 'Respond', parameters: { respondWith: 'firstIncomingItem', options: {} } }
});

export default workflow('connection-scorer-sender', 'Connection Scorer · sender → positioning')
  .add(webhook)
  .to(fetchProfile)
  .to(found
    .onTrue(fetchCompany.to(infer.to(assemble.to(respond))))
    .onFalse(notFound));
