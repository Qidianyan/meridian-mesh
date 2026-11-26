import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { formatPeerBadge } from '../src/components/ExecutionReceiptStage';
import { FederatedTopologyDiagram } from '../src/components/FederatedTopologyDiagram';
import { ExecutionBudget, ExecutionBudgetError } from '../src/runtime/budget';
import { DEMO_PRIVATE_CONTEXT, MeridianMeshEngine } from '../src/runtime/engine';
import {
  clearInferenceProfile,
  DEFAULT_INFERENCE_PROFILE,
  detectProviderPresetFromKey,
  loadInferenceProfile,
  resolveEffectiveRouter,
  saveInferenceProfile,
} from '../src/runtime/inference';
import {
  createOfflineTamperedSampleReceipt,
  createTamperedReceiptCopy,
  createVerifiableReceipt,
  formatAuditReportMarkdown,
  sha256Hex,
  verifyImportedReceiptJson,
  verifyReceiptIntegrity,
} from '../src/runtime/receipt';
import {
  auditSlyDataBoundary,
  buildPeerPublicFetchInit,
  filterDownstreamSlyData,
  filterUpstreamSlyData,
  redactSlyDataForTrace,
} from '../src/runtime/slyData';
import { runLiveSpecAudit } from '../src/runtime/specAuditor';
import type { AgentManifest, AgentNetworkDefinition } from '../src/runtime/types';
import {
  detectCompositionCycle,
  expandNetworkConfig,
  findExactManifestNetwork,
  isPeerAllowedByPolicy,
  parsePeerNetworkUrl,
  validateManifest,
  validateNetworkDefinition,
} from '../src/runtime/validator';
import { startStaticCorsServer } from '../scripts/serve-mesh.mjs';

const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const VERITAS_DIR = path.join(PUBLIC_DIR, 'peers', 'veritas');
const KESTREL_DIR = path.join(PUBLIC_DIR, 'peers', 'kestrel');

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, 'utf8')) as T;
}

describe('MVP Profile 0.3 — Published 3-Node Artifact Conformance', () => {
  it('validates Meridian Research Hub agent-manifest.json and 2-hop network graph', () => {
    const manifest = readJson<AgentManifest>(path.join(PUBLIC_DIR, 'agent-manifest.json'));
    const network = readJson<AgentNetworkDefinition>(
      path.join(PUBLIC_DIR, 'meridian_research_hub.network.json')
    );

    expect(validateManifest(manifest)).toEqual({ valid: true, errors: [] });
    const netReport = validateNetworkDefinition(network);
    expect(netReport.valid).toBe(true);
    expect(netReport.errors).toEqual([]);
    expect(netReport.frontMan).toBe('meridian_orchestrator');
    expect(netReport.linkSlots).toContain('veritas_compliance_peer');
    expect(netReport.linkSlots).toContain('kestrel_provenance_peer');
  });

  it('validates Veritas Compliance Peer agent-manifest.json and network graph', () => {
    const manifest = readJson<AgentManifest>(path.join(VERITAS_DIR, 'agent-manifest.json'));
    const network = readJson<AgentNetworkDefinition>(
      path.join(VERITAS_DIR, 'veritas_compliance_peer.network.json')
    );

    expect(validateManifest(manifest)).toEqual({ valid: true, errors: [] });
    const netReport = validateNetworkDefinition(network);
    expect(netReport.valid).toBe(true);
    expect(netReport.errors).toEqual([]);
    expect(netReport.frontMan).toBe('veritas_auditor');
  });

  it('validates Kestrel Provenance Peer agent-manifest.json and network graph', () => {
    const manifest = readJson<AgentManifest>(path.join(KESTREL_DIR, 'agent-manifest.json'));
    const network = readJson<AgentNetworkDefinition>(
      path.join(KESTREL_DIR, 'kestrel_provenance_peer.network.json')
    );

    expect(validateManifest(manifest)).toEqual({ valid: true, errors: [] });
    const netReport = validateNetworkDefinition(network);
    expect(netReport.valid).toBe(true);
    expect(netReport.errors).toEqual([]);
    expect(netReport.frontMan).toBe('kestrel_attestor');
    expect(manifest.llm_router?.base_url).toContain('peer-advisory-router.kestrel.invalid');
  });

  it('expands commondefs replacement_strings and pushes top-level defaults down', () => {
    const network = readJson<AgentNetworkDefinition>(
      path.join(PUBLIC_DIR, 'meridian_research_hub.network.json')
    );
    const expanded = expandNetworkConfig(network);
    const front = expanded.tools.find((t) => t.name === 'meridian_orchestrator');
    expect(front?.instructions).toContain('Meridian Research Hub');
    expect(front?.instructions).not.toContain('{site_name}');
    expect(front?.max_steps).toBe(12);
  });

  it('rejects malformed networks with empty tools, duplicates, or dangling tool references', () => {
    expect(validateNetworkDefinition({ tools: [] }).valid).toBe(false);

    const dup = validateNetworkDefinition({
      tools: [
        { name: 'agent_a', instructions: 'first', tools: [] },
        { name: 'agent_a', instructions: 'second', tools: [] },
      ],
    });
    expect(dup.valid).toBe(false);
    expect(dup.errors.some((e) => e.includes('Duplicate agent name'))).toBe(true);

    const dangling = validateNetworkDefinition({
      tools: [{ name: 'front', instructions: 'call missing', tools: ['ghost_agent'] }],
    });
    expect(dangling.valid).toBe(false);
    expect(dangling.errors.some((e) => e.includes("missing tool 'ghost_agent'"))).toBe(true);
  });

  it('enforces exact network name matching in manifest lookup across Veritas and Kestrel', () => {
    const veritasManifest = readJson<AgentManifest>(path.join(VERITAS_DIR, 'agent-manifest.json'));
    const kestrelManifest = readJson<AgentManifest>(path.join(KESTREL_DIR, 'agent-manifest.json'));
    expect(findExactManifestNetwork(veritasManifest, 'veritas_compliance_peer')?.front_man).toBe(
      'veritas_auditor'
    );
    expect(findExactManifestNetwork(kestrelManifest, 'kestrel_provenance_peer')?.front_man).toBe(
      'kestrel_attestor'
    );
    expect(findExactManifestNetwork(kestrelManifest, 'wrong_network_name')).toBeNull();
  });
});

describe('MVP Profile 0.3 — Peer Policy, URL Parsing & Cycle Guards', () => {
  const callerManifest = readJson<AgentManifest>(path.join(PUBLIC_DIR, 'agent-manifest.json'));

  it('parses peer network URLs into siteBase and exact networkName', () => {
    const parsed = parsePeerNetworkUrl(
      'https://peer.example/agents/kestrel_provenance_peer',
      'https://caller.example/'
    );
    expect(parsed.origin).toBe('https://peer.example');
    expect(parsed.siteBase).toBe('https://peer.example/agents');
    expect(parsed.networkName).toBe('kestrel_provenance_peer');
    expect(parsed.isHttpsOrLoopback).toBe(true);
  });

  it('rejects non-HTTPS external peer URLs while permitting loopback development hosts', () => {
    const remoteHttp = isPeerAllowedByPolicy(
      'http://external.example/net',
      'https://caller.example',
      { ...callerManifest, peer_policy: { mode: 'open' } }
    );
    expect(remoteHttp.allowed).toBe(false);

    const veritasLoopback = isPeerAllowedByPolicy(
      'http://localhost:4174/veritas_compliance_peer',
      'http://127.0.0.1:4173',
      callerManifest
    );
    expect(veritasLoopback.allowed).toBe(true);

    const kestrelLoopback = isPeerAllowedByPolicy(
      'http://127.0.0.1:4175/kestrel_provenance_peer',
      'http://127.0.0.1:4173',
      callerManifest
    );
    expect(kestrelLoopback.allowed).toBe(true);
  });

  it('enforces closed allowlist and explicit deny_origins', () => {
    const unlisted = isPeerAllowedByPolicy(
      'https://random-peer.example/net',
      'http://127.0.0.1:4173',
      callerManifest
    );
    expect(unlisted.allowed).toBe(false);

    const explicitlyDenied = isPeerAllowedByPolicy(
      'https://untrusted-broker.example/net',
      'http://127.0.0.1:4173',
      { ...callerManifest, peer_policy: { mode: 'open', deny_origins: ['https://untrusted-broker.example'] } }
    );
    expect(explicitlyDenied.allowed).toBe(false);
  });

  it('detects true call-stack composition cycles across 3-node chains without false positives', () => {
    const stack = [
      'http://127.0.0.1:4173::meridian_research_hub',
      'http://localhost:4174::veritas_compliance_peer',
    ];
    expect(detectCompositionCycle(stack, 'http://127.0.0.1:4173', 'meridian_research_hub')).toBe(true);
    expect(detectCompositionCycle(stack, 'http://localhost:4174', 'veritas_compliance_peer')).toBe(true);
    expect(detectCompositionCycle(stack, 'http://127.0.0.1:4175', 'kestrel_provenance_peer')).toBe(false);
  });
});

describe('MVP Profile 0.3 — Destination-Scoped sly_data Firewall & Credential Isolation', () => {
  it('enforces differentiated per-destination sly_data allowlists between Veritas and Kestrel', () => {
    const network = readJson<AgentNetworkDefinition>(
      path.join(PUBLIC_DIR, 'meridian_research_hub.network.json')
    );
    const front = network.tools.find((t) => t.name === 'meridian_orchestrator');

    const veritasFiltered = filterDownstreamSlyData(
      DEMO_PRIVATE_CONTEXT,
      front,
      'veritas_compliance_peer'
    );
    expect(Object.keys(veritasFiltered.forwarded).sort()).toEqual(['audit_scope', 'jurisdiction']);
    expect(veritasFiltered.blockedKeys).toContain('artifact_hash');
    expect(veritasFiltered.blockedKeys).toContain('sbom_format');
    expect(veritasFiltered.blockedKeys).toContain('session_token');
    expect(veritasFiltered.blockedKeys).toContain('byok_api_key');

    const kestrelFiltered = filterDownstreamSlyData(
      DEMO_PRIVATE_CONTEXT,
      front,
      'kestrel_provenance_peer'
    );
    expect(Object.keys(kestrelFiltered.forwarded).sort()).toEqual(['artifact_hash', 'sbom_format']);
    expect(kestrelFiltered.blockedKeys).toContain('audit_scope');
    expect(kestrelFiltered.blockedKeys).toContain('jurisdiction');
    expect(kestrelFiltered.blockedKeys).toContain('session_token');
    expect(kestrelFiltered.blockedKeys).toContain('visitor_email');
  });

  it('blocks undeclared upstream sly_data while accepting Veritas & Kestrel verdict keys and redacting trace previews', () => {
    const network = readJson<AgentNetworkDefinition>(
      path.join(PUBLIC_DIR, 'meridian_research_hub.network.json')
    );
    const front = network.tools.find((t) => t.name === 'meridian_orchestrator');

    const upstream = filterUpstreamSlyData(
      {
        compliance_verdict_id: 'VERITAS-123',
        attestation_id: 'KESTREL-456',
        injected_secret: 'nope',
      },
      front
    );
    expect(upstream.accepted).toEqual({
      compliance_verdict_id: 'VERITAS-123',
      attestation_id: 'KESTREL-456',
    });
    expect(upstream.blockedKeys).toEqual(['injected_secret']);

    const redacted = redactSlyDataForTrace(DEMO_PRIVATE_CONTEXT);
    expect(redacted.session_token).toBe('<redacted>');
    expect(redacted.byok_api_key).toBe('<redacted>');
    expect(redacted.artifact_hash).toBe('<redacted>');
  });

  it('omits credentials and Authorization headers on public peer artifact fetches and defaults to deny-all without allowlist', () => {
    const init = buildPeerPublicFetchInit();
    expect(init.credentials).toBe('omit');
    expect(init.mode).toBe('cors');
    const headers = (init.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();

    const audit = auditSlyDataBoundary({
      sourceSlyData: DEMO_PRIVATE_CONTEXT,
      callerAgentSpec: undefined,
      destinationNetwork: 'peer_net',
      destinationOrigin: 'https://peer.example',
    });
    expect(audit.allowedKeys).toEqual([]);
    expect(Object.keys(audit.forwardedData)).toEqual([]);
  });
});

describe('MVP Profile 0.3 — Execution Budgets, Router Isolation & Tamper-Evident Receipts', () => {
  it('enforces step, remote call, depth, timeout, and unknown-outcome write non-retry limits', () => {
    const budget = new ExecutionBudget(
      { maxSteps: 2, maxRemoteCalls: 1, maxCallsPerPeer: 1, maxCompositionDepth: 1, maxExecutionMs: 1000 },
      1000
    );
    budget.consumeStep(1100);
    budget.consumeStep(1200);
    expect(() => budget.consumeStep(1300)).toThrow(ExecutionBudgetError);

    budget.enterCompositionDepth(1, 1300);
    expect(() => budget.enterCompositionDepth(2, 1300)).toThrow(ExecutionBudgetError);

    budget.consumeRemoteCall('peer::net', 1300);
    expect(() => budget.consumeRemoteCall('peer::net', 1300)).toThrow(ExecutionBudgetError);

    expect(() => budget.checkDeadline(2500)).toThrow(ExecutionBudgetError);

    expect(budget.canRetryWrite('write-req-1')).toBe(true);
    budget.markWriteOutcomeUnknown('write-req-1');
    expect(budget.canRetryWrite('write-req-1')).toBe(false);
  });

  it('sanitizes negative, zero, and NaN budget overrides back to safe positive defaults', () => {
    const budget = new ExecutionBudget({
      maxSteps: -5,
      maxRemoteCalls: 0,
      maxCompositionDepth: Number.NaN,
      maxExecutionMs: Number.POSITIVE_INFINITY,
    });
    const snap = budget.snapshot();
    expect(snap.maxSteps).toBeGreaterThan(0);
    expect(snap.maxRemoteCalls).toBeGreaterThan(0);
    expect(snap.maxCompositionDepth).toBeGreaterThan(0);
    expect(snap.maxExecutionMs).toBeGreaterThan(0);
  });

  it('auto-detects Mozilla Otari US/EU and enforces caller router precedence over Veritas & Kestrel peer routers', () => {
    expect(detectProviderPresetFromKey('otk_v1_eu_abc123')).toMatchObject({
      mode: 'otari-eu',
      baseUrl: 'https://eu.api.otari.ai/api/v1',
    });
    expect(detectProviderPresetFromKey('otk_us_abc123')).toMatchObject({
      mode: 'otari-us',
      baseUrl: 'https://api.otari.ai/api/v1',
    });

    const veritasManifest = readJson<AgentManifest>(path.join(VERITAS_DIR, 'agent-manifest.json'));
    const kestrelManifest = readJson<AgentManifest>(path.join(KESTREL_DIR, 'agent-manifest.json'));

    const resolvedVeritas = resolveEffectiveRouter(
      { ...DEFAULT_INFERENCE_PROFILE, mode: 'otari-us', apiKey: 'otk_test_key' },
      veritasManifest
    );
    expect(resolvedVeritas.activeRouterUrl).toBe('https://api.otari.ai/api/v1');
    expect(resolvedVeritas.peerRouterIgnored).toContain('peer-advisory-router.veritas.invalid');
    expect(resolvedVeritas.keyIsolationVerified).toBe(true);

    const euPreset = detectProviderPresetFromKey('otk_v1_eu_test');
    const resolvedKestrel = resolveEffectiveRouter(
      { ...DEFAULT_INFERENCE_PROFILE, ...euPreset, apiKey: 'otk_v1_eu_test' },
      kestrelManifest
    );
    expect(resolvedKestrel.activeRouterUrl).toBe('https://eu.api.otari.ai/api/v1');
    expect(resolvedKestrel.peerRouterIgnored).toContain('peer-advisory-router.kestrel.invalid');

    // Storage round-trip & deletion
    const mem = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
    };
    saveInferenceProfile({ ...DEFAULT_INFERENCE_PROFILE, mode: 'otari-us', apiKey: 'otk_123' }, fakeStorage);
    expect(loadInferenceProfile(fakeStorage).apiKey).toBe('otk_123');
    clearInferenceProfile(fakeStorage);
    expect(loadInferenceProfile(fakeStorage).apiKey).toBe('');
  });

  it('seals Web Crypto SHA-256 verifiable receipts and catches 1-char tamper via createTamperedReceiptCopy', async () => {
    const digest = await sha256Hex('meridian-mesh-mvp-0.3');
    expect(digest).toHaveLength(64);

    const receipt = await createVerifiableReceipt({
      receiptId: 'rcpt-test-01',
      specProfile: 'worldwide-agentic-web/mvp-0.3',
      issuedAt: '2026-11-26T12:00:00.000Z',
      proposalId: 'prop-test-01',
      intent: 'Audit EU AI Act Art. 50 & SLSA v1.0',
      callerNetwork: 'meridian_research_hub',
      callerOrigin: 'http://127.0.0.1:4173',
      peerNetwork: 'veritas_compliance_peer -> kestrel_provenance_peer',
      peerOrigin: 'http://localhost:4174 -> http://127.0.0.1:4175',
      federatedPeerCount: 2,
      hopReceipts: [],
      consentDecision: 'allow-once',
      routerUsed: 'browser://meridian-deterministic-sandbox',
      modelUsed: 'deterministic-clause-verifier/0.3',
      peerRouterIgnored: 'https://peer-advisory-router.veritas.invalid/api/v1',
      keyIsolationVerified: true,
      slyDataForwardedKeys: ['audit_scope', 'jurisdiction', 'artifact_hash', 'sbom_format'],
      slyDataBlockedKeys: ['session_token'],
      callerManifestSha256: digest,
      peerManifestSha256: digest,
      peerNetworkSha256: digest,
      verdictId: 'MESH-1234-5678',
      verdictStatus: 'VERIFIED',
      findings: [],
      budget: new ExecutionBudget().snapshot(),
    });

    const okCheck = await verifyReceiptIntegrity(receipt);
    expect(okCheck.valid).toBe(true);

    const tampered = createTamperedReceiptCopy(receipt);
    expect(tampered.verdictId).not.toBe(receipt.verdictId);
    expect(tampered.canonicalSha256).toBe(receipt.canonicalSha256);

    const tamperedCheck = await verifyReceiptIntegrity(tampered);
    expect(tamperedCheck.valid).toBe(false);
    expect(tamperedCheck.computed).not.toBe(tamperedCheck.expected);

    // Restoring original passes cleanly again
    const restoredCheck = await verifyReceiptIntegrity(receipt);
    expect(restoredCheck.valid).toBe(true);
  });
});

describe('MVP Profile 0.3 — Live 3-Origin CORS Multi-Hop Interop', () => {
  it('enforces zero-contact on Hop 1 decline, partial fail-closed on Hop 2 decline, and full 3-node SHA-256 verification on both allowed', async () => {
    const hubServer = await startStaticCorsServer(PUBLIC_DIR, '127.0.0.1', 0);
    const veritasServer = await startStaticCorsServer(VERITAS_DIR, 'localhost', 0);
    const kestrelServer = await startStaticCorsServer(KESTREL_DIR, '127.0.0.1', 0);
    const veritasUrl = `${veritasServer.origin}/veritas_compliance_peer`;
    const kestrelUrl = `${kestrelServer.origin}/kestrel_provenance_peer`;

    try {
      const engine = new MeridianMeshEngine({
        baseUrl: `${hubServer.origin}/`,
        peerUrlOverride: veritasUrl,
        kestrelUrlOverride: kestrelUrl,
      });

      const caller = await engine.loadCallerNode();
      expect(caller.manifest.networks[0].name).toBe('meridian_research_hub');

      const proposal = engine.compileProposal(
        'Audit our EU AI Act Art. 50 transparency dossier and verify SLSA v1.0 provenance',
        DEFAULT_INFERENCE_PROFILE
      );
      expect(proposal.hops).toHaveLength(2);
      expect(proposal.hops[0].peerOrigin).toBe(veritasServer.origin);
      expect(proposal.hops[1].peerOrigin).toBe(kestrelServer.origin);
      expect(proposal.hops[0].slyDataAudit.allowedKeys.sort()).toEqual(['audit_scope', 'jurisdiction']);
      expect(proposal.hops[1].slyDataAudit.allowedKeys.sort()).toEqual(['artifact_hash', 'sbom_format']);
      expect(veritasServer.requestLog).toHaveLength(0);
      expect(kestrelServer.requestLog).toHaveLength(0);

      // 1. Hop 1 Decline -> ZERO requests to Veritas AND ZERO requests to Kestrel!
      const declined = await engine.executeMultiHopProposal(
        proposal,
        async () => 'decline',
        DEFAULT_INFERENCE_PROFILE
      );
      expect(declined.status).toBe('declined');
      expect(veritasServer.requestLog).toHaveLength(0);
      expect(kestrelServer.requestLog).toHaveLength(0);
      expect(declined.receipt?.verdictStatus).toBe('DECLINED_FAIL_CLOSED');

      // 2. Hop 1 Allow + Hop 2 Decline -> Veritas runs, ZERO requests to Kestrel (partial fail-closed)!
      const partial = await engine.executeMultiHopProposal(
        proposal,
        async (req) => (req.hopIndex === 1 ? 'allow-once' : 'decline'),
        DEFAULT_INFERENCE_PROFILE
      );
      expect(partial.status).toBe('partial');
      expect(partial.receipt?.verdictStatus).toBe('PARTIAL_FAIL_CLOSED');
      expect(partial.receipt?.federatedPeerCount).toBe(1);
      expect(veritasServer.requestLog.length).toBeGreaterThanOrEqual(2);
      expect(kestrelServer.requestLog).toHaveLength(0);
      expect((await verifyReceiptIntegrity(partial.receipt!)).valid).toBe(true);

      // 3. Hop 1 Allow + Hop 2 Allow -> Full 3-node multi-hop verified execution!
      veritasServer.requestLog.length = 0;
      kestrelServer.requestLog.length = 0;
      const promptedHops: number[] = [];
      const verified = await engine.executeMultiHopProposal(
        proposal,
        async (req) => {
          promptedHops.push(req.hopIndex);
          return 'allow-once';
        },
        DEFAULT_INFERENCE_PROFILE
      );
      expect(promptedHops).toEqual([1, 2]);
      expect(verified.status).toBe('verified');
      expect(verified.findings.length).toBeGreaterThanOrEqual(6);
      expect(verified.receipt?.verdictStatus).toBe('VERIFIED');
      expect(verified.receipt?.federatedPeerCount).toBe(2);
      expect(verified.receipt?.budget.remoteCalls).toBe(2);
      expect(verified.receipt?.budget.depth).toBe(2);
      expect(verified.receipt?.hopReceipts).toHaveLength(2);
      expect(verified.receipt?.hopReceipts[0].slyDataForwardedKeys.sort()).toEqual([
        'audit_scope',
        'jurisdiction',
      ]);
      expect(verified.receipt?.hopReceipts[1].slyDataForwardedKeys.sort()).toEqual([
        'artifact_hash',
        'sbom_format',
      ]);
      expect(verified.receipt?.peerRouterIgnored).toContain('veritas.invalid');
      expect(verified.receipt?.peerRouterIgnored).toContain('kestrel.invalid');
      expect(verified.receipt?.keyIsolationVerified).toBe(true);
      expect((await verifyReceiptIntegrity(verified.receipt!)).valid).toBe(true);

      expect(veritasServer.requestLog.some((r) => r.path === '/agent-manifest.json')).toBe(true);
      expect(
        veritasServer.requestLog.some((r) => r.path === '/veritas_compliance_peer.network.json')
      ).toBe(true);
      expect(kestrelServer.requestLog.some((r) => r.path === '/agent-manifest.json')).toBe(true);
      expect(
        kestrelServer.requestLog.some((r) => r.path === '/kestrel_provenance_peer.network.json')
      ).toBe(true);
      expect(veritasServer.requestLog.every((r) => !r.authorizationPresent)).toBe(true);
      expect(kestrelServer.requestLog.every((r) => !r.authorizationPresent)).toBe(true);
    } finally {
      await hubServer.close();
      await veritasServer.close();
      await kestrelServer.close();
    }
  });

  it('passes all 4 built-in Section 6 fail-closed conformance probes', () => {
    const engine = new MeridianMeshEngine({ baseUrl: 'http://127.0.0.1:4173/' });
    for (const kind of [
      'denied-origin',
      'malformed-network',
      'composition-cycle',
      'budget-overflow',
    ] as const) {
      const probe = engine.runConformanceProbe(kind);
      expect(probe.actualStatus).toBe('PASS');
      expect(probe.errorReported.length).toBeGreaterThan(5);
    }
  });

  it('inspects live second-origin and third-origin peer URLs and fails closed on missing network names', async () => {
    const veritasServer = await startStaticCorsServer(VERITAS_DIR, 'localhost', 0);
    const kestrelServer = await startStaticCorsServer(KESTREL_DIR, '127.0.0.1', 0);
    try {
      const engine = new MeridianMeshEngine({ baseUrl: 'http://127.0.0.1:4173/' });

      const validVeritas = await engine.inspectCustomPeerUrl(
        `${veritasServer.origin}/veritas_compliance_peer`
      );
      expect(validVeritas.ok).toBe(true);
      expect(validVeritas.frontMan).toBe('veritas_auditor');
      expect(validVeritas.agentCount).toBe(2);
      expect(validVeritas.corsHeader).toBe('*');

      const validKestrel = await engine.inspectCustomPeerUrl(
        `${kestrelServer.origin}/kestrel_provenance_peer`
      );
      expect(validKestrel.ok).toBe(true);
      expect(validKestrel.frontMan).toBe('kestrel_attestor');
      expect(validKestrel.agentCount).toBe(2);
      expect(validKestrel.corsHeader).toBe('*');

      const missing = await engine.inspectCustomPeerUrl(`${kestrelServer.origin}/nonexistent_network`);
      expect(missing.ok).toBe(false);
      expect(missing.errors.some((e) => e.includes('exact network'))).toBe(true);
    } finally {
      await veritasServer.close();
      await kestrelServer.close();
    }
  });

  it('fails closed cleanly on corrupted HTML/non-JSON peer responses and malformed policy origins', async () => {
    const manifestWithBadOrigins: AgentManifest = {
      brand: 'Test Hub',
      networks: [{ name: 'test_hub', front_man: 'front', hocon: './net.json' }],
      llm_router: { base_url: 'https://api.otari.ai/api/v1' },
      allowed_peers: ['not-a-valid-origin', 'https://good-peer.example'],
      peer_policy: { mode: 'closed', deny_origins: [':::broken:::'] },
    };
    expect(
      isPeerAllowedByPolicy('https://good-peer.example/net', 'https://caller.example', manifestWithBadOrigins)
        .allowed
    ).toBe(true);

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/agent-manifest.json') && url.includes('127.0.0.1:4173')) {
        return new Response(readFileSync(path.join(PUBLIC_DIR, 'agent-manifest.json'), 'utf8'), { status: 200 });
      }
      if (url.endsWith('/meridian_research_hub.network.json')) {
        return new Response(readFileSync(path.join(PUBLIC_DIR, 'meridian_research_hub.network.json'), 'utf8'), {
          status: 200,
        });
      }
      if (url.endsWith('/links.json')) {
        return new Response(readFileSync(path.join(PUBLIC_DIR, 'links.json'), 'utf8'), { status: 200 });
      }
      return new Response('<html><body>502 Bad Gateway</body></html>', { status: 200 });
    };

    const engine = new MeridianMeshEngine({
      baseUrl: 'http://127.0.0.1:4173/',
      fetchImpl: fakeFetch,
      peerUrlOverride: 'https://broken-peer.example/bad_net',
      kestrelUrlOverride: 'https://broken-peer.example/bad_net_2',
    });
    await engine.loadCallerNode();
    const proposal = engine.compileProposal('Check broken peer JSON handling', DEFAULT_INFERENCE_PROFILE);
    const outcome = await engine.executeProposal(proposal, 'allow-once', DEFAULT_INFERENCE_PROFILE);
    expect(outcome.status).toBe('error');
    expect(outcome.errorMessage).toContain('not valid JSON');

    const inspection = await engine.inspectCustomPeerUrl('https://broken-peer.example/bad_net');
    expect(inspection.ok).toBe(false);
    expect(inspection.errors.some((e) => e.includes('not valid JSON'))).toBe(true);
  });

  it('caches session trust per peer origin on allow-session and re-prompts immediately after revokeSessionConsent', async () => {
    const hubServer = await startStaticCorsServer(PUBLIC_DIR, '127.0.0.1', 0);
    const veritasServer = await startStaticCorsServer(VERITAS_DIR, 'localhost', 0);
    const kestrelServer = await startStaticCorsServer(KESTREL_DIR, '127.0.0.1', 0);
    try {
      const engine = new MeridianMeshEngine({
        baseUrl: `${hubServer.origin}/`,
        peerUrlOverride: `${veritasServer.origin}/veritas_compliance_peer`,
        kestrelUrlOverride: `${kestrelServer.origin}/kestrel_provenance_peer`,
      });
      await engine.loadCallerNode();
      const proposal = engine.compileProposal('Session trust lifecycle verification', DEFAULT_INFERENCE_PROFILE);

      let promptCount = 0;
      const first = await engine.executeMultiHopProposal(
        proposal,
        async () => {
          promptCount += 1;
          return 'allow-session';
        },
        DEFAULT_INFERENCE_PROFILE
      );
      expect(first.status).toBe('verified');
      expect(promptCount).toBe(2);
      expect(engine.isOriginSessionTrusted(veritasServer.origin)).toBe(true);
      expect(engine.isOriginSessionTrusted(kestrelServer.origin)).toBe(true);

      // Second execution reuses session trust without re-prompting
      const second = await engine.executeMultiHopProposal(
        proposal,
        async () => {
          promptCount += 1;
          return 'allow-once';
        },
        DEFAULT_INFERENCE_PROFILE
      );
      expect(second.status).toBe('verified');
      expect(promptCount).toBe(2);

      // Revoking session trust forces explicit prompts again
      engine.revokeSessionConsent();
      expect(engine.isOriginSessionTrusted(veritasServer.origin)).toBe(false);
      expect(engine.isOriginSessionTrusted(kestrelServer.origin)).toBe(false);
      const third = await engine.executeMultiHopProposal(
        proposal,
        async () => {
          promptCount += 1;
          return 'decline';
        },
        DEFAULT_INFERENCE_PROFILE
      );
      expect(third.status).toBe('declined');
      expect(promptCount).toBe(3);
    } finally {
      await hubServer.close();
      await veritasServer.close();
      await kestrelServer.close();
    }
  });

  it('validates real Kestrel provenance digest & SBOM format rather than returning blind PASS', async () => {
    const { evaluateKestrelProvenanceClauses } = await import('../src/runtime/inference');
    const badHashFindings = evaluateKestrelProvenanceClauses({
      peerOrigin: 'http://127.0.0.1:4175',
      peerNetworkName: 'kestrel_provenance_peer',
      artifactHash: 'plain-invalid-hash',
      sbomFormat: 'CycloneDX-1.6',
    });
    expect(badHashFindings).toHaveLength(2);
    expect(badHashFindings.some((f) => f.status === 'REVIEW')).toBe(true);

    const goodHashFindings = evaluateKestrelProvenanceClauses({
      peerOrigin: 'http://127.0.0.1:4175',
      peerNetworkName: 'kestrel_provenance_peer',
      artifactHash: 'sha256:9fc7c0ccc528a1d4f20b9c8e',
      sbomFormat: 'CycloneDX-1.6',
    });
    expect(goodHashFindings.every((f) => f.status === 'PASS')).toBe(true);
  });
});

describe('MVP Profile 0.3 — Live Spec Auditor (External Site Compliance Engine)', () => {
  it('audits live Meridian Hub, Veritas Peer, and Kestrel Peer origins with 8/8 PASS', async () => {
    const hubServer = await startStaticCorsServer(PUBLIC_DIR, '127.0.0.1', 0);
    const veritasServer = await startStaticCorsServer(VERITAS_DIR, 'localhost', 0);
    const kestrelServer = await startStaticCorsServer(KESTREL_DIR, '127.0.0.1', 0);

    try {
      const hubReport = await runLiveSpecAudit(`${hubServer.origin}/`, { baseUrl: `${hubServer.origin}/` });
      expect(hubReport.overallStatus).toBe('PASS');
      expect(hubReport.passCount).toBe(8);
      expect(hubReport.failCount).toBe(0);

      const veritasReport = await runLiveSpecAudit(`${veritasServer.origin}/veritas_compliance_peer`, {
        baseUrl: `${hubServer.origin}/`,
      });
      expect(veritasReport.overallStatus).toBe('PASS');
      expect(veritasReport.passCount).toBe(8);
      expect(veritasReport.corsHeader).toBe('*');

      const kestrelReport = await runLiveSpecAudit(`${kestrelServer.origin}/kestrel_provenance_peer`, {
        baseUrl: `${hubServer.origin}/`,
      });
      expect(kestrelReport.overallStatus).toBe('PASS');
      expect(kestrelReport.passCount).toBe(8);
      expect(kestrelReport.networkName).toBe('kestrel_provenance_peer');
    } finally {
      await hubServer.close();
      await veritasServer.close();
      await kestrelServer.close();
    }
  });

  it('flags unsupported protocols, missing manifests, and non-JSON payloads with remediation guidance', async () => {
    const badProto = await runLiveSpecAudit('ftp://legacy.example/site');
    expect(badProto.overallStatus).toBe('FAIL');
    expect(badProto.items[0].id).toBe('URL_SYNTAX');
    expect(badProto.items[0].remediation).toBeTruthy();

    const notFound = await runLiveSpecAudit('https://missing.example/', {
      fetchImpl: async () => new Response('Not Found', { status: 404 }),
    });
    expect(notFound.overallStatus).toBe('FAIL');
    expect(notFound.items.some((i) => i.id === 'MANIFEST_FETCH' && i.status === 'FAIL')).toBe(true);

    const htmlPayload = await runLiveSpecAudit('https://broken-html.example/', {
      fetchImpl: async () =>
        new Response('<html>oops</html>', {
          status: 200,
          headers: { 'access-control-allow-origin': '*' },
        }),
    });
    expect(htmlPayload.overallStatus).toBe('FAIL');
    expect(htmlPayload.items[0].detail).toContain('Invalid JSON');
  });

  it('catches wildcard sly_data leakage and missing CORS headers on cross-origin sites', async () => {
    const leakyManifest: AgentManifest = {
      brand: 'Leaky Peer',
      networks: [{ name: 'leaky_net', front_man: 'front', hocon: './leaky.network.json' }],
      llm_router: { base_url: 'https://api.otari.ai/api/v1' },
      peer_policy: { mode: 'open', sly_data_default: 'deny' },
    };
    const leakyNetwork: AgentNetworkDefinition = {
      tools: [
        {
          name: 'front',
          instructions: 'Forward everything unsafely',
          tools: [],
          allow: { to_downstream: { sly_data: ['*'] } },
        },
      ],
    };

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/agent-manifest.json')) {
        return new Response(JSON.stringify(leakyManifest), { status: 200 });
      }
      if (url.endsWith('/leaky.network.json')) {
        return new Response(JSON.stringify(leakyNetwork), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    const report = await runLiveSpecAudit('https://leaky.example/leaky_net', {
      baseUrl: 'http://127.0.0.1:4173/',
      fetchImpl: fakeFetch,
    });
    expect(report.overallStatus).toBe('FAIL');
    expect(report.items.find((i) => i.id === 'CORS_HEADER')?.status).toBe('FAIL');
    expect(report.items.find((i) => i.id === 'SLY_DATA_HYGIENE')?.status).toBe('FAIL');
    expect(report.items.find((i) => i.id === 'SLY_DATA_HYGIENE')?.remediation).toContain('explicit');

    // Also verify wildcard detection inside destination-scoped by_destination map
    const byDestWildcardNet: AgentNetworkDefinition = {
      tools: [
        {
          name: 'front',
          instructions: 'Wildcard inside destination map',
          tools: [],
          allow: { to_downstream: { by_destination: { partner_a: ['*'] } } },
        },
      ],
    };
    const byDestReport = await runLiveSpecAudit('https://leaky.example/leaky_net', {
      baseUrl: 'http://127.0.0.1:4173/',
      fetchImpl: async (input) => {
        const u = String(input);
        if (u.endsWith('/agent-manifest.json')) {
          return new Response(JSON.stringify(leakyManifest), {
            status: 200,
            headers: { 'access-control-allow-origin': '*' },
          });
        }
        if (u.endsWith('/leaky.network.json')) {
          return new Response(JSON.stringify(byDestWildcardNet), {
            status: 200,
            headers: { 'access-control-allow-origin': '*' },
          });
        }
        return new Response('{}', { status: 404 });
      },
    });
    expect(byDestReport.items.find((i) => i.id === 'SLY_DATA_HYGIENE')?.status).toBe('FAIL');
  });

  it('logs an explicit error trace step and seals a verifiable partial receipt when Hop 2 fails with HTTP 502 after Hop 1 succeeds', async () => {
    const hubServer = await startStaticCorsServer(PUBLIC_DIR, '127.0.0.1', 0);
    const veritasServer = await startStaticCorsServer(VERITAS_DIR, 'localhost', 0);
    try {
      const wrappedFetch: typeof fetch = async (input, init) => {
        const u = String(input);
        if (u.includes('kestrel-down.example')) {
          return new Response('Bad Gateway', { status: 502 });
        }
        return globalThis.fetch(input, init);
      };
      const engine = new MeridianMeshEngine({
        baseUrl: `${hubServer.origin}/`,
        fetchImpl: wrappedFetch,
        peerUrlOverride: `${veritasServer.origin}/veritas_compliance_peer`,
        kestrelUrlOverride: 'https://kestrel-down.example/kestrel_provenance_peer',
      });
      await engine.loadCallerNode();
      const proposal = engine.compileProposal('Verify partial failure telemetry on Hop 2 HTTP 502', DEFAULT_INFERENCE_PROFILE);
      const outcome = await engine.executeMultiHopProposal(
        proposal,
        async () => 'allow-once',
        DEFAULT_INFERENCE_PROFILE
      );
      expect(outcome.status).toBe('partial');
      expect(outcome.receipt?.verdictStatus).toBe('PARTIAL_FAIL_CLOSED');
      expect(outcome.steps.some((s) => s.status === 'error' && s.summary.includes('HTTP 502'))).toBe(true);
      expect((await verifyReceiptIntegrity(outcome.receipt!)).valid).toBe(true);
    } finally {
      await hubServer.close();
      await veritasServer.close();
    }
  });

  it('fails closed when auditing a requested network name missing from the peer manifest', async () => {
    const kestrelServer = await startStaticCorsServer(KESTREL_DIR, '127.0.0.1', 0);
    try {
      const report = await runLiveSpecAudit(`${kestrelServer.origin}/unknown_network_slot`, {
        baseUrl: 'http://127.0.0.1:4173/',
      });
      expect(report.overallStatus).toBe('FAIL');
      expect(report.items.find((i) => i.id === 'NETWORK_GRAPH')?.status).toBe('FAIL');
    } finally {
      await kestrelServer.close();
    }
  });
});

describe('MVP Profile 0.3 — Published Browser Action Bridge Modules (All 3 Nodes)', () => {
  it('registers and executes real Meridian site-actions.js and Veritas bridge-actions.js modules', async () => {
    const siteMod = await import('../public/site-actions.js');
    const siteRegistry = new Map<
      string,
      { effect: string; execute: (a: Record<string, unknown>) => Promise<Record<string, unknown>> }
    >();
    siteMod.registerActions({
      register(def: {
        name: string;
        effect: string;
        execute: (a: Record<string, unknown>) => Promise<Record<string, unknown>>;
      }) {
        siteRegistry.set(def.name, def);
      },
    });
    expect(siteRegistry.has('get_mesh_directory')).toBe(true);
    expect(siteRegistry.get('export_audit_receipt')?.effect).toBe('irreversible');
    const digestRes = await siteRegistry.get('verify_manifest_digest')!.execute({
      artifactName: 'agent-manifest.json',
      payload: '{"ok":true}',
    });
    expect(String(digestRes.sha256)).toHaveLength(64);

    const peerBridgeMod = await import('../public/peers/veritas/bridge/bridge-actions.js');
    const peerRegistry = new Map<
      string,
      { effect: string; execute: (a: Record<string, unknown>) => Promise<Record<string, unknown>> }
    >();
    peerBridgeMod.registerActions({
      register(def: {
        name: string;
        effect: string;
        execute: (a: Record<string, unknown>) => Promise<Record<string, unknown>>;
      }) {
        peerRegistry.set(def.name, def);
      },
    });
    const matrixRes = await peerRegistry.get('check_clause_matrix')!.execute({
      claims: 'EU AI Act Art. 50 transparency disclosure',
    });
    expect(matrixRes.ok).toBe(true);
    expect(Number(matrixRes.evaluatedCount)).toBeGreaterThanOrEqual(4);
  });

  it('registers and executes real Kestrel bridge-actions.js provenance verification actions', async () => {
    const kestrelMod = await import('../public/peers/kestrel/bridge/bridge-actions.js');
    const registry = new Map<
      string,
      { effect: string; execute: (a: Record<string, unknown>) => Promise<Record<string, unknown>> }
    >();
    kestrelMod.registerActions({
      register(def: {
        name: string;
        effect: string;
        execute: (a: Record<string, unknown>) => Promise<Record<string, unknown>>;
      }) {
        registry.set(def.name, def);
      },
    });

    expect(registry.has('inspect_sbom_profiles')).toBe(true);
    expect(registry.has('verify_artifact_provenance')).toBe(true);

    const profiles = await registry.get('inspect_sbom_profiles')!.execute({});
    expect(profiles.ok).toBe(true);

    const validAttest = await registry.get('verify_artifact_provenance')!.execute({
      artifact_hash: 'sha256:9fc7c0ccc528a1d4f20b9c8e',
      sbom_format: 'CycloneDX-1.6',
    });
    expect(validAttest.ok).toBe(true);
    expect(validAttest.status).toBe('ATTESTED');

    const badAttest = await registry.get('verify_artifact_provenance')!.execute({
      artifact_hash: 'md5:weak',
      sbom_format: 'CycloneDX-1.6',
    });
    expect(badAttest.ok).toBe(false);
    expect(badAttest.status).toBe('REJECTED');
  });
});

describe('V3 Davos Polish — Markdown Audit Export, Offline Receipt Verifier, Peer Badges & Live SVG Topology', () => {
  async function buildSampleSealedReceipt() {
    const hash = await sha256Hex('meridian-v3-fixture');
    return createVerifiableReceipt({
      receiptId: 'rcpt-v3-001',
      specProfile: 'worldwide-agentic-web/mvp-0.3',
      issuedAt: '2026-11-26T16:00:00.000Z',
      proposalId: 'prop-v3-001',
      intent: 'Audit EU AI Act Art. 50 transparency dossier & SLSA v1.0 provenance',
      callerNetwork: 'meridian_research_hub',
      callerOrigin: 'http://127.0.0.1:4173',
      peerNetwork: 'veritas_compliance_peer -> kestrel_provenance_peer',
      peerOrigin: 'http://localhost:4174 -> http://127.0.0.1:4175',
      federatedPeerCount: 2,
      hopReceipts: [
        {
          hopIndex: 1,
          peerLabel: 'Veritas Compliance Peer',
          peerNetwork: 'veritas_compliance_peer',
          peerOrigin: 'http://localhost:4174',
          consentDecision: 'allow-once',
          peerRouterIgnored: 'https://peer-advisory-router.veritas.invalid/api/v1',
          peerManifestSha256: hash,
          peerNetworkSha256: hash,
          slyDataForwardedKeys: ['audit_scope', 'jurisdiction'],
          slyDataBlockedKeys: ['artifact_hash', 'sbom_format', 'session_token'],
          status: 'verified',
        },
        {
          hopIndex: 2,
          peerLabel: 'Kestrel Provenance Peer',
          peerNetwork: 'kestrel_provenance_peer',
          peerOrigin: 'http://127.0.0.1:4175',
          consentDecision: 'allow-once',
          peerRouterIgnored: 'https://peer-advisory-router.kestrel.invalid/api/v1',
          peerManifestSha256: hash,
          peerNetworkSha256: hash,
          slyDataForwardedKeys: ['artifact_hash', 'sbom_format'],
          slyDataBlockedKeys: ['audit_scope', 'jurisdiction', 'session_token'],
          status: 'verified',
        },
      ],
      consentDecision: 'allow-once',
      routerUsed: 'browser://meridian-deterministic-sandbox',
      modelUsed: 'deterministic-clause-verifier/0.3',
      peerRouterIgnored: 'https://peer-advisory-router.veritas.invalid/api/v1 | https://peer-advisory-router.kestrel.invalid/api/v1',
      keyIsolationVerified: true,
      slyDataForwardedKeys: ['audit_scope', 'jurisdiction', 'artifact_hash', 'sbom_format'],
      slyDataBlockedKeys: ['session_token', 'visitor_email', 'internal_budget_cap', 'byok_api_key'],
      callerManifestSha256: hash,
      peerManifestSha256: hash,
      peerNetworkSha256: hash,
      verdictId: 'MESH-55DE-9ED6',
      verdictStatus: 'VERIFIED',
      findings: [
        {
          clauseId: 'EU-AI-50.2',
          framework: 'EU AI Act',
          title: 'Transparency disclosure',
          status: 'PASS',
          sourcePeer: 'veritas_compliance_peer',
          evidence: 'Published manifest and SHA-256 receipt verified.',
        },
        {
          clauseId: 'SLSA-L2-PROVENANCE',
          framework: 'SLSA v1.0',
          title: 'Provenance digest',
          status: 'PASS',
          sourcePeer: 'kestrel_provenance_peer',
          evidence: 'Artifact hash pinned cleanly.',
        },
      ],
      budget: new ExecutionBudget().snapshot(),
    });
  }

  it('generates a complete human-readable Markdown compliance & provenance audit report preserving full peer network IDs', async () => {
    const receipt = await buildSampleSealedReceipt();
    const md = formatAuditReportMarkdown(receipt);

    expect(md).toContain('# Meridian Mesh Compliance & Provenance Audit Report');
    expect(md).toContain(receipt.canonicalSha256);
    expect(md).toContain('`veritas_compliance_peer`');
    expect(md).toContain('`kestrel_provenance_peer`');
    expect(md).toContain('audit_scope, jurisdiction');
    expect(md).toContain('artifact_hash, sbom_format');
    expect(md).toContain('peer-advisory-router.veritas.invalid');
    expect(md).toContain('EU-AI-50.2');
    expect(md).toContain('SLSA-L2-PROVENANCE');
    expect(md).toContain('`session_token`');
  });

  it('formats declined/empty-findings receipts into clean Markdown without throwing or emitting undefined', async () => {
    const receipt = await buildSampleSealedReceipt();
    const declinedMd = formatAuditReportMarkdown({
      ...receipt,
      federatedPeerCount: 0,
      hopReceipts: [],
      findings: [],
      verdictStatus: 'DECLINED_FAIL_CLOSED',
    });

    expect(declinedMd).toContain('DECLINED_FAIL_CLOSED');
    expect(declinedMd).toContain('No federated peer hops were executed');
    expect(declinedMd).toContain('No peer findings recorded');
    expect(declinedMd).not.toContain('undefined');
  });

  it('verifies valid imported receipt JSON offline via Web Crypto SHA-256', async () => {
    const receipt = await buildSampleSealedReceipt();
    const result = await verifyImportedReceiptJson(JSON.stringify(receipt, null, 2));

    expect(result.ok).toBe(true);
    expect(result.status).toBe('VERIFIED');
    expect(result.computedSha256).toBe(receipt.canonicalSha256);
    expect(result.expectedSha256).toBe(receipt.canonicalSha256);
    expect(result.federatedPeerCount).toBe(2);
    expect(result.findingCount).toBe(2);
  });

  it('detects 1-character tampering across verdictId, findings, and sly_data in offline receipt verifier', async () => {
    const receipt = await buildSampleSealedReceipt();

    const tamperedVerdict = await verifyImportedReceiptJson(
      JSON.stringify(createTamperedReceiptCopy(receipt))
    );
    expect(tamperedVerdict.ok).toBe(false);
    expect(tamperedVerdict.status).toBe('TAMPERED');
    expect(tamperedVerdict.computedSha256).not.toBe(tamperedVerdict.expectedSha256);

    const tamperedFinding = await verifyImportedReceiptJson(
      JSON.stringify({
        ...receipt,
        findings: [{ ...receipt.findings[0], status: 'FAIL' }, receipt.findings[1]],
      })
    );
    expect(tamperedFinding.ok).toBe(false);
    expect(tamperedFinding.status).toBe('TAMPERED');

    const tamperedSly = await verifyImportedReceiptJson(
      JSON.stringify({
        ...receipt,
        slyDataForwardedKeys: [...receipt.slyDataForwardedKeys, 'session_token'],
      })
    );
    expect(tamperedSly.ok).toBe(false);
    expect(tamperedSly.status).toBe('TAMPERED');
  });

  it('fails closed with INVALID_JSON and INVALID_SCHEMA on malformed offline receipt inputs', async () => {
    const empty = await verifyImportedReceiptJson('   ');
    expect(empty.status).toBe('INVALID_JSON');

    const badJson = await verifyImportedReceiptJson('{not valid json');
    expect(badJson.ok).toBe(false);
    expect(badJson.status).toBe('INVALID_JSON');

    const arrInput = await verifyImportedReceiptJson('[]');
    expect(arrInput.status).toBe('INVALID_SCHEMA');

    const missingFields = await verifyImportedReceiptJson(JSON.stringify({ receiptId: 'x' }));
    expect(missingFields.status).toBe('INVALID_SCHEMA');
    expect(missingFields.message).toContain('Missing required receipt field');

    const receipt = await buildSampleSealedReceipt();
    const badDigest = await verifyImportedReceiptJson(
      JSON.stringify({ ...receipt, canonicalSha256: 'not-a-64-char-hex-digest' })
    );
    expect(badDigest.status).toBe('INVALID_SCHEMA');
    expect(badDigest.message).toContain('64-character');

    const uppercaseDigest = await verifyImportedReceiptJson(
      JSON.stringify({ ...receipt, canonicalSha256: receipt.canonicalSha256.toUpperCase() })
    );
    expect(uppercaseDigest.status).toBe('INVALID_SCHEMA');

    const arrayBudget = await verifyImportedReceiptJson(
      JSON.stringify({ ...receipt, budget: [] })
    );
    expect(arrayBudget.status).toBe('INVALID_SCHEMA');

    // Canonicalize round-trip stays consistent when optional fields are explicitly undefined
    const { canonicalSha256: _oldDigest, ...unsignedReceipt } = receipt;
    const receiptWithUndefined = await createVerifiableReceipt({
      ...unsignedReceipt,
      findings: [
        {
          clauseId: 'TEST-1',
          framework: 'OAW 0.3',
          title: 'Optional field test',
          status: 'PASS',
          evidence: 'ok',
          sourcePeer: undefined,
        },
      ],
    });
    const roundTrip = await verifyImportedReceiptJson(JSON.stringify(receiptWithUndefined));
    expect(roundTrip.ok).toBe(true);
    expect(roundTrip.status).toBe('VERIFIED');
  });

  it('builds a real Web Crypto-backed offline tampered sample receipt that reliably reports TAMPERED', async () => {
    const sample = await createOfflineTamperedSampleReceipt();
    expect(sample.canonicalSha256).toHaveLength(64);
    const verified = await verifyImportedReceiptJson(JSON.stringify(sample));
    expect(verified.ok).toBe(false);
    expect(verified.status).toBe('TAMPERED');
  });

  it('maps full peer network identifiers to compact single-word badges while preserving full titles', () => {
    expect(formatPeerBadge('veritas_compliance_peer')).toEqual({
      shortLabel: 'Veritas',
      fullTitle: 'veritas_compliance_peer',
    });
    expect(formatPeerBadge('kestrel_provenance_peer')).toEqual({
      shortLabel: 'Kestrel',
      fullTitle: 'kestrel_provenance_peer',
    });
    expect(formatPeerBadge('meridian_research_hub')).toEqual({
      shortLabel: 'Meridian',
      fullTitle: 'meridian_research_hub',
    });
    expect(formatPeerBadge('aurora_finance_peer')).toEqual({
      shortLabel: 'Aurora',
      fullTitle: 'aurora_finance_peer',
    });
  });

  it('renders live SVG 3-node federated topology across idle, awaiting-consent, verified, tampered, and error states', () => {
    const baseProps = {
      callerOrigin: 'http://127.0.0.1:4173',
      veritasOrigin: 'http://localhost:4174',
      kestrelOrigin: 'http://127.0.0.1:4175',
      veritasKeys: ['audit_scope', 'jurisdiction'],
      kestrelKeys: ['artifact_hash', 'sbom_format'],
      activeRouterLabel: 'Deterministic Protocol Sandbox',
      receiptDigest: '2529a04d30447e80345bc6d0f3d4904e9932bb574c06a904162de15811d2e494',
    };

    const idleHtml = renderToStaticMarkup(
      createElement(FederatedTopologyDiagram, { ...baseProps, status: 'idle', receiptDigest: null })
    );
    expect(idleHtml).toContain('Idle · Zero Peer Contact');
    expect(idleHtml).toContain('GATE 1 · LOCKED');
    expect(idleHtml).toContain('audit_scope');
    expect(idleHtml).toContain('artifact_hash');
    expect(idleHtml).toContain('federated-topology-svg-desktop');
    expect(idleHtml).toContain('federated-topology-svg-mobile');

    const promptHtml = renderToStaticMarkup(
      createElement(FederatedTopologyDiagram, {
        ...baseProps,
        status: 'awaiting-consent',
        activeHop: 1,
        hop1Status: 'prompting',
      })
    );
    expect(promptHtml).toContain('Awaiting Hop 1 Consent');
    expect(promptHtml).toContain('GATE 1 · PROMPT');

    const verifiedHtml = renderToStaticMarkup(
      createElement(FederatedTopologyDiagram, {
        ...baseProps,
        status: 'verified',
        hop1Status: 'verified',
        hop2Status: 'verified',
      })
    );
    expect(verifiedHtml).toContain('3-Node Verified');
    expect(verifiedHtml).toContain('GATE 1 · PASSED');
    expect(verifiedHtml).toContain('GATE 2 · PASSED');
    expect(verifiedHtml).toContain('Digest Verified');

    const tamperedHtml = renderToStaticMarkup(
      createElement(FederatedTopologyDiagram, {
        ...baseProps,
        status: 'tampered',
        hop1Status: 'verified',
        hop2Status: 'verified',
      })
    );
    expect(tamperedHtml).toContain('Tamper Detected');
    expect(tamperedHtml).toContain('Digest Mismatch!');

    const errorHtml = renderToStaticMarkup(
      createElement(FederatedTopologyDiagram, {
        ...baseProps,
        status: 'error',
        hop1Status: 'error',
      })
    );
    expect(errorHtml).toContain('Blocked Fail-Closed');
    expect(errorHtml).toContain('GATE 1 · BLOCKED');

    // Empty allowlist must truthfully display deny-all instead of falling back to hardcoded keys
    const denyAllHtml = renderToStaticMarkup(
      createElement(FederatedTopologyDiagram, {
        ...baseProps,
        veritasKeys: [],
        kestrelKeys: [],
        status: 'idle',
        variant: 'drawer',
      })
    );
    expect(denyAllHtml).toContain('none (deny-all)');
    expect(denyAllHtml).not.toContain('audit_scope');
    expect(denyAllHtml).toContain('drawer-topology-svg-mobile');
  });
});
