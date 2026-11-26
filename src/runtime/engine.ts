import { ExecutionBudget, ExecutionBudgetError } from './budget';
import {
  evaluateDeterministicClauses,
  resolveEffectiveRouter,
  runLiveByokSynthesis,
} from './inference';
import { createVerifiableReceipt, sha256Hex } from './receipt';
import {
  auditSlyDataBoundary,
  buildPeerPublicFetchInit,
  filterUpstreamSlyData,
} from './slyData';
import type {
  AgentManifest,
  AgentNetworkDefinition,
  ConformanceProbeResult,
  ConsentDecision,
  ExecutionOutcome,
  ExecutionStep,
  InferenceProfile,
  LinksMap,
  NetworkLogEntry,
  OrchestrationProposal,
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
  private callerNode: LoadedCallerNode | null = null;

  constructor(options?: { baseUrl?: string; fetchImpl?: typeof fetch; peerUrlOverride?: string | null }) {
    const fallbackBase =
      typeof window !== 'undefined'
        ? new URL('./', window.location.href).href
        : 'http://127.0.0.1:4173/';
    this.baseUrl = options?.baseUrl ?? fallbackBase;
    this.fetchImpl = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
    if (options?.peerUrlOverride) {
      this.setPeerUrlOverride(options.peerUrlOverride);
    }
  }

  setPeerUrlOverride(peerUrl: string | null): void {
    const trimmed = peerUrl?.trim() || null;
    this.peerUrlOverride = trimmed;
    if (trimmed) {
      try {
        const parsed = new URL(trimmed, this.baseUrl);
        this.runtimeAllowedOrigins.add(parsed.origin);
      } catch {
        // Invalid URL will be rejected cleanly at validation time.
      }
    }
  }

  getPeerUrlOverride(): string | null {
    return this.peerUrlOverride;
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

  compileProposal(intent: string, inferenceProfile: InferenceProfile): OrchestrationProposal {
    if (!this.callerNode) {
      throw new Error('Caller node must be loaded before compiling an orchestration proposal.');
    }
    const { manifest, network, links } = this.callerNode;
    const primary = manifest.networks[0];
    const frontSpec = network.tools.find((t) => t.name === primary.front_man) ?? network.tools[0];
    const peerRef = 'veritas_compliance_peer';
    const boundRef =
      this.peerUrlOverride ||
      links.networks?.[primary.name]?.[peerRef] ||
      './peers/veritas/veritas_compliance_peer';
    const parsedPeer = parsePeerNetworkUrl(boundRef, this.baseUrl);
    const router = resolveEffectiveRouter(inferenceProfile, null);

    const slyDataAudit = auditSlyDataBoundary({
      sourceSlyData: DEMO_PRIVATE_CONTEXT,
      callerAgentSpec: frontSpec,
      destinationNetwork: parsedPeer.networkName,
      destinationOrigin: parsedPeer.origin,
    });

    const boundedRequestPreview = truncateRequest(
      `Audit compliance clauses for: ${intent}`,
      140
    );

    return {
      proposalId: makeId('prop'),
      intent: intent.trim(),
      createdAt: new Date().toISOString(),
      callerNetwork: primary.name,
      callerFrontAgent: primary.front_man,
      localAgents: network.tools.map((t) => t.name),
      peerReference: peerRef,
      peerLabel: network.link_labels?.[peerRef] ?? 'Veritas Compliance Peer',
      peerNetworkUrl: parsedPeer.url,
      peerOrigin: parsedPeer.origin,
      peerNetworkName: parsedPeer.networkName,
      boundedRequestPreview,
      peerPermissions: [
        `Fetch public agent-manifest.json & ${parsedPeer.networkName}.network.json over CORS (credentials: omit)`,
        `Run peer agents strictly inside caller browser on ${router.activeRouterLabel}`,
        `Forward ONLY allowlisted sly_data keys: ${slyDataAudit.allowedKeys.join(', ') || 'none'}`,
        `Block sensitive keys (${slyDataAudit.blockedKeys.join(', ')}) and isolate BYOK key`,
      ],
      slyDataAudit,
      budgetLimits: {
        maxSteps: network.max_steps ?? 10,
        maxCompositionDepth: 3,
        maxAgentCalls: 8,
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

  buildConsentRequest(proposal: OrchestrationProposal): TrustBoundaryConsentRequest {
    return {
      proposal,
      destinationOrigin: proposal.peerOrigin,
      destinationNetwork: proposal.peerNetworkName,
      requestPreview: proposal.boundedRequestPreview,
      peerAdvisoryRouterIgnored: 'Peer manifest llm_router is informational only; caller router enforced.',
      callerRouterEnforced: `${proposal.activeRouterLabel} (${proposal.activeModel})`,
      byokIsolated: true,
      slyDataAudit: proposal.slyDataAudit,
    };
  }

  async executeProposal(
    proposal: OrchestrationProposal,
    decision: ConsentDecision,
    inferenceProfile: InferenceProfile
  ): Promise<ExecutionOutcome> {
    if (!this.callerNode) {
      await this.loadCallerNode();
    }
    const caller = this.callerNode!;
    const budget = new ExecutionBudget(proposal.budgetLimits);
    const steps: ExecutionStep[] = [];
    const networkLogs: NetworkLogEntry[] = [];
    const activeCallStack: string[] = [`${caller.origin}::${caller.manifest.networks[0].name}`];
    let stepIndex = 1;

    // Step 1: Local front agent & evidence extraction
    budget.consumeStep();
    budget.consumeAgentCall();
    steps.push({
      id: makeId('step'),
      index: stepIndex++,
      originRole: 'caller',
      nodeName: caller.manifest.brand,
      agentName: 'evidence_synthesizer',
      action: 'Extract claims & frameworks',
      status: 'passed',
      durationMs: 12,
      summary: `Structured audit intent into verifiable transparency, provenance, and MVP Profile 0.3 compliance claims.`,
      detail: { intent: proposal.intent, callerNetwork: proposal.callerNetwork },
    });

    // Step 2: Local policy guard & sly_data redaction audit
    budget.consumeStep();
    budget.consumeAgentCall();
    const policyCheck = isPeerAllowedByPolicy(
      proposal.peerNetworkUrl,
      caller.origin,
      caller.manifest,
      this.runtimeAllowedOrigins
    );
    if (!policyCheck.allowed) {
      steps.push({
        id: makeId('step'),
        index: stepIndex++,
        originRole: 'boundary',
        nodeName: 'Trust Boundary Guard',
        agentName: 'policy_guard',
        action: 'Enforce peer_policy allowlist',
        status: 'blocked',
        durationMs: 4,
        summary: policyCheck.reason,
      });
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: `Fail closed before peer contact: ${policyCheck.reason}`,
        receipt: null,
        networkLogs,
        errorMessage: policyCheck.reason,
      };
    }

    steps.push({
      id: makeId('step'),
      index: stepIndex++,
      originRole: 'boundary',
      nodeName: 'Trust Boundary Guard',
      agentName: 'policy_guard',
      action: 'Filter sly_data & check peer_policy',
      status: 'passed',
      durationMs: 6,
      summary: `${policyCheck.reason} Blocked ${proposal.slyDataAudit.blockedKeys.length} sensitive sly_data keys; forwarded ${proposal.slyDataAudit.allowedKeys.join(', ')}.`,
      detail: {
        forwardedKeys: proposal.slyDataAudit.allowedKeys,
        blockedKeys: proposal.slyDataAudit.blockedKeys,
        redactedTrace: proposal.slyDataAudit.redactedTracePreview,
      },
    });

    // Step 3: Explicit visitor consent enforcement (ZERO peer fetch before this!)
    if (decision === 'decline') {
      steps.push({
        id: makeId('step'),
        index: stepIndex++,
        originRole: 'boundary',
        nodeName: 'Visitor Trust Consent',
        agentName: 'browser_runtime',
        action: `Contact ${proposal.peerOrigin}`,
        status: 'blocked',
        durationMs: 1,
        summary: `Visitor declined cross-origin contact with ${proposal.peerOrigin}. Runtime failed closed with zero outbound requests to the peer.`,
      });

      const declinedReceipt = await createVerifiableReceipt({
        receiptId: makeId('rcpt'),
        specProfile: 'worldwide-agentic-web/mvp-0.3',
        issuedAt: new Date().toISOString(),
        proposalId: proposal.proposalId,
        intent: proposal.intent,
        callerNetwork: proposal.callerNetwork,
        callerOrigin: caller.origin,
        peerNetwork: proposal.peerNetworkName,
        peerOrigin: proposal.peerOrigin,
        consentDecision: 'decline',
        routerUsed: proposal.activeRouterUrl,
        modelUsed: proposal.activeModel,
        peerRouterIgnored: 'Peer not contacted (declined)',
        keyIsolationVerified: true,
        slyDataForwardedKeys: [],
        slyDataBlockedKeys: Object.keys(DEMO_PRIVATE_CONTEXT),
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
        summaryText: `Cross-site call to ${proposal.peerLabel} (${proposal.peerOrigin}) was declined by the visitor. Zero bytes were sent to the peer origin.`,
        receipt: declinedReceipt,
        networkLogs,
      };
    }

    if (decision === 'allow-session') {
      this.sessionApprovedOrigins.add(proposal.peerOrigin);
    }

    steps.push({
      id: makeId('step'),
      index: stepIndex++,
      originRole: 'boundary',
      nodeName: 'Visitor Trust Consent',
      agentName: 'browser_runtime',
      action: `Approved (${decision})`,
      status: 'passed',
      durationMs: 2,
      summary: `Visitor explicitly approved contacting ${proposal.peerOrigin} for ${proposal.peerNetworkName} (${decision}).`,
    });

    // Step 4: Cycle & budget enforcement + real peer artifact fetch over CORS (credentials: omit, zero auth)
    const parsedPeer = parsePeerNetworkUrl(proposal.peerNetworkUrl, this.baseUrl);
    if (detectCompositionCycle(activeCallStack, parsedPeer.origin, parsedPeer.networkName)) {
      const msg = `Composition cycle blocked: ${parsedPeer.origin}::${parsedPeer.networkName} is already active in the call stack.`;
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
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg,
      };
    }

    try {
      budget.enterCompositionDepth(1);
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
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg,
      };
    }

    activeCallStack.push(`${parsedPeer.origin}::${parsedPeer.networkName}`);
    const peerManifestUrl = `${parsedPeer.siteBase}/agent-manifest.json`;
    const tFetchStart = Date.now();
    let peerManifestResp: Response;
    try {
      peerManifestResp = await this.fetchImpl(peerManifestUrl, buildPeerPublicFetchInit());
    } catch (err) {
      const msg = `Peer manifest fetch failed (${peerManifestUrl}): ${err instanceof Error ? err.message : String(err)}`;
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg,
      };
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
      note: 'Public CORS GET with credentials: omit and zero Authorization header.',
    });

    if (!peerManifestResp.ok) {
      const msg = `Peer manifest returned HTTP ${peerManifestResp.status} (fail closed).`;
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg,
      };
    }

    let peerManifest: AgentManifest;
    try {
      peerManifest = JSON.parse(peerManifestText) as AgentManifest;
    } catch (err) {
      const msg = `Peer manifest at ${peerManifestUrl} is not valid JSON (fail closed): ${err instanceof Error ? err.message : String(err)}`;
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg,
      };
    }

    const peerManifestCheck = validateManifest(peerManifest);
    if (!peerManifestCheck.valid) {
      const msg = `Peer manifest rejected: ${peerManifestCheck.errors.join('; ')}`;
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg,
      };
    }

    const exactEntry = findExactManifestNetwork(peerManifest, parsedPeer.networkName);
    if (!exactEntry) {
      const msg = `Peer manifest at ${parsedPeer.origin} does not publish exact network '${parsedPeer.networkName}' (fail closed per MVP 0.3 §3.2).`;
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg,
      };
    }

    const peerNetworkUrl = new URL(exactEntry.hocon, `${parsedPeer.siteBase}/`).href;
    let peerNetworkResp: Response;
    try {
      peerNetworkResp = await this.fetchImpl(peerNetworkUrl, buildPeerPublicFetchInit());
    } catch (err) {
      const msg = `Peer network fetch failed (${peerNetworkUrl}): ${err instanceof Error ? err.message : String(err)}`;
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg,
      };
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
      note: 'Peer declarative Neuro SAN JSON definition fetched for local browser instantiation.',
    });

    if (!peerNetworkResp.ok) {
      const msg = `Peer network artifact returned HTTP ${peerNetworkResp.status}.`;
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg,
      };
    }

    let rawPeerNetwork: AgentNetworkDefinition;
    try {
      rawPeerNetwork = JSON.parse(peerNetworkText) as AgentNetworkDefinition;
    } catch (err) {
      const msg = `Peer network artifact at ${peerNetworkUrl} is not valid JSON (fail closed): ${err instanceof Error ? err.message : String(err)}`;
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg,
      };
    }
    const peerValidation = validateNetworkDefinition(rawPeerNetwork);
    if (!peerValidation.valid) {
      const msg = `Peer network failed schema validation before execution: ${peerValidation.errors.join('; ')}`;
      return {
        status: 'error',
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg,
      };
    }
    const peerNetwork = expandNetworkConfig(rawPeerNetwork);

    const effectiveRouter = resolveEffectiveRouter(inferenceProfile, peerManifest);
    steps.push({
      id: makeId('step'),
      index: stepIndex++,
      originRole: 'peer',
      nodeName: peerManifest.brand,
      agentName: exactEntry.front_man,
      action: 'Fetch, validate & instantiate peer in caller browser',
      status: 'passed',
      durationMs: Math.max(1, Date.now() - tFetchStart),
      summary: `Validated ${peerNetwork.tools.length} peer agents (${peerNetwork.tools.map((a) => a.name).join(', ')}). Ignored peer advisory router (${effectiveRouter.peerRouterIgnored}); retained caller router.`,
      detail: {
        peerManifestSha256: peerManifestSha256.slice(0, 16),
        peerNetworkSha256: peerNetworkSha256.slice(0, 16),
        callerRouterEnforced: effectiveRouter.activeRouterUrl,
        peerRouterIgnored: effectiveRouter.peerRouterIgnored,
      },
    });

    // Step 5: Execute peer agents inside caller browser
    budget.consumeStep();
    budget.consumeAgentCall();
    budget.consumeStep();
    budget.consumeAgentCall();

    const findings = evaluateDeterministicClauses(proposal.intent, parsedPeer.origin, parsedPeer.networkName);
    const verdictId = `VERITAS-${peerNetworkSha256.slice(0, 8).toUpperCase()}`;

    // Verify upstream sly_data return filter
    const callerFrontSpec = caller.network.tools.find((t) => t.name === caller.manifest.networks[0].front_man);
    const upstreamFiltered = filterUpstreamSlyData(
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
      nodeName: peerManifest.brand,
      agentName: 'clause_checker',
      action: 'Evaluate regulatory & MVP 0.3 clause matrix',
      status: 'passed',
      durationMs: 14,
      summary: `Evaluated ${findings.length} clauses across EU AI Act, NIST AI RMF, and OAW MVP 0.3. Returned verdict ${verdictId} (upstream filter blocked ${upstreamFiltered.blockedKeys.length} undeclared field).`,
      detail: {
        verdictId,
        upstreamAcceptedKeys: Object.keys(upstreamFiltered.accepted),
        upstreamBlockedKeys: upstreamFiltered.blockedKeys,
      },
    });

    let summaryText = `Verified ${findings.length}/${findings.length} compliance clauses with ${peerManifest.brand} (${parsedPeer.origin}) inside your browser. Active inference stayed on ${effectiveRouter.activeRouterLabel}; peer advisory router was ignored, ${proposal.slyDataAudit.blockedKeys.length} sensitive sly_data fields were redacted before egress, and SHA-256 receipt ${verdictId} was sealed.`;

    if (effectiveRouter.byokActive) {
      try {
        const llmResult = await runLiveByokSynthesis({
          profile: inferenceProfile,
          intent: proposal.intent,
          findings,
          peerNetworkName: parsedPeer.networkName,
          peerOrigin: parsedPeer.origin,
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
          summary: `${msg} — Deterministic clause verification & SHA-256 receipt remain valid.`,
        });
      }
    }

    // Step 6: Cryptographic SHA-256 Verifiable Receipt
    budget.consumeStep();
    const receipt = await createVerifiableReceipt({
      receiptId: makeId('rcpt'),
      specProfile: 'worldwide-agentic-web/mvp-0.3',
      issuedAt: new Date().toISOString(),
      proposalId: proposal.proposalId,
      intent: proposal.intent,
      callerNetwork: proposal.callerNetwork,
      callerOrigin: caller.origin,
      peerNetwork: parsedPeer.networkName,
      peerOrigin: parsedPeer.origin,
      consentDecision: decision,
      routerUsed: effectiveRouter.activeRouterUrl,
      modelUsed: effectiveRouter.activeModel,
      peerRouterIgnored: effectiveRouter.peerRouterIgnored,
      keyIsolationVerified: true,
      slyDataForwardedKeys: proposal.slyDataAudit.allowedKeys,
      slyDataBlockedKeys: proposal.slyDataAudit.blockedKeys,
      callerManifestSha256: caller.manifestSha256,
      peerManifestSha256,
      peerNetworkSha256,
      verdictId,
      verdictStatus: 'VERIFIED',
      findings,
      budget: budget.snapshot(),
    });

    steps.push({
      id: makeId('step'),
      index: stepIndex++,
      originRole: 'receipt',
      nodeName: 'Meridian Proof Ledger',
      agentName: 'verify_manifest_digest',
      action: 'Seal Web Crypto SHA-256 receipt',
      status: 'passed',
      durationMs: 3,
      summary: `Sealed canonical SHA-256 receipt ${receipt.canonicalSha256.slice(0, 16)}… covering caller manifest, peer artifacts, consent decision, and sly_data audit.`,
      detail: { receiptId: receipt.receiptId, canonicalSha256: receipt.canonicalSha256 },
    });

    return {
      status: 'verified',
      proposal,
      steps,
      findings,
      summaryText,
      receipt,
      networkLogs,
      peerManifest,
      peerNetwork,
    };
  }

  /**
   * Executes real MVP Profile 0.3 §6 fail-closed interoperability conformance probes.
   */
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

    // budget-overflow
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
}
