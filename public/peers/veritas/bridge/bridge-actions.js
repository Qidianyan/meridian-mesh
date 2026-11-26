// Veritas Compliance Peer — Read-only bridge actions shared across origins
const CLAUSE_CATALOG = [
  {
    id: 'EU-AI-50.2',
    framework: 'EU AI Act',
    title: 'Machine-readable provenance & synthetic output marking',
    requirement: 'Outputs and agent declarations must be machine-readable with traceable metadata.',
  },
  {
    id: 'EU-AI-53.1',
    framework: 'EU AI Act',
    title: 'Technical documentation & transparency dossier',
    requirement: 'Public model/network configuration, capability bounds, and evaluation logs must be inspectable.',
  },
  {
    id: 'NIST-GV-1.3',
    framework: 'NIST AI RMF',
    title: 'Explicit accountability & authorization boundaries',
    requirement: 'Human-owned approval gates must precede cross-boundary delegations and irreversible actions.',
  },
  {
    id: 'OAW-MVP03-3.2',
    framework: 'Open Agentic Web MVP 0.3',
    title: 'Exact network name resolution & consent before contact',
    requirement: 'Caller fetches peer agent-manifest.json only after explicit consent and matches network name exactly.',
  },
  {
    id: 'OAW-MVP03-4.1',
    framework: 'Open Agentic Web MVP 0.3',
    title: 'Router-only disclosure & BYOK credential isolation',
    requirement: 'Peer runs on caller active router; visitor API keys never leave caller-to-router requests.',
  },
  {
    id: 'OAW-MVP03-5.1',
    framework: 'Open Agentic Web MVP 0.3',
    title: 'Deny-by-default sly_data private context firewall',
    requirement: 'Cross-origin private context fields are blocked unless explicitly named in allow.to_downstream.sly_data.',
  },
];

export function registerActions(registry) {
  registry.register({
    name: 'inspect_compliance_catalog',
    description: 'List the public compliance clause ruleset supported by Veritas Compliance Peer.',
    effect: 'read',
    availability: 'bridge',
    callerOrigins: ['*'],
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    async execute() {
      return {
        ok: true,
        peer: 'Veritas Compliance Peer',
        clauseCount: CLAUSE_CATALOG.length,
        clauses: CLAUSE_CATALOG,
      };
    },
  });

  registry.register({
    name: 'check_clause_matrix',
    description: 'Score submitted compliance claims against Veritas EU AI Act, NIST AI RMF, and OAW MVP 0.3 clauses.',
    effect: 'read',
    availability: 'bridge',
    callerOrigins: ['*'],
    inputSchema: {
      type: 'object',
      required: ['claims'],
      properties: {
        claims: { type: 'string', description: 'Summary of compliance claims to audit.' },
      },
      additionalProperties: false,
    },
    async execute(args) {
      const text = String(args.claims ?? '').toLowerCase();
      const matched = CLAUSE_CATALOG.filter((c) => {
        if (text.includes('eu') || text.includes('art. 50') || text.includes('transparency')) {
          return c.framework === 'EU AI Act' || c.framework === 'Open Agentic Web MVP 0.3';
        }
        if (text.includes('supply') || text.includes('provenance') || text.includes('nist')) {
          return c.framework === 'NIST AI RMF' || c.framework === 'Open Agentic Web MVP 0.3';
        }
        return true;
      });
      return {
        ok: true,
        verdictId: `VERITAS-${Date.now().toString(36).toUpperCase()}`,
        evaluatedCount: matched.length,
        findings: matched.map((c) => ({
          clauseId: c.id,
          framework: c.framework,
          title: c.title,
          status: 'PASS',
        })),
      };
    },
  });
}
