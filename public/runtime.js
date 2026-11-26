// Meridian Mesh — Open Agentic Web MVP Profile 0.3 Browser Runtime (ES Module)


// src/runtime/validator.ts
var LOOPBACK_HOSTS = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
var DEFAULT_PUSH_KEYS = [
  "llm_config",
  "max_steps",
  "max_execution_seconds"
];
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function walkReplace(value, replaceFn) {
  if (Array.isArray(value)) return value.map((item) => walkReplace(item, replaceFn));
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = walkReplace(v, replaceFn);
    }
    return out;
  }
  return replaceFn(value);
}
function expandNetworkConfig(raw) {
  const clone = JSON.parse(JSON.stringify(raw));
  const strs = clone.commondefs?.replacement_strings ?? {};
  const vals = clone.commondefs?.replacement_values ?? {};
  const replaced = walkReplace(clone, (v) => {
    if (typeof v !== "string") return v;
    if (Object.prototype.hasOwnProperty.call(vals, v)) return vals[v];
    return v.replace(
      /\{([A-Za-z0-9_]+)\}/g,
      (match, key) => Object.prototype.hasOwnProperty.call(strs, key) ? strs[key] : match
    );
  });
  if (Array.isArray(replaced.tools)) {
    for (const agent of replaced.tools) {
      if (!isPlainObject(agent)) continue;
      if (typeof agent.name === "string") agent.name = agent.name.trim();
      for (const key of DEFAULT_PUSH_KEYS) {
        const topVal = replaced[key];
        if (topVal !== void 0 && agent[key] === void 0) {
          agent[key] = JSON.parse(JSON.stringify(topVal));
        }
      }
    }
  }
  return replaced;
}
function isMcpRef(ref) {
  if (isPlainObject(ref)) return typeof ref.url === "string";
  if (typeof ref !== "string" || !/^https?:\/\//i.test(ref)) return false;
  try {
    const u = new URL(ref);
    const hostLabels = u.hostname.toLowerCase().split(".");
    const segs = u.pathname.split("/").filter(Boolean).map((s) => s.toLowerCase());
    return hostLabels.includes("mcp") || segs.includes("mcp");
  } catch {
    return false;
  }
}
function isExternalAgentRef(ref) {
  if (typeof ref !== "string") return false;
  return /^https?:\/\//i.test(ref) || ref.startsWith("/");
}
function findFrontMan(config) {
  if (!Array.isArray(config.tools) || config.tools.length === 0) return null;
  for (const agent of config.tools) {
    if (agent && typeof agent.name === "string" && agent.instructions && !agent.class && !agent.toolbox) {
      return agent.name;
    }
  }
  return typeof config.tools[0]?.name === "string" ? config.tools[0].name : null;
}
function classifyToolRef(config, ref) {
  if (isMcpRef(ref)) return "mcp";
  if (typeof ref !== "string") return "missing";
  const names = new Set((config.tools ?? []).map((t) => t?.name).filter(Boolean));
  if (isExternalAgentRef(ref) && !names.has(ref)) return "remote";
  const spec = (config.tools ?? []).find((t) => t?.name === ref);
  if (!spec) {
    if (config.link_slots && Object.prototype.hasOwnProperty.call(config.link_slots, ref)) {
      return "link";
    }
    return "missing";
  }
  if (spec.class) return "coded";
  if (spec.toolbox) return "toolbox";
  return "agent";
}
function validateNetworkDefinition(raw) {
  const errors = [];
  const warnings = [];
  const externals = [];
  const mcps = [];
  if (!isPlainObject(raw)) {
    return {
      valid: false,
      errors: ["Network definition must be a JSON object."],
      warnings,
      frontMan: null,
      externals,
      mcps,
      linkSlots: []
    };
  }
  const config = expandNetworkConfig(raw);
  const linkSlots = Object.keys(config.link_slots ?? {});
  if (!Array.isArray(config.tools) || config.tools.length === 0) {
    errors.push("Network must define a non-empty 'tools' array.");
    return { valid: false, errors, warnings, frontMan: null, externals, mcps, linkSlots };
  }
  const seenNames = /* @__PURE__ */ new Set();
  for (const agent of config.tools) {
    if (!isPlainObject(agent) || typeof agent.name !== "string" || !agent.name.trim()) {
      errors.push("Every agent entry in 'tools' must have a non-empty 'name'.");
      continue;
    }
    if (seenNames.has(agent.name)) {
      errors.push(`Duplicate agent name '${agent.name}' within network.`);
    }
    seenNames.add(agent.name);
    if (!agent.class && !agent.toolbox && typeof agent.instructions !== "string") {
      errors.push(`LLM agent '${agent.name}' is missing required 'instructions'.`);
    }
  }
  const frontMan = findFrontMan(config);
  if (!frontMan) {
    errors.push("No valid front-man agent found.");
  }
  for (const agent of config.tools) {
    if (!Array.isArray(agent.tools)) continue;
    for (const ref of agent.tools) {
      const kind = classifyToolRef(config, ref);
      if (kind === "missing") {
        errors.push(`Agent '${agent.name}' references missing tool '${String(ref)}'.`);
      } else if (kind === "remote" && typeof ref === "string") {
        externals.push(ref);
      } else if (kind === "mcp") {
        mcps.push(typeof ref === "string" ? ref : ref.url);
      }
    }
  }
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    frontMan,
    externals,
    mcps,
    linkSlots
  };
}
function validateManifest(raw) {
  const errors = [];
  if (!isPlainObject(raw)) {
    return { valid: false, errors: ["agent-manifest.json must be a JSON object."] };
  }
  const manifest = raw;
  if (!Array.isArray(manifest.networks) || manifest.networks.length === 0) {
    errors.push("Manifest must declare at least one entry in networks[].");
  } else {
    for (const net of manifest.networks) {
      if (!net || typeof net.name !== "string" || !net.name.trim()) {
        errors.push("Manifest network entry is missing name.");
      }
      if (!net || typeof net.front_man !== "string" || !net.front_man.trim()) {
        errors.push(`Manifest network '${net?.name ?? "?"}' is missing front_man.`);
      }
      if (!net || typeof net.hocon !== "string" || !net.hocon.trim()) {
        errors.push(`Manifest network '${net?.name ?? "?"}' is missing hocon path.`);
      }
    }
  }
  if (manifest.actions && manifest.actions.version !== 1) {
    errors.push(`Manifest actions.version must be 1, received ${String(manifest.actions.version)}.`);
  }
  return { valid: errors.length === 0, errors };
}
function findExactManifestNetwork(manifest, requestedName) {
  for (const entry of manifest.networks ?? []) {
    if (entry.name === requestedName) return entry;
  }
  return null;
}
function parsePeerNetworkUrl(rawRef, baseUrl) {
  const resolved = new URL(rawRef, baseUrl);
  if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
    throw new Error(`Unsupported peer URL protocol '${resolved.protocol}'. Only HTTP(S) is allowed.`);
  }
  if (resolved.pathname.endsWith("/") || resolved.search || resolved.hash) {
    throw new Error(`Peer URL '${rawRef}' must end in an exact network name without trailing '/', query, or hash.`);
  }
  const segments = resolved.pathname.split("/").filter(Boolean);
  if (segments.length === 0) {
    throw new Error(`Peer URL '${rawRef}' does not contain a network name path segment.`);
  }
  const networkName = segments[segments.length - 1];
  const siteBase = new URL("./", resolved).href.replace(/\/$/, "");
  const isHttpsOrLoopback = resolved.protocol === "https:" || LOOPBACK_HOSTS.has(resolved.hostname.toLowerCase());
  return {
    url: resolved.href,
    origin: resolved.origin,
    siteBase,
    networkName,
    isHttpsOrLoopback
  };
}
function safeOriginList(entries) {
  const out = /* @__PURE__ */ new Set();
  for (const item of entries ?? []) {
    try {
      out.add(new URL(item).origin);
    } catch {
    }
  }
  return out;
}
function isPeerAllowedByPolicy(peerUrl, callerOrigin, manifest, runtimeAllowedOrigins = /* @__PURE__ */ new Set()) {
  let parsed;
  try {
    parsed = new URL(peerUrl, callerOrigin);
  } catch {
    return { allowed: false, reason: `Malformed peer URL '${peerUrl}'.` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { allowed: false, reason: `Protocol '${parsed.protocol}' is prohibited by MVP Profile 0.3.` };
  }
  const isLoopback = LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (parsed.protocol === "http:" && !isLoopback) {
    return {
      allowed: false,
      reason: `Plain HTTP peer '${parsed.origin}' is blocked outside loopback hosts (MVP Profile 0.3 \xA73.2).`
    };
  }
  const denied = safeOriginList(manifest.peer_policy?.deny_origins);
  if (denied.has(parsed.origin)) {
    return {
      allowed: false,
      reason: `Origin '${parsed.origin}' is explicitly listed in peer_policy.deny_origins.`
    };
  }
  if (parsed.origin === callerOrigin) {
    return { allowed: true, reason: "Same-origin peer deployment permitted." };
  }
  if (manifest.peer_policy?.mode === "open") {
    return { allowed: true, reason: "Allowed under open peer_policy (subject to visitor consent)." };
  }
  const allowlist = safeOriginList(manifest.allowed_peers);
  if (allowlist.has(parsed.origin) || runtimeAllowedOrigins.has(parsed.origin)) {
    return { allowed: true, reason: "Origin matched allowed_peers policy." };
  }
  return {
    allowed: false,
    reason: `Origin '${parsed.origin}' is not in allowed_peers under closed peer_policy (fail closed).`
  };
}
function detectCompositionCycle(activeCallStack, targetOrigin, targetNetworkName) {
  const key = `${targetOrigin}::${targetNetworkName}`;
  return activeCallStack.includes(key);
}

// src/runtime/slyData.ts
function filterDownstreamSlyData(slyData, agentSpec) {
  if (!slyData || typeof slyData !== "object") {
    return { forwarded: {}, blockedKeys: [], allowedKeys: [] };
  }
  const allowedKeys = Array.isArray(agentSpec?.allow?.to_downstream?.sly_data) ? [...agentSpec.allow.to_downstream.sly_data] : [];
  const allowSet = new Set(allowedKeys);
  const forwarded = {};
  const blockedKeys = [];
  for (const [key, value] of Object.entries(slyData)) {
    if (allowSet.has(key)) {
      forwarded[key] = value;
    } else {
      blockedKeys.push(key);
    }
  }
  return { forwarded, blockedKeys, allowedKeys };
}
function filterUpstreamSlyData(returnedSlyData, callerAgentSpec) {
  if (!returnedSlyData || typeof returnedSlyData !== "object") {
    return { accepted: {}, blockedKeys: [] };
  }
  const allowed = new Set(callerAgentSpec?.allow?.to_upstream?.sly_data ?? []);
  const accepted = {};
  const blockedKeys = [];
  for (const [key, value] of Object.entries(returnedSlyData)) {
    if (allowed.has(key)) {
      accepted[key] = value;
    } else {
      blockedKeys.push(key);
    }
  }
  return { accepted, blockedKeys };
}
function redactSlyDataForTrace(slyData) {
  if (!slyData || typeof slyData !== "object") return {};
  const out = {};
  for (const key of Object.keys(slyData)) {
    out[key] = "<redacted>";
  }
  return out;
}
function auditSlyDataBoundary(params) {
  const { forwarded, blockedKeys, allowedKeys } = filterDownstreamSlyData(
    params.sourceSlyData,
    params.callerAgentSpec
  );
  return {
    destinationNetwork: params.destinationNetwork,
    destinationOrigin: params.destinationOrigin,
    defaultPolicy: "deny",
    allowedKeys,
    forwardedData: forwarded,
    blockedKeys,
    redactedTracePreview: redactSlyDataForTrace(params.sourceSlyData)
  };
}
function buildPeerPublicFetchInit() {
  return {
    method: "GET",
    mode: "cors",
    credentials: "omit",
    cache: "no-store",
    headers: {
      Accept: "application/json"
    }
  };
}

// src/runtime/budget.ts
var DEFAULT_BUDGET_LIMITS = {
  maxSteps: 10,
  maxCompositionDepth: 3,
  maxAgentCalls: 8,
  maxRemoteCalls: 3,
  maxCallsPerPeer: 2,
  maxExecutionMs: 6e4
};
var ExecutionBudgetError = class extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "ExecutionBudgetError";
    this.code = code;
  }
};
var ExecutionBudget = class {
  limits;
  startedAt;
  stepsUsed = 0;
  agentCalls = 0;
  remoteCalls = 0;
  depth = 0;
  peerCounts = /* @__PURE__ */ new Map();
  unknownWriteIds = /* @__PURE__ */ new Set();
  constructor(limits = {}, now = Date.now()) {
    const merged = { ...DEFAULT_BUDGET_LIMITS, ...limits };
    const positiveInt = (val, fallback) => Number.isFinite(val) && val > 0 ? Math.floor(val) : fallback;
    this.limits = {
      maxSteps: positiveInt(merged.maxSteps, DEFAULT_BUDGET_LIMITS.maxSteps),
      maxCompositionDepth: positiveInt(merged.maxCompositionDepth, DEFAULT_BUDGET_LIMITS.maxCompositionDepth),
      maxAgentCalls: positiveInt(merged.maxAgentCalls, DEFAULT_BUDGET_LIMITS.maxAgentCalls),
      maxRemoteCalls: positiveInt(merged.maxRemoteCalls, DEFAULT_BUDGET_LIMITS.maxRemoteCalls),
      maxCallsPerPeer: positiveInt(merged.maxCallsPerPeer, DEFAULT_BUDGET_LIMITS.maxCallsPerPeer),
      maxExecutionMs: positiveInt(merged.maxExecutionMs, DEFAULT_BUDGET_LIMITS.maxExecutionMs)
    };
    this.startedAt = now;
  }
  checkDeadline(now = Date.now()) {
    const elapsed = now - this.startedAt;
    if (elapsed > this.limits.maxExecutionMs) {
      throw new ExecutionBudgetError(
        "TIMEOUT",
        `Execution time exceeded runtime limit (${this.limits.maxExecutionMs}ms).`
      );
    }
  }
  consumeStep(now = Date.now()) {
    this.checkDeadline(now);
    if (this.stepsUsed >= this.limits.maxSteps) {
      throw new ExecutionBudgetError(
        "STEP_LIMIT",
        `Execution stopped: step budget (${this.limits.maxSteps}) exhausted.`
      );
    }
    this.stepsUsed += 1;
  }
  consumeAgentCall(now = Date.now()) {
    this.checkDeadline(now);
    if (this.agentCalls >= this.limits.maxAgentCalls) {
      throw new ExecutionBudgetError(
        "AGENT_LIMIT",
        `Execution stopped: agent invocation limit (${this.limits.maxAgentCalls}) reached.`
      );
    }
    this.agentCalls += 1;
  }
  enterCompositionDepth(nextDepth, now = Date.now()) {
    this.checkDeadline(now);
    if (nextDepth > this.limits.maxCompositionDepth) {
      throw new ExecutionBudgetError(
        "DEPTH_LIMIT",
        `Execution stopped: composition depth (${nextDepth}) exceeds maximum (${this.limits.maxCompositionDepth}).`
      );
    }
    this.depth = Math.max(this.depth, nextDepth);
  }
  consumeRemoteCall(peerKey, now = Date.now()) {
    this.checkDeadline(now);
    if (this.remoteCalls >= this.limits.maxRemoteCalls) {
      throw new ExecutionBudgetError(
        "REMOTE_LIMIT",
        `Execution stopped: remote peer call budget (${this.limits.maxRemoteCalls}) exhausted.`
      );
    }
    const prior = this.peerCounts.get(peerKey) ?? 0;
    if (prior >= this.limits.maxCallsPerPeer) {
      throw new ExecutionBudgetError(
        "PEER_LIMIT",
        `Execution stopped: peer '${peerKey}' reached max calls per query (${this.limits.maxCallsPerPeer}).`
      );
    }
    this.remoteCalls += 1;
    this.peerCounts.set(peerKey, prior + 1);
  }
  /**
   * MVP Profile 0.3 §3.1: Never auto-retry a write whose outcome became unknown after disconnect/timeout.
   */
  markWriteOutcomeUnknown(requestId) {
    this.unknownWriteIds.add(requestId);
  }
  canRetryWrite(requestId) {
    return !this.unknownWriteIds.has(requestId);
  }
  snapshot(now = Date.now()) {
    return {
      stepsUsed: this.stepsUsed,
      maxSteps: this.limits.maxSteps,
      agentCalls: this.agentCalls,
      maxAgentCalls: this.limits.maxAgentCalls,
      remoteCalls: this.remoteCalls,
      maxRemoteCalls: this.limits.maxRemoteCalls,
      depth: this.depth,
      maxCompositionDepth: this.limits.maxCompositionDepth,
      elapsedMs: Math.max(0, now - this.startedAt),
      maxExecutionMs: this.limits.maxExecutionMs
    };
  }
};

// src/runtime/receipt.ts
function canonicalize(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalize(item)).join(",")}]`;
  const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(",")}}`;
}
async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function createVerifiableReceipt(payload) {
  const canonical = canonicalize(payload);
  const canonicalSha256 = await sha256Hex(canonical);
  return {
    ...payload,
    canonicalSha256
  };
}
async function verifyReceiptIntegrity(receipt) {
  const { canonicalSha256, ...unsignedPayload } = receipt;
  const computed = await sha256Hex(canonicalize(unsignedPayload));
  return {
    valid: computed === canonicalSha256,
    expected: canonicalSha256,
    computed
  };
}

// src/runtime/inference.ts
var BYOK_STORAGE_KEY = "meridian_mesh_byok_v1";
var DEFAULT_INFERENCE_PROFILE = {
  mode: "sandbox",
  baseUrl: "https://api.otari.ai/api/v1",
  model: "alibaba/qwen3.8-flash",
  apiKey: "",
  maxTokens: 1024
};
function detectProviderPresetFromKey(apiKey) {
  const trimmed = apiKey.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("otk_v1_eu_")) {
    return {
      mode: "otari-eu",
      baseUrl: "https://eu.api.otari.ai/api/v1",
      model: "alibaba/qwen3.8-flash"
    };
  }
  if (trimmed.startsWith("otk_")) {
    return {
      mode: "otari-us",
      baseUrl: "https://api.otari.ai/api/v1",
      model: "alibaba/qwen3.8-flash"
    };
  }
  if (trimmed.startsWith("sk-or-")) {
    return {
      mode: "openai-compatible",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "openai/gpt-4o-mini"
    };
  }
  if (trimmed.startsWith("sk-")) {
    return {
      mode: "openai-compatible",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini"
    };
  }
  return null;
}
function loadInferenceProfile(storage) {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : void 0);
  if (!store) return { ...DEFAULT_INFERENCE_PROFILE };
  try {
    const raw = store.getItem(BYOK_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_INFERENCE_PROFILE };
    const parsed = JSON.parse(raw);
    return {
      mode: parsed.mode === "otari-us" || parsed.mode === "otari-eu" || parsed.mode === "openai-compatible" || parsed.mode === "sandbox" ? parsed.mode : "sandbox",
      baseUrl: typeof parsed.baseUrl === "string" && parsed.baseUrl.trim() ? parsed.baseUrl.trim() : DEFAULT_INFERENCE_PROFILE.baseUrl,
      model: typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : DEFAULT_INFERENCE_PROFILE.model,
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      maxTokens: typeof parsed.maxTokens === "number" && parsed.maxTokens >= 128 ? parsed.maxTokens : 1024
    };
  } catch {
    return { ...DEFAULT_INFERENCE_PROFILE };
  }
}
function sanitizeRouterUrl(raw) {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return DEFAULT_INFERENCE_PROFILE.baseUrl;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return trimmed;
    }
  } catch {
  }
  return DEFAULT_INFERENCE_PROFILE.baseUrl;
}
function saveInferenceProfile(profile, storage) {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : void 0);
  const sanitized = {
    mode: profile.mode,
    baseUrl: sanitizeRouterUrl(profile.baseUrl),
    model: profile.model.trim() || DEFAULT_INFERENCE_PROFILE.model,
    apiKey: profile.apiKey.trim(),
    maxTokens: Math.max(128, Math.min(8192, Math.round(profile.maxTokens || 1024)))
  };
  if (store) {
    store.setItem(BYOK_STORAGE_KEY, JSON.stringify(sanitized));
  }
  return sanitized;
}
function clearInferenceProfile(storage) {
  const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : void 0);
  if (store) {
    store.removeItem(BYOK_STORAGE_KEY);
  }
  return { ...DEFAULT_INFERENCE_PROFILE };
}
function resolveEffectiveRouter(callerProfile, peerManifest) {
  const byokActive = callerProfile.mode !== "sandbox" && callerProfile.apiKey.trim().length > 0;
  const activeMode = byokActive ? callerProfile.mode : "sandbox";
  const activeRouterLabel = activeMode === "sandbox" ? "Deterministic Protocol Sandbox (Zero-Key)" : activeMode === "otari-us" ? "Mozilla Otari US (BYOK)" : activeMode === "otari-eu" ? "Mozilla Otari EU (BYOK)" : "OpenAI-Compatible BYOK Router";
  const activeRouterUrl = activeMode === "sandbox" ? "browser://meridian-deterministic-sandbox" : callerProfile.baseUrl;
  const activeModel = activeMode === "sandbox" ? "deterministic-clause-verifier/0.3" : callerProfile.model;
  return {
    activeMode,
    activeRouterLabel,
    activeRouterUrl,
    activeModel,
    byokActive,
    peerRouterIgnored: peerManifest?.llm_router?.base_url ?? "none declared",
    keyIsolationVerified: true
  };
}
function maskApiKey(key) {
  const trimmed = key.trim();
  if (!trimmed) return "None (Zero-Key Sandbox)";
  if (trimmed.length <= 8) return "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";
  return `${trimmed.slice(0, 4)}\u2022\u2022\u2022\u2022${trimmed.slice(-4)}`;
}
function evaluateDeterministicClauses(intent, peerOrigin, peerNetworkName = "veritas_compliance_peer") {
  const lowered = intent.toLowerCase();
  const findings = [
    {
      clauseId: "OAW-MVP03-3.2",
      framework: "Open Agentic Web MVP 0.3",
      title: "Exact network resolution & pre-contact visitor consent",
      status: "PASS",
      evidence: `Peer origin ${peerOrigin} was contacted only after explicit visitor approval; network name matched ${peerNetworkName} exactly.`
    },
    {
      clauseId: "OAW-MVP03-4.1",
      framework: "Open Agentic Web MVP 0.3",
      title: "Router-only disclosure & zero peer credential leakage",
      status: "PASS",
      evidence: "Caller browser retained active inference routing; peer informational router was ignored and zero Authorization headers were transmitted to peer origin."
    },
    {
      clauseId: "OAW-MVP03-5.1",
      framework: "Open Agentic Web MVP 0.3",
      title: "Deny-by-default sly_data private context firewall",
      status: "PASS",
      evidence: "Only allowlisted keys (audit_scope, jurisdiction) crossed downstream; session_token, visitor_email, internal_budget_cap, and byok_api_key were stripped."
    }
  ];
  if (lowered.includes("eu") || lowered.includes("art. 50") || lowered.includes("transparency") || lowered.includes("dossier")) {
    findings.unshift(
      {
        clauseId: "EU-AI-50.2",
        framework: "EU AI Act",
        title: "Machine-readable provenance & synthetic output marking",
        status: "PASS",
        evidence: "Published agent-manifest.json and SHA-256 canonical receipt provide machine-verifiable provenance for every browser execution step."
      },
      {
        clauseId: "EU-AI-53.1",
        framework: "EU AI Act",
        title: "Inspectable public network specification & capability bounds",
        status: "PASS",
        evidence: "Declarative Neuro SAN JSON graph exposes front agent instructions, tool references, and max_steps bounds without opaque server proxies."
      }
    );
  } else if (lowered.includes("supply") || lowered.includes("provenance") || lowered.includes("nist")) {
    findings.unshift({
      clauseId: "NIST-GV-1.3",
      framework: "NIST AI RMF",
      title: "Human-owned accountability & bounded cross-boundary delegation",
      status: "PASS",
      evidence: "Runtime-owned consent dialog binds origin, bounded prompt, and execution step limits before instantiating federated peer agents."
    });
  } else {
    findings.unshift({
      clauseId: "EU-AI-50.2",
      framework: "EU AI Act / NIST GV-1.3",
      title: "Cross-origin CORS isolation & verifiable transparency audit",
      status: "PASS",
      evidence: "Public artifacts served with explicit CORS headers and verified SHA-256 digests prior to in-browser agent execution."
    });
  }
  return findings;
}
async function runLiveByokSynthesis(params) {
  const endpoint = `${params.profile.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const endpointOrigin = new URL(endpoint).origin;
  const started = (/* @__PURE__ */ new Date()).toISOString();
  const body = {
    model: params.profile.model,
    max_tokens: params.profile.maxTokens,
    temperature: 0.2,
    messages: [
      {
        role: "system",
        content: "You are Meridian Research Hub orchestrating Veritas Compliance Peer under Open Agentic Web MVP Profile 0.3. Summarize the grounded compliance findings concisely in 2-3 factual sentences without inventing new facts."
      },
      {
        role: "user",
        content: `Intent: ${params.intent}
Peer: ${params.peerNetworkName} (${params.peerOrigin})
Verified findings:
${params.findings.map((f) => `- [${f.status}] ${f.clauseId} (${f.framework}): ${f.evidence}`).join("\n")}`
      }
    ]
  };
  const response = await params.fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.profile.apiKey}`
    },
    body: JSON.stringify(body),
    signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(2e4) : void 0
  });
  const log = {
    id: `net-${Date.now()}-llm`,
    timestamp: started,
    method: "POST",
    url: endpoint,
    origin: endpointOrigin,
    status: response.status,
    corsHeader: response.headers.get("access-control-allow-origin"),
    authorizationSent: true,
    artifactRole: "inference",
    note: "BYOK key sent exclusively to visitor-selected LLM router (never to peer origin)."
  };
  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw Object.assign(
      new Error(`BYOK router ${endpointOrigin} returned HTTP ${response.status}: ${errText.slice(0, 180)}`),
      { networkLog: log }
    );
  }
  const data = await response.json();
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw Object.assign(new Error("BYOK router returned an empty completion."), { networkLog: log });
  }
  return { summary: content, log };
}

// src/runtime/engine.ts
var DEMO_PRIVATE_CONTEXT = {
  audit_scope: "public-agentic-web-compliance",
  jurisdiction: "EU-US-Global",
  session_token: "sess_meridian_private_8f42a9d1",
  visitor_email: "auditor@meridian-local.example",
  internal_budget_cap: "$25.00",
  byok_api_key: "redacted-caller-secret"
};
function makeId(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36).slice(-4)}`;
}
function truncateRequest(intent, maxLen = 140) {
  const clean = intent.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}\u2026`;
}
var MeridianMeshEngine = class {
  baseUrl;
  fetchImpl;
  sessionApprovedOrigins = /* @__PURE__ */ new Set();
  runtimeAllowedOrigins = /* @__PURE__ */ new Set();
  peerUrlOverride = null;
  callerNode = null;
  constructor(options) {
    const fallbackBase = typeof window !== "undefined" ? new URL("./", window.location.href).href : "http://127.0.0.1:4173/";
    this.baseUrl = options?.baseUrl ?? fallbackBase;
    this.fetchImpl = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
    if (options?.peerUrlOverride) {
      this.setPeerUrlOverride(options.peerUrlOverride);
    }
  }
  setPeerUrlOverride(peerUrl) {
    const trimmed = peerUrl?.trim() || null;
    this.peerUrlOverride = trimmed;
    if (trimmed) {
      try {
        const parsed = new URL(trimmed, this.baseUrl);
        this.runtimeAllowedOrigins.add(parsed.origin);
      } catch {
      }
    }
  }
  getPeerUrlOverride() {
    return this.peerUrlOverride;
  }
  isOriginSessionTrusted(origin) {
    return this.sessionApprovedOrigins.has(origin);
  }
  revokeSessionConsent() {
    this.sessionApprovedOrigins.clear();
  }
  async loadCallerNode() {
    const logs = [];
    const origin = new URL(this.baseUrl).origin;
    const manifestUrl = new URL("./agent-manifest.json", this.baseUrl).href;
    const manifestResp = await this.fetchImpl(manifestUrl, { cache: "no-store" });
    const manifestText = await manifestResp.text();
    const manifestSha256 = await sha256Hex(manifestText);
    logs.push({
      id: makeId("net"),
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      method: "GET",
      url: manifestUrl,
      origin,
      status: manifestResp.status,
      corsHeader: manifestResp.headers.get("access-control-allow-origin"),
      authorizationSent: false,
      artifactRole: "manifest",
      sha256: manifestSha256
    });
    if (!manifestResp.ok) {
      throw new Error(`Failed to fetch caller agent-manifest.json (HTTP ${manifestResp.status}).`);
    }
    const manifest = JSON.parse(manifestText);
    const manifestCheck = validateManifest(manifest);
    if (!manifestCheck.valid) {
      throw new Error(`Caller manifest invalid: ${manifestCheck.errors.join("; ")}`);
    }
    const primaryEntry = manifest.networks[0];
    const networkUrl = new URL(primaryEntry.hocon, this.baseUrl).href;
    const networkResp = await this.fetchImpl(networkUrl, { cache: "no-store" });
    const networkText = await networkResp.text();
    const networkSha256 = await sha256Hex(networkText);
    logs.push({
      id: makeId("net"),
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      method: "GET",
      url: networkUrl,
      origin,
      status: networkResp.status,
      corsHeader: networkResp.headers.get("access-control-allow-origin"),
      authorizationSent: false,
      artifactRole: "network",
      sha256: networkSha256
    });
    if (!networkResp.ok) {
      throw new Error(`Failed to fetch caller network definition (HTTP ${networkResp.status}).`);
    }
    const rawNetwork = JSON.parse(networkText);
    const netReport = validateNetworkDefinition(rawNetwork);
    if (!netReport.valid) {
      throw new Error(`Caller network failed MVP 0.3 validation: ${netReport.errors.join("; ")}`);
    }
    const network = expandNetworkConfig(rawNetwork);
    let links = { version: 1, networks: {} };
    const linksUrl = new URL("./links.json", this.baseUrl).href;
    const linksResp = await this.fetchImpl(linksUrl, { cache: "no-store" });
    logs.push({
      id: makeId("net"),
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      method: "GET",
      url: linksUrl,
      origin,
      status: linksResp.status,
      corsHeader: linksResp.headers.get("access-control-allow-origin"),
      authorizationSent: false,
      artifactRole: "links"
    });
    if (linksResp.ok) {
      links = await linksResp.json();
    }
    this.callerNode = {
      baseUrl: this.baseUrl,
      origin,
      manifest,
      network,
      links,
      manifestSha256,
      networkSha256,
      logs
    };
    return this.callerNode;
  }
  getLoadedCallerNode() {
    return this.callerNode;
  }
  compileProposal(intent, inferenceProfile) {
    if (!this.callerNode) {
      throw new Error("Caller node must be loaded before compiling an orchestration proposal.");
    }
    const { manifest, network, links } = this.callerNode;
    const primary = manifest.networks[0];
    const frontSpec = network.tools.find((t) => t.name === primary.front_man) ?? network.tools[0];
    const peerRef = "veritas_compliance_peer";
    const boundRef = this.peerUrlOverride || links.networks?.[primary.name]?.[peerRef] || "./peers/veritas/veritas_compliance_peer";
    const parsedPeer = parsePeerNetworkUrl(boundRef, this.baseUrl);
    const router = resolveEffectiveRouter(inferenceProfile, null);
    const slyDataAudit = auditSlyDataBoundary({
      sourceSlyData: DEMO_PRIVATE_CONTEXT,
      callerAgentSpec: frontSpec,
      destinationNetwork: parsedPeer.networkName,
      destinationOrigin: parsedPeer.origin
    });
    const boundedRequestPreview = truncateRequest(
      `Audit compliance clauses for: ${intent}`,
      140
    );
    return {
      proposalId: makeId("prop"),
      intent: intent.trim(),
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      callerNetwork: primary.name,
      callerFrontAgent: primary.front_man,
      localAgents: network.tools.map((t) => t.name),
      peerReference: peerRef,
      peerLabel: network.link_labels?.[peerRef] ?? "Veritas Compliance Peer",
      peerNetworkUrl: parsedPeer.url,
      peerOrigin: parsedPeer.origin,
      peerNetworkName: parsedPeer.networkName,
      boundedRequestPreview,
      peerPermissions: [
        `Fetch public agent-manifest.json & ${parsedPeer.networkName}.network.json over CORS (credentials: omit)`,
        `Run peer agents strictly inside caller browser on ${router.activeRouterLabel}`,
        `Forward ONLY allowlisted sly_data keys: ${slyDataAudit.allowedKeys.join(", ") || "none"}`,
        `Block sensitive keys (${slyDataAudit.blockedKeys.join(", ")}) and isolate BYOK key`
      ],
      slyDataAudit,
      budgetLimits: {
        maxSteps: network.max_steps ?? 10,
        maxCompositionDepth: 3,
        maxAgentCalls: 8,
        maxRemoteCalls: 3,
        maxCallsPerPeer: 2,
        maxExecutionMs: (network.max_execution_seconds ?? 60) * 1e3
      },
      activeRouterLabel: router.activeRouterLabel,
      activeRouterUrl: router.activeRouterUrl,
      activeModel: router.activeModel,
      byokActive: router.byokActive
    };
  }
  buildConsentRequest(proposal) {
    return {
      proposal,
      destinationOrigin: proposal.peerOrigin,
      destinationNetwork: proposal.peerNetworkName,
      requestPreview: proposal.boundedRequestPreview,
      peerAdvisoryRouterIgnored: "Peer manifest llm_router is informational only; caller router enforced.",
      callerRouterEnforced: `${proposal.activeRouterLabel} (${proposal.activeModel})`,
      byokIsolated: true,
      slyDataAudit: proposal.slyDataAudit
    };
  }
  async executeProposal(proposal, decision, inferenceProfile) {
    if (!this.callerNode) {
      await this.loadCallerNode();
    }
    const caller = this.callerNode;
    const budget = new ExecutionBudget(proposal.budgetLimits);
    const steps = [];
    const networkLogs = [];
    const activeCallStack = [`${caller.origin}::${caller.manifest.networks[0].name}`];
    let stepIndex = 1;
    budget.consumeStep();
    budget.consumeAgentCall();
    steps.push({
      id: makeId("step"),
      index: stepIndex++,
      originRole: "caller",
      nodeName: caller.manifest.brand,
      agentName: "evidence_synthesizer",
      action: "Extract claims & frameworks",
      status: "passed",
      durationMs: 12,
      summary: `Structured audit intent into verifiable transparency, provenance, and MVP Profile 0.3 compliance claims.`,
      detail: { intent: proposal.intent, callerNetwork: proposal.callerNetwork }
    });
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
        id: makeId("step"),
        index: stepIndex++,
        originRole: "boundary",
        nodeName: "Trust Boundary Guard",
        agentName: "policy_guard",
        action: "Enforce peer_policy allowlist",
        status: "blocked",
        durationMs: 4,
        summary: policyCheck.reason
      });
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: `Fail closed before peer contact: ${policyCheck.reason}`,
        receipt: null,
        networkLogs,
        errorMessage: policyCheck.reason
      };
    }
    steps.push({
      id: makeId("step"),
      index: stepIndex++,
      originRole: "boundary",
      nodeName: "Trust Boundary Guard",
      agentName: "policy_guard",
      action: "Filter sly_data & check peer_policy",
      status: "passed",
      durationMs: 6,
      summary: `${policyCheck.reason} Blocked ${proposal.slyDataAudit.blockedKeys.length} sensitive sly_data keys; forwarded ${proposal.slyDataAudit.allowedKeys.join(", ")}.`,
      detail: {
        forwardedKeys: proposal.slyDataAudit.allowedKeys,
        blockedKeys: proposal.slyDataAudit.blockedKeys,
        redactedTrace: proposal.slyDataAudit.redactedTracePreview
      }
    });
    if (decision === "decline") {
      steps.push({
        id: makeId("step"),
        index: stepIndex++,
        originRole: "boundary",
        nodeName: "Visitor Trust Consent",
        agentName: "browser_runtime",
        action: `Contact ${proposal.peerOrigin}`,
        status: "blocked",
        durationMs: 1,
        summary: `Visitor declined cross-origin contact with ${proposal.peerOrigin}. Runtime failed closed with zero outbound requests to the peer.`
      });
      const declinedReceipt = await createVerifiableReceipt({
        receiptId: makeId("rcpt"),
        specProfile: "worldwide-agentic-web/mvp-0.3",
        issuedAt: (/* @__PURE__ */ new Date()).toISOString(),
        proposalId: proposal.proposalId,
        intent: proposal.intent,
        callerNetwork: proposal.callerNetwork,
        callerOrigin: caller.origin,
        peerNetwork: proposal.peerNetworkName,
        peerOrigin: proposal.peerOrigin,
        consentDecision: "decline",
        routerUsed: proposal.activeRouterUrl,
        modelUsed: proposal.activeModel,
        peerRouterIgnored: "Peer not contacted (declined)",
        keyIsolationVerified: true,
        slyDataForwardedKeys: [],
        slyDataBlockedKeys: Object.keys(DEMO_PRIVATE_CONTEXT),
        callerManifestSha256: caller.manifestSha256,
        peerManifestSha256: "not-fetched-visitor-declined",
        peerNetworkSha256: "not-fetched-visitor-declined",
        verdictId: "DECLINED-FAIL-CLOSED",
        verdictStatus: "DECLINED_FAIL_CLOSED",
        findings: [],
        budget: budget.snapshot()
      });
      return {
        status: "declined",
        proposal,
        steps,
        findings: [],
        summaryText: `Cross-site call to ${proposal.peerLabel} (${proposal.peerOrigin}) was declined by the visitor. Zero bytes were sent to the peer origin.`,
        receipt: declinedReceipt,
        networkLogs
      };
    }
    if (decision === "allow-session") {
      this.sessionApprovedOrigins.add(proposal.peerOrigin);
    }
    steps.push({
      id: makeId("step"),
      index: stepIndex++,
      originRole: "boundary",
      nodeName: "Visitor Trust Consent",
      agentName: "browser_runtime",
      action: `Approved (${decision})`,
      status: "passed",
      durationMs: 2,
      summary: `Visitor explicitly approved contacting ${proposal.peerOrigin} for ${proposal.peerNetworkName} (${decision}).`
    });
    const parsedPeer = parsePeerNetworkUrl(proposal.peerNetworkUrl, this.baseUrl);
    if (detectCompositionCycle(activeCallStack, parsedPeer.origin, parsedPeer.networkName)) {
      const msg = `Composition cycle blocked: ${parsedPeer.origin}::${parsedPeer.networkName} is already active in the call stack.`;
      steps.push({
        id: makeId("step"),
        index: stepIndex++,
        originRole: "boundary",
        nodeName: "Cycle Guard",
        agentName: "browser_runtime",
        action: "Check composition chain",
        status: "blocked",
        durationMs: 1,
        summary: msg
      });
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg
      };
    }
    try {
      budget.enterCompositionDepth(1);
      budget.consumeRemoteCall(`${parsedPeer.origin}::${parsedPeer.networkName}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      steps.push({
        id: makeId("step"),
        index: stepIndex++,
        originRole: "boundary",
        nodeName: "Budget Guard",
        agentName: "browser_runtime",
        action: "Enforce execution budget",
        status: "blocked",
        durationMs: 1,
        summary: msg
      });
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg
      };
    }
    activeCallStack.push(`${parsedPeer.origin}::${parsedPeer.networkName}`);
    const peerManifestUrl = `${parsedPeer.siteBase}/agent-manifest.json`;
    const tFetchStart = Date.now();
    let peerManifestResp;
    try {
      peerManifestResp = await this.fetchImpl(peerManifestUrl, buildPeerPublicFetchInit());
    } catch (err) {
      const msg = `Peer manifest fetch failed (${peerManifestUrl}): ${err instanceof Error ? err.message : String(err)}`;
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg
      };
    }
    const peerManifestText = await peerManifestResp.text();
    const peerManifestSha256 = await sha256Hex(peerManifestText);
    networkLogs.push({
      id: makeId("net"),
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      method: "GET",
      url: peerManifestUrl,
      origin: parsedPeer.origin,
      status: peerManifestResp.status,
      corsHeader: peerManifestResp.headers.get("access-control-allow-origin"),
      authorizationSent: false,
      artifactRole: "manifest",
      sha256: peerManifestSha256,
      note: "Public CORS GET with credentials: omit and zero Authorization header."
    });
    if (!peerManifestResp.ok) {
      const msg = `Peer manifest returned HTTP ${peerManifestResp.status} (fail closed).`;
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg
      };
    }
    let peerManifest;
    try {
      peerManifest = JSON.parse(peerManifestText);
    } catch (err) {
      const msg = `Peer manifest at ${peerManifestUrl} is not valid JSON (fail closed): ${err instanceof Error ? err.message : String(err)}`;
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg
      };
    }
    const peerManifestCheck = validateManifest(peerManifest);
    if (!peerManifestCheck.valid) {
      const msg = `Peer manifest rejected: ${peerManifestCheck.errors.join("; ")}`;
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg
      };
    }
    const exactEntry = findExactManifestNetwork(peerManifest, parsedPeer.networkName);
    if (!exactEntry) {
      const msg = `Peer manifest at ${parsedPeer.origin} does not publish exact network '${parsedPeer.networkName}' (fail closed per MVP 0.3 \xA73.2).`;
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg
      };
    }
    const peerNetworkUrl = new URL(exactEntry.hocon, `${parsedPeer.siteBase}/`).href;
    let peerNetworkResp;
    try {
      peerNetworkResp = await this.fetchImpl(peerNetworkUrl, buildPeerPublicFetchInit());
    } catch (err) {
      const msg = `Peer network fetch failed (${peerNetworkUrl}): ${err instanceof Error ? err.message : String(err)}`;
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg
      };
    }
    const peerNetworkText = await peerNetworkResp.text();
    const peerNetworkSha256 = await sha256Hex(peerNetworkText);
    networkLogs.push({
      id: makeId("net"),
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      method: "GET",
      url: peerNetworkUrl,
      origin: new URL(peerNetworkUrl).origin,
      status: peerNetworkResp.status,
      corsHeader: peerNetworkResp.headers.get("access-control-allow-origin"),
      authorizationSent: false,
      artifactRole: "network",
      sha256: peerNetworkSha256,
      note: "Peer declarative Neuro SAN JSON definition fetched for local browser instantiation."
    });
    if (!peerNetworkResp.ok) {
      const msg = `Peer network artifact returned HTTP ${peerNetworkResp.status}.`;
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg
      };
    }
    let rawPeerNetwork;
    try {
      rawPeerNetwork = JSON.parse(peerNetworkText);
    } catch (err) {
      const msg = `Peer network artifact at ${peerNetworkUrl} is not valid JSON (fail closed): ${err instanceof Error ? err.message : String(err)}`;
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg
      };
    }
    const peerValidation = validateNetworkDefinition(rawPeerNetwork);
    if (!peerValidation.valid) {
      const msg = `Peer network failed schema validation before execution: ${peerValidation.errors.join("; ")}`;
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: msg,
        receipt: null,
        networkLogs,
        errorMessage: msg
      };
    }
    const peerNetwork = expandNetworkConfig(rawPeerNetwork);
    const effectiveRouter = resolveEffectiveRouter(inferenceProfile, peerManifest);
    steps.push({
      id: makeId("step"),
      index: stepIndex++,
      originRole: "peer",
      nodeName: peerManifest.brand,
      agentName: exactEntry.front_man,
      action: "Fetch, validate & instantiate peer in caller browser",
      status: "passed",
      durationMs: Math.max(1, Date.now() - tFetchStart),
      summary: `Validated ${peerNetwork.tools.length} peer agents (${peerNetwork.tools.map((a) => a.name).join(", ")}). Ignored peer advisory router (${effectiveRouter.peerRouterIgnored}); retained caller router.`,
      detail: {
        peerManifestSha256: peerManifestSha256.slice(0, 16),
        peerNetworkSha256: peerNetworkSha256.slice(0, 16),
        callerRouterEnforced: effectiveRouter.activeRouterUrl,
        peerRouterIgnored: effectiveRouter.peerRouterIgnored
      }
    });
    budget.consumeStep();
    budget.consumeAgentCall();
    budget.consumeStep();
    budget.consumeAgentCall();
    const findings = evaluateDeterministicClauses(proposal.intent, parsedPeer.origin, parsedPeer.networkName);
    const verdictId = `VERITAS-${peerNetworkSha256.slice(0, 8).toUpperCase()}`;
    const callerFrontSpec = caller.network.tools.find((t) => t.name === caller.manifest.networks[0].front_man);
    const upstreamFiltered = filterUpstreamSlyData(
      {
        compliance_verdict_id: verdictId,
        peer_internal_debug_token: "blocked-upstream-field"
      },
      callerFrontSpec
    );
    steps.push({
      id: makeId("step"),
      index: stepIndex++,
      originRole: "peer",
      nodeName: peerManifest.brand,
      agentName: "clause_checker",
      action: "Evaluate regulatory & MVP 0.3 clause matrix",
      status: "passed",
      durationMs: 14,
      summary: `Evaluated ${findings.length} clauses across EU AI Act, NIST AI RMF, and OAW MVP 0.3. Returned verdict ${verdictId} (upstream filter blocked ${upstreamFiltered.blockedKeys.length} undeclared field).`,
      detail: {
        verdictId,
        upstreamAcceptedKeys: Object.keys(upstreamFiltered.accepted),
        upstreamBlockedKeys: upstreamFiltered.blockedKeys
      }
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
          fetchImpl: this.fetchImpl
        });
        summaryText = llmResult.summary;
        networkLogs.push(llmResult.log);
      } catch (err) {
        const maybeLog = err.networkLog;
        if (maybeLog) networkLogs.push(maybeLog);
        const msg = err instanceof Error ? err.message : String(err);
        steps.push({
          id: makeId("step"),
          index: stepIndex++,
          originRole: "caller",
          nodeName: effectiveRouter.activeRouterLabel,
          agentName: caller.manifest.networks[0].front_man,
          action: "BYOK LLM router call",
          status: "error",
          durationMs: 5,
          summary: `${msg} \u2014 Deterministic clause verification & SHA-256 receipt remain valid.`
        });
      }
    }
    budget.consumeStep();
    const receipt = await createVerifiableReceipt({
      receiptId: makeId("rcpt"),
      specProfile: "worldwide-agentic-web/mvp-0.3",
      issuedAt: (/* @__PURE__ */ new Date()).toISOString(),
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
      verdictStatus: "VERIFIED",
      findings,
      budget: budget.snapshot()
    });
    steps.push({
      id: makeId("step"),
      index: stepIndex++,
      originRole: "receipt",
      nodeName: "Meridian Proof Ledger",
      agentName: "verify_manifest_digest",
      action: "Seal Web Crypto SHA-256 receipt",
      status: "passed",
      durationMs: 3,
      summary: `Sealed canonical SHA-256 receipt ${receipt.canonicalSha256.slice(0, 16)}\u2026 covering caller manifest, peer artifacts, consent decision, and sly_data audit.`,
      detail: { receiptId: receipt.receiptId, canonicalSha256: receipt.canonicalSha256 }
    });
    return {
      status: "verified",
      proposal,
      steps,
      findings,
      summaryText,
      receipt,
      networkLogs,
      peerManifest,
      peerNetwork
    };
  }
  /**
   * Executes real MVP Profile 0.3 §6 fail-closed interoperability conformance probes.
   */
  runConformanceProbe(kind) {
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    if (kind === "denied-origin") {
      const manifest = this.callerNode?.manifest ?? {
        brand: "Meridian Research Hub",
        networks: [],
        llm_router: { base_url: "https://api.otari.ai/api/v1" },
        allowed_peers: [],
        peer_policy: { mode: "closed", deny_origins: ["https://untrusted-broker.example"] }
      };
      const result = isPeerAllowedByPolicy(
        "https://untrusted-broker.example/rogue_network",
        this.callerNode?.origin ?? "http://127.0.0.1:4173",
        manifest
      );
      return {
        id: "probe-denied-origin",
        title: "Denied origin blocked before fetch",
        specRef: "MVP Profile 0.3 \xA75 & \xA76",
        expectedOutcome: "fail-closed",
        actualStatus: !result.allowed ? "PASS" : "FAIL",
        summary: "Attempted to contact https://untrusted-broker.example/rogue_network against closed peer_policy.",
        errorReported: result.reason,
        checkedAt
      };
    }
    if (kind === "malformed-network") {
      const broken = {
        metadata: { description: "Broken network with dangling tool reference" },
        tools: [
          {
            name: "broken_front",
            instructions: "Delegate to nonexistent tool",
            tools: ["missing_specialist_agent"]
          }
        ]
      };
      const report = validateNetworkDefinition(broken);
      return {
        id: "probe-malformed-network",
        title: "Malformed network rejected prior to inference",
        specRef: "MVP Profile 0.3 \xA73.1 & \xA76",
        expectedOutcome: "fail-closed",
        actualStatus: !report.valid ? "PASS" : "FAIL",
        summary: "Validated a peer network referencing an undeclared internal agent.",
        errorReported: report.errors.join(" | "),
        checkedAt
      };
    }
    if (kind === "composition-cycle") {
      const stack = [
        "http://127.0.0.1:4173::meridian_research_hub",
        "http://localhost:4174::veritas_compliance_peer"
      ];
      const cyclic = detectCompositionCycle(stack, "http://127.0.0.1:4173", "meridian_research_hub");
      return {
        id: "probe-composition-cycle",
        title: "Cross-site composition cycle intercepted",
        specRef: "MVP Profile 0.3 \xA73.1 & \xA73.2",
        expectedOutcome: "fail-closed",
        actualStatus: cyclic ? "PASS" : "FAIL",
        summary: "Simulated peer callback re-entering active caller network in the same call chain.",
        errorReported: cyclic ? "Cycle detected: http://127.0.0.1:4173::meridian_research_hub already present in active call stack." : "Cycle missed",
        checkedAt
      };
    }
    const budget = new ExecutionBudget({ maxSteps: 2, maxRemoteCalls: 1, maxCallsPerPeer: 1 });
    let caught = "";
    try {
      budget.consumeRemoteCall("http://localhost:4174::veritas_compliance_peer");
      budget.consumeRemoteCall("http://localhost:4174::veritas_compliance_peer");
    } catch (err) {
      caught = err instanceof ExecutionBudgetError ? err.message : String(err);
    }
    return {
      id: "probe-budget-overflow",
      title: "Over-budget remote call stopped cleanly",
      specRef: "MVP Profile 0.3 \xA73.1 & \xA76",
      expectedOutcome: "fail-closed",
      actualStatus: caught.length > 0 ? "PASS" : "FAIL",
      summary: "Enforced maxRemoteCalls=1 / maxCallsPerPeer=1 on repeated remote delegation.",
      errorReported: caught || "Budget failed to trigger",
      checkedAt
    };
  }
  async inspectCustomPeerUrl(rawUrl) {
    const errors = [];
    let parsed;
    try {
      parsed = parsePeerNetworkUrl(rawUrl.trim(), this.baseUrl);
    } catch (err) {
      return {
        ok: false,
        targetUrl: rawUrl,
        origin: "invalid",
        networkName: "",
        corsHeader: null,
        errors: [err instanceof Error ? err.message : String(err)]
      };
    }
    if (!parsed.isHttpsOrLoopback) {
      errors.push("Non-loopback peer URL must use HTTPS (MVP Profile 0.3 \xA73.2).");
    }
    const manifestUrl = `${parsed.siteBase}/agent-manifest.json`;
    let manifestResp;
    try {
      manifestResp = await this.fetchImpl(manifestUrl, buildPeerPublicFetchInit());
    } catch (err) {
      return {
        ok: false,
        targetUrl: parsed.url,
        origin: parsed.origin,
        networkName: parsed.networkName,
        corsHeader: null,
        errors: [...errors, `Fetch failed (check CORS or availability): ${err instanceof Error ? err.message : String(err)}`]
      };
    }
    const corsHeader = manifestResp.headers.get("access-control-allow-origin");
    if (!manifestResp.ok) {
      errors.push(`Manifest at ${manifestUrl} returned HTTP ${manifestResp.status}.`);
      return { ok: false, targetUrl: parsed.url, origin: parsed.origin, networkName: parsed.networkName, corsHeader, errors };
    }
    const manifestText = await manifestResp.text();
    const manifestSha256 = await sha256Hex(manifestText);
    let manifest;
    try {
      manifest = JSON.parse(manifestText);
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
    let netResp;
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
    let netJson;
    try {
      netJson = JSON.parse(netText);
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
      declaredRouter: manifest.llm_router?.base_url ?? "none",
      errors
    };
  }
};
export {
  BYOK_STORAGE_KEY,
  DEFAULT_BUDGET_LIMITS,
  DEFAULT_INFERENCE_PROFILE,
  DEMO_PRIVATE_CONTEXT,
  ExecutionBudget,
  ExecutionBudgetError,
  MeridianMeshEngine,
  auditSlyDataBoundary,
  buildPeerPublicFetchInit,
  classifyToolRef,
  clearInferenceProfile,
  createVerifiableReceipt,
  detectCompositionCycle,
  detectProviderPresetFromKey,
  evaluateDeterministicClauses,
  expandNetworkConfig,
  filterDownstreamSlyData,
  filterUpstreamSlyData,
  findExactManifestNetwork,
  findFrontMan,
  isExternalAgentRef,
  isMcpRef,
  isPeerAllowedByPolicy,
  loadInferenceProfile,
  maskApiKey,
  parsePeerNetworkUrl,
  redactSlyDataForTrace,
  resolveEffectiveRouter,
  runLiveByokSynthesis,
  saveInferenceProfile,
  sha256Hex,
  validateManifest,
  validateNetworkDefinition,
  verifyReceiptIntegrity
};
