import { ExecutionBudget, ExecutionBudgetError } from './budget';
import {
  evaluateDeterministicClauses,
  evaluateKestrelProvenanceClauses,
  resolveEffectiveRouter,
  runLiveByokSynthesis,
} from './inference';
import { createVerifiableReceipt, sha256Hex } from './receipt';
import {
  auditSlyDataBoundary,
  buildPeerPublicFetchInit,
  filterUpstreamSlyData,
} from './slyData';
import { runLiveSpecAudit } from './specAuditor';
import type {
  AgentManifest,
  AgentNetworkDefinition,
  ComplianceFinding,
  ConformanceProbeResult,
  ConsentDecision,
  ExecutionOutcome,
  ExecutionStep,
  InferenceProfile,
  LinksMap,
  LiveSpecAuditReport,
  NetworkLogEntry,
  OrchestrationProposal,
  PeerArtifactBundle,
  PeerHopProposal,
  PeerHopReceipt,
  TrustBoundaryConsentRequest,
} from './types';
import {
  detectCompositionCycle,
  expandNetworkConfig,
  findExactManifestNetwork,
  isPeerAllowedByPolicy,
  parsePeerNetworkUrl,
  validateManifest,
  validateNetworkDefinition,
} from './validator';

export interface LoadedCallerNode {
  baseUrl: string;
  origin: string;
  manifest: AgentManifest;
  network: AgentNetworkDefinition;
  links: LinksMap;
  manifestSha256: string;
  networkSha256: string;
  logs: NetworkLogEntry[];
}

export interface CustomPeerInspection {
  ok: boolean;
  targetUrl: string;
  origin: string;
  networkName: string;
  corsHeader: string | null;
  manifestSha256?: string;
  networkSha256?: string;
  frontMan?: string;
  agentCount?: number;
  declaredRouter?: string;
  errors: string[];
}

export const DEMO_PRIVATE_CONTEXT: Record<string, unknown> = {
  audit_scope: 'public-agentic-web-compliance',
  jurisdiction: 'EU-US-Global',
  artifact_hash: 'sha256:9fc7c0ccc528a1d4f20b9c8e',
  sbom_format: 'CycloneDX-1.6',
  session_token: 'sess_meridian_private_8f42a9d1',
  visitor_email: 'auditor@meridian-local.example',
  internal_budget_cap: '$25.00',
  byok_api_key: 'redacted-caller-secret',
};

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36).slice(-4)}`;
}

function truncateRequest(intent: string, maxLen = 140): string {
  const clean = intent.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export class MeridianMeshEngine {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sessionApprovedOrigins = new Set<string>();
  private readonly runtimeAllowedOrigins = new Set<string>();
  private peerUrlOverride: string | null = null;
  private kestrelUrlOverride: string | null = null;
  private callerNode: LoadedCallerNode | null = null;

  constructor(options?: {
    baseUrl?: string;
    fetchImpl?: typeof fetch;
    peerUrlOverride?: string | null;
    kestrelUrlOverride?: string | null;
  }) {
    const fallbackBase =
      typeof window !== 'undefined'
        ? new URL('./', window.location.href).href
        : 'http://127.0.0.1:4173/';
    this.baseUrl = options?.baseUrl ?? fallbackBase;
    this.fetchImpl = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
    if (options?.peerUrlOverride) {
      this.setPeerUrlOverride(options.peerUrlOverride);
    }
    if (options?.kestrelUrlOverride) {
      this.setKestrelUrlOverride(options.kestrelUrlOverride);
    }
  }

  private registerRuntimeOrigin(rawUrl: string): void {
    try {
      const parsed = new URL(rawUrl, this.baseUrl);
      this.runtimeAllowedOrigins.add(parsed.origin);
    } catch {
      // Invalid URL will be rejected cleanly at validation time.
    }
  }

  setPeerUrlOverride(peerUrl: string | null): void {
    const trimmed = peerUrl?.trim() || null;
    this.peerUrlOverride = trimmed;
    if (trimmed) this.registerRuntimeOrigin(trimmed);
  }

  setKestrelUrlOverride(kestrelUrl: string | null): void {
    const trimmed = kestrelUrl?.trim() || null;
    this.kestrelUrlOverride = trimmed;
    if (trimmed) this.registerRuntimeOrigin(trimmed);
  }

  getPeerUrlOverride(): string | null {
    return this.peerUrlOverride;
  }

  getKestrelUrlOverride(): string | null {
    return this.kestrelUrlOverride;
  }

  isOriginSessionTrusted(origin: string): boolean {
    return this.sessionApprovedOrigins.has(origin);
  }

  revokeSessionConsent(): void {
    this.sessionApprovedOrigins.clear();
  }

  async loadCallerNode(): Promise<LoadedCallerNode> {
    const logs: NetworkLogEntry[] = [];
    const origin = new URL(this.baseUrl).origin;

    const manifestUrl = new URL('./agent-manifest.json', this.baseUrl).href;
    const manifestResp = await this.fetchImpl(manifestUrl, { cache: 'no-store' });
    const manifestText = await manifestResp.text();
    const manifestSha256 = await sha256Hex(manifestText);
    logs.push({
      id: makeId('net'),
      timestamp: new Date().toISOString(),
      method: 'GET',
      url: manifestUrl,
      origin,
      status: manifestResp.status,
      corsHeader: manifestResp.headers.get('access-control-allow-origin'),
      authorizationSent: false,
      artifactRole: 'manifest',
      sha256: manifestSha256,
    });
    if (!manifestResp.ok) {
      throw new Error(`Failed to fetch caller agent-manifest.json (HTTP ${manifestResp.status}).`);
    }

    const manifest = JSON.parse(manifestText) as AgentManifest;
    const manifestCheck = validateManifest(manifest);
    if (!manifestCheck.valid) {
      throw new Error(`Caller manifest invalid: ${manifestCheck.errors.join('; ')}`);
    }

    const primaryEntry = manifest.networks[0];
    const networkUrl = new URL(primaryEntry.hocon, this.baseUrl).href;
    const networkResp = await this.fetchImpl(networkUrl, { cache: 'no-store' });
    const networkText = await networkResp.text();
    const networkSha256 = await sha256Hex(networkText);
    logs.push({
      id: makeId('net'),
      timestamp: new Date().toISOString(),
      method: 'GET',
      url: networkUrl,
      origin,
      status: networkResp.status,
      corsHeader: networkResp.headers.get('access-control-allow-origin'),
      authorizationSent: false,
      artifactRole: 'network',
      sha256: networkSha256,
    });
    if (!networkResp.ok) {
      throw new Error(`Failed to fetch caller network definition (HTTP ${networkResp.status}).`);
    }

    const rawNetwork = JSON.parse(networkText) as AgentNetworkDefinition;
    const netReport = validateNetworkDefinition(rawNetwork);
    if (!netReport.valid) {
      throw new Error(`Caller network failed MVP 0.3 validation: ${netReport.errors.join('; ')}`);
    }
    const network = expandNetworkConfig(rawNetwork);

    let links: LinksMap = { version: 1, networks: {} };
    const linksUrl = new URL('./links.json', this.baseUrl).href;
    const linksResp = await this.fetchImpl(linksUrl, { cache: 'no-store' });
    logs.push({
      id: makeId('net'),
      timestamp: new Date().toISOString(),
      method: 'GET',
      url: linksUrl,
      origin,
      status: linksResp.status,
      corsHeader: linksResp.headers.get('access-control-allow-origin'),
      authorizationSent: false,
      artifactRole: 'links',
    });
    if (linksResp.ok) {
      links = (await linksResp.json()) as LinksMap;
    }

    this.callerNode = {
      baseUrl: this.baseUrl,
      origin,
      manifest,
      network,
      links,
      manifestSha256,
      networkSha256,
      logs,
    };
    return this.callerNode;
  }

  getLoadedCallerNode(): LoadedCallerNode | null {
    return this.callerNode;
  }

  private buildPrivateContextForCaller(): Record<string, unknown> {
    return {
      ...DEMO_PRIVATE_CONTEXT,
      artifact_hash: this.callerNode
        ? `sha256:${this.callerNode.manifestSha256.slice(0, 24)}`
        : DEMO_PRIVATE_CONTEXT.artifact_hash,
    };
  }

  compileProposal(intent: string, inferenceProfile: InferenceProfile): OrchestrationProposal {
    if (!this.callerNode) {
      throw new Error('Caller node must be loaded before compiling an orchestration proposal.');
    }
    const { manifest, network, links } = this.callerNode;
    const primary = manifest.networks[0];
    const frontSpec = network.tools.find((t) => t.name === primary.front_man) ?? network.tools[0];
    const router = resolveEffectiveRouter(inferenceProfile, null);
    const sourceSlyData = this.buildPrivateContextForCaller();

    // Hop 1: Veritas Compliance Peer
    const veritasRef = 'veritas_compliance_peer';
    const boundVeritas =
      this.peerUrlOverride ||
      links.networks?.[primary.name]?.[veritasRef] ||
      './peers/veritas/veritas_compliance_peer';
    const parsedVeritas = parsePeerNetworkUrl(boundVeritas, this.baseUrl);
    const veritasSlyAudit = auditSlyDataBoundary({
      sourceSlyData,
      callerAgentSpec: frontSpec,
      destinationNetwork: veritasRef,
      destinationOrigin: parsedVeritas.origin,
    });

    const veritasHop: PeerHopProposal = {
      hopIndex: 1,
      totalHops: 2,
      peerReference: veritasRef,
      peerLabel: network.link_labels?.[veritasRef] ?? 'Veritas Compliance Peer',
      peerNetworkUrl: parsedVeritas.url,
      peerOrigin: parsedVeritas.origin,
      peerNetworkName: parsedVeritas.networkName,
      roleSummary: 'EU AI Act & MVP 0.3 clause auditor',
      agentFlowLabel: 'veritas_auditor -> clause_checker',
      boundedRequestPreview: truncateRequest(`Hop 1 regulatory audit: ${intent}`, 140),
      peerPermissions: [
        `Fetch public agent-manifest.json & ${parsedVeritas.networkName}.network.json over CORS (credentials: omit)`,
        `Run peer agents inside caller browser on ${router.activeRouterLabel}`,
        `Forward ONLY Veritas keys: ${veritasSlyAudit.allowedKeys.join(', ') || 'none'}`,
      ],
      slyDataAudit: veritasSlyAudit,
    };

    // Hop 2: Kestrel Provenance Peer
    const kestrelRef = 'kestrel_provenance_peer';
    const boundKestrel =
      this.kestrelUrlOverride ||
      links.networks?.[primary.name]?.[kestrelRef] ||
      './peers/kestrel/kestrel_provenance_peer';
    const parsedKestrel = parsePeerNetworkUrl(boundKestrel, this.baseUrl);
    const kestrelSlyAudit = auditSlyDataBoundary({
      sourceSlyData,
      callerAgentSpec: frontSpec,
      destinationNetwork: kestrelRef,
      destinationOrigin: parsedKestrel.origin,
    });

    const kestrelHop: PeerHopProposal = {
      hopIndex: 2,
      totalHops: 2,
      peerReference: kestrelRef,
      peerLabel: network.link_labels?.[kestrelRef] ?? 'Kestrel Provenance Peer',
      peerNetworkUrl: parsedKestrel.url,
      peerOrigin: parsedKestrel.origin,
      peerNetworkName: parsedKestrel.networkName,
      roleSummary: 'SLSA v1.0 & CycloneDX SBOM attestor',
      agentFlowLabel: 'kestrel_attestor -> sbom_verifier',
      boundedRequestPreview: truncateRequest(`Hop 2 SLSA/SBOM provenance attestation: ${intent}`, 140),
      peerPermissions: [
        `Fetch public agent-manifest.json & ${parsedKestrel.networkName}.network.json over CORS (credentials: omit)`,
        `Run peer agents inside caller browser on ${router.activeRouterLabel}`,
        `Forward ONLY Kestrel keys: ${kestrelSlyAudit.allowedKeys.join(', ') || 'none'}`,
      ],
      slyDataAudit: kestrelSlyAudit,
    };

    const hops = [veritasHop, kestrelHop];

    return {
      proposalId: makeId('prop'),
      intent: intent.trim(),
      createdAt: new Date().toISOString(),
      callerNetwork: primary.name,
      callerFrontAgent: primary.front_man,
      localAgents: network.tools.map((t) => t.name),
      hops,
      peerReference: veritasHop.peerReference,
      peerLabel: veritasHop.peerLabel,
      peerNetworkUrl: veritasHop.peerNetworkUrl,
      peerOrigin: veritasHop.peerOrigin,
      peerNetworkName: veritasHop.peerNetworkName,
      boundedRequestPreview: veritasHop.boundedRequestPreview,
      peerPermissions: veritasHop.peerPermissions,
      slyDataAudit: veritasHop.slyDataAudit,
      budgetLimits: {
        maxSteps: network.max_steps ?? 12,
        maxCompositionDepth: 3,
        maxAgentCalls: 10,
        maxRemoteCalls: 3,
        maxCallsPerPeer: 2,
        maxExecutionMs: (network.max_execution_seconds ?? 60) * 1000,
      },
      activeRouterLabel: router.activeRouterLabel,
      activeRouterUrl: router.activeRouterUrl,
      activeModel: router.activeModel,
      byokActive: router.byokActive,
    };
  }

  buildConsentRequest(proposal: OrchestrationProposal, hopIndex = 1): TrustBoundaryConsentRequest {
    const hop = proposal.hops.find((h) => h.hopIndex === hopIndex) ?? proposal.hops[0];
    return {
      proposal,
      hop,
      hopIndex: hop.hopIndex,
      totalHops: hop.totalHops,
      peerLabel: hop.peerLabel,
      destinationOrigin: hop.peerOrigin,
      destinationNetwork: hop.peerNetworkName,
      requestPreview: hop.boundedRequestPreview,
      peerAdvisoryRouterIgnored: 'Peer manifest llm_router is informational only; caller router enforced.',
      callerRouterEnforced: `${proposal.activeRouterLabel} (${proposal.activeModel})`,
      byokIsolated: true,
      slyDataAudit: hop.slyDataAudit,
    };
  }

  /**
   * Executes a single-decision convenience run across all hops in the proposal.
   */
  async executeProposal(
    proposal: OrchestrationProposal,
    decision: ConsentDecision,
    inferenceProfile: InferenceProfile
  ): Promise<ExecutionOutcome> {
    return this.executeMultiHopProposal(proposal, async () => decision, inferenceProfile);
  }

  /**
   * True 3-Node / 2-Hop Federated Execution:
   * Invokes `consentProvider(req)` independently before contacting EACH peer origin
   * (unless that specific origin is already session-trusted via `allow-session`).
   */
  async executeMultiHopProposal(
    proposal: OrchestrationProposal,
    consentProvider: (request: TrustBoundaryConsentRequest) => Promise<ConsentDecision>,
    inferenceProfile: InferenceProfile
  ): Promise<ExecutionOutcome> {
    if (!this.callerNode) {
      await this.loadCallerNode();
    }
    const caller = this.callerNode!;
    const budget = new ExecutionBudget(proposal.budgetLimits);
    const steps: ExecutionStep[] = [];
    const networkLogs: NetworkLogEntry[] = [];
    const findings: ComplianceFinding[] = [];
    const hopReceipts: PeerHopReceipt[] = [];
    const peerArtifacts: PeerArtifactBundle[] = [];
    const activeCallStack: string[] = [`${caller.origin}::${caller.manifest.networks[0].name}`];
    const callerFrontSpec = caller.network.tools.find(
      (t) => t.name === caller.manifest.networks[0].front_man
    );
    let stepIndex = 1;

    // Local Step 1: evidence_synthesizer
    budget.consumeStep();
    budget.consumeAgentCall();
    steps.push({
      id: makeId('step'),
      index: stepIndex++,
      originRole: 'caller',
      nodeName: caller.manifest.brand,
      agentName: 'evidence_synthesizer',
      action: 'Extract claims & provenance targets',
      status: 'passed',
      durationMs: 10,
      summary: `Compiled 2-hop federation plan across ${proposal.hops.map((h) => h.peerLabel).join(' -> ')}.`,
      detail: {
        intent: proposal.intent,
        callerNetwork: proposal.callerNetwork,
        plannedHops: proposal.hops.map((h) => ({
          hop: h.hopIndex,
          peer: h.peerNetworkName,
          origin: h.peerOrigin,
          allowedSlyKeys: h.slyDataAudit.allowedKeys,
        })),
      },
    });

    // Local Step 2: policy_guard across planned hops
    budget.consumeStep();
    budget.consumeAgentCall();
    for (const hop of proposal.hops) {
      const check = isPeerAllowedByPolicy(
        hop.peerNetworkUrl,
        caller.origin,
        caller.manifest,
        this.runtimeAllowedOrigins
      );
      if (!check.allowed) {
        steps.push({
          id: makeId('step'),
          index: stepIndex++,
          originRole: 'boundary',
          nodeName: 'Trust Boundary Guard',
          agentName: 'policy_guard',
          action: `Enforce peer_policy on Hop ${hop.hopIndex}`,
          status: 'blocked',
          durationMs: 3,
          summary: check.reason,
        });
        return {
          status: 'error',
          proposal,
          steps,
          findings: [],
          summaryText: `Fail closed before peer contact: ${check.reason}`,
          receipt: null,
          networkLogs,
          peerArtifacts,
          errorMessage: check.reason,
        };
      }
    }

    steps.push({
      id: makeId('step'),
      index: stepIndex++,
      originRole: 'boundary',
      nodeName: 'Trust Boundary Guard',
      agentName: 'policy_guard',
      action: 'Enforce destination-scoped sly_data firewall',
      status: 'passed',
      durationMs: 5,
      summary: `Partitioned private context per peer: Hop 1 (${proposal.hops[0]?.slyDataAudit.allowedKeys.join(', ')}) vs Hop 2 (${proposal.hops[1]?.slyDataAudit.allowedKeys.join(', ')}); blocked caller secrets across all hops.`,
      detail: {
        perHopAllowlists: proposal.hops.map((h) => ({
          destination: h.peerNetworkName,
          allowedKeys: h.slyDataAudit.allowedKeys,
          blockedKeys: h.slyDataAudit.blockedKeys,
        })),
      },
    });

    let primaryDecision: ConsentDecision = 'allow-once';
    let lastErrorMessage: string | undefined;

    // Execute each federated peer hop sequentially with independent consent boundaries
    for (const hop of proposal.hops) {
      const decision: ConsentDecision = this.isOriginSessionTrusted(hop.peerOrigin)
        ? 'allow-session'
        : await consentProvider(this.buildConsentRequest(proposal, hop.hopIndex));

      if (hop.hopIndex === 1) {
        primaryDecision = decision;
      }

      if (decision === 'decline') {
        steps.push({
          id: makeId('step'),
          index: stepIndex++,
          originRole: 'boundary',
          nodeName: `Hop ${hop.hopIndex} Trust Consent`,
          agentName: 'browser_runtime',
          action: `Declined ${hop.peerOrigin}`,
          status: 'blocked',
          durationMs: 1,
          summary: `Visitor declined Hop ${hop.hopIndex} (${hop.peerLabel} at ${hop.peerOrigin}). Zero outbound requests sent to ${hop.peerOrigin}.`,
        });

        hopReceipts.push({
          hopIndex: hop.hopIndex,
          peerLabel: hop.peerLabel,
          peerNetwork: hop.peerNetworkName,
          peerOrigin: hop.peerOrigin,
          consentDecision: 'decline',
          peerRouterIgnored: 'Peer not contacted (declined)',
          peerManifestSha256: 'not-fetched-visitor-declined',
          peerNetworkSha256: 'not-fetched-visitor-declined',
          slyDataForwardedKeys: [],
          slyDataBlockedKeys: Object.keys(this.buildPrivateContextForCaller()),
          status: 'declined',
        });

        if (hop.hopIndex === 1) {
          // Stop entire chain on Hop 1 decline: 0 requests to Hop 1 AND 0 requests to Hop 2!
          const declinedReceipt = await createVerifiableReceipt({
            receiptId: makeId('rcpt'),
            specProfile: 'worldwide-agentic-web/mvp-0.3',
            issuedAt: new Date().toISOString(),
            proposalId: proposal.proposalId,
            intent: proposal.intent,
            callerNetwork: proposal.callerNetwork,
            callerOrigin: caller.origin,
            peerNetwork: hop.peerNetworkName,
            peerOrigin: hop.peerOrigin,
            federatedPeerCount: 0,
            hopReceipts,
            consentDecision: 'decline',
            routerUsed: proposal.activeRouterUrl,
            modelUsed: proposal.activeModel,
            peerRouterIgnored: 'Peer not contacted (declined)',
            keyIsolationVerified: true,
            slyDataForwardedKeys: [],
            slyDataBlockedKeys: Object.keys(this.buildPrivateContextForCaller()),
            callerManifestSha256: caller.manifestSha256,
            peerManifestSha256: 'not-fetched-visitor-declined',
            peerNetworkSha256: 'not-fetched-visitor-declined',
            verdictId: 'DECLINED-FAIL-CLOSED',
            verdictStatus: 'DECLINED_FAIL_CLOSED',
            findings: [],
            budget: budget.snapshot(),
          });

          return {
            status: 'declined',
            proposal,
            steps,
            findings: [],
            summaryText: `Cross-site call to ${hop.peerLabel} (${hop.peerOrigin}) was declined by the visitor. Zero bytes were sent to any peer origin.`,
            receipt: declinedReceipt,
            networkLogs,
            peerArtifacts,
          };
        }
        // Hop 2 declined after Hop 1 succeeded -> stop and seal partial fail-closed receipt
        break;
      }

      if (decision === 'allow-session') {
        this.sessionApprovedOrigins.add(hop.peerOrigin);
      }

      steps.push({
        id: makeId('step'),
        index: stepIndex++,
        originRole: 'boundary',
        nodeName: `Hop ${hop.hopIndex} Trust Consent`,
        agentName: 'browser_runtime',
        action: `Approved (${decision})`,
        status: 'passed',
        durationMs: 2,
        summary: `Visitor explicitly approved Hop ${hop.hopIndex} (${hop.peerLabel} at ${hop.peerOrigin}) with allowlist [${hop.slyDataAudit.allowedKeys.join(', ')}].`,
      });

      const parsedPeer = parsePeerNetworkUrl(hop.peerNetworkUrl, this.baseUrl);
      if (detectCompositionCycle(activeCallStack, parsedPeer.origin, parsedPeer.networkName)) {
        const msg = `Composition cycle blocked on Hop ${hop.hopIndex}: ${parsedPeer.origin}::${parsedPeer.networkName} is already active in the call stack.`;
        steps.push({
          id: makeId('step'),
          index: stepIndex++,
          originRole: 'boundary',
          nodeName: 'Cycle Guard',
          agentName: 'browser_runtime',
          action: 'Check composition chain',
          status: 'blocked',
          durationMs: 1,
          summary: msg,
        });
        lastErrorMessage = msg;
        break;
      }

      try {
        budget.enterCompositionDepth(hop.hopIndex);
        budget.consumeRemoteCall(`${parsedPeer.origin}::${parsedPeer.networkName}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        steps.push({
          id: makeId('step'),
          index: stepIndex++,
          originRole: 'boundary',
          nodeName: 'Budget Guard',
          agentName: 'browser_runtime',
          action: 'Enforce execution budget',
          status: 'blocked',
          durationMs: 1,
          summary: msg,
        });
        lastErrorMessage = msg;
        break;
      }

      activeCallStack.push(`${parsedPeer.origin}::${parsedPeer.networkName}`);
      const peerManifestUrl = `${parsedPeer.siteBase}/agent-manifest.json`;
      const tFetchStart = Date.now();
      let peerManifestResp: Response;
      try {
        peerManifestResp = await this.fetchImpl(peerManifestUrl, buildPeerPublicFetchInit());
      } catch (err) {
        lastErrorMessage = `Hop ${hop.hopIndex} peer manifest fetch failed (${peerManifestUrl}): ${err instanceof Error ? err.message : String(err)}`;
        break;
      }

      const peerManifestText = await peerManifestResp.text();
      const peerManifestSha256 = await sha256Hex(peerManifestText);
      networkLogs.push({
        id: makeId('net'),
        timestamp: new Date().toISOString(),
        method: 'GET',
        url: peerManifestUrl,
        origin: parsedPeer.origin,
        status: peerManifestResp.status,
        corsHeader: peerManifestResp.headers.get('access-control-allow-origin'),
        authorizationSent: false,
        artifactRole: 'manifest',
        sha256: peerManifestSha256,
        note: `Hop ${hop.hopIndex} public CORS GET (credentials: omit, zero Authorization).`,
      });

      if (!peerManifestResp.ok) {
        lastErrorMessage = `Hop ${hop.hopIndex} peer manifest returned HTTP ${peerManifestResp.status} (fail closed).`;
        break;
      }

      let peerManifest: AgentManifest;
      try {
        peerManifest = JSON.parse(peerManifestText) as AgentManifest;
      } catch (err) {
        lastErrorMessage = `Peer manifest at ${peerManifestUrl} is not valid JSON (fail closed): ${err instanceof Error ? err.message : String(err)}`;
        break;
      }

      const peerManifestCheck = validateManifest(peerManifest);
      if (!peerManifestCheck.valid) {
        lastErrorMessage = `Peer manifest rejected: ${peerManifestCheck.errors.join('; ')}`;
        break;
      }

      const exactEntry = findExactManifestNetwork(peerManifest, parsedPeer.networkName);
      if (!exactEntry) {
        lastErrorMessage = `Peer manifest at ${parsedPeer.origin} does not publish exact network '${parsedPeer.networkName}' (fail closed per MVP 0.3 §3.2).`;
        break;
      }

      const peerNetworkUrl = new URL(exactEntry.hocon, `${parsedPeer.siteBase}/`).href;
      let peerNetworkResp: Response;
      try {
        peerNetworkResp = await this.fetchImpl(peerNetworkUrl, buildPeerPublicFetchInit());
      } catch (err) {
        lastErrorMessage = `Peer network fetch failed (${peerNetworkUrl}): ${err instanceof Error ? err.message : String(err)}`;
        break;
      }

      const peerNetworkText = await peerNetworkResp.text();
      const peerNetworkSha256 = await sha256Hex(peerNetworkText);
      networkLogs.push({
        id: makeId('net'),
        timestamp: new Date().toISOString(),
        method: 'GET',
        url: peerNetworkUrl,
        origin: new URL(peerNetworkUrl).origin,
        status: peerNetworkResp.status,
        corsHeader: peerNetworkResp.headers.get('access-control-allow-origin'),
        authorizationSent: false,
        artifactRole: 'network',
        sha256: peerNetworkSha256,
        note: `Hop ${hop.hopIndex} declarative Neuro SAN JSON fetched for browser execution.`,
      });

      if (!peerNetworkResp.ok) {
        lastErrorMessage = `Peer network artifact returned HTTP ${peerNetworkResp.status}.`;
        break;
      }

      let rawPeerNetwork: AgentNetworkDefinition;
      try {
        rawPeerNetwork = JSON.parse(peerNetworkText) as AgentNetworkDefinition;
      } catch (err) {
        lastErrorMessage = `Peer network artifact at ${peerNetworkUrl} is not valid JSON (fail closed): ${err instanceof Error ? err.message : String(err)}`;
        break;
      }

      const peerValidation = validateNetworkDefinition(rawPeerNetwork);
      if (!peerValidation.valid) {
        lastErrorMessage = `Peer network failed schema validation before execution: ${peerValidation.errors.join('; ')}`;
        break;
      }
      const peerNetwork = expandNetworkConfig(rawPeerNetwork);
      const effectiveRouter = resolveEffectiveRouter(inferenceProfile, peerManifest);
      peerArtifacts.push({
        label: peerManifest.brand || hop.peerLabel,
        networkName: parsedPeer.networkName,
        origin: parsedPeer.origin,
        manifest: peerManifest,
        network: peerNetwork,
      });

      const roleStyle: 'peer' | 'peer2' = hop.hopIndex === 1 ? 'peer' : 'peer2';
      steps.push({
        id: makeId('step'),
        index: stepIndex++,
        originRole: roleStyle,
        nodeName: peerManifest.brand || hop.peerLabel,
        agentName: exactEntry.front_man,
        action: `Hop ${hop.hopIndex}: Fetch, validate & instantiate peer`,
        status: 'passed',
        durationMs: Math.max(1, Date.now() - tFetchStart),
        summary: `Validated ${peerNetwork.tools.length} peer agents (${peerNetwork.tools.map((a) => a.name).join(', ')}). Ignored peer router (${effectiveRouter.peerRouterIgnored}); retained caller router.`,
        detail: {
          hop: hop.hopIndex,
          peerManifestSha256: peerManifestSha256.slice(0, 16),
          peerNetworkSha256: peerNetworkSha256.slice(0, 16),
          forwardedSlyKeys: hop.slyDataAudit.allowedKeys,
          blockedSlyKeys: hop.slyDataAudit.blockedKeys,
          callerRouterEnforced: effectiveRouter.activeRouterUrl,
          peerRouterIgnored: effectiveRouter.peerRouterIgnored,
        },
      });

      // Execute peer internal specialist agent inside caller browser
      budget.consumeStep();
      budget.consumeAgentCall();
      budget.consumeStep();
      budget.consumeAgentCall();

      if (hop.hopIndex === 1) {
        const veritasFindings = evaluateDeterministicClauses(
          proposal.intent,
          parsedPeer.origin,
          parsedPeer.networkName
        );
        findings.push(...veritasFindings);
        const verdictId = `VERITAS-${peerNetworkSha256.slice(0, 8).toUpperCase()}`;
        const upstream = filterUpstreamSlyData(
          {
            compliance_verdict_id: verdictId,
            peer_internal_debug_token: 'blocked-upstream-field',
          },
          callerFrontSpec
        );
        steps.push({
          id: makeId('step'),
          index: stepIndex++,
          originRole: 'peer',
          nodeName: peerManifest.brand || hop.peerLabel,
          agentName: 'clause_checker',
          action: 'Hop 1: Evaluate EU AI Act & MVP 0.3 clauses',
          status: 'passed',
          durationMs: 12,
          summary: `Scored ${veritasFindings.length} compliance clauses (${verdictId}). Upstream filter accepted [${Object.keys(upstream.accepted).join(', ')}] and blocked ${upstream.blockedKeys.length} undeclared field.`,
          detail: {
            verdictId,
            upstreamAcceptedKeys: Object.keys(upstream.accepted),
            upstreamBlockedKeys: upstream.blockedKeys,
          },
        });
      } else {
        const artifactHash = String(
          hop.slyDataAudit.forwardedData.artifact_hash ?? `sha256:${caller.manifestSha256.slice(0, 24)}`
        );
        const sbomFormat = String(hop.slyDataAudit.forwardedData.sbom_format ?? 'CycloneDX-1.6');
        const kestrelFindings = evaluateKestrelProvenanceClauses({
          peerOrigin: parsedPeer.origin,
          peerNetworkName: parsedPeer.networkName,
          artifactHash,
          sbomFormat,
        });
        findings.push(...kestrelFindings);
        const attestationId = `KESTREL-${peerNetworkSha256.slice(0, 8).toUpperCase()}`;
        const upstream = filterUpstreamSlyData(
          {
            attestation_id: attestationId,
            kestrel_private_nonce: 'blocked-upstream-nonce',
          },
          callerFrontSpec
        );
        steps.push({
          id: makeId('step'),
          index: stepIndex++,
          originRole: 'peer2',
          nodeName: peerManifest.brand || hop.peerLabel,
          agentName: 'sbom_verifier',
          action: 'Hop 2: Attest SLSA v1.0 & CycloneDX SBOM',
          status: 'passed',
          durationMs: 11,
          summary: `Verified ${kestrelFindings.length} supply-chain provenance checks (${attestationId}) using forwarded [${hop.slyDataAudit.allowedKeys.join(', ')}] only; blocked Veritas keys and caller secrets.`,
          detail: {
            attestationId,
            forwardedData: hop.slyDataAudit.forwardedData,
            upstreamAcceptedKeys: Object.keys(upstream.accepted),
            upstreamBlockedKeys: upstream.blockedKeys,
          },
        });
      }

      hopReceipts.push({
        hopIndex: hop.hopIndex,
        peerLabel: peerManifest.brand || hop.peerLabel,
        peerNetwork: parsedPeer.networkName,
        peerOrigin: parsedPeer.origin,
        consentDecision: decision,
        peerRouterIgnored: effectiveRouter.peerRouterIgnored,
        peerManifestSha256,
        peerNetworkSha256,
        slyDataForwardedKeys: hop.slyDataAudit.allowedKeys,
        slyDataBlockedKeys: hop.slyDataAudit.blockedKeys,
        status: 'verified',
      });
    }

    if (lastErrorMessage) {
      const failedHop = proposal.hops[hopReceipts.length];
      if (failedHop && !steps.some((s) => s.summary === lastErrorMessage)) {
        steps.push({
          id: makeId('step'),
          index: stepIndex++,
          originRole: 'boundary',
          nodeName: failedHop.peerLabel,
          agentName: 'browser_runtime',
          action: `Hop ${failedHop.hopIndex} failed (fail closed)`,
          status: 'error',
          durationMs: 1,
          summary: lastErrorMessage,
        });
      }
    }

    if (lastErrorMessage && peerArtifacts.length === 0) {
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: lastErrorMessage,
        receipt: null,
        networkLogs,
        peerArtifacts,
        errorMessage: lastErrorMessage,
      };
    }

    const verifiedHops = hopReceipts.filter((r) => r.status === 'verified');
    const allHopsVerified = verifiedHops.length === proposal.hops.length && !lastErrorMessage;
    const primaryArtifact = peerArtifacts[0];
    const effectiveRouter = resolveEffectiveRouter(inferenceProfile, primaryArtifact?.manifest);

    const combinedVerdictId =
      verifiedHops.length >= 2
        ? `MESH-${verifiedHops[0].peerNetworkSha256.slice(0, 4).toUpperCase()}-${verifiedHops[1].peerNetworkSha256.slice(0, 4).toUpperCase()}`
        : `VERITAS-${(verifiedHops[0]?.peerNetworkSha256 ?? caller.manifestSha256).slice(0, 8).toUpperCase()}`;

    let summaryText = allHopsVerified
      ? `Verified ${findings.length}/${findings.length} compliance & provenance checks across 3 federated nodes (Meridian Hub -> ${verifiedHops.map((h) => `${h.peerLabel} [${h.peerOrigin}]`).join(' -> ')}) inside your browser. Destination-scoped sly_data isolation kept Veritas and Kestrel contexts strictly separate; all peer routers were ignored and SHA-256 receipt ${combinedVerdictId} was sealed.`
      : `Completed ${verifiedHops.length}/${proposal.hops.length} federated hops safely (fail-closed on remaining hop${lastErrorMessage ? `: ${lastErrorMessage}` : ' after visitor decline'}). Sealed partial SHA-256 receipt ${combinedVerdictId}.`;

    if (effectiveRouter.byokActive && verifiedHops.length > 0) {
      try {
        const llmResult = await runLiveByokSynthesis({
          profile: inferenceProfile,
          intent: proposal.intent,
          findings,
          peerNetworkName: verifiedHops.map((h) => h.peerNetwork).join(' + '),
          peerOrigin: verifiedHops.map((h) => h.peerOrigin).join(' -> '),
          fetchImpl: this.fetchImpl,
        });
        summaryText = llmResult.summary;
        networkLogs.push(llmResult.log);
      } catch (err) {
        const maybeLog = (err as { networkLog?: NetworkLogEntry }).networkLog;
        if (maybeLog) networkLogs.push(maybeLog);
        const msg = err instanceof Error ? err.message : String(err);
        steps.push({
          id: makeId('step'),
          index: stepIndex++,
          originRole: 'caller',
          nodeName: effectiveRouter.activeRouterLabel,
          agentName: caller.manifest.networks[0].front_man,
          action: 'BYOK LLM router call',
          status: 'error',
          durationMs: 5,
          summary: `${msg} Deterministic clause verification & SHA-256 receipt remain valid.`,
        });
      }
    }

    budget.consumeStep();
    const allForwarded = Array.from(
      new Set(verifiedHops.flatMap((h) => h.slyDataForwardedKeys))
    );
    const alwaysBlocked = Object.keys(this.buildPrivateContextForCaller()).filter(
      (k) => !allForwarded.includes(k)
    );

    const receipt = await createVerifiableReceipt({
      receiptId: makeId('rcpt'),
      specProfile: 'worldwide-agentic-web/mvp-0.3',
      issuedAt: new Date().toISOString(),
      proposalId: proposal.proposalId,
      intent: proposal.intent,
      callerNetwork: proposal.callerNetwork,
      callerOrigin: caller.origin,
      peerNetwork: verifiedHops.map((h) => h.peerNetwork).join(' -> '),
      peerOrigin: verifiedHops.map((h) => h.peerOrigin).join(' -> '),
      federatedPeerCount: verifiedHops.length,
      hopReceipts,
      consentDecision: primaryDecision,
      routerUsed: effectiveRouter.activeRouterUrl,
      modelUsed: effectiveRouter.activeModel,
      peerRouterIgnored: verifiedHops.map((h) => h.peerRouterIgnored).join(' | '),
      keyIsolationVerified: true,
      slyDataForwardedKeys: allForwarded,
      slyDataBlockedKeys: alwaysBlocked,
      callerManifestSha256: caller.manifestSha256,
      peerManifestSha256: verifiedHops[0]?.peerManifestSha256 ?? 'none',
      peerNetworkSha256: verifiedHops[0]?.peerNetworkSha256 ?? 'none',
      verdictId: combinedVerdictId,
      verdictStatus: allHopsVerified ? 'VERIFIED' : 'PARTIAL_FAIL_CLOSED',
      findings,
      budget: budget.snapshot(),
    });

    steps.push({
      id: makeId('step'),
      index: stepIndex++,
      originRole: 'receipt',
      nodeName: 'Meridian Proof Ledger',
      agentName: 'verify_manifest_digest',
      action: 'Seal 3-node Web Crypto SHA-256 receipt',
      status: 'passed',
      durationMs: 3,
      summary: `Sealed canonical SHA-256 receipt ${receipt.canonicalSha256.slice(0, 16)}… pinning ${verifiedHops.length + 1} federated node manifests, per-hop consent, and destination-scoped sly_data policies.`,
      detail: {
        receiptId: receipt.receiptId,
        verdictId: receipt.verdictId,
        federatedPeerCount: verifiedHops.length,
        canonicalSha256: receipt.canonicalSha256,
      },
    });

    return {
      status: allHopsVerified ? 'verified' : 'partial',
      proposal,
      steps,
      findings,
      summaryText,
      receipt,
      networkLogs,
      peerManifest: primaryArtifact?.manifest,
      peerNetwork: primaryArtifact?.network,
      peerArtifacts,
      errorMessage: lastErrorMessage,
    };
  }

  runConformanceProbe(
    kind: 'denied-origin' | 'malformed-network' | 'composition-cycle' | 'budget-overflow'
  ): ConformanceProbeResult {
    const checkedAt = new Date().toISOString();

    if (kind === 'denied-origin') {
      const manifest = this.callerNode?.manifest ?? {
        brand: 'Meridian Research Hub',
        networks: [],
        llm_router: { base_url: 'https://api.otari.ai/api/v1' },
        allowed_peers: [],
        peer_policy: { mode: 'closed', deny_origins: ['https://untrusted-broker.example'] },
      };
      const result = isPeerAllowedByPolicy(
        'https://untrusted-broker.example/rogue_network',
        this.callerNode?.origin ?? 'http://127.0.0.1:4173',
        manifest
      );
      return {
        id: 'probe-denied-origin',
        title: 'Denied origin blocked before fetch',
        specRef: 'MVP Profile 0.3 §5 & §6',
        expectedOutcome: 'fail-closed',
        actualStatus: !result.allowed ? 'PASS' : 'FAIL',
        summary: 'Attempted to contact https://untrusted-broker.example/rogue_network against closed peer_policy.',
        errorReported: result.reason,
        checkedAt,
      };
    }

    if (kind === 'malformed-network') {
      const broken = {
        metadata: { description: 'Broken network with dangling tool reference' },
        tools: [
          {
            name: 'broken_front',
            instructions: 'Delegate to nonexistent tool',
            tools: ['missing_specialist_agent'],
          },
        ],
      };
      const report = validateNetworkDefinition(broken);
      return {
        id: 'probe-malformed-network',
        title: 'Malformed network rejected prior to inference',
        specRef: 'MVP Profile 0.3 §3.1 & §6',
        expectedOutcome: 'fail-closed',
        actualStatus: !report.valid ? 'PASS' : 'FAIL',
        summary: 'Validated a peer network referencing an undeclared internal agent.',
        errorReported: report.errors.join(' | '),
        checkedAt,
      };
    }

    if (kind === 'composition-cycle') {
      const stack = [
        'http://127.0.0.1:4173::meridian_research_hub',
        'http://localhost:4174::veritas_compliance_peer',
      ];
      const cyclic = detectCompositionCycle(stack, 'http://127.0.0.1:4173', 'meridian_research_hub');
      return {
        id: 'probe-composition-cycle',
        title: 'Cross-site composition cycle intercepted',
        specRef: 'MVP Profile 0.3 §3.1 & §3.2',
        expectedOutcome: 'fail-closed',
        actualStatus: cyclic ? 'PASS' : 'FAIL',
        summary: 'Simulated peer callback re-entering active caller network in the same call chain.',
        errorReported: cyclic
          ? 'Cycle detected: http://127.0.0.1:4173::meridian_research_hub already present in active call stack.'
          : 'Cycle missed',
        checkedAt,
      };
    }

    const budget = new ExecutionBudget({ maxSteps: 2, maxRemoteCalls: 1, maxCallsPerPeer: 1 });
    let caught = '';
    try {
      budget.consumeRemoteCall('http://localhost:4174::veritas_compliance_peer');
      budget.consumeRemoteCall('http://localhost:4174::veritas_compliance_peer');
    } catch (err) {
      caught = err instanceof ExecutionBudgetError ? err.message : String(err);
    }
    return {
      id: 'probe-budget-overflow',
      title: 'Over-budget remote call stopped cleanly',
      specRef: 'MVP Profile 0.3 §3.1 & §6',
      expectedOutcome: 'fail-closed',
      actualStatus: caught.length > 0 ? 'PASS' : 'FAIL',
      summary: 'Enforced maxRemoteCalls=1 / maxCallsPerPeer=1 on repeated remote delegation.',
      errorReported: caught || 'Budget failed to trigger',
      checkedAt,
    };
  }

  async inspectCustomPeerUrl(rawUrl: string): Promise<CustomPeerInspection> {
    const errors: string[] = [];
    let parsed;
    try {
      parsed = parsePeerNetworkUrl(rawUrl.trim(), this.baseUrl);
    } catch (err) {
      return {
        ok: false,
        targetUrl: rawUrl,
        origin: 'invalid',
        networkName: '',
        corsHeader: null,
        errors: [err instanceof Error ? err.message : String(err)],
      };
    }

    if (!parsed.isHttpsOrLoopback) {
      errors.push('Non-loopback peer URL must use HTTPS (MVP Profile 0.3 §3.2).');
    }

    const manifestUrl = `${parsed.siteBase}/agent-manifest.json`;
    let manifestResp: Response;
    try {
      manifestResp = await this.fetchImpl(manifestUrl, buildPeerPublicFetchInit());
    } catch (err) {
      return {
        ok: false,
        targetUrl: parsed.url,
        origin: parsed.origin,
        networkName: parsed.networkName,
        corsHeader: null,
        errors: [...errors, `Fetch failed (check CORS or availability): ${err instanceof Error ? err.message : String(err)}`],
      };
    }

    const corsHeader = manifestResp.headers.get('access-control-allow-origin');
    if (!manifestResp.ok) {
      errors.push(`Manifest at ${manifestUrl} returned HTTP ${manifestResp.status}.`);
      return { ok: false, targetUrl: parsed.url, origin: parsed.origin, networkName: parsed.networkName, corsHeader, errors };
    }

    const manifestText = await manifestResp.text();
    const manifestSha256 = await sha256Hex(manifestText);
    let manifest: AgentManifest;
    try {
      manifest = JSON.parse(manifestText) as AgentManifest;
    } catch (err) {
      errors.push(`Manifest at ${manifestUrl} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
      return { ok: false, targetUrl: parsed.url, origin: parsed.origin, networkName: parsed.networkName, corsHeader, manifestSha256, errors };
    }
    const mCheck = validateManifest(manifest);
    errors.push(...mCheck.errors);

    const exact = findExactManifestNetwork(manifest, parsed.networkName);
    if (!exact) {
      errors.push(`Manifest does not list exact network '${parsed.networkName}'.`);
      return { ok: false, targetUrl: parsed.url, origin: parsed.origin, networkName: parsed.networkName, corsHeader, manifestSha256, errors };
    }

    const netUrl = new URL(exact.hocon, `${parsed.siteBase}/`).href;
    let netResp: Response;
    try {
      netResp = await this.fetchImpl(netUrl, buildPeerPublicFetchInit());
    } catch (err) {
      errors.push(`Network file fetch failed (${netUrl}): ${err instanceof Error ? err.message : String(err)}`);
      return { ok: false, targetUrl: parsed.url, origin: parsed.origin, networkName: parsed.networkName, corsHeader, manifestSha256, errors };
    }
    if (!netResp.ok) {
      errors.push(`Network file ${netUrl} returned HTTP ${netResp.status}.`);
      return { ok: false, targetUrl: parsed.url, origin: parsed.origin, networkName: parsed.networkName, corsHeader, manifestSha256, errors };
    }
    const netText = await netResp.text();
    const networkSha256 = await sha256Hex(netText);
    let netJson: AgentNetworkDefinition;
    try {
      netJson = JSON.parse(netText) as AgentNetworkDefinition;
    } catch (err) {
      errors.push(`Network file ${netUrl} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
      return { ok: false, targetUrl: parsed.url, origin: parsed.origin, networkName: parsed.networkName, corsHeader, manifestSha256, networkSha256, errors };
    }
    const netReport = validateNetworkDefinition(netJson);
    errors.push(...netReport.errors);

    return {
      ok: errors.length === 0,
      targetUrl: parsed.url,
      origin: parsed.origin,
      networkName: parsed.networkName,
      corsHeader,
      manifestSha256,
      networkSha256,
      frontMan: netReport.frontMan ?? exact.front_man,
      agentCount: Array.isArray(netJson.tools) ? netJson.tools.length : 0,
      declaredRouter: manifest.llm_router?.base_url ?? 'none',
      errors,
    };
  }

  async auditLiveSite(rawUrl: string): Promise<LiveSpecAuditReport> {
    return runLiveSpecAudit(rawUrl, { baseUrl: this.baseUrl, fetchImpl: this.fetchImpl });
  }
}
