const integrationReadiness = [
  {
    id: 'gmail',
    title: 'Gmail API',
    state: 'proposal',
    capabilities: [
      'Reading bodies/attachments requires gmail.readonly (restricted). OAuth scope verification and a security assessment may apply when data is stored or transmitted through a server.',
      'No email is sent from OCS. Any separately approved sending would require the distinct gmail.send scope, least-privilege review and human approval for each send.',
      'Push requires Cloud Pub/Sub; renew mailbox watch at least every 7 days (daily recommended). If history.list returns 404, perform a full sync.',
      'New-project quota reference: 1,200,000 units/minute/project, 6,000/user/minute and 80,000,000 units/day standard threshold. Google has not published a final overage price; confirm the actual project regime before budgeting.'
    ],
    links: [
      { label: 'OAuth scopes', href: 'https://developers.google.com/identity/protocols/oauth2/scopes#gmail' },
      { label: 'Quota and costs', href: 'https://developers.google.com/workspace/gmail/api/reference/quota' },
      { label: 'Push notifications', href: 'https://developers.google.com/workspace/gmail/api/guides/push' },
      { label: 'Restricted-scope review', href: 'https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification' }
    ]
  },
  {
    id: 'vonage',
    title: 'Vonage Reports API',
    state: 'proposal',
    capabilities: [
      'Reports can retrieve Vonage CDRs by period/product; message body is an optional sensitive field and must be omitted by default.',
      'CDR availability: up to 13 months (90 days for Video); synchronous batches up to 1,000; asynchronous CSV links expire after 72 hours.',
      'Messaging and voice charges depend on country, route, product and account contract. Since May 1, 2026, Reports API uses incremental monthly tiers based on CDRs returned; the published example thresholds and prices are illustrative, not a quote. Recheck account pricing before approval.',
      'Vonage account-specific rates require an authorized dashboard export; OCS must not infer exact cost from public “from” prices or sample tiers. Messages API is described as Beta in the API index while a migration guide recommends it for new integrations; confirm support/SLA before selection.',
      'Proposed import: metadata-only, tenant-scoped matching, unmatched items held for human review.'
    ],
    links: [
      { label: 'Reports API', href: 'https://developer.vonage.com/en/reports/overview' },
      { label: 'Reports limits and pricing', href: 'https://developer.vonage.com/en/reports/technical-details' },
      { label: 'Reports API tiered pricing (effective May 1, 2026)', href: 'https://api.support.vonage.com/hc/en-us/articles/14120591937692-How-does-the-Reports-API-pricing-work' },
      { label: 'Account-specific pricing export', href: 'https://developer.vonage.com/en/dashboard/control/pricing' },
      { label: 'Public API pricing · varies by destination', href: 'https://www.vonage.com/communications-apis/pricing/' },
      { label: 'Messages API status / API index', href: 'https://developer.vonage.com/en/api' },
      { label: 'Messages API migration guide', href: 'https://developer.vonage.com/en/messages/guides/sms-migration-to-messages' }
    ]
  },
  {
    id: 'whatsapp',
    title: 'WhatsApp Business Platform',
    state: 'unverified',
    capabilities: [
      'Business-initiated conversations require explicit opt-in; approved templates are required outside the 24-hour customer-service window, and opt-outs must be respected.',
      'Meta’s official collections confirm the WhatsApp Cloud API, Business Management API and Flows. They do not verify the requested agent workflow in existing assistant groups; group creation, participant limits, eligibility and group webhook semantics remain unverified.',
      'Do not represent the requested existing VA group as supported or rely on secondary reports for participant limits. No group access, message ingestion, outbound notification or account setup is enabled in OCS.',
    ],
    links: [
      { label: 'Business messaging policy', href: 'https://business.whatsapp.com/policy' },
      { label: 'Meta Developer Hub · official resources', href: 'https://whatsappbusiness.com/developers/developer-hub/' },
      { label: 'Meta official API collections', href: 'https://www.postman.com/meta/whatsapp-business-platform/overview' },
      { label: 'WhatsApp Business Platform', href: 'https://developers.facebook.com/docs/whatsapp/' }
    ]
  },
  {
    id: 'claude',
    title: 'Claude API · cost model',
    state: 'proposal',
    capabilities: [
      'Usage is token-based and varies by model, input/output volume, context length and optional tools/batch processing.',
      'Before any provider choice, define tenant budgets, model allowlist, retention, redaction, evaluation and human approval policy.',
      'OCS shows illustrative usage only; this panel does not call a model or estimate actual charges.'
    ],
    links: [
      { label: 'Official model pricing', href: 'https://platform.claude.com/docs/en/about-claude/pricing' }
    ]
  }
];

export const INTEGRATION_READINESS = Object.freeze(integrationReadiness.map((provider) => Object.freeze({
  ...provider,
  capabilities: Object.freeze([...provider.capabilities]),
  links: Object.freeze(provider.links.map((link) => Object.freeze({ ...link }))),
})));

const INTEGRATION_READINESS_LABELS = Object.freeze({
  proposal: 'Proposal · no account connected',
  unverified: 'Primary-source verification pending',
});

export function integrationReadinessStateLabel(state) {
  return INTEGRATION_READINESS_LABELS[state] ?? 'Status not configured · verify before use';
}
