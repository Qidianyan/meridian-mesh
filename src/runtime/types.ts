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
  };
  actions?: ManifestActionsConfig;
}

export interface AgentAllowBlock {
  to_downstream?: { sly_data?: string[] };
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

export interface OrchestrationProposal {
  proposalId: string;
  intent: string;
  createdAt: string;
  callerNetwork: string;
  callerFrontAgent: string;
  localAgents: string[];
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
  destinationOrigin: string;
  destinationNetwork: string;
  requestPreview: string;
  peerAdvisoryRouterIgnored: string;
  callerRouterEnforced: string;
  byokIsolated: boolean;
  slyDataAudit: SlyDataBoundaryAudit;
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
  artifactRole: 'manifest' | 'network' | 'links' | 'inference' | 'probe';
  sha256?: string;
  note?: string;
}

export interface ExecutionStep {
  id: string;
  index: number;
  originRole: 'caller' | 'boundary' | 'peer' | 'receipt';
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
  verdictStatus: 'VERIFIED' | 'DECLINED_FAIL_CLOSED' | 'FAILED_CLOSED';
  findings: ComplianceFinding[];
  budget: BudgetSnapshot;
  canonicalSha256: string;
}

export interface ExecutionOutcome {
  status: 'verified' | 'declined' | 'error';
  proposal: OrchestrationProposal;
  steps: ExecutionStep[];
  findings: ComplianceFinding[];
  summaryText: string;
  receipt: VerifiableReceipt | null;
  networkLogs: NetworkLogEntry[];
  peerManifest?: AgentManifest;
  peerNetwork?: AgentNetworkDefinition;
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

export interface SiteActionDefinition {
  name: string;
  description: string;
  effect: 'read' | 'write' | 'irreversible';
  availability: 'local-only' | 'bridge';
  requiredFields?: string[];
}
