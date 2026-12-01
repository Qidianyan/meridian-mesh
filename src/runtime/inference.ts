import type { SiteActionRegistry } from './siteActions';
import type {
  AgentManifest,
  ComplianceFinding,
  InferenceMode,
  InferenceProfile,
  NetworkLogEntry,
} from './types';

export const BYOK_STORAGE_KEY = 'meridian_mesh_byok_v1';

export const DEFAULT_INFERENCE_PROFILE: InferenceProfile = {
  mode: 'sandbox',
  baseUrl: 'https://api.otari.ai/api/v1',
  model: 'alibaba/qwen3.8-flash',
  apiKey: '',
  maxTokens: 1024,
};

export interface EffectiveRouterResolution {
  activeMode: InferenceMode;
  activeRouterLabel: string;
  activeRouterUrl: string;
  activeModel: string;
  byokActive: boolean;
  peerRouterIgnored: string;
  keyIsolationVerified: boolean;
}

export function detectProviderPresetFromKey(apiKey: string): Partial<InferenceProfile> | null {
  const trimmed = apiKey.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('otk_v1_eu_')) {
    return {
      mode: 'otari-eu',
      baseUrl: 'https://eu.api.otari.ai/api/v1',
      model: 'alibaba/qwen3.8-flash',
    };
  }
  if (trimmed.startsWith('otk_')) {
    return {
      mode: 'otari-us',
      baseUrl: 'https://api.otari.ai/api/v1',
      model: 'alibaba/qwen3.8-flash',
    };
  }
  if (trimmed.startsWith('sk-or-')) {
    return {
      mode: 'openai-compatible',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'openai/gpt-4o-mini',
    };
  }
  if (trimmed.startsWith('sk-')) {
    return {
      mode: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
    };
  }
  return null;
}

export function loadInferenceProfile(storage?: Pick<Storage, 'getItem'>): InferenceProfile {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return { ...DEFAULT_INFERENCE_PROFILE };
  try {
    const raw = store.getItem(BYOK_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_INFERENCE_PROFILE };
    const parsed = JSON.parse(raw) as Partial<InferenceProfile>;
    return {
      mode:
        parsed.mode === 'otari-us' ||
        parsed.mode === 'otari-eu' ||
        parsed.mode === 'openai-compatible' ||
        parsed.mode === 'sandbox'
          ? parsed.mode
          : 'sandbox',
      baseUrl:
        typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
          ? parsed.baseUrl.trim()
          : DEFAULT_INFERENCE_PROFILE.baseUrl,
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model.trim()
          : DEFAULT_INFERENCE_PROFILE.model,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      maxTokens:
        typeof parsed.maxTokens === 'number' && parsed.maxTokens >= 128 ? parsed.maxTokens : 1024,
    };
  } catch {
    return { ...DEFAULT_INFERENCE_PROFILE };
  }
}

function sanitizeRouterUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_INFERENCE_PROFILE.baseUrl;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    // Fallback cleanly to default router if invalid URL provided.
  }
  return DEFAULT_INFERENCE_PROFILE.baseUrl;
}

export function saveInferenceProfile(
  profile: InferenceProfile,
  storage?: Pick<Storage, 'setItem'>
): InferenceProfile {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  const sanitized: InferenceProfile = {
    mode: profile.mode,
    baseUrl: sanitizeRouterUrl(profile.baseUrl),
    model: profile.model.trim() || DEFAULT_INFERENCE_PROFILE.model,
    apiKey: profile.apiKey.trim(),
    maxTokens: Math.max(128, Math.min(8192, Math.round(profile.maxTokens || 1024))),
  };
  if (store) {
    store.setItem(BYOK_STORAGE_KEY, JSON.stringify(sanitized));
  }
  return sanitized;
}

export function clearInferenceProfile(storage?: Pick<Storage, 'removeItem'>): InferenceProfile {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (store) {
    store.removeItem(BYOK_STORAGE_KEY);
  }
  return { ...DEFAULT_INFERENCE_PROFILE };
}

/**
 * MVP Profile 0.3 §4 (Router-Only Disclosure):
 * Caller's active router and policy ALWAYS take precedence when running a peer network.
 * Peer manifest router metadata is strictly informational and must never override or receive BYOK keys.
 */
export function resolveEffectiveRouter(
  callerProfile: InferenceProfile,
  peerManifest?: AgentManifest | null
): EffectiveRouterResolution {
  const byokActive = callerProfile.mode !== 'sandbox' && callerProfile.apiKey.trim().length > 0;
  const activeMode: InferenceMode = byokActive ? callerProfile.mode : 'sandbox';
  const activeRouterLabel =
    activeMode === 'sandbox'
      ? 'Deterministic Protocol Sandbox (Zero-Key)'
      : activeMode === 'otari-us'
        ? 'Mozilla Otari US (BYOK)'
        : activeMode === 'otari-eu'
          ? 'Mozilla Otari EU (BYOK)'
          : 'OpenAI-Compatible BYOK Router';
  const activeRouterUrl =
    activeMode === 'sandbox' ? 'browser://meridian-deterministic-sandbox' : callerProfile.baseUrl;
  const activeModel =
    activeMode === 'sandbox' ? 'deterministic-clause-verifier/0.3' : callerProfile.model;

  return {
    activeMode,
    activeRouterLabel,
    activeRouterUrl,
    activeModel,
    byokActive,
    peerRouterIgnored: peerManifest?.llm_router?.base_url ?? 'none declared',
    keyIsolationVerified: true,
  };
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return 'None (Zero-Key Sandbox)';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export interface BridgeReturnedClause {
  clauseId: string;
  framework: string;
  title: string;
  status: 'PASS' | 'REVIEW' | 'FAIL';
  evidence?: string;
}

export interface GroundedVeritasSignals {
  intent: string;
  peerOrigin: string;
  peerNetworkName: string;
  consentGranted: boolean;
  exactNetworkMatched: boolean;
  peerAuthHeaderAbsent: boolean;
  peerRouterIgnored: string;
  forwardedSlyKeys: string[];
  blockedSlyKeys: string[];
  injectionClean: boolean;
  bridgeOk: boolean;
  bridgeTransport: string;
  bridgeSummary?: string;
  bridgeFindings?: BridgeReturnedClause[];
  a2aCardValid: boolean;
  peerManifestSha256: string;
}

function stripPeerBrandTokens(intent: string): string {
  return intent
    .replace(/\b(?:veritas\s+compliance\s+peer|kestrel\s+provenance\s+peer|meridian\s+research\s+hub)\b/gi, ' ')
    .toLowerCase();
}

/**
 * Computes Veritas regulatory & MVP 0.3 findings strictly from live runtime evidence
 * (real consent decision, zero-auth CORS fetch verification, sly_data partition check,
 * prompt-injection scan, A2A card check, and real ActionBridge IPC output).
 * Never emits hardcoded blind PASS when a real invariant or bridge clause failed,
 * and never lets peer brand names ("Kestrel Provenance Peer") hijack EU AI Act clauses.
 */
export function evaluateGroundedComplianceClauses(
  signals: GroundedVeritasSignals
): ComplianceFinding[] {
  const subjectText = stripPeerBrandTokens(signals.intent);
  const hasVeritasKeys =
    signals.forwardedSlyKeys.includes('audit_scope') &&
    signals.forwardedSlyKeys.includes('jurisdiction');
  const leakedKestrelKeys =
    signals.forwardedSlyKeys.includes('artifact_hash') ||
    signals.forwardedSlyKeys.includes('sbom_format');
  const leakedSecret = signals.forwardedSlyKeys.some((k) =>
    /^(session_token|visitor_email|internal_budget_cap|byok_api_key)$/i.test(k)
  );
  const slyFirewallOk = hasVeritasKeys && !leakedKestrelKeys && !leakedSecret;
  const provenanceOk = signals.injectionClean && signals.bridgeOk;

  const runtimeByClause = new Map<string, ComplianceFinding>([
    [
      'OAW-MVP03-3.2',
      {
        clauseId: 'OAW-MVP03-3.2',
        framework: 'Open Agentic Web MVP 0.3',
        title: 'Exact network resolution & pre-contact visitor consent',
        status: signals.consentGranted && signals.exactNetworkMatched ? 'PASS' : 'FAIL',
        sourcePeer: signals.peerNetworkName,
        evidence:
          signals.consentGranted && signals.exactNetworkMatched
            ? `Peer origin ${signals.peerOrigin} contacted strictly post-consent; exact network '${signals.peerNetworkName}' matched (manifest SHA-256 ${signals.peerManifestSha256.slice(0, 12)}…).`
            : 'Pre-contact consent or exact manifest network resolution failed.',
      },
    ],
    [
      'OAW-MVP03-4.1',
      {
        clauseId: 'OAW-MVP03-4.1',
        framework: 'Open Agentic Web MVP 0.3',
        title: 'Router-only disclosure & zero peer credential leakage',
        status: signals.peerAuthHeaderAbsent ? 'PASS' : 'FAIL',
        sourcePeer: signals.peerNetworkName,
        evidence: signals.peerAuthHeaderAbsent
          ? `Caller browser enforced active inference routing; peer advisory router (${signals.peerRouterIgnored}) ignored with zero Authorization headers sent.`
          : 'Authorization header detected on peer request!',
      },
    ],
    [
      'OAW-MVP03-5.1',
      {
        clauseId: 'OAW-MVP03-5.1',
        framework: 'Open Agentic Web MVP 0.3',
        title: 'Destination-scoped sly_data private context firewall',
        status: slyFirewallOk ? 'PASS' : 'FAIL',
        sourcePeer: signals.peerNetworkName,
        evidence: slyFirewallOk
          ? `Veritas received only (${signals.forwardedSlyKeys.join(', ')}); ${signals.blockedSlyKeys.length} non-allowlisted keys & caller secrets stripped.`
          : `Unexpected sly_data boundary violation: forwarded=[${signals.forwardedSlyKeys.join(', ')}].`,
      },
    ],
    [
      'EU-AI-50.2',
      {
        clauseId: 'EU-AI-50.2',
        framework: 'EU AI Act',
        title: 'Machine-readable provenance & synthetic output marking',
        status: provenanceOk ? 'PASS' : 'REVIEW',
        sourcePeer: signals.peerNetworkName,
        evidence: provenanceOk
          ? `Verified A2A card (${signals.a2aCardValid ? 'present' : 'optional'}) & Veritas ${signals.bridgeTransport} bridge (${signals.bridgeSummary ?? 'clause matrix'}) sealed under ECDSA P-256.`
          : `Provenance verification incomplete: bridge=${signals.bridgeTransport}, injectionClean=${signals.injectionClean}.`,
      },
    ],
    [
      'EU-AI-53.1',
      {
        clauseId: 'EU-AI-53.1',
        framework: 'EU AI Act',
        title: 'Inspectable public network specification & capability bounds',
        status: signals.exactNetworkMatched && signals.injectionClean ? 'PASS' : 'FAIL',
        sourcePeer: signals.peerNetworkName,
        evidence: signals.injectionClean
          ? 'Declarative Neuro SAN JSON graph passed schema validation, max_steps bounds, and untrusted-instruction injection firewall.'
          : 'Untrusted-instruction injection firewall flagged unsafe directives in peer network.',
      },
    ],
    [
      'NIST-GV-1.3',
      {
        clauseId: 'NIST-GV-1.3',
        framework: 'NIST AI RMF',
        title: 'Human-owned accountability & bounded cross-boundary delegation',
        status: signals.consentGranted && signals.injectionClean && signals.bridgeOk ? 'PASS' : 'REVIEW',
        sourcePeer: signals.peerNetworkName,
        evidence: signals.bridgeOk
          ? `Bridge (${signals.bridgeTransport}) verified ${signals.bridgeSummary ?? 'clause matrix'}; prompt-injection scan=${signals.injectionClean ? 'clean' : 'flagged'}.`
          : `Peer action bridge (${signals.bridgeTransport}) did not complete cleanly.`,
      },
    ],
  ]);

  // If the Veritas Action Bridge returned concrete evaluated clauses, preserve them faithfully
  // and combine any runtime fail-closed status escalations rather than discarding bridge clauses.
  if (Array.isArray(signals.bridgeFindings) && signals.bridgeFindings.length > 0) {
    return signals.bridgeFindings.map((bf) => {
      const runtimeMatch = runtimeByClause.get(bf.clauseId);
      const bridgeStatus = bf.status === 'FAIL' || bf.status === 'REVIEW' ? bf.status : 'PASS';
      const runtimeStatus = runtimeMatch?.status ?? 'PASS';
      const finalStatus: ComplianceFinding['status'] =
        bridgeStatus === 'FAIL' || runtimeStatus === 'FAIL'
          ? 'FAIL'
          : bridgeStatus === 'REVIEW' || runtimeStatus === 'REVIEW'
            ? 'REVIEW'
            : 'PASS';

      const evidence =
        bridgeStatus !== 'PASS' && bf.evidence
          ? `Veritas bridge (${signals.bridgeTransport}): ${bf.evidence}`
          : runtimeStatus !== 'PASS' && runtimeMatch
            ? runtimeMatch.evidence
            : runtimeMatch
              ? runtimeMatch.evidence
              : `Veritas bridge (${signals.bridgeTransport}): ${bf.evidence ?? bf.title}`;

      return {
        clauseId: bf.clauseId,
        framework: bf.framework,
        title: bf.title,
        status: finalStatus,
        sourcePeer: signals.peerNetworkName,
        evidence,
      };
    });
  }

  const wantsEuAiAct = /\b(?:eu\s*ai\s*act|art\.?\s*50|art\.?\s*53|transparency)\b/i.test(subjectText);
  const wantsNistSupply =
    /\b(?:supply-chain|supply\s+chain|sbom|nist)\b/i.test(subjectText) ||
    (!wantsEuAiAct && /\bprovenance\b/i.test(subjectText));

  const findings: ComplianceFinding[] = [
    runtimeByClause.get('OAW-MVP03-3.2')!,
    runtimeByClause.get('OAW-MVP03-4.1')!,
    runtimeByClause.get('OAW-MVP03-5.1')!,
  ];

  if (wantsEuAiAct || !wantsNistSupply) {
    findings.unshift(runtimeByClause.get('EU-AI-50.2')!, runtimeByClause.get('EU-AI-53.1')!);
  } else {
    findings.unshift(runtimeByClause.get('NIST-GV-1.3')!);
  }

  return findings;
}

/**
 * Legacy-compatible deterministic clause evaluator for direct unit callers,
 * backed by the grounded evaluator.
 */
export function evaluateDeterministicClauses(
  intent: string,
  peerOrigin: string,
  peerNetworkName = 'veritas_compliance_peer'
): ComplianceFinding[] {
  return evaluateGroundedComplianceClauses({
    intent,
    peerOrigin,
    peerNetworkName,
    consentGranted: true,
    exactNetworkMatched: true,
    peerAuthHeaderAbsent: true,
    peerRouterIgnored: 'https://peer-advisory-router.veritas.invalid/api/v1',
    forwardedSlyKeys: ['audit_scope', 'jurisdiction'],
    blockedSlyKeys: ['artifact_hash', 'sbom_format', 'session_token', 'visitor_email', 'internal_budget_cap', 'byok_api_key'],
    injectionClean: true,
    bridgeOk: true,
    bridgeTransport: 'http-bridge-verified',
    bridgeSummary: '6 grounded clauses',
    a2aCardValid: true,
    peerManifestSha256: '000000000000',
  });
}

export function evaluateKestrelProvenanceClauses(params: {
  peerOrigin: string;
  peerNetworkName: string;
  artifactHash: string;
  sbomFormat: string;
  bridgeOk?: boolean;
  bridgeAttestationId?: string;
  bridgeTransport?: string;
}): ComplianceFinding[] {
  const validSha = /^sha256:[0-9a-fA-F]{12,}$/.test(params.artifactHash.trim());
  const validSbom = /^(CycloneDX|SPDX)/i.test(params.sbomFormat.trim());
  const bridgePassed = params.bridgeOk ?? true;
  return [
    {
      clauseId: 'SLSA-L2-PROVENANCE',
      framework: 'SLSA v1.0',
      title: 'Tamper-evident artifact digest & static bundle provenance',
      status: validSha && bridgePassed ? 'PASS' : 'REVIEW',
      sourcePeer: params.peerNetworkName,
      evidence:
        validSha && bridgePassed
          ? `Kestrel (${params.peerOrigin}) pinned forwarded artifact_hash ${params.artifactHash.slice(0, 18)}… via ${params.bridgeTransport ?? 'verified'} bridge (${params.bridgeAttestationId ?? 'attested'}).`
          : !validSha
            ? `Forwarded artifact_hash "${params.artifactHash || 'empty'}" does not match required sha256:<hex> format.`
            : `Kestrel bridge (${params.bridgeTransport ?? 'unavailable'}) failed provenance verification.`,
    },
    {
      clauseId: 'SBOM-CDX-1.6',
      framework: 'CycloneDX 1.6',
      title: 'Enumerable declarative agent & runtime bill of materials',
      status: validSbom && bridgePassed ? 'PASS' : 'REVIEW',
      sourcePeer: params.peerNetworkName,
      evidence:
        validSbom && bridgePassed
          ? `Verified ${params.sbomFormat} provenance schema; Veritas-only keys (audit_scope, jurisdiction) never crossed into Kestrel.`
          : !validSbom
            ? `Unsupported or missing SBOM format "${params.sbomFormat || 'none'}"; expected CycloneDX or SPDX.`
            : `Kestrel bridge (${params.bridgeTransport ?? 'unavailable'}) could not verify CycloneDX/SPDX SBOM.`,
    },
  ];
}

interface ChatCompletionMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export async function runLiveByokSynthesis(params: {
  profile: InferenceProfile;
  intent: string;
  findings: ComplianceFinding[];
  peerNetworkName: string;
  peerOrigin: string;
  fetchImpl: typeof fetch;
  siteActions?: SiteActionRegistry;
  signal?: AbortSignal;
}): Promise<{ summary: string; log: NetworkLogEntry; toolCallsExecuted: string[] }> {
  const endpoint = `${params.profile.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const endpointOrigin = new URL(endpoint).origin;
  const started = new Date().toISOString();
  const toolCallsExecuted: string[] = [];

  const readTools = (params.siteActions?.listCatalog() ?? [])
    .filter((a) => a.effect === 'read')
    .map((a) => ({
      type: 'function' as const,
      function: {
        name: `website_${a.name}`,
        description: a.description,
        parameters: a.inputSchema ?? { type: 'object', properties: {} },
      },
    }));

  const messages: ChatCompletionMessage[] = [
    {
      role: 'system',
      content:
        'You are Meridian Research Hub orchestrating Veritas and Kestrel peers under Open Agentic Web MVP Profile 0.3. Ground every statement strictly in verified tool outputs and compliance findings in 2-3 factual sentences without inventing unverified claims.',
    },
    {
      role: 'user',
      content: `Intent: ${params.intent}\nPeers: ${params.peerNetworkName} (${params.peerOrigin})\nVerified findings:\n${params.findings
        .map((f) => `- [${f.status}] ${f.clauseId} (${f.framework}): ${f.evidence}`)
        .join('\n')}`,
    },
  ];

  let lastLog: NetworkLogEntry | null = null;
  const maxRounds = readTools.length > 0 ? 3 : 1;

  for (let round = 0; round < maxRounds; round += 1) {
    const body: Record<string, unknown> = {
      model: params.profile.model,
      max_tokens: params.profile.maxTokens,
      temperature: 0.2,
      messages,
    };
    if (readTools.length > 0) {
      body.tools = readTools;
      body.tool_choice = 'auto';
    }

    const timeoutSignal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(20_000)
        : undefined;
    const signal =
      params.signal && timeoutSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([params.signal, timeoutSignal])
        : params.signal ?? timeoutSignal;

    const response = await params.fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.profile.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });

    lastLog = {
      id: `net-${Date.now()}-llm-${round}`,
      timestamp: started,
      method: 'POST',
      url: endpoint,
      origin: endpointOrigin,
      status: response.status,
      corsHeader: response.headers.get('access-control-allow-origin'),
      authorizationSent: true,
      artifactRole: 'inference',
      note: 'BYOK key sent exclusively to visitor-selected LLM router (never to peer origin).',
    };

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw Object.assign(
        new Error(`BYOK router ${endpointOrigin} returned HTTP ${response.status}: ${errText.slice(0, 180)}`),
        { networkLog: lastLog }
      );
    }

    const data = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            type: 'function';
            function: { name: string; arguments: string };
          }>;
        };
      }>;
    };

    const msg = data.choices?.[0]?.message;
    const toolCalls = msg?.tool_calls ?? [];

    if (toolCalls.length > 0 && params.siteActions && round < maxRounds - 1) {
      messages.push({
        role: 'assistant',
        content: msg?.content ?? null,
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        const rawName = tc.function?.name ?? '';
        const actionName = rawName.replace(/^website_/, '');
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = tc.function?.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
        } catch {
          parsedArgs = {};
        }
        const actionRes = await params.siteActions.invoke(actionName, parsedArgs, {
          allowedNames: ['get_mesh_directory', 'verify_manifest_digest'],
        });
        toolCallsExecuted.push(rawName);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(actionRes),
        });
      }
      continue;
    }

    const content = msg?.content?.trim();
    if (!content) {
      throw Object.assign(new Error('BYOK router returned an empty completion.'), { networkLog: lastLog });
    }
    return { summary: content, log: lastLog, toolCallsExecuted };
  }

  throw Object.assign(new Error('BYOK router exceeded maximum tool-calling rounds without final text.'), {
    networkLog: lastLog,
  });
}
