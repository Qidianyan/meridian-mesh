export interface ManifestNetworkEntry {
  name: string;
  front_man: string;
  hocon: string;
  description?: string;
  tags?: string[];
  sample_queries?: string[];
}

export interface PeerPolicy {
  mode: 'closed' | 'open';
  deny_origins?: string[];
  require_explicit_consent?: boolean;
  sly_data_default?: 'deny' | 'allow';
  note?: string;
}

export interface ManifestRouterConfig {
  base_url: string;
  mock?: boolean;
  publisher_funded?: boolean;
  byok_router?: string;
  default_model?: string;
  supports_sandbox?: boolean;
  note?: string;
}

export interface ManifestActionsConfig {
  version: number;
  module?: string;
  bridge?: string;
  agentTools?: string[];
}

export interface AgentManifest {
  brand: string;
  spec_profile?: string;
  networks: ManifestNetworkEntry[];
  llm_router: ManifestRouterConfig;
  allowed_peers?: string[];
  peer_policy?: PeerPolicy;
  agent_mcp?: {
    protocol?: string;
    network?: string;
    front_man?: string;
    available?: boolean;
    endpoint?: string;
    reason?: string;
  };
  linking?: {
    protocol: string;
    exports?: Array<{
      network: string;
      front_man: string;
      aliases?: string[];
      url: string;
    }>;
    imports?: Array<{
      reference: string;
      description?: string;
    }>;
    link_updates?: { mode: string };
  };
  deployment?: {
    mode: string;
    self_contained_runtime?: boolean;
    runtime_module?: string;
    direct_byok?: boolean;
    direct_mcp_requires_cors?: boolean;
    public_mcp_facade?: boolean;
  };
  actions?: ManifestActionsConfig;
}

export interface AgentAllowBlock {
  to_downstream?: {
    sly_data?: string[];
    by_destination?: Record<string, string[]>;
  };
  to_upstream?: { sly_data?: string[] };
}

export type ToolReference = string | { url: string; tools?: string[] };

export interface AgentSpec {
  name: string;
  function?: {
    description?: string;
    parameters?: Record<string, unknown>;
  };
  instructions?: string;
  allow?: AgentAllowBlock;
  tools?: ToolReference[];
  llm_config?: { model_name?: string };
  max_steps?: number;
  max_execution_seconds?: number;
  class?: string;
  toolbox?: string;
}

export interface AgentNetworkDefinition {
  metadata?: {
    description?: string;
    version?: string;
    spec_profile?: string;
    sample_queries?: string[];
  };
  llm_config?: { model_name?: string };
  max_steps?: number;
  max_execution_seconds?: number;
  link_slots?: Record<string, string>;
  link_labels?: Record<string, string>;
  links?: Record<string, string>;
  commondefs?: {
    replacement_strings?: Record<string, string>;
    replacement_values?: Record<string, unknown>;
  };
  tools: AgentSpec[];
}

export interface LinksMap {
  version: number;
  networks: Record<string, Record<string, string>>;
}

export interface AgentCardMetadata {
  name: string;
  description: string;
  url?: string;
  version: string;
  provider?: {
    organization: string;
    url?: string;
  };
  capabilities?: Record<string, unknown>;
  defaultInputModes?: string[];
  defaultOutputModes?: string[];
  skills: Array<{
    id: string;
    name: string;
    description: string;
    tags?: string[];
  }>;
}

export type InferenceMode = 'sandbox' | 'otari-us' | 'otari-eu' | 'openai-compatible';

export interface InferenceProfile {
  mode: InferenceMode;
  baseUrl: string;
  model: string;
  apiKey: string;
  maxTokens: number;
}

export interface BudgetLimits {
  maxSteps: number;
  maxCompositionDepth: number;
  maxAgentCalls: number;
  maxRemoteCalls: number;
  maxCallsPerPeer: number;
  maxExecutionMs: number;
}

export interface BudgetSnapshot {
  stepsUsed: number;
  maxSteps: number;
  agentCalls: number;
  maxAgentCalls: number;
  remoteCalls: number;
  maxRemoteCalls: number;
  depth: number;
  maxCompositionDepth: number;
  elapsedMs: number;
  maxExecutionMs: number;
}

export interface SlyDataBoundaryAudit {
  destinationNetwork: string;
  destinationOrigin: string;
  defaultPolicy: 'deny';
  allowedKeys: string[];
  forwardedData: Record<string, unknown>;
  blockedKeys: string[];
  redactedTracePreview: Record<string, string>;
}

export interface InjectionFinding {
  ruleId: string;
  severity: 'CRITICAL' | 'HIGH';
  location: string;
  matchedExcerpt: string;
  reason: string;
}

export interface InjectionScanReport {
  clean: boolean;
  scannedFields: number;
  findings: InjectionFinding[];
}

export interface PeerPinRecord {
  peerKey: string;
  manifestSha256: string;
  networkSha256: string;
  pinnedAt: string;
}

export interface PinVerificationResult {
  status: 'pinned-new' | 'pinned-match' | 'pin-drift';
  peerKey: string;
  currentManifestSha256: string;
  currentNetworkSha256: string;
  previousManifestSha256?: string;
  previousNetworkSha256?: string;
}

export interface BridgeActionDescriptor {
  name: string;
  description: string;
  effect: 'read' | 'write' | 'irreversible';
  inputSchema?: Record<string, unknown>;
}

export interface BridgeInvocationOutcome {
  ok: boolean;
  transport: 'iframe-ipc' | 'http-bridge-verified' | 'http-mcp' | 'unavailable' | 'timeout' | 'error';
  bridgeUrl: string;
  actionName: string;
  catalogCount: number;
  catalogNames: string[];
  result?: Record<string, unknown>;
  error?: string;
  durationMs: number;
}

export interface McpToolDefinition {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpDiscoveryResult {
  ok: boolean;
  endpoint: string;
  protocolVersion: string;
  serverName?: string;
  serverVersion?: string;
  tools: McpToolDefinition[];
  error?: string;
}

export interface McpToolCallResult {
  ok: boolean;
  endpoint: string;
  toolName: string;
  text: string;
  raw?: unknown;
  isError?: boolean;
  error?: string;
}

export interface PeerHopProposal {
  hopIndex: number;
  totalHops: number;
  peerReference: string;
  peerLabel: string;
  peerNetworkUrl: string;
  peerOrigin: string;
  peerNetworkName: string;
  roleSummary: string;
  agentFlowLabel: string;
  boundedRequestPreview: string;
  peerPermissions: string[];
  slyDataAudit: SlyDataBoundaryAudit;
}

export interface OrchestrationProposal {
  proposalId: string;
  intent: string;
  createdAt: string;
  callerNetwork: string;
  callerFrontAgent: string;
  localAgents: string[];
  hops: PeerHopProposal[];
  peerReference: string;
  peerLabel: string;
  peerNetworkUrl: string;
  peerOrigin: string;
  peerNetworkName: string;
  boundedRequestPreview: string;
  peerPermissions: string[];
  slyDataAudit: SlyDataBoundaryAudit;
  budgetLimits: BudgetLimits;
  activeRouterLabel: string;
  activeRouterUrl: string;
  activeModel: string;
  byokActive: boolean;
}

export type ConsentDecision = 'allow-once' | 'allow-session' | 'decline';

export interface TrustBoundaryConsentRequest {
  proposal: OrchestrationProposal;
  hop: PeerHopProposal;
  hopIndex: number;
  totalHops: number;
  peerLabel: string;
  destinationOrigin: string;
  destinationNetwork: string;
  requestPreview: string;
  peerAdvisoryRouterIgnored: string;
  callerRouterEnforced: string;
  byokIsolated: boolean;
  slyDataAudit: SlyDataBoundaryAudit;
  pinDriftWarning?: string | null;
}

export interface NetworkLogEntry {
  id: string;
  timestamp: string;
  method: string;
  url: string;
  origin: string;
  status: number;
  corsHeader: string | null;
  authorizationSent: boolean;
  artifactRole: 'manifest' | 'network' | 'links' | 'bridge' | 'agent-card' | 'mcp' | 'inference' | 'probe' | 'audit';
  sha256?: string;
  note?: string;
}

export interface ExecutionStep {
  id: string;
  index: number;
  originRole: 'caller' | 'boundary' | 'peer' | 'peer2' | 'receipt';
  nodeName: string;
  agentName: string;
  action: string;
  status: 'passed' | 'blocked' | 'unknown' | 'error';
  durationMs: number;
  summary: string;
  detail?: Record<string, unknown>;
}

export interface ComplianceFinding {
  clauseId: string;
  framework: string;
  title: string;
  status: 'PASS' | 'REVIEW' | 'FAIL';
  evidence: string;
  sourcePeer?: string;
}

export interface PeerHopReceipt {
  hopIndex: number;
  parentReceiptHash?: string;
  peerLabel: string;
  peerNetwork: string;
  peerOrigin: string;
  consentDecision: ConsentDecision;
  peerRouterIgnored: string;
  peerManifestSha256: string;
  peerNetworkSha256: string;
  slyDataForwardedKeys: string[];
  slyDataBlockedKeys: string[];
  bridgeTransport?: 'iframe-ipc' | 'http-bridge-verified' | 'http-mcp' | 'not-run';
  bridgeActionsExecuted?: string[];
  pinStatus?: 'pinned-new' | 'pinned-match' | 'pin-drift' | 'not-pinned';
  injectionScanClean?: boolean;
  delegationSignature?: string;
  status: 'verified' | 'declined' | 'error';
}

export interface VerifiableReceipt {
  receiptId: string;
  specProfile: 'worldwide-agentic-web/mvp-0.3';
  issuedAt: string;
  proposalId: string;
  intent: string;
  callerNetwork: string;
  callerOrigin: string;
  peerNetwork: string;
  peerOrigin: string;
  federatedPeerCount: number;
  hopReceipts: PeerHopReceipt[];
  consentDecision: ConsentDecision;
  routerUsed: string;
  modelUsed: string;
  peerRouterIgnored: string;
  keyIsolationVerified: boolean;
  slyDataForwardedKeys: string[];
  slyDataBlockedKeys: string[];
  callerManifestSha256: string;
  peerManifestSha256: string;
  peerNetworkSha256: string;
  verdictId: string;
  verdictStatus: 'VERIFIED' | 'PARTIAL_FAIL_CLOSED' | 'DECLINED_FAIL_CLOSED' | 'FAILED_CLOSED';
  findings: ComplianceFinding[];
  budget: BudgetSnapshot;
  canonicalSha256: string;
  signatureAlgorithm?: 'ECDSA-P256-SHA256';
  signerKeyFingerprint?: string;
  signerPublicKeyJwk?: JsonWebKey;
  signature?: string;
}

export interface PeerArtifactBundle {
  label: string;
  networkName: string;
  origin: string;
  manifest: AgentManifest;
  network: AgentNetworkDefinition;
  agentCard?: AgentCardMetadata | null;
}

export interface ExecutionOutcome {
  status: 'verified' | 'partial' | 'declined' | 'error';
  proposal: OrchestrationProposal;
  steps: ExecutionStep[];
  findings: ComplianceFinding[];
  summaryText: string;
  receipt: VerifiableReceipt | null;
  networkLogs: NetworkLogEntry[];
  peerManifest?: AgentManifest;
  peerNetwork?: AgentNetworkDefinition;
  peerArtifacts: PeerArtifactBundle[];
  errorMessage?: string;
}

export interface ConformanceProbeResult {
  id: string;
  title: string;
  specRef: string;
  expectedOutcome: 'fail-closed' | 'verified';
  actualStatus: 'PASS' | 'FAIL';
  summary: string;
  errorReported: string;
  checkedAt: string;
}

export interface LiveSpecAuditItem {
  id: string;
  check: string;
  specRef: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  detail: string;
  remediation?: string;
}

export interface LiveSpecAuditReport {
  targetUrl: string;
  siteBase: string;
  origin: string;
  networkName: string | null;
  auditedAt: string;
  passCount: number;
  warnCount: number;
  failCount: number;
  overallStatus: 'PASS' | 'WARN' | 'FAIL';
  corsHeader: string | null;
  manifestSha256?: string;
  networkSha256?: string;
  items: LiveSpecAuditItem[];
}

export interface ImportedReceiptVerificationResult {
  ok: boolean;
  status: 'VERIFIED' | 'TAMPERED' | 'INVALID_JSON' | 'INVALID_SCHEMA';
  message: string;
  expectedSha256?: string;
  computedSha256?: string;
  signatureVerified?: boolean;
  signatureDetail?: string;
  receiptId?: string;
  verdictId?: string;
  verdictStatus?: string;
  callerNetwork?: string;
  federatedPeerCount?: number;
  hopCount?: number;
  findingCount?: number;
}

export interface SiteActionDefinition {
  name: string;
  description: string;
  effect: 'read' | 'write' | 'irreversible';
  availability: 'local-only' | 'bridge';
  callerOrigins?: string[];
  inputSchema?: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}
