// n8n Workflow SDK source for "Connection Scorer · reliability check (Sonnet, manual)".
// Called by scripts/reliability-check.mts. Receives titles/companies only.
import { workflow, node, trigger, languageModel, outputParser, expr } from '@n8n/workflow-sdk';

const webhook = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {
    name: 'Webhook',
    parameters: { httpMethod: 'POST', path: 'connection-scorer/eval', responseMode: 'responseNode', options: {} }
  }
});

const split = node({
  type: 'n8n-nodes-base.splitOut',
  version: 1,
  config: { name: 'Split Rows', parameters: { fieldToSplitOut: 'body.rows', include: 'noOtherFields', options: {} } }
});

const model = languageModel({
  type: '@n8n/n8n-nodes-langchain.lmChatAnthropic',
  version: 1.5,
  config: {
    name: 'Claude Sonnet 5.5',
    parameters: {
      model: { __rl: true, mode: 'id', value: 'claude-sonnet-5-5' },
      options: { maxTokensToSample: 4000, thinkingMode: 'adaptive', effort: 'low' }
    },
    credentials: { anthropicApi: { id: 'YOUR_ANTHROPIC_CREDENTIAL_ID', name: 'Anthropic account' } }
  }
});

const parser = outputParser({
  type: '@n8n/n8n-nodes-langchain.outputParserStructured',
  version: 1.3,
  config: {
    name: 'Answer Schema',
    parameters: {
      schemaType: 'manual',
      inputSchema: `{
  "type": "object",
  "required": ["role", "company_type", "disqualified", "big_public_brand", "fit"],
  "properties": {
    "role": { "type": "string" },
    "company_type": { "type": "string" },
    "disqualified": { "type": "boolean" },
    "big_public_brand": { "type": "boolean" },
    "fit": { "type": "integer" }
  }
}`
    }
  }
});

const classify = node({
  type: '@n8n/n8n-nodes-langchain.chainLlm',
  version: 1.9,
  config: {
    name: 'Classify Contact',
    parameters: {
      promptType: 'define',
      text: expr('CONTACT\ntitle: {{ $json.title || "(empty)" }}\ncompany: {{ $json.company || "(empty)" }}\nlocation: {{ $json.location || "(unknown)" }}\nconnected_for: {{ $json.connected_for || "(unknown)" }}'),
      hasOutputParser: true,
      messages: {
        messageValues: [
          { type: 'SystemMessagePromptTemplate', message: expr("{{ $('Webhook').first().json.body.rubric_text }}") }
        ]
      },
      batching: { batchSize: 8, delayBetweenBatches: 0 }
    },
    subnodes: { model: model, outputParser: parser }
  }
});

const collect = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Collect Answers',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const rows = $('Split Rows').all();
const results = $input.all().map((it, i) => ({ id: rows[i].json.id, ...(it.json.output || {}) }));
return [{ json: { results } }];`
    }
  }
});

const respond = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: { name: 'Respond', parameters: { respondWith: 'firstIncomingItem', options: {} } }
});

export default workflow('connection-scorer-eval', 'Connection Scorer · reliability check (Sonnet, manual)')
  .add(webhook)
  .to(split)
  .to(classify)
  .to(collect)
  .to(respond);
