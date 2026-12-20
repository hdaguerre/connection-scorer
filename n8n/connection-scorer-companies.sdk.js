// n8n Workflow SDK source for "Connection Scorer · company check".
// Matches the published version: cache in Data Table YOUR_DATA_TABLE_ID, Sonnet 5.5 from
// knowledge (25/call), HarvestAPI LinkedIn lookup for unknowns, body.refresh bypasses the
// cache, Claude steps retry 3x (added after a transient "Connection error." on 2026-09-30).
import { workflow, node, trigger, ifElse, languageModel, outputParser, expr } from '@n8n/workflow-sdk';

const TABLE = { __rl: true, mode: 'id', value: 'YOUR_DATA_TABLE_ID', cachedResultName: 'connection_scorer_company_kinds' };

const NORM = `const norm = (s) => String(s || '').normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase()
  .replace(/[.,'"()&]/g, ' ').replace(/\\b(inc|llc|ltd|corp|corporation|co|company|gmbh|sa|s a|plc|limited|srl|sas|bv|ag)\\b/g, ' ')
  .replace(/\\s+/g, ' ').trim();`;

const KINDS = '"software_product_vendor","it_services_or_dev_shop","consulting_or_integrator","marketing_or_lead_gen_agency","staffing_or_recruiting","investor_or_vc","government_or_public","nonprofit_or_education","operating_company","unknown"';
const KIND_LIST = `Kinds:
- software_product_vendor: sells its own software, SaaS, data or AI product
- it_services_or_dev_shop: builds software or runs IT for clients (custom dev, nearshore/offshore, managed services)
- consulting_or_integrator: management/tech consulting, systems integrators, implementation partners, advisory firms
- marketing_or_lead_gen_agency: marketing, advertising, SEO, lead generation, appointment setting
- staffing_or_recruiting: recruitment, staffing, talent solutions
- investor_or_vc: venture capital, private equity or angel firms whose business is investing in companies. NOT banks, insurers or asset managers.
- government_or_public: government bodies, public agencies, public universities
- nonprofit_or_education: non-profits, foundations, schools, private universities
- operating_company: any other business, including banks, asset managers, insurers, retailers, manufacturers, hospitals, utilities, logistics`;

const webhook = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: { name: 'Webhook', parameters: { httpMethod: 'POST', path: 'connection-scorer/companies', responseMode: 'responseNode', options: {} } }
});

const readCache = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: { name: 'Read Cache', executeOnce: true, alwaysOutputData: true, parameters: { resource: 'row', operation: 'get', dataTableId: TABLE, returnAll: true } }
});

const plan = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Plan Batches',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `// Dedupe the request against the cache; batch the rest for Claude (25 per call).
// body.refresh = true re-checks the requested companies even if cached.
${NORM}
const body = $('Webhook').first().json.body || {};
const STALE_MS = 30 * 24 * 3600 * 1000;
const cache = {};
if (!body.refresh) {
  for (const it of $input.all()) {
    const r = it.json;
    if (!r.name_key) continue;
    const fresh = r.kind !== 'unknown' || (Date.now() - new Date(r.checked_at || 0).getTime()) < STALE_MS;
    if (fresh) cache[r.name_key] = r;
  }
}
const seen = new Set();
const todo = [];
for (const c of body.companies || []) {
  const key = norm(c.name);
  if (!key || seen.has(key) || cache[key]) continue;
  seen.add(key);
  todo.push({ name_key: key, name: String(c.name).slice(0, 120), sample_title: String(c.sample_title || '').slice(0, 120) });
}
const out = [];
for (let i = 0; i < todo.length; i += 25) out.push({ json: { companies: todo.slice(i, i + 25) } });
return out.length ? out : [{ json: { companies: [] } }];`
    }
  }
});

const hasWork = ifElse({
  version: 2.3,
  config: {
    name: 'Anything To Check?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [{ leftValue: expr('{{ $json.companies.length }}'), rightValue: 0, operator: { type: 'number', operation: 'gt' } }],
        combinator: 'and'
      }
    }
  }
});

const claude = (name) =>
  languageModel({
    type: '@n8n/n8n-nodes-langchain.lmChatAnthropic',
    version: 1.5,
    config: {
      name,
      parameters: { model: { __rl: true, mode: 'id', value: 'claude-sonnet-5-5' }, options: { maxTokensToSample: 8000, thinkingMode: 'adaptive', effort: 'low' } },
      credentials: { anthropicApi: { id: 'YOUR_ANTHROPIC_CREDENTIAL_ID', name: 'Anthropic account' } }
    }
  });

const classify = node({
  type: '@n8n/n8n-nodes-langchain.chainLlm',
  version: 1.9,
  config: {
    name: 'Classify From Knowledge',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 3000,
    parameters: {
      promptType: 'define',
      text: expr('Classify each company. Return one entry per company, echoing its name_key.\n{{ JSON.stringify($json.companies, null, 1) }}'),
      hasOutputParser: true,
      messages: { messageValues: [{ type: 'SystemMessagePromptTemplate', message: `You identify what a company does, for B2B lead qualification. You get company names as they appear on LinkedIn profiles, each with one employee title as a hint for which company is meant.
${KIND_LIST}
- unknown: you do not recognise this specific company. Do not guess from the name alone unless the name is unambiguous (e.g. "Acme Recruiting").
what_they_do: at most 12 words, factual (e.g. "data platform for wealth managers", "nearshore software development from Uruguay"). Empty string when kind is unknown.` }] },
      batching: { batchSize: 4, delayBetweenBatches: 0 }
    },
    subnodes: {
      model: claude('Claude'),
      outputParser: outputParser({
        type: '@n8n/n8n-nodes-langchain.outputParserStructured',
        version: 1.3,
        config: { name: 'Batch Schema', parameters: { schemaType: 'manual', inputSchema: `{ "type": "object", "required": ["companies"], "properties": { "companies": { "type": "array", "items": { "type": "object", "required": ["name_key", "kind", "what_they_do"], "properties": { "name_key": { "type": "string" }, "kind": { "type": "string", "enum": [${KINDS}] }, "what_they_do": { "type": "string" } } } } } }` } }
      })
    }
  }
});

const collect = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Collect Known',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `// Known companies are done; unknown ones go to the LinkedIn lookup, one item each.
const asked = {};
for (const b of $('Plan Batches').all()) for (const c of b.json.companies) asked[c.name_key] = c;
const known = [];
const unknown = [];
for (const it of $input.all()) {
  for (const a of (it.json.output && it.json.output.companies) || []) {
    const src = asked[a.name_key];
    if (!src) continue;
    if (a.kind === 'unknown') unknown.push(src);
    else known.push({ name_key: a.name_key, name: src.name, kind: a.kind, what_they_do: a.what_they_do || '', source: 'knowledge' });
    delete asked[a.name_key];
  }
}
// Anything Claude skipped counts as unknown too.
for (const k of Object.keys(asked)) unknown.push(asked[k]);
return [{ json: { known, unknown: unknown.slice(0, 60) } }];`
    }
  }
});

const hasUnknown = ifElse({
  version: 2.3,
  config: {
    name: 'Any Unknown?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
        conditions: [{ leftValue: expr('{{ $json.unknown.length }}'), rightValue: 0, operator: { type: 'number', operation: 'gt' } }],
        combinator: 'and'
      }
    }
  }
});

const splitUnknown = node({
  type: 'n8n-nodes-base.splitOut',
  version: 1,
  config: { name: 'Split Unknown', parameters: { fieldToSplitOut: 'unknown', include: 'noOtherFields', options: {} } }
});

const linkedin = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'LinkedIn Company Lookup',
    onError: 'continueRegularOutput',
    parameters: {
      method: 'POST',
      url: 'https://api.apify.com/v2/acts/harvestapi~linkedin-company/run-sync-get-dataset-items',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpQueryAuth',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ { searches: [$json.name] } }}'),
      options: {
        timeout: 120000,
        batching: { batch: { batchSize: 5, batchInterval: 0 } },
        // Text keeps one output item per company, even when the search finds nothing.
        response: { response: { neverError: true, responseFormat: 'text', outputPropertyName: 'raw' } }
      }
    },
    credentials: { httpQueryAuth: { id: 'YOUR_APIFY_CREDENTIAL_ID', name: 'Apify API' } }
  }
});

const classifyLi = node({
  type: '@n8n/n8n-nodes-langchain.chainLlm',
  version: 1.9,
  config: {
    name: 'Classify From LinkedIn',
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 3000,
    parameters: {
      promptType: 'define',
      text: expr(`COMPANY: {{ $('Split Unknown').item.json.name }} (employee title: {{ $('Split Unknown').item.json.sample_title }})
LINKEDIN SEARCH RESULT (first match, may be the wrong company or empty):
{{ (() => { let d = []; try { d = JSON.parse($json.raw || '[]'); } catch (e) {} const c = Array.isArray(d) ? d[0] : null; if (!c) return '(no LinkedIn page found)'; return JSON.stringify({ name: c.name, tagline: c.tagline, industries: c.industries, specialities: c.specialities, employeeCount: c.employeeCount, description: String(c.description || '').slice(0, 1500) }, null, 1); })() }}`),
      hasOutputParser: true,
      messages: { messageValues: [{ type: 'SystemMessagePromptTemplate', message: `Classify what this company does, using the LinkedIn data. If the LinkedIn result is clearly a different company, or empty, answer unknown.
${KIND_LIST}
- unknown: the LinkedIn data is missing or clearly about a different company.
what_they_do: at most 12 words, factual. Empty string when unknown.` }] },
      batching: { batchSize: 5, delayBetweenBatches: 0 }
    },
    subnodes: {
      model: claude('Claude (LinkedIn)'),
      outputParser: outputParser({
        type: '@n8n/n8n-nodes-langchain.outputParserStructured',
        version: 1.3,
        config: { name: 'Single Schema', parameters: { schemaType: 'manual', inputSchema: `{ "type": "object", "required": ["kind", "what_they_do"], "properties": { "kind": { "type": "string", "enum": [${KINDS}] }, "what_they_do": { "type": "string" } } }` } }
      })
    }
  }
});

const mergeNew = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Merge New Results',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `// One item per newly checked company, ready to upsert into the cache.
const now = new Date().toISOString();
const out = ($('Collect Known').first().json.known || []).map((k) => ({ ...k, checked_at: now }));
if ($('Classify From LinkedIn').isExecuted) {
  const unknown = $('Split Unknown').all();
  $('Classify From LinkedIn').all().forEach((it, i) => {
    const src = unknown[i] && unknown[i].json;
    if (!src) return;
    const a = it.json.output || { kind: 'unknown', what_they_do: '' };
    out.push({ name_key: src.name_key, name: src.name, kind: a.kind, what_they_do: a.what_they_do || '', source: a.kind === 'unknown' ? 'unknown' : 'linkedin', checked_at: now });
  });
}
return out.map((j) => ({ json: j }));`
    }
  }
});

const col = (id, type = 'string') => ({ id, displayName: id, required: false, defaultMatch: false, display: true, type, canBeUsedToMatch: true });
const upsert = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Save To Cache',
    parameters: {
      resource: 'row',
      operation: 'upsert',
      dataTableId: TABLE,
      filters: { conditions: [{ keyName: 'name_key', condition: 'eq', keyValue: expr('{{ $json.name_key }}') }] },
      columns: {
        mappingMode: 'defineBelow',
        value: {
          name_key: expr('{{ $json.name_key }}'),
          name: expr('{{ $json.name }}'),
          kind: expr('{{ $json.kind }}'),
          what_they_do: expr('{{ $json.what_they_do }}'),
          source: expr('{{ $json.source }}'),
          checked_at: expr('{{ $json.checked_at }}')
        },
        matchingColumns: [],
        schema: [col('name_key'), col('name'), col('kind'), col('what_they_do'), col('source'), col('checked_at', 'dateTime')]
      },
      options: {}
    }
  }
});

const finalize = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Response',
    executeOnce: true,
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `// Answer every requested company: fresh results first, then the cache.
${NORM}
const byKey = {};
for (const it of $('Read Cache').all()) if (it.json.name_key) byKey[it.json.name_key] = { ...it.json, source: 'cache:' + it.json.source };
if ($('Merge New Results').isExecuted) for (const it of $('Merge New Results').all()) byKey[it.json.name_key] = it.json;
const body = $('Webhook').first().json.body || {};
const companies = {};
let fromCache = 0;
for (const c of body.companies || []) {
  const r = byKey[norm(c.name)];
  if (!r) continue;
  if (String(r.source).startsWith('cache:')) fromCache++;
  companies[c.name] = { kind: r.kind, what_they_do: r.what_they_do || '', source: r.source };
}
return [{ json: { companies, stats: { requested: (body.companies || []).length, answered: Object.keys(companies).length, from_cache: fromCache } } }];`
    }
  }
});

const respond = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: { name: 'Respond', parameters: { respondWith: 'firstIncomingItem', options: {} } }
});

export default workflow('connection-scorer-companies', 'Connection Scorer · company check')
  .add(webhook)
  .to(readCache)
  .to(plan)
  .to(hasWork
    .onTrue(classify.to(collect.to(hasUnknown
      .onTrue(splitUnknown.to(linkedin.to(classifyLi.to(mergeNew))))
      .onFalse(mergeNew))))
    .onFalse(finalize))
  .add(mergeNew)
  .to(upsert)
  .to(finalize)
  .add(finalize)
  .to(respond);
