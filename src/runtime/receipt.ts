import type {
  ConsentDecision,
  ImportedReceiptVerificationResult,
  PeerHopReceipt,
  VerifiableReceipt,
} from './types';

export interface ReceiptSigningIdentity {
  keyPair: CryptoKeyPair;
  publicKeyJwk: JsonWebKey;
  keyFingerprint: string;
}

export interface TrustedSignersInput {
  trustedPublicKeysJwk?: JsonWebKey[];
  trustedKeyFingerprints?: string[];
  originPinnedKeys?: Record<string, JsonWebKey | JsonWebKey[]>;
}

function compareUtf16CodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Deterministic JSON canonicalization following RFC 8785 (JCS) UTF-16 code-unit
 * lexicographical key ordering (never locale-dependent `localeCompare`).
 */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalize(item))).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => compareUtf16CodeUnits(a, b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(',')}}`;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const normalized = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

let defaultIdentityPromise: Promise<ReceiptSigningIdentity> | null = null;

/**
 * Generates an ECDSA P-256 signing identity with a strictly non-exportable private key
 * (`extractable: false`); only the public key is exported as JWK.
 */
export async function createReceiptSigningIdentity(): Promise<ReceiptSigningIdentity> {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify']
  );
  const publicKeyJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const keyFingerprint = (await sha256Hex(canonicalize(publicKeyJwk))).slice(0, 16);
  return { keyPair, publicKeyJwk, keyFingerprint };
}

export function getSessionSigningIdentity(): Promise<ReceiptSigningIdentity> {
  if (!defaultIdentityPromise) {
    defaultIdentityPromise = createReceiptSigningIdentity();
  }
  return defaultIdentityPromise;
}

export function trustAnchorsFromIdentity(
  identity: ReceiptSigningIdentity,
  callerOrigin?: string
): TrustedSignersInput {
  return {
    trustedPublicKeysJwk: [identity.publicKeyJwk],
    trustedKeyFingerprints: [identity.keyFingerprint],
    ...(callerOrigin ? { originPinnedKeys: { [callerOrigin]: identity.publicKeyJwk } } : {}),
  };
}

export async function getSessionTrustAnchors(callerOrigin?: string): Promise<TrustedSignersInput> {
  const identity = await getSessionSigningIdentity();
  return trustAnchorsFromIdentity(identity, callerOrigin);
}

export async function signCanonicalString(
  canonicalPayload: string,
  privateKey: CryptoKey
): Promise<string> {
  const sigBuf = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(canonicalPayload)
  );
  return bytesToBase64Url(new Uint8Array(sigBuf));
}

export async function verifyCanonicalSignature(
  canonicalPayload: string,
  signatureBase64Url: string,
  publicKeyJwk: JsonWebKey
): Promise<boolean> {
  try {
    const key = await globalThis.crypto.subtle.importKey(
      'jwk',
      publicKeyJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const sigBytes = base64UrlToBytes(signatureBase64Url);
    return await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      sigBytes,
      new TextEncoder().encode(canonicalPayload)
    );
  } catch {
    return false;
  }
}

export async function computeHopParentHash(
  callerManifestSha256: string,
  previousHopDelegationSignature?: string | null
): Promise<string> {
  if (previousHopDelegationSignature) {
    return sha256Hex(previousHopDelegationSignature);
  }
  return callerManifestSha256;
}

function hopDelegationPayload(params: {
  proposalId: string;
  parentReceiptHash: string;
  hopIndex: number;
  peerNetwork: string;
  peerOrigin: string;
  consentDecision: ConsentDecision;
  status: PeerHopReceipt['status'];
  bridgeTransport: NonNullable<PeerHopReceipt['bridgeTransport']>;
  peerManifestSha256: string;
  peerNetworkSha256: string;
  slyDataForwardedKeys: string[];
  slyDataBlockedKeys: string[];
}): string {
  return canonicalize({
    proposalId: params.proposalId,
    parentReceiptHash: params.parentReceiptHash,
    hopIndex: params.hopIndex,
    peerNetwork: params.peerNetwork,
    peerOrigin: params.peerOrigin,
    consentDecision: params.consentDecision,
    status: params.status,
    bridgeTransport: params.bridgeTransport,
    peerManifestSha256: params.peerManifestSha256,
    peerNetworkSha256: params.peerNetworkSha256,
    slyDataForwardedKeys: [...params.slyDataForwardedKeys].sort(compareUtf16CodeUnits),
    slyDataBlockedKeys: [...params.slyDataBlockedKeys].sort(compareUtf16CodeUnits),
  });
}

export async function signHopDelegation(
  params: {
    proposalId: string;
    hop: Omit<PeerHopReceipt, 'delegationSignature'>;
  },
  identity?: ReceiptSigningIdentity
): Promise<string> {
  const activeIdentity = identity ?? (await getSessionSigningIdentity());
  if (!params.hop.parentReceiptHash) {
    throw new Error(`Hop ${params.hop.hopIndex} requires parentReceiptHash before signing delegation.`);
  }
  const payload = hopDelegationPayload({
    proposalId: params.proposalId,
    parentReceiptHash: params.hop.parentReceiptHash,
    hopIndex: params.hop.hopIndex,
    peerNetwork: params.hop.peerNetwork,
    peerOrigin: params.hop.peerOrigin,
    consentDecision: params.hop.consentDecision,
    status: params.hop.status,
    bridgeTransport: params.hop.bridgeTransport ?? 'not-run',
    peerManifestSha256: params.hop.peerManifestSha256,
    peerNetworkSha256: params.hop.peerNetworkSha256,
    slyDataForwardedKeys: params.hop.slyDataForwardedKeys,
    slyDataBlockedKeys: params.hop.slyDataBlockedKeys,
  });
  return signCanonicalString(payload, activeIdentity.keyPair.privateKey);
}

function extractUnsignedReceipt(receipt: Partial<VerifiableReceipt>): Record<string, unknown> {
  const {
    canonicalSha256: _discardSha,
    signature: _discardSig,
    ...unsigned
  } = receipt;
  return unsigned as Record<string, unknown>;
}

export async function createVerifiableReceipt(
  payload: Omit<
    VerifiableReceipt,
    'canonicalSha256' | 'signature' | 'signatureAlgorithm' | 'signerKeyFingerprint' | 'signerPublicKeyJwk'
  >,
  identity?: ReceiptSigningIdentity
): Promise<VerifiableReceipt> {
  const activeIdentity = identity ?? (await getSessionSigningIdentity());
  const baseUnsigned = extractUnsignedReceipt(payload as Partial<VerifiableReceipt>);
  const enrichedUnsigned = {
    ...baseUnsigned,
    signatureAlgorithm: 'ECDSA-P256-SHA256' as const,
    signerKeyFingerprint: activeIdentity.keyFingerprint,
    signerPublicKeyJwk: activeIdentity.publicKeyJwk,
  };
  const canonical = canonicalize(enrichedUnsigned);
  const canonicalSha256 = await sha256Hex(canonical);
  const signature = await signCanonicalString(canonical, activeIdentity.keyPair.privateKey);
  return {
    ...(enrichedUnsigned as Omit<VerifiableReceipt, 'canonicalSha256' | 'signature'>),
    canonicalSha256,
    signature,
  };
}

function isValidPublicP256Jwk(jwk: unknown): jwk is JsonWebKey {
  if (!jwk || typeof jwk !== 'object' || Array.isArray(jwk)) return false;
  const rec = jwk as JsonWebKey;
  return (
    rec.kty === 'EC' &&
    rec.crv === 'P-256' &&
    typeof rec.x === 'string' &&
    rec.x.length > 0 &&
    typeof rec.y === 'string' &&
    rec.y.length > 0 &&
    rec.d === undefined
  );
}

function samePublicEcCoordinates(a: JsonWebKey, b: JsonWebKey): boolean {
  return a.kty === b.kty && a.crv === b.crv && a.x === b.x && a.y === b.y;
}

async function computeJwkFingerprint(jwk: JsonWebKey): Promise<string> {
  return (await sha256Hex(canonicalize(jwk))).slice(0, 16);
}

async function resolveTrustedSignerKey(
  receipt: VerifiableReceipt,
  trustedSigners?: TrustedSignersInput
): Promise<{ ok: true; jwk: JsonWebKey } | { ok: false; reason: string }> {
  if (!isValidPublicP256Jwk(receipt.signerPublicKeyJwk)) {
    return { ok: false, reason: 'Invalid or non-public ECDSA P-256 signerPublicKeyJwk.' };
  }

  const embeddedFp = await computeJwkFingerprint(receipt.signerPublicKeyJwk);
  if (!receipt.signerKeyFingerprint || receipt.signerKeyFingerprint !== embeddedFp) {
    return {
      ok: false,
      reason: 'Missing or mismatched signerKeyFingerprint against canonical signerPublicKeyJwk.',
    };
  }

  const originEntries = trustedSigners?.originPinnedKeys ?? {};
  const originKeysRaw = Object.prototype.hasOwnProperty.call(originEntries, receipt.callerOrigin)
    ? originEntries[receipt.callerOrigin]
    : undefined;
  const originPinnedList = originKeysRaw
    ? Array.isArray(originKeysRaw)
      ? originKeysRaw
      : [originKeysRaw]
    : [];
  const trustedJwkList = trustedSigners?.trustedPublicKeysJwk ?? [];
  const trustedFpList = trustedSigners?.trustedKeyFingerprints ?? [];

  const hasAnyAnchor =
    Object.keys(originEntries).length > 0 || trustedJwkList.length > 0 || trustedFpList.length > 0;
  if (!hasAnyAnchor) {
    return {
      ok: false,
      reason: 'UNTRUSTED_SIGNER_KEY: Trusted signer anchors are required; self-signed embedded JWK rejected.',
    };
  }

  if (originPinnedList.length > 0) {
    for (const pinnedJwk of originPinnedList) {
      if (!isValidPublicP256Jwk(pinnedJwk)) continue;
      const pinnedFp = await computeJwkFingerprint(pinnedJwk);
      if (pinnedFp === embeddedFp && samePublicEcCoordinates(pinnedJwk, receipt.signerPublicKeyJwk)) {
        return { ok: true, jwk: pinnedJwk };
      }
    }
    return {
      ok: false,
      reason: `UNTRUSTED_SIGNER_KEY: Signer fingerprint '${embeddedFp}' does not match pinned key for callerOrigin '${receipt.callerOrigin}'.`,
    };
  }

  for (const trustedJwk of trustedJwkList) {
    if (!isValidPublicP256Jwk(trustedJwk)) continue;
    const trustedFp = await computeJwkFingerprint(trustedJwk);
    if (trustedFp === embeddedFp && samePublicEcCoordinates(trustedJwk, receipt.signerPublicKeyJwk)) {
      return { ok: true, jwk: trustedJwk };
    }
  }

  if (trustedFpList.includes(embeddedFp)) {
    return { ok: true, jwk: receipt.signerPublicKeyJwk };
  }

  return {
    ok: false,
    reason: `UNTRUSTED_SIGNER_KEY: Signer fingerprint '${embeddedFp}' is not in trustedSigners.`,
  };
}

export async function verifyReceiptIntegrity(
  receipt: VerifiableReceipt,
  trustedSigners?: TrustedSignersInput
): Promise<{
  valid: boolean;
  digestValid: boolean;
  signatureValid: boolean;
  expected: string;
  computed: string;
  reason?: string;
}> {
  const unsigned = extractUnsignedReceipt(receipt);
  const canonical = canonicalize(unsigned);
  const computed = await sha256Hex(canonical);
  const digestValid = computed === receipt.canonicalSha256;

  if (!receipt.signature || !receipt.signerPublicKeyJwk || receipt.signatureAlgorithm !== 'ECDSA-P256-SHA256') {
    return {
      valid: false,
      digestValid,
      signatureValid: false,
      expected: receipt.canonicalSha256,
      computed,
      reason: 'Missing ECDSA-P256-SHA256 signature or public key JWK.',
    };
  }

  const trustResolution = await resolveTrustedSignerKey(receipt, trustedSigners);
  if (!trustResolution.ok) {
    return {
      valid: false,
      digestValid,
      signatureValid: false,
      expected: receipt.canonicalSha256,
      computed,
      reason: trustResolution.reason,
    };
  }

  const topSigOk = await verifyCanonicalSignature(
    canonical,
    receipt.signature,
    trustResolution.jwk
  );

  if (!topSigOk) {
    return {
      valid: false,
      digestValid,
      signatureValid: false,
      expected: receipt.canonicalSha256,
      computed,
      reason: 'ECDSA P-256 signature invalid for receipt payload (tampered or forged digest).',
    };
  }

  const hops = Array.isArray(receipt.hopReceipts) ? receipt.hopReceipts : [];
  if (receipt.federatedPeerCount > 0 && hops.length < receipt.federatedPeerCount) {
    return {
      valid: false,
      digestValid,
      signatureValid: false,
      expected: receipt.canonicalSha256,
      computed,
      reason: `Hop delegation chain incomplete: expected at least ${receipt.federatedPeerCount} hop receipt(s), found ${hops.length}.`,
    };
  }

  for (let i = 0; i < hops.length; i += 1) {
    const hop = hops[i];
    if (!hop.delegationSignature || typeof hop.delegationSignature !== 'string') {
      return {
        valid: false,
        digestValid,
        signatureValid: false,
        expected: receipt.canonicalSha256,
        computed,
        reason: `Hop ${hop.hopIndex} missing mandatory ECDSA delegationSignature (stripped hop signature rejected).`,
      };
    }
    if (!hop.parentReceiptHash || typeof hop.parentReceiptHash !== 'string') {
      return {
        valid: false,
        digestValid,
        signatureValid: false,
        expected: receipt.canonicalSha256,
        computed,
        reason: `Hop ${hop.hopIndex} missing mandatory parentReceiptHash binding.`,
      };
    }

    const expectedParentHash = await computeHopParentHash(
      receipt.callerManifestSha256,
      i === 0 ? null : hops[i - 1].delegationSignature
    );
    if (hop.parentReceiptHash !== expectedParentHash) {
      return {
        valid: false,
        digestValid,
        signatureValid: false,
        expected: receipt.canonicalSha256,
        computed,
        reason: `Hop ${hop.hopIndex} parentReceiptHash chain mismatch against ${i === 0 ? 'callerManifestSha256' : `Hop ${hops[i - 1].hopIndex}`}.`,
      };
    }

    const hopPayload = hopDelegationPayload({
      proposalId: receipt.proposalId,
      parentReceiptHash: hop.parentReceiptHash,
      hopIndex: hop.hopIndex,
      peerNetwork: hop.peerNetwork,
      peerOrigin: hop.peerOrigin,
      consentDecision: hop.consentDecision,
      status: hop.status,
      bridgeTransport: hop.bridgeTransport ?? 'not-run',
      peerManifestSha256: hop.peerManifestSha256,
      peerNetworkSha256: hop.peerNetworkSha256,
      slyDataForwardedKeys: hop.slyDataForwardedKeys,
      slyDataBlockedKeys: hop.slyDataBlockedKeys,
    });
    const hopSigOk = await verifyCanonicalSignature(
      hopPayload,
      hop.delegationSignature,
      trustResolution.jwk
    );
    if (!hopSigOk) {
      return {
        valid: false,
        digestValid,
        signatureValid: false,
        expected: receipt.canonicalSha256,
        computed,
        reason: `Hop ${hop.hopIndex} delegation ECDSA signature failed verification.`,
      };
    }
  }

  return {
    valid: digestValid && topSigOk,
    digestValid,
    signatureValid: topSigOk,
    expected: receipt.canonicalSha256,
    computed,
    reason: digestValid ? undefined : 'Canonical SHA-256 digest mismatch.',
  };
}

/**
 * Produces an in-memory 1-character tampered copy of a sealed receipt without
 * recalculating `canonicalSha256` or ECDSA signature, for live integrity demos.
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

/**
 * Simulates an adversary mutating `verdictStatus` AND recalculating `canonicalSha256`
 * without possessing the ECDSA P-256 private signing key.
 */
export async function createForgedDigestReceiptCopy(
  receipt: VerifiableReceipt,
  forgedStatus: VerifiableReceipt['verdictStatus'] = 'VERIFIED'
): Promise<VerifiableReceipt> {
  const mutated: VerifiableReceipt = {
    ...receipt,
    verdictStatus: forgedStatus,
  };
  const canonical = canonicalize(extractUnsignedReceipt(mutated));
  const forgedSha = await sha256Hex(canonical);
  return {
    ...mutated,
    canonicalSha256: forgedSha,
  };
}

function escapeMdCell(value: string): string {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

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
    `- **Cryptographic Signature:** \`${receipt.signatureAlgorithm ?? 'unsigned'}\` (key fingerprint: \`${receipt.signerKeyFingerprint ?? 'none'}\`)`,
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
      `| Hop | Peer Network | Origin | Consent | Bridge | Pin | Status | Forwarded \`sly_data\` | Blocked | Network SHA-256 |`,
      `|---:|---|---|---|---|---|---|---|---:|---|`
    );
    for (const hop of receipt.hopReceipts) {
      lines.push(
        `| ${hop.hopIndex} | \`${escapeMdCell(hop.peerNetwork)}\` | \`${escapeMdCell(hop.peerOrigin)}\` | \`${hop.consentDecision}\` | \`${hop.bridgeTransport ?? 'n/a'}\` | \`${hop.pinStatus ?? 'n/a'}\` | \`${hop.status}\` | ${escapeMdCell(hop.slyDataForwardedKeys.join(', ') || 'none')} | ${hop.slyDataBlockedKeys.length} | \`${escapeMdCell(hop.peerNetworkSha256.slice(0, 16))}…\` |`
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
    `To verify integrity & ECDSA P-256 signature offline against pinned trust anchors without contacting any server, export \`${receipt.receiptId}.json\` and paste it into **Meridian Mesh -> Protocol & Network -> Verify Receipt** (browser Web Crypto \`SHA-256\` + \`ECDSA-P256-SHA256\`), confirming canonical digest equals \`${receipt.canonicalSha256}\`.`,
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

export async function verifyImportedReceiptJson(
  rawJson: string,
  trustedSigners?: TrustedSignersInput
): Promise<ImportedReceiptVerificationResult> {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return {
      ok: false,
      status: 'INVALID_JSON',
      message: 'Paste an exported Meridian Mesh receipt JSON payload to verify its SHA-256 digest and ECDSA signature.',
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
  const check = await verifyReceiptIntegrity(receipt, trustedSigners);
  if (check.valid) {
    return {
      ok: true,
      status: 'VERIFIED',
      message: `Canonical SHA-256 (${check.computed.slice(0, 14)}…) and ECDSA P-256 signature (${receipt.signerKeyFingerprint ?? 'verified'}) passed offline in Web Crypto against pinned trust anchor. Zero tampering detected.`,
      expectedSha256: check.expected,
      computedSha256: check.computed,
      signatureVerified: true,
      signatureDetail: `ECDSA-P256-SHA256 verified (pinned key ${receipt.signerKeyFingerprint ?? 'ok'})`,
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
    message: `Tamper detected! ${check.reason ?? 'Recomputed SHA-256 or ECDSA signature does not match.'}`,
    expectedSha256: check.expected,
    computedSha256: check.computed,
    signatureVerified: check.signatureValid,
    signatureDetail: check.reason,
    receiptId: receipt.receiptId,
    verdictId: receipt.verdictId,
    verdictStatus: receipt.verdictStatus,
    callerNetwork: receipt.callerNetwork,
    federatedPeerCount: receipt.federatedPeerCount,
    hopCount: receipt.hopReceipts.length,
    findingCount: receipt.findings.length,
  };
}

export async function createOfflineTamperedSampleReceipt(
  identity?: ReceiptSigningIdentity
): Promise<VerifiableReceipt> {
  const activeIdentity = identity ?? (await getSessionSigningIdentity());
  const manifestHash = await sha256Hex('meridian-research-hub/mvp-0.3');
  const proposalId = 'prop-offline-sample';

  const hop1Base: Omit<PeerHopReceipt, 'delegationSignature'> = {
    hopIndex: 1,
    parentReceiptHash: await computeHopParentHash(manifestHash, null),
    peerLabel: 'Veritas Compliance Peer',
    peerNetwork: 'veritas_compliance_peer',
    peerOrigin: 'http://localhost:4174',
    consentDecision: 'allow-once',
    peerRouterIgnored: 'https://peer-advisory-router.veritas.invalid/api/v1',
    peerManifestSha256: manifestHash,
    peerNetworkSha256: manifestHash,
    slyDataForwardedKeys: ['audit_scope', 'jurisdiction'],
    slyDataBlockedKeys: ['artifact_hash', 'sbom_format', 'session_token', 'visitor_email', 'internal_budget_cap', 'byok_api_key'],
    bridgeTransport: 'iframe-ipc',
    bridgeActionsExecuted: ['check_clause_matrix'],
    pinStatus: 'pinned-match',
    injectionScanClean: true,
    status: 'verified',
  };
  const hop1Sig = await signHopDelegation({ proposalId, hop: hop1Base }, activeIdentity);

  const hop2Base: Omit<PeerHopReceipt, 'delegationSignature'> = {
    hopIndex: 2,
    parentReceiptHash: await computeHopParentHash(manifestHash, hop1Sig),
    peerLabel: 'Kestrel Provenance Peer',
    peerNetwork: 'kestrel_provenance_peer',
    peerOrigin: 'http://127.0.0.1:4175',
    consentDecision: 'allow-once',
    peerRouterIgnored: 'https://peer-advisory-router.kestrel.invalid/api/v1',
    peerManifestSha256: manifestHash,
    peerNetworkSha256: manifestHash,
    slyDataForwardedKeys: ['artifact_hash', 'sbom_format'],
    slyDataBlockedKeys: ['audit_scope', 'jurisdiction', 'session_token', 'visitor_email', 'internal_budget_cap', 'byok_api_key'],
    bridgeTransport: 'iframe-ipc',
    bridgeActionsExecuted: ['verify_artifact_provenance'],
    pinStatus: 'pinned-match',
    injectionScanClean: true,
    status: 'verified',
  };
  const hop2Sig = await signHopDelegation({ proposalId, hop: hop2Base }, activeIdentity);

  const sealed = await createVerifiableReceipt(
    {
      receiptId: 'rcpt-offline-sample',
      specProfile: 'worldwide-agentic-web/mvp-0.3',
      issuedAt: '2026-12-01T12:00:00.000Z',
      proposalId,
      intent: 'Audit EU AI Act Art. 50 transparency dossier & SLSA v1.0 provenance',
      callerNetwork: 'meridian_research_hub',
      callerOrigin: 'http://127.0.0.1:4173',
      peerNetwork: 'veritas_compliance_peer -> kestrel_provenance_peer',
      peerOrigin: 'http://localhost:4174 -> http://127.0.0.1:4175',
      federatedPeerCount: 2,
      hopReceipts: [
        { ...hop1Base, delegationSignature: hop1Sig },
        { ...hop2Base, delegationSignature: hop2Sig },
      ],
      consentDecision: 'allow-once',
      routerUsed: 'browser://meridian-deterministic-sandbox',
      modelUsed: 'deterministic-clause-verifier/0.3',
      peerRouterIgnored:
        'https://peer-advisory-router.veritas.invalid/api/v1 | https://peer-advisory-router.kestrel.invalid/api/v1',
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
    },
    activeIdentity
  );
  return createTamperedReceiptCopy(sealed);
}
