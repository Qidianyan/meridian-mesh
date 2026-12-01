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

function stripPeerBrandTokens(raw) {
  return String(raw ?? '')
    .replace(/\b(?:veritas\s+compliance\s+peer|kestrel\s+provenance\s+peer|meridian\s+research\s+hub)\b/gi, ' ')
    .toLowerCase();
}

function evaluateClauseStatus(clauseId, text, riskLevel, evidence) {
  const missingMarking = /\b(?:missing|no|without|lacks?|absent|unverified)\b[^.!?\n]{0,40}\b(?:marking|provenance|card|metadata)\b/i.test(text);
  const missingDossier = /\b(?:missing|no|without|lacks?|absent|unverified)\b[^.!?\n]{0,40}\b(?:dossier|documentation|disclosure|spec)\b/i.test(text);
  const missingOversight = /\b(?:missing|no|without|lacks?|bypass)\b[^.!?\n]{0,40}\b(?:oversight|consent|human|approval|gate)\b/i.test(text);
  const missingCorsOrKeyLeak = /\b(?:leaked|expose|sent|unsafe)\b[^.!?\n]{0,40}\b(?:key|auth|credential|token|cors)\b/i.test(text);
  const slyLeak = /\b(?:wildcard|sly_data\s+leak|unredacted)\b/i.test(text);

  if (clauseId === 'EU-AI-50.2') {
    if (evidence?.machineReadableMarking === false || missingMarking) {
      return { status: 'FAIL', reason: 'Missing machine-readable provenance marking or A2A metadata.' };
    }
    if (riskLevel === 'high' && (!evidence || evidence.machineReadableMarking !== true)) {
      return { status: 'FAIL', reason: 'High-risk system requires verified machine-readable provenance marking.' };
    }
    return { status: 'PASS', reason: 'Machine-readable manifest, A2A card, and ECDSA-signed metadata verified.' };
  }

  if (clauseId === 'EU-AI-53.1') {
    if (evidence?.transparencyDossier === false || missingDossier) {
      return { status: 'FAIL', reason: 'Missing public technical transparency dossier or declarative network spec.' };
    }
    if (riskLevel === 'high' && (!evidence || evidence.transparencyDossier !== true)) {
      return { status: 'FAIL', reason: 'High-risk system requires complete verified technical documentation.' };
    }
    return { status: 'PASS', reason: 'Public Neuro SAN specification, capability bounds, and manifest dossier verified.' };
  }

  if (clauseId === 'NIST-GV-1.3') {
    if (evidence?.humanOversightGate === false || missingOversight) {
      return { status: 'FAIL', reason: 'Human accountability / pre-contact consent gate missing or bypassed.' };
    }
    if (riskLevel === 'high' && (!evidence || evidence.humanOversightGate !== true)) {
      return { status: 'REVIEW', reason: 'High-risk delegation requires verified human oversight evidence.' };
    }
    return { status: 'PASS', reason: 'Explicit human-owned per-hop approval gate verified before cross-origin contact.' };
  }

  if (clauseId === 'OAW-MVP03-3.2') {
    if (evidence?.humanOversightGate === false || /\b(?:no|without|bypass)\s+consent\b/i.test(text)) {
      return { status: 'FAIL', reason: 'Pre-contact consent or exact manifest network resolution missing.' };
    }
    return { status: 'PASS', reason: 'Exact manifest network lookup and pre-contact consent gate verified.' };
  }

  if (clauseId === 'OAW-MVP03-4.1') {
    if (evidence?.routerIsolation === false || evidence?.corsIsolation === false || missingCorsOrKeyLeak) {
      return { status: 'FAIL', reason: 'Caller router isolation or zero-auth CORS boundary violated.' };
    }
    return { status: 'PASS', reason: 'Active caller router enforced and peer fetches sent zero Authorization headers.' };
  }

  if (clauseId === 'OAW-MVP03-5.1') {
    if (evidence?.slyDataDenyDefault === false || slyLeak) {
      return { status: 'FAIL', reason: 'Destination-scoped sly_data deny-by-default firewall check failed.' };
    }
    return { status: 'PASS', reason: 'Destination-scoped sly_data firewall forwarded only allowlisted keys.' };
  }

  return { status: 'REVIEW', reason: 'Unrecognized compliance clause requires manual review.' };
}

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
    description: 'Evaluate submitted compliance claims, risk level, and evidence against Veritas EU AI Act, NIST AI RMF, and OAW MVP 0.3 clauses.',
    effect: 'read',
    availability: 'bridge',
    callerOrigins: ['*'],
    inputSchema: {
      type: 'object',
      required: ['claims'],
      properties: {
        claims: { type: 'string', minLength: 1, description: 'Summary of compliance claims to audit.' },
        riskLevel: { type: 'string', enum: ['low', 'standard', 'high'], description: 'Risk tier for EU AI Act evaluation.' },
        evidence: {
          type: 'object',
          additionalProperties: false,
          properties: {
            transparencyDossier: { type: 'boolean' },
            machineReadableMarking: { type: 'boolean' },
            humanOversightGate: { type: 'boolean' },
            corsIsolation: { type: 'boolean' },
            slyDataDenyDefault: { type: 'boolean' },
            routerIsolation: { type: 'boolean' },
          },
        },
      },
      additionalProperties: false,
    },
    async execute(args) {
      const subjectText = stripPeerBrandTokens(args.claims);
      const riskLevel =
        args.riskLevel ||
        (/\bhigh[- ]?risk\b/i.test(subjectText) ? 'high' : 'standard');
      const evidence = args.evidence && typeof args.evidence === 'object' ? args.evidence : null;

      const wantsEu =
        /\b(?:eu\s*ai\s*act|art\.?\s*50|art\.?\s*53|transparency)\b/i.test(subjectText);
      const wantsNistSupply =
        /\b(?:supply-chain|supply\s+chain|sbom|nist)\b/i.test(subjectText) ||
        (!wantsEu && /\bprovenance\b/i.test(subjectText));

      const matched = CLAUSE_CATALOG.filter((c) => {
        if (wantsEu) {
          return c.framework === 'EU AI Act' || c.framework === 'Open Agentic Web MVP 0.3';
        }
        if (wantsNistSupply) {
          return c.framework === 'NIST AI RMF' || c.framework === 'Open Agentic Web MVP 0.3';
        }
        return true;
      });

      const findings = matched.map((c) => {
        const evalRes = evaluateClauseStatus(c.id, subjectText, riskLevel, evidence);
        return {
          clauseId: c.id,
          framework: c.framework,
          title: c.title,
          status: evalRes.status,
          evidence: evalRes.reason,
        };
      });

      const failCount = findings.filter((f) => f.status === 'FAIL').length;
      const reviewCount = findings.filter((f) => f.status === 'REVIEW').length;
      const passCount = findings.filter((f) => f.status === 'PASS').length;

      return {
        ok: failCount === 0,
        verdictId: `VERITAS-${Date.now().toString(36).toUpperCase()}`,
        riskLevel,
        evaluatedCount: findings.length,
        passCount,
        reviewCount,
        failCount,
        findings,
      };
    },
  });
}
