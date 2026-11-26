import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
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
import { createVerifiableReceipt, sha256Hex, verifyReceiptIntegrity } from '../src/runtime/receipt';
import {
  auditSlyDataBoundary,
  buildPeerPublicFetchInit,
  filterDownstreamSlyData,
  filterUpstreamSlyData,
  redactSlyDataForTrace,
} from '../src/runtime/slyData';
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
const PEER_DIR = path.join(PUBLIC_DIR, 'peers', 'veritas');

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, 'utf8')) as T;
}

describe('MVP Profile 0.3 — Published Artifact Conformance', () => {
  it('validates Meridian Research Hub agent-manifest.json and network graph', () => {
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
  });

  it('validates Veritas Compliance Peer agent-manifest.json and network graph', () => {
    const manifest = readJson<AgentManifest>(path.join(PEER_DIR, 'agent-manifest.json'));
    const network = readJson<AgentNetworkDefinition>(
      path.join(PEER_DIR, 'veritas_compliance_peer.network.json')
    );

    expect(validateManifest(manifest)).toEqual({ valid: true, errors: [] });
    const netReport = validateNetworkDefinition(network);
    expect(netReport.valid).toBe(true);
    expect(netReport.errors).toEqual([]);
    expect(netReport.frontMan).toBe('veritas_auditor');
  });

  it('expands commondefs replacement_strings and pushes top-level defaults down', () => {
    const network = readJson<AgentNetworkDefinition>(
      path.join(PUBLIC_DIR, 'meridian_research_hub.network.json')
    );
    const expanded = expandNetworkConfig(network);
    const front = expanded.tools.find((t) => t.name === 'meridian_orchestrator');
    expect(front?.instructions).toContain('Meridian Research Hub');
    expect(front?.instructions).not.toContain('{site_name}');
    expect(front?.max_steps).toBe(10);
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

  it('enforces exact network name matching in manifest lookup (fail closed)', () => {
    const manifest = readJson<AgentManifest>(path.join(PEER_DIR, 'agent-manifest.json'));
    expect(findExactManifestNetwork(manifest, 'veritas_compliance_peer')?.front_man).toBe(
      'veritas_auditor'
    );
    expect(findExactManifestNetwork(manifest, 'wrong_network_name')).toBeNull();
  });
});

describe('MVP Profile 0.3 — Peer Policy, URL Parsing & Cycle Guards', () => {
  const callerManifest = readJson<AgentManifest>(path.join(PUBLIC_DIR, 'agent-manifest.json'));

  it('parses peer network URLs into siteBase and exact networkName', () => {
    const parsed = parsePeerNetworkUrl(
      'https://peer.example/agents/veritas_compliance_peer',
      'https://caller.example/'
    );
    expect(parsed.origin).toBe('https://peer.example');
    expect(parsed.siteBase).toBe('https://peer.example/agents');
    expect(parsed.networkName).toBe('veritas_compliance_peer');
    expect(parsed.isHttpsOrLoopback).toBe(true);
  });

  it('rejects non-HTTPS external peer URLs while permitting loopback development hosts', () => {
    const remoteHttp = isPeerAllowedByPolicy(
      'http://external.example/net',
      'https://caller.example',
      { ...callerManifest, peer_policy: { mode: 'open' } }
    );
    expect(remoteHttp.allowed).toBe(false);

    const loopbackHttp = isPeerAllowedByPolicy(
      'http://localhost:4174/veritas_compliance_peer',
      'http://127.0.0.1:4173',
      callerManifest
    );
    expect(loopbackHttp.allowed).toBe(true);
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

  it('detects true call-stack composition cycles without flagging completed calls', () => {
    const stack = ['http://127.0.0.1:4173::meridian_research_hub'];
    expect(detectCompositionCycle(stack, 'http://127.0.0.1:4173', 'meridian_research_hub')).toBe(true);
    expect(detectCompositionCycle(stack, 'http://localhost:4174', 'veritas_compliance_peer')).toBe(false);
  });
});

describe('MVP Profile 0.3 — sly_data Firewall & Credential Isolation', () => {
  it('enforces deny-by-default downstream sly_data filtering', () => {
    const network = readJson<AgentNetworkDefinition>(
      path.join(PUBLIC_DIR, 'meridian_research_hub.network.json')
    );
    const front = network.tools.find((t) => t.name === 'meridian_orchestrator');
    const result = filterDownstreamSlyData(DEMO_PRIVATE_CONTEXT, front);

    expect(Object.keys(result.forwarded).sort()).toEqual(['audit_scope', 'jurisdiction']);
    expect(result.blockedKeys).toContain('session_token');
    expect(result.blockedKeys).toContain('visitor_email');
    expect(result.blockedKeys).toContain('byok_api_key');
  });

  it('blocks undeclared upstream sly_data and redacts all trace previews', () => {
    const network = readJson<AgentNetworkDefinition>(
      path.join(PUBLIC_DIR, 'meridian_research_hub.network.json')
    );
    const front = network.tools.find((t) => t.name === 'meridian_orchestrator');

    const upstream = filterUpstreamSlyData(
      { compliance_verdict_id: 'V-123', injected_secret: 'nope' },
      front
    );
    expect(upstream.accepted).toEqual({ compliance_verdict_id: 'V-123' });
    expect(upstream.blockedKeys).toEqual(['injected_secret']);

    const redacted = redactSlyDataForTrace(DEMO_PRIVATE_CONTEXT);
    expect(redacted.session_token).toBe('<redacted>');
    expect(redacted.byok_api_key).toBe('<redacted>');
  });

  it('omits credentials and Authorization headers on public peer artifact fetches', () => {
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

describe('MVP Profile 0.3 — Execution Budgets, Router Isolation & SHA-256 Receipts', () => {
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

  it('auto-detects Mozilla Otari US/EU and enforces caller router precedence over peer manifest router', () => {
    expect(detectProviderPresetFromKey('otk_v1_eu_abc123')).toMatchObject({
      mode: 'otari-eu',
      baseUrl: 'https://eu.api.otari.ai/api/v1',
    });
    expect(detectProviderPresetFromKey('otk_us_abc123')).toMatchObject({
      mode: 'otari-us',
      baseUrl: 'https://api.otari.ai/api/v1',
    });

    const peerManifest = readJson<AgentManifest>(path.join(PEER_DIR, 'agent-manifest.json'));
    const resolved = resolveEffectiveRouter(
      { ...DEFAULT_INFERENCE_PROFILE, mode: 'otari-us', apiKey: 'otk_test_key' },
      peerManifest
    );
    expect(resolved.activeRouterUrl).toBe('https://api.otari.ai/api/v1');
    expect(resolved.peerRouterIgnored).toContain('peer-advisory-router.veritas.invalid');
    expect(resolved.keyIsolationVerified).toBe(true);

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

  it('seals Web Crypto SHA-256 verifiable receipts and detects 1-byte tampering', async () => {
    const digest = await sha256Hex('meridian-mesh-mvp-0.3');
    expect(digest).toHaveLength(64);

    const receipt = await createVerifiableReceipt({
      receiptId: 'rcpt-test-01',
      specProfile: 'worldwide-agentic-web/mvp-0.3',
      issuedAt: '2026-11-26T12:00:00.000Z',
      proposalId: 'prop-test-01',
      intent: 'Audit EU AI Act Art. 50',
      callerNetwork: 'meridian_research_hub',
      callerOrigin: 'http://127.0.0.1:4173',
      peerNetwork: 'veritas_compliance_peer',
      peerOrigin: 'http://localhost:4174',
      consentDecision: 'allow-once',
      routerUsed: 'browser://meridian-deterministic-sandbox',
      modelUsed: 'deterministic-clause-verifier/0.3',
      peerRouterIgnored: 'https://peer-advisory-router.veritas.invalid/api/v1',
      keyIsolationVerified: true,
      slyDataForwardedKeys: ['audit_scope', 'jurisdiction'],
      slyDataBlockedKeys: ['session_token'],
      callerManifestSha256: digest,
      peerManifestSha256: digest,
      peerNetworkSha256: digest,
      verdictId: 'VERITAS-TEST01',
      verdictStatus: 'VERIFIED',
      findings: [],
      budget: new ExecutionBudget().snapshot(),
    });

    const okCheck = await verifyReceiptIntegrity(receipt);
    expect(okCheck.valid).toBe(true);

    const tampered = { ...receipt, verdictId: 'VERITAS-TAMPERED' };
    const tamperedCheck = await verifyReceiptIntegrity(tampered);
    expect(tamperedCheck.valid).toBe(false);
  });
});

describe('MVP Profile 0.3 — Live Dual-Origin CORS Runtime Interop', () => {
  it('enforces fail-closed consent on decline and real cross-origin CORS execution on allow-once', async () => {
    const hubServer = await startStaticCorsServer(PUBLIC_DIR, '127.0.0.1', 0);
    const peerServer = await startStaticCorsServer(PEER_DIR, 'localhost', 0);
    const peerUrl = `${peerServer.origin}/veritas_compliance_peer`;

    try {
      const engine = new MeridianMeshEngine({
        baseUrl: `${hubServer.origin}/`,
        peerUrlOverride: peerUrl,
      });

      const caller = await engine.loadCallerNode();
      expect(caller.manifest.networks[0].name).toBe('meridian_research_hub');

      const proposal = engine.compileProposal(
        'Audit our EU AI Act Art. 50 transparency dossier with Veritas Compliance Peer',
        DEFAULT_INFERENCE_PROFILE
      );
      expect(proposal.peerOrigin).toBe(peerServer.origin);
      expect(peerServer.requestLog).toHaveLength(0);

      // 1. Decline -> zero peer requests!
      const declined = await engine.executeProposal(proposal, 'decline', DEFAULT_INFERENCE_PROFILE);
      expect(declined.status).toBe('declined');
      expect(peerServer.requestLog).toHaveLength(0);
      expect(declined.receipt?.verdictStatus).toBe('DECLINED_FAIL_CLOSED');

      // 2. Allow Once -> real CORS GETs to second origin, zero Authorization headers!
      const verified = await engine.executeProposal(proposal, 'allow-once', DEFAULT_INFERENCE_PROFILE);
      expect(verified.status).toBe('verified');
      expect(verified.findings.length).toBeGreaterThanOrEqual(4);
      expect(verified.receipt?.verdictStatus).toBe('VERIFIED');
      expect(verified.receipt?.keyIsolationVerified).toBe(true);

      const integrity = await verifyReceiptIntegrity(verified.receipt!);
      expect(integrity.valid).toBe(true);
      expect(peerServer.requestLog.some((r) => r.path === '/agent-manifest.json')).toBe(true);
      expect(
        peerServer.requestLog.some((r) => r.path === '/veritas_compliance_peer.network.json')
      ).toBe(true);
      expect(peerServer.requestLog.every((r) => !r.authorizationPresent)).toBe(true);
    } finally {
      await hubServer.close();
      await peerServer.close();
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

  it('inspects live second-origin peer URLs and fails closed on missing network names', async () => {
    const peerServer = await startStaticCorsServer(PEER_DIR, 'localhost', 0);
    try {
      const engine = new MeridianMeshEngine({ baseUrl: 'http://127.0.0.1:4173/' });

      const valid = await engine.inspectCustomPeerUrl(`${peerServer.origin}/veritas_compliance_peer`);
      expect(valid.ok).toBe(true);
      expect(valid.frontMan).toBe('veritas_auditor');
      expect(valid.agentCount).toBe(2);
      expect(valid.corsHeader).toBe('*');

      const missing = await engine.inspectCustomPeerUrl(`${peerServer.origin}/nonexistent_network`);
      expect(missing.ok).toBe(false);
      expect(missing.errors.some((e) => e.includes('exact network'))).toBe(true);
    } finally {
      await peerServer.close();
    }
  });

  it('fails closed cleanly on corrupted HTML/non-JSON peer responses and malformed policy origins', async () => {
    const manifestWithBadOrigins: AgentManifest = {
      brand: 'Test Hub',
      networks: [
        { name: 'test_hub', front_man: 'front', hocon: './net.json' },
      ],
      llm_router: { base_url: 'https://api.otari.ai/api/v1' },
      allowed_peers: ['not-a-valid-origin', 'https://good-peer.example'],
      peer_policy: { mode: 'closed', deny_origins: [':::broken:::'] },
    };
    expect(
      isPeerAllowedByPolicy('https://good-peer.example/net', 'https://caller.example', manifestWithBadOrigins).allowed
    ).toBe(true);

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/agent-manifest.json') && url.includes('127.0.0.1:4173')) {
        return new Response(readFileSync(path.join(PUBLIC_DIR, 'agent-manifest.json'), 'utf8'), { status: 200 });
      }
      if (url.endsWith('/meridian_research_hub.network.json')) {
        return new Response(readFileSync(path.join(PUBLIC_DIR, 'meridian_research_hub.network.json'), 'utf8'), { status: 200 });
      }
      if (url.endsWith('/links.json')) {
        return new Response(readFileSync(path.join(PUBLIC_DIR, 'links.json'), 'utf8'), { status: 200 });
      }
      // Return non-JSON HTML error page from peer
      return new Response('<html><body>502 Bad Gateway</body></html>', { status: 200 });
    };

    const engine = new MeridianMeshEngine({
      baseUrl: 'http://127.0.0.1:4173/',
      fetchImpl: fakeFetch,
      peerUrlOverride: 'https://broken-peer.example/bad_net',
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

  it('registers and executes real public site-actions.js and Veritas bridge-actions.js modules', async () => {
    const siteMod = await import('../public/site-actions.js');
    const siteRegistry = new Map<string, { effect: string; execute: (a: Record<string, unknown>) => Promise<Record<string, unknown>> }>();
    siteMod.registerActions({
      register(def: { name: string; effect: string; execute: (a: Record<string, unknown>) => Promise<Record<string, unknown>> }) {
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
    const peerRegistry = new Map<string, { effect: string; execute: (a: Record<string, unknown>) => Promise<Record<string, unknown>> }>();
    peerBridgeMod.registerActions({
      register(def: { name: string; effect: string; execute: (a: Record<string, unknown>) => Promise<Record<string, unknown>> }) {
        peerRegistry.set(def.name, def);
      },
    });
    const matrixRes = await peerRegistry.get('check_clause_matrix')!.execute({
      claims: 'EU AI Act Art. 50 transparency disclosure',
    });
    expect(matrixRes.ok).toBe(true);
    expect(Number(matrixRes.evaluatedCount)).toBeGreaterThanOrEqual(4);
  });
});
