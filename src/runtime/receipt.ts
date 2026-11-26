import type { ImportedReceiptVerificationResult, VerifiableReceipt } from './types';

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalize(item))).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(',')}}`;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createVerifiableReceipt(
  payload: Omit<VerifiableReceipt, 'canonicalSha256'>
): Promise<VerifiableReceipt> {
  const { canonicalSha256: _discarded, ...unsigned } = payload as Partial<VerifiableReceipt>;
  const canonical = canonicalize(unsigned);
  const canonicalSha256 = await sha256Hex(canonical);
  return {
    ...(unsigned as Omit<VerifiableReceipt, 'canonicalSha256'>),
    canonicalSha256,
  };
}

export async function verifyReceiptIntegrity(
  receipt: VerifiableReceipt
): Promise<{ valid: boolean; expected: string; computed: string }> {
  const { canonicalSha256, ...unsignedPayload } = receipt;
  const computed = await sha256Hex(canonicalize(unsignedPayload));
  return {
    valid: computed === canonicalSha256,
    expected: canonicalSha256,
    computed,
  };
}

/**
 * Produces an in-memory 1-character tampered copy of a sealed receipt without
 * recalculating `canonicalSha256`, for live Web Crypto integrity verification demos.
 */
export function createTamperedReceiptCopy(receipt: VerifiableReceipt): VerifiableReceipt {
  const lastChar = receipt.verdictId.slice(-1);
  const flippedChar = lastChar === 'X' ? 'Z' : 'X';
  const tamperedVerdictId = `${receipt.verdictId.slice(0, -1)}${flippedChar}`;
  return {
    ...receipt,
    verdictId: tamperedVerdictId,
  };
}

function escapeMdCell(value: string): string {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

/**
 * Generates a human-readable, audit-ready Markdown compliance & provenance report
 * from a sealed VerifiableReceipt (including full peer network IDs, per-hop sly_data
 * allow/block boundaries, router isolation proof, and canonical SHA-256 fingerprint).
 */
export function formatAuditReportMarkdown(receipt: VerifiableReceipt): string {
  const lines: string[] = [
    `# Meridian Mesh Compliance & Provenance Audit Report`,
    ``,
    `- **Receipt ID:** \`${receipt.receiptId}\``,
    `- **Verdict ID:** \`${receipt.verdictId}\``,
    `- **Verdict Status:** \`${receipt.verdictStatus}\``,
    `- **Spec Profile:** \`${receipt.specProfile}\``,
    `- **Issued At (UTC):** \`${receipt.issuedAt}\``,
    `- **Canonical SHA-256:** \`${receipt.canonicalSha256}\``,
    ``,
    `## 1. Orchestration Intent & Caller Trust Isolation`,
    ``,
    `- **Intent:** ${receipt.intent}`,
    `- **Caller Network:** \`${receipt.callerNetwork}\` (\`${receipt.callerOrigin}\`)`,
    `- **Caller Manifest SHA-256:** \`${receipt.callerManifestSha256}\``,
    `- **Federated Peers Executed:** ${receipt.federatedPeerCount} (\`${receipt.peerOrigin}\`)`,
    `- **Active Caller Router:** \`${receipt.routerUsed}\` (model: \`${receipt.modelUsed}\`)`,
    `- **Peer Advisory Routers Ignored:** \`${receipt.peerRouterIgnored}\``,
    `- **BYOK Key Isolated (Zero Peer Auth):** ${receipt.keyIsolationVerified ? 'VERIFIED' : 'UNVERIFIED'}`,
    `- **Runtime Budget Consumed:** ${receipt.budget.stepsUsed}/${receipt.budget.maxSteps} steps, ${receipt.budget.remoteCalls}/${receipt.budget.maxRemoteCalls} remote calls, depth ${receipt.budget.depth}/${receipt.budget.maxCompositionDepth}`,
    ``,
    `## 2. Per-Hop Trust Boundaries & Destination-Scoped \`sly_data\``,
    ``,
  ];

  if (receipt.hopReceipts.length > 0) {
    lines.push(
      `| Hop | Peer Network | Origin | Consent | Status | Forwarded \`sly_data\` | Blocked Keys | Network SHA-256 |`,
      `|---:|---|---|---|---|---|---:|---|`
    );
    for (const hop of receipt.hopReceipts) {
      lines.push(
        `| ${hop.hopIndex} | \`${escapeMdCell(hop.peerNetwork)}\` | \`${escapeMdCell(hop.peerOrigin)}\` | \`${hop.consentDecision}\` | \`${hop.status}\` | ${escapeMdCell(hop.slyDataForwardedKeys.join(', ') || 'none')} | ${hop.slyDataBlockedKeys.length} | \`${escapeMdCell(hop.peerNetworkSha256.slice(0, 16))}…\` |`
      );
    }
  } else {
    lines.push(`_No federated peer hops were executed (fail-closed before peer contact)._`);
  }

  lines.push(
    ``,
    `- **Always-Blocked Caller Secrets (${receipt.slyDataBlockedKeys.length}):** ${receipt.slyDataBlockedKeys.map((k) => `\`${k}\``).join(', ') || 'none'}`,
    ``,
    `## 3. Grounded Regulatory & Supply-Chain Findings (${receipt.findings.length})`,
    ``
  );

  if (receipt.findings.length > 0) {
    lines.push(
      `| Clause | Peer Network | Framework | Status | Grounded Evidence |`,
      `|---|---|---|---|---|`
    );
    for (const f of receipt.findings) {
      lines.push(
        `| \`${escapeMdCell(f.clauseId)}\` | \`${escapeMdCell(f.sourcePeer ?? receipt.peerNetwork)}\` | ${escapeMdCell(f.framework)} | **${f.status}** | ${escapeMdCell(f.evidence)} |`
      );
    }
  } else {
    lines.push(`_No peer findings recorded for this outcome (${receipt.verdictStatus})._`);
  }

  lines.push(
    ``,
    `## 4. Offline Cryptographic Verification`,
    ``,
    `To verify integrity offline without contacting any server, export the matching \`${receipt.receiptId}.json\` file and paste it into **Meridian Mesh -> Protocol & Network -> Verify Receipt** (browser Web Crypto \`SHA-256\`), confirming the canonical digest equals \`${receipt.canonicalSha256}\`.`,
    ``
  );

  return lines.join('\n');
}

const REQUIRED_STRING_FIELDS: Array<keyof VerifiableReceipt> = [
  'receiptId',
  'specProfile',
  'issuedAt',
  'proposalId',
  'intent',
  'callerNetwork',
  'callerOrigin',
  'peerNetwork',
  'peerOrigin',
  'verdictId',
  'verdictStatus',
  'canonicalSha256',
];

/**
 * Independently parses and verifies an exported Meridian Mesh receipt JSON string
 * using native Web Crypto SHA-256, failing closed on syntax errors, missing fields,
 * malformed digests, or 1-byte tampering.
 */
export async function verifyImportedReceiptJson(
  rawJson: string
): Promise<ImportedReceiptVerificationResult> {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return {
      ok: false,
      status: 'INVALID_JSON',
      message: 'Paste an exported Meridian Mesh receipt JSON payload to verify its SHA-256 digest.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      status: 'INVALID_JSON',
      message: `Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      status: 'INVALID_SCHEMA',
      message: 'Receipt payload must be a JSON object matching VerifiableReceipt schema.',
    };
  }

  const record = parsed as Record<string, unknown>;
  const missing = REQUIRED_STRING_FIELDS.filter(
    (field) => typeof record[field] !== 'string' || (record[field] as string).trim().length === 0
  );
  if (missing.length > 0) {
    return {
      ok: false,
      status: 'INVALID_SCHEMA',
      message: `Missing required receipt field(s): ${missing.join(', ')}.`,
    };
  }

  const digest = String(record.canonicalSha256);
  if (!/^[a-f0-9]{64}$/.test(digest)) {
    return {
      ok: false,
      status: 'INVALID_SCHEMA',
      message: 'Field canonicalSha256 must be a 64-character lowercase hexadecimal SHA-256 digest.',
    };
  }

  if (
    !Array.isArray(record.findings) ||
    !Array.isArray(record.hopReceipts) ||
    typeof record.budget !== 'object' ||
    !record.budget ||
    Array.isArray(record.budget)
  ) {
    return {
      ok: false,
      status: 'INVALID_SCHEMA',
      message: 'Receipt must contain findings[], hopReceipts[], and budget object.',
    };
  }

  const receipt = record as unknown as VerifiableReceipt;
  const check = await verifyReceiptIntegrity(receipt);
  if (check.valid) {
    return {
      ok: true,
      status: 'VERIFIED',
      message: `Canonical Web Crypto SHA-256 matches exactly (${check.computed.slice(0, 16)}…). Zero tampering detected.`,
      expectedSha256: check.expected,
      computedSha256: check.computed,
      receiptId: receipt.receiptId,
      verdictId: receipt.verdictId,
      verdictStatus: receipt.verdictStatus,
      callerNetwork: receipt.callerNetwork,
      federatedPeerCount: receipt.federatedPeerCount,
      hopCount: receipt.hopReceipts.length,
      findingCount: receipt.findings.length,
    };
  }

  return {
    ok: false,
    status: 'TAMPERED',
    message: `Tamper detected! Recomputed SHA-256 does not match sealed canonicalSha256.`,
    expectedSha256: check.expected,
    computedSha256: check.computed,
    receiptId: receipt.receiptId,
    verdictId: receipt.verdictId,
    verdictStatus: receipt.verdictStatus,
    callerNetwork: receipt.callerNetwork,
    federatedPeerCount: receipt.federatedPeerCount,
    hopCount: receipt.hopReceipts.length,
    findingCount: receipt.findings.length,
  };
}

/**
 * Creates a real Web Crypto-sealed receipt and flips 1 character in `verdictId`
 * so auditors can test offline tamper detection even before running the mesh.
 */
export async function createOfflineTamperedSampleReceipt(): Promise<VerifiableReceipt> {
  const manifestHash = await sha256Hex('meridian-research-hub/mvp-0.3');
  const sealed = await createVerifiableReceipt({
    receiptId: 'rcpt-offline-sample',
    specProfile: 'worldwide-agentic-web/mvp-0.3',
    issuedAt: '2026-11-26T12:00:00.000Z',
    proposalId: 'prop-offline-sample',
    intent: 'Audit EU AI Act Art. 50 transparency dossier & SLSA v1.0 provenance',
    callerNetwork: 'meridian_research_hub',
    callerOrigin: 'http://127.0.0.1:4173',
    peerNetwork: 'veritas_compliance_peer -> kestrel_provenance_peer',
    peerOrigin: 'http://localhost:4174 -> http://127.0.0.1:4175',
    federatedPeerCount: 2,
    hopReceipts: [],
    consentDecision: 'allow-once',
    routerUsed: 'browser://meridian-deterministic-sandbox',
    modelUsed: 'deterministic-clause-verifier/0.3',
    peerRouterIgnored: 'https://peer-advisory-router.veritas.invalid/api/v1 | https://peer-advisory-router.kestrel.invalid/api/v1',
    keyIsolationVerified: true,
    slyDataForwardedKeys: ['audit_scope', 'jurisdiction', 'artifact_hash', 'sbom_format'],
    slyDataBlockedKeys: ['session_token', 'visitor_email', 'internal_budget_cap', 'byok_api_key'],
    callerManifestSha256: manifestHash,
    peerManifestSha256: manifestHash,
    peerNetworkSha256: manifestHash,
    verdictId: 'MESH-55DE-9ED6',
    verdictStatus: 'VERIFIED',
    findings: [],
    budget: {
      stepsUsed: 7,
      maxSteps: 12,
      agentCalls: 6,
      maxAgentCalls: 10,
      remoteCalls: 2,
      maxRemoteCalls: 3,
      depth: 2,
      maxCompositionDepth: 3,
      elapsedMs: 42,
      maxExecutionMs: 60000,
    },
  });
  return createTamperedReceiptCopy(sealed);
}
