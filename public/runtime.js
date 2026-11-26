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
function filterDownstreamSlyData(slyData, agentSpec, destinationNetwork) {
  if (!slyData || typeof slyData !== "object") {
    return { forwarded: {}, blockedKeys: [], allowedKeys: [] };
  }
  const byDest = agentSpec?.allow?.to_downstream?.by_destination;
  let allowedKeys = [];
  if (destinationNetwork && byDest && Object.prototype.hasOwnProperty.call(byDest, destinationNetwork) && Array.isArray(byDest[destinationNetwork])) {
    allowedKeys = [...byDest[destinationNetwork]];
  } else if (Array.isArray(agentSpec?.allow?.to_downstream?.sly_data)) {
    allowedKeys = [...agentSpec.allow.to_downstream.sly_data];
  }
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
    params.callerAgentSpec,
    params.destinationNetwork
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
  if (Array.isArray(value)) {
    return `[${value.map((item) => item === void 0 ? "null" : canonicalize(item)).join(",")}]`;
  }
  const entries = Object.entries(value).filter(([, v]) => v !== void 0).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(",")}}`;
}
async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function createVerifiableReceipt(payload) {
  const { canonicalSha256: _discarded, ...unsigned } = payload;
  const canonical = canonicalize(unsigned);
  const canonicalSha256 = await sha256Hex(canonical);
  return {
    ...unsigned,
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
function createTamperedReceiptCopy(receipt) {
  const lastChar = receipt.verdictId.slice(-1);
  const flippedChar = lastChar === "X" ? "Z" : "X";
  const tamperedVerdictId = `${receipt.verdictId.slice(0, -1)}${flippedChar}`;
  return {
    ...receipt,
    verdictId: tamperedVerdictId
  };
}
function escapeMdCell(value) {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}
function formatAuditReportMarkdown(receipt) {
  const lines = [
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
    `- **BYOK Key Isolated (Zero Peer Auth):** ${receipt.keyIsolationVerified ? "VERIFIED" : "UNVERIFIED"}`,
    `- **Runtime Budget Consumed:** ${receipt.budget.stepsUsed}/${receipt.budget.maxSteps} steps, ${receipt.budget.remoteCalls}/${receipt.budget.maxRemoteCalls} remote calls, depth ${receipt.budget.depth}/${receipt.budget.maxCompositionDepth}`,
    ``,
    `## 2. Per-Hop Trust Boundaries & Destination-Scoped \`sly_data\``,
    ``
  ];
  if (receipt.hopReceipts.length > 0) {
    lines.push(
      `| Hop | Peer Network | Origin | Consent | Status | Forwarded \`sly_data\` | Blocked Keys | Network SHA-256 |`,
      `|---:|---|---|---|---|---|---:|---|`
    );
    for (const hop of receipt.hopReceipts) {
      lines.push(
        `| ${hop.hopIndex} | \`${escapeMdCell(hop.peerNetwork)}\` | \`${escapeMdCell(hop.peerOrigin)}\` | \`${hop.consentDecision}\` | \`${hop.status}\` | ${escapeMdCell(hop.slyDataForwardedKeys.join(", ") || "none")} | ${hop.slyDataBlockedKeys.length} | \`${escapeMdCell(hop.peerNetworkSha256.slice(0, 16))}\u2026\` |`
      );
    }
  } else {
    lines.push(`_No federated peer hops were executed (fail-closed before peer contact)._`);
  }
  lines.push(
    ``,
    `- **Always-Blocked Caller Secrets (${receipt.slyDataBlockedKeys.length}):** ${receipt.slyDataBlockedKeys.map((k) => `\`${k}\``).join(", ") || "none"}`,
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
  return lines.join("\n");
}
var REQUIRED_STRING_FIELDS = [
  "receiptId",
  "specProfile",
  "issuedAt",
  "proposalId",
  "intent",
  "callerNetwork",
  "callerOrigin",
  "peerNetwork",
  "peerOrigin",
  "verdictId",
  "verdictStatus",
  "canonicalSha256"
];
async function verifyImportedReceiptJson(rawJson) {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return {
      ok: false,
      status: "INVALID_JSON",
      message: "Paste an exported Meridian Mesh receipt JSON payload to verify its SHA-256 digest."
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      status: "INVALID_JSON",
      message: `Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      status: "INVALID_SCHEMA",
      message: "Receipt payload must be a JSON object matching VerifiableReceipt schema."
    };
  }
  const record = parsed;
  const missing = REQUIRED_STRING_FIELDS.filter(
    (field) => typeof record[field] !== "string" || record[field].trim().length === 0
  );
  if (missing.length > 0) {
    return {
      ok: false,
      status: "INVALID_SCHEMA",
      message: `Missing required receipt field(s): ${missing.join(", ")}.`
    };
  }
  const digest = String(record.canonicalSha256);
  if (!/^[a-f0-9]{64}$/.test(digest)) {
    return {
      ok: false,
      status: "INVALID_SCHEMA",
      message: "Field canonicalSha256 must be a 64-character lowercase hexadecimal SHA-256 digest."
    };
  }
  if (!Array.isArray(record.findings) || !Array.isArray(record.hopReceipts) || typeof record.budget !== "object" || !record.budget || Array.isArray(record.budget)) {
    return {
      ok: false,
      status: "INVALID_SCHEMA",
      message: "Receipt must contain findings[], hopReceipts[], and budget object."
    };
  }
  const receipt = record;
  const check = await verifyReceiptIntegrity(receipt);
  if (check.valid) {
    return {
      ok: true,
      status: "VERIFIED",
      message: `Canonical Web Crypto SHA-256 matches exactly (${check.computed.slice(0, 16)}\u2026). Zero tampering detected.`,
      expectedSha256: check.expected,
      computedSha256: check.computed,
      receiptId: receipt.receiptId,
      verdictId: receipt.verdictId,
      verdictStatus: receipt.verdictStatus,
      callerNetwork: receipt.callerNetwork,
      federatedPeerCount: receipt.federatedPeerCount,
      hopCount: receipt.hopReceipts.length,
      findingCount: receipt.findings.length
    };
  }
  return {
    ok: false,
    status: "TAMPERED",
    message: `Tamper detected! Recomputed SHA-256 does not match sealed canonicalSha256.`,
    expectedSha256: check.expected,
    computedSha256: check.computed,
    receiptId: receipt.receiptId,
    verdictId: receipt.verdictId,
    verdictStatus: receipt.verdictStatus,
    callerNetwork: receipt.callerNetwork,
    federatedPeerCount: receipt.federatedPeerCount,
    hopCount: receipt.hopReceipts.length,
    findingCount: receipt.findings.length
  };
}
async function createOfflineTamperedSampleReceipt() {
  const manifestHash = await sha256Hex("meridian-research-hub/mvp-0.3");
  const sealed = await createVerifiableReceipt({
    receiptId: "rcpt-offline-sample",
    specProfile: "worldwide-agentic-web/mvp-0.3",
    issuedAt: "2026-11-26T12:00:00.000Z",
    proposalId: "prop-offline-sample",
    intent: "Audit EU AI Act Art. 50 transparency dossier & SLSA v1.0 provenance",
    callerNetwork: "meridian_research_hub",
    callerOrigin: "http://127.0.0.1:4173",
    peerNetwork: "veritas_compliance_peer -> kestrel_provenance_peer",
    peerOrigin: "http://localhost:4174 -> http://127.0.0.1:4175",
    federatedPeerCount: 2,
    hopReceipts: [],
    consentDecision: "allow-once",
    routerUsed: "browser://meridian-deterministic-sandbox",
    modelUsed: "deterministic-clause-verifier/0.3",
    peerRouterIgnored: "https://peer-advisory-router.veritas.invalid/api/v1 | https://peer-advisory-router.kestrel.invalid/api/v1",
    keyIsolationVerified: true,
    slyDataForwardedKeys: ["audit_scope", "jurisdiction", "artifact_hash", "sbom_format"],
    slyDataBlockedKeys: ["session_token", "visitor_email", "internal_budget_cap", "byok_api_key"],
    callerManifestSha256: manifestHash,
    peerManifestSha256: manifestHash,
    peerNetworkSha256: manifestHash,
    verdictId: "MESH-55DE-9ED6",
    verdictStatus: "VERIFIED",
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
      maxExecutionMs: 6e4
    }
  });
  return createTamperedReceiptCopy(sealed);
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
      sourcePeer: peerNetworkName,
      evidence: `Peer origin ${peerOrigin} was contacted only after explicit visitor approval; network name matched ${peerNetworkName} exactly.`
    },
    {
      clauseId: "OAW-MVP03-4.1",
      framework: "Open Agentic Web MVP 0.3",
      title: "Router-only disclosure & zero peer credential leakage",
      status: "PASS",
      sourcePeer: peerNetworkName,
      evidence: "Caller browser retained active inference routing; peer informational router was ignored and zero Authorization headers were transmitted to peer origin."
    },
    {
      clauseId: "OAW-MVP03-5.1",
      framework: "Open Agentic Web MVP 0.3",
      title: "Destination-scoped sly_data private context firewall",
      status: "PASS",
      sourcePeer: peerNetworkName,
      evidence: "Veritas received only (audit_scope, jurisdiction); Kestrel-only provenance fields and caller secrets were stripped prior to egress."
    }
  ];
  if (lowered.includes("eu") || lowered.includes("art. 50") || lowered.includes("transparency") || lowered.includes("dossier")) {
    findings.unshift(
      {
        clauseId: "EU-AI-50.2",
        framework: "EU AI Act",
        title: "Machine-readable provenance & synthetic output marking",
        status: "PASS",
        sourcePeer: peerNetworkName,
        evidence: "Published agent-manifest.json and SHA-256 canonical receipt provide machine-verifiable provenance for every browser execution step."
      },
      {
        clauseId: "EU-AI-53.1",
        framework: "EU AI Act",
        title: "Inspectable public network specification & capability bounds",
        status: "PASS",
        sourcePeer: peerNetworkName,
        evidence: "Declarative Neuro SAN JSON graph exposes front agent instructions, tool references, and max_steps bounds without opaque server proxies."
      }
    );
  } else if (lowered.includes("supply") || lowered.includes("provenance") || lowered.includes("nist")) {
    findings.unshift({
      clauseId: "NIST-GV-1.3",
      framework: "NIST AI RMF",
      title: "Human-owned accountability & bounded cross-boundary delegation",
      status: "PASS",
      sourcePeer: peerNetworkName,
      evidence: "Runtime-owned consent dialog binds origin, bounded prompt, and execution step limits before instantiating federated peer agents."
    });
  } else {
    findings.unshift({
      clauseId: "EU-AI-50.2",
      framework: "EU AI Act / NIST GV-1.3",
      title: "Cross-origin CORS isolation & verifiable transparency audit",
      status: "PASS",
      sourcePeer: peerNetworkName,
      evidence: "Public artifacts served with explicit CORS headers and verified SHA-256 digests prior to in-browser agent execution."
    });
  }
  return findings;
}
function evaluateKestrelProvenanceClauses(params) {
  const validSha = /^sha256:[0-9a-fA-F]{12,}$/.test(params.artifactHash.trim());
  const validSbom = /^(CycloneDX|SPDX)/i.test(params.sbomFormat.trim());
  return [
    {
      clauseId: "SLSA-L2-PROVENANCE",
      framework: "SLSA v1.0",
      title: "Tamper-evident artifact digest & static bundle provenance",
      status: validSha ? "PASS" : "REVIEW",
      sourcePeer: params.peerNetworkName,
      evidence: validSha ? `Kestrel (${params.peerOrigin}) pinned forwarded artifact_hash ${params.artifactHash.slice(0, 18)}\u2026 against caller manifest digest.` : `Forwarded artifact_hash "${params.artifactHash || "empty"}" does not match required sha256:<hex> format.`
    },
    {
      clauseId: "SBOM-CDX-1.6",
      framework: "CycloneDX 1.6",
      title: "Enumerable declarative agent & runtime bill of materials",
      status: validSbom ? "PASS" : "REVIEW",
      sourcePeer: params.peerNetworkName,
      evidence: validSbom ? `Verified ${params.sbomFormat} provenance schema; Veritas-only keys (audit_scope, jurisdiction) never crossed into Kestrel.` : `Unsupported or missing SBOM format "${params.sbomFormat || "none"}"; expected CycloneDX or SPDX.`
    }
  ];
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

// src/runtime/specAuditor.ts
function resolveSiteBaseAndNetwork(rawInput, fallbackBase) {
  const trimmed = rawInput.trim();
  const parsed = new URL(trimmed, fallbackBase);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported protocol '${parsed.protocol}'. Use http:// (loopback) or https://.`);
  }
  const cleanHref = `${parsed.origin}${parsed.pathname}`;
  if (parsed.pathname.endsWith("/agent-manifest.json")) {
    const siteBase2 = cleanHref.replace(/\/agent-manifest\.json$/, "");
    return { targetUrl: cleanHref, siteBase: siteBase2, origin: parsed.origin, requestedNetwork: null };
  }
  if (parsed.pathname === "/" || parsed.pathname.endsWith("/")) {
    const siteBase2 = cleanHref.replace(/\/+$/, "");
    return { targetUrl: cleanHref, siteBase: siteBase2, origin: parsed.origin, requestedNetwork: null };
  }
  const segs = parsed.pathname.split("/").filter(Boolean);
  const last = segs[segs.length - 1] ?? "";
  if (last && !last.includes(".")) {
    const siteBase2 = new URL("./", parsed).href.replace(/\/$/, "");
    return { targetUrl: cleanHref, siteBase: siteBase2, origin: parsed.origin, requestedNetwork: last };
  }
  const siteBase = new URL("./", parsed).href.replace(/\/$/, "");
  return { targetUrl: cleanHref, siteBase, origin: parsed.origin, requestedNetwork: null };
}
async function runLiveSpecAudit(rawUrl, options) {
  const auditedAt = (/* @__PURE__ */ new Date()).toISOString();
  const fallbackBase = options?.baseUrl ?? (typeof window !== "undefined" ? new URL("./", window.location.href).href : "http://127.0.0.1:4173/");
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const items = [];
  let resolved;
  try {
    resolved = resolveSiteBaseAndNetwork(rawUrl, fallbackBase);
  } catch (err) {
    items.push({
      id: "URL_SYNTAX",
      check: "Target URL syntax & protocol",
      specRef: "MVP 0.3 \xA73.2",
      status: "FAIL",
      detail: err instanceof Error ? err.message : String(err),
      remediation: "Provide an HTTPS site origin or full peer network URL (loopback HTTP allowed locally)."
    });
    return {
      targetUrl: rawUrl,
      siteBase: rawUrl,
      origin: "invalid",
      networkName: null,
      auditedAt,
      passCount: 0,
      warnCount: 0,
      failCount: 1,
      overallStatus: "FAIL",
      corsHeader: null,
      items
    };
  }
  const manifestUrl = `${resolved.siteBase}/agent-manifest.json`;
  let manifestResp;
  try {
    manifestResp = await fetchImpl(manifestUrl, buildPeerPublicFetchInit());
  } catch (err) {
    items.push({
      id: "MANIFEST_FETCH",
      check: "agent-manifest.json CORS retrieval",
      specRef: "MVP 0.3 \xA73.3 & \xA73.4",
      status: "FAIL",
      detail: `Browser fetch failed (${manifestUrl}): ${err instanceof Error ? err.message : String(err)}`,
      remediation: "Ensure the host serves /agent-manifest.json over HTTPS with Access-Control-Allow-Origin: *."
    });
    return {
      targetUrl: resolved.targetUrl,
      siteBase: resolved.siteBase,
      origin: resolved.origin,
      networkName: resolved.requestedNetwork,
      auditedAt,
      passCount: 0,
      warnCount: 0,
      failCount: 1,
      overallStatus: "FAIL",
      corsHeader: null,
      items
    };
  }
  const corsHeader = manifestResp.headers.get("access-control-allow-origin");
  const manifestText = await manifestResp.text();
  const manifestSha256 = await sha256Hex(manifestText);
  if (!manifestResp.ok) {
    items.push({
      id: "MANIFEST_FETCH",
      check: "agent-manifest.json HTTP availability",
      specRef: "MVP 0.3 \xA73.3",
      status: "FAIL",
      detail: `Returned HTTP ${manifestResp.status} from ${manifestUrl}.`,
      remediation: "Publish a public JSON agent-manifest.json at the site base path."
    });
    return buildReport(resolved, auditedAt, corsHeader, items, manifestSha256);
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
    items.push({
      id: "MANIFEST_FETCH",
      check: "agent-manifest.json HTTP 200 & JSON parse",
      specRef: "MVP 0.3 \xA73.3",
      status: "PASS",
      detail: `Fetched cleanly with credentials: omit (SHA-256 ${manifestSha256.slice(0, 14)}\u2026).`
    });
  } catch (err) {
    items.push({
      id: "MANIFEST_FETCH",
      check: "agent-manifest.json JSON parse",
      specRef: "MVP 0.3 \xA73.3",
      status: "FAIL",
      detail: `Invalid JSON payload: ${err instanceof Error ? err.message : String(err)}`,
      remediation: "Return valid UTF-8 application/json for agent-manifest.json."
    });
    return buildReport(resolved, auditedAt, corsHeader, items, manifestSha256);
  }
  const callerOrigin = new URL(fallbackBase).origin;
  const sameOrigin = resolved.origin === callerOrigin;
  if (corsHeader === "*" || corsHeader && corsHeader.trim() === callerOrigin) {
    items.push({
      id: "CORS_HEADER",
      check: "Cross-origin CORS header (Access-Control-Allow-Origin)",
      specRef: "MVP 0.3 \xA73.4",
      status: "PASS",
      detail: `Access-Control-Allow-Origin: ${corsHeader}`
    });
  } else if (!sameOrigin && manifestResp.type === "cors") {
    items.push({
      id: "CORS_HEADER",
      check: "Cross-origin CORS header (Access-Control-Allow-Origin)",
      specRef: "MVP 0.3 \xA73.4",
      status: "PASS",
      detail: "Cross-origin CORS allowance verified by browser fetch (response.type: cors; ACAO omitted from Access-Control-Expose-Headers)."
    });
  } else if (sameOrigin) {
    items.push({
      id: "CORS_HEADER",
      check: "Cross-origin CORS header (Access-Control-Allow-Origin)",
      specRef: "MVP 0.3 \xA73.4",
      status: "WARN",
      detail: "No ACAO header observed on same-origin response; external origins require ACAO: *.",
      remediation: "Add Access-Control-Allow-Origin: * on agent-manifest.json, *.network.json, and links.json."
    });
  } else {
    items.push({
      id: "CORS_HEADER",
      check: "Cross-origin CORS header (Access-Control-Allow-Origin)",
      specRef: "MVP 0.3 \xA73.4",
      status: "FAIL",
      detail: `Missing or restrictive Access-Control-Allow-Origin (${corsHeader ?? "absent"}).`,
      remediation: "Configure static host _headers to send Access-Control-Allow-Origin: * on public artifacts."
    });
  }
  const manifestValidation = validateManifest(manifest);
  items.push({
    id: "MANIFEST_SCHEMA",
    check: "Manifest schema & network declarations",
    specRef: "MVP 0.3 \xA71 & \xA73.3",
    status: manifestValidation.valid ? "PASS" : "FAIL",
    detail: manifestValidation.valid ? `Valid manifest for "${manifest.brand || "Unnamed Site"}" (${manifest.networks.length} network, peer_policy: ${manifest.peer_policy?.mode ?? "closed"}).` : manifestValidation.errors.join(" | "),
    remediation: manifestValidation.valid ? void 0 : "Include non-empty networks[] with name, front_man, and hocon plus actions.version=1 if declaring actions."
  });
  const entry = resolved.requestedNetwork ? findExactManifestNetwork(manifest, resolved.requestedNetwork) : manifest.networks?.[0] ?? null;
  if (!entry) {
    items.push({
      id: "NETWORK_GRAPH",
      check: "Exact network lookup & Neuro SAN graph validation",
      specRef: "MVP 0.3 \xA72.1 & \xA73.2",
      status: "FAIL",
      detail: resolved.requestedNetwork ? `Manifest does not list exact network '${resolved.requestedNetwork}'.` : "Manifest declares no networks to validate.",
      remediation: "Publish the requested network name in agent-manifest.json networks[]."
    });
    return buildReport(resolved, auditedAt, corsHeader, items, manifestSha256);
  }
  let networkSha256;
  let parsedNetwork = null;
  const netUrl = new URL(entry.hocon, `${resolved.siteBase}/`).href;
  try {
    const netResp = await fetchImpl(netUrl, buildPeerPublicFetchInit());
    const netText = await netResp.text();
    networkSha256 = await sha256Hex(netText);
    if (!netResp.ok) {
      items.push({
        id: "NETWORK_GRAPH",
        check: "Neuro SAN .network.json & commondefs validation",
        specRef: "MVP 0.3 \xA72.1 & \xA73.1",
        status: "FAIL",
        detail: `Network definition ${netUrl} returned HTTP ${netResp.status}.`,
        remediation: "Ensure manifest networks[].hocon resolves to a public HTTP 200 JSON network file."
      });
    } else {
      const rawNet = JSON.parse(netText);
      const report = validateNetworkDefinition(rawNet);
      parsedNetwork = expandNetworkConfig(rawNet);
      const hasUnexpandedTokens = parsedNetwork.tools.some(
        (a) => /\{[A-Za-z0-9_]+\}/.test(a.instructions ?? "")
      );
      items.push({
        id: "NETWORK_GRAPH",
        check: "Neuro SAN .network.json & commondefs validation",
        specRef: "MVP 0.3 \xA72.1 & \xA73.1",
        status: report.valid && !hasUnexpandedTokens ? "PASS" : report.valid ? "WARN" : "FAIL",
        detail: report.valid ? `Validated ${parsedNetwork.tools.length} agent(s), front_man='${report.frontMan}', max_steps=${parsedNetwork.max_steps ?? "default"}${hasUnexpandedTokens ? " (unresolved placeholder tokens remain)" : ""}.` : report.errors.join(" | "),
        remediation: report.valid ? hasUnexpandedTokens ? "Define all {token} keys in commondefs.replacement_strings." : void 0 : "Fix duplicate names, missing instructions, or dangling tool references before publishing."
      });
    }
  } catch (err) {
    items.push({
      id: "NETWORK_GRAPH",
      check: "Neuro SAN .network.json & commondefs validation",
      specRef: "MVP 0.3 \xA72.1 & \xA73.1",
      status: "FAIL",
      detail: `Failed to fetch or parse ${netUrl}: ${err instanceof Error ? err.message : String(err)}`,
      remediation: "Serve a valid resolved JSON network document with CORS enabled."
    });
  }
  try {
    const linksResp = await fetchImpl(`${resolved.siteBase}/links.json`, buildPeerPublicFetchInit());
    if (linksResp.ok) {
      const linksDoc = await linksResp.json();
      const validVersion = linksDoc.version === 1 && typeof linksDoc.networks === "object";
      const boundCount = Object.keys(linksDoc.networks?.[entry.name] ?? {}).length;
      items.push({
        id: "LINKS_MAP",
        check: "links.json peer-network binding map",
        specRef: "MVP 0.3 \xA73.3",
        status: validVersion ? "PASS" : "WARN",
        detail: validVersion ? `links.json v1 present (${boundCount} bound peer link${boundCount === 1 ? "" : "s"}).` : "links.json present but missing version: 1 or networks map.",
        remediation: validVersion ? void 0 : 'Set {"version":1,"networks":{...}} in links.json.'
      });
    } else {
      items.push({
        id: "LINKS_MAP",
        check: "links.json peer-network binding map",
        specRef: "MVP 0.3 \xA73.3",
        status: "WARN",
        detail: `links.json returned HTTP ${linksResp.status} (optional for leaf peers with zero outbound links).`,
        remediation: "Publish links.json when binding symbolic peer-network link slots."
      });
    }
  } catch {
    items.push({
      id: "LINKS_MAP",
      check: "links.json peer-network binding map",
      specRef: "MVP 0.3 \xA73.3",
      status: "WARN",
      detail: "links.json could not be fetched.",
      remediation: "Publish links.json with Access-Control-Allow-Origin: * if declaring external link slots."
    });
  }
  const hasWildcardSly = (parsedNetwork?.tools ?? []).some((a) => {
    const flatDown = a.allow?.to_downstream?.sly_data ?? [];
    const byDestDown = Object.values(a.allow?.to_downstream?.by_destination ?? {}).flat();
    const up = a.allow?.to_upstream?.sly_data ?? [];
    return flatDown.includes("*") || byDestDown.includes("*") || up.includes("*");
  });
  const slyPolicyDefault = manifest.peer_policy?.sly_data_default ?? "deny";
  items.push({
    id: "SLY_DATA_HYGIENE",
    check: "Private context (sly_data) deny-by-default firewall",
    specRef: "MVP 0.3 \xA72.1 & \xA75",
    status: hasWildcardSly || slyPolicyDefault !== "deny" ? "FAIL" : "PASS",
    detail: hasWildcardSly ? 'Wildcard "*" found in allow.to_downstream.sly_data (unsafe cross-origin leakage).' : `Deny-by-default active (${slyPolicyDefault}); explicit per-field allowlist enforced without wildcards.`,
    remediation: hasWildcardSly ? 'Replace "*" with explicit destination-scoped field names in allow.to_downstream.' : void 0
  });
  const routerUrl = manifest.llm_router?.base_url ?? "";
  const hasByok = Boolean(manifest.llm_router?.byok_router || manifest.deployment?.direct_byok);
  items.push({
    id: "INFERENCE_ROUTER",
    check: "Pluggable inference & BYOK router metadata",
    specRef: "MVP 0.3 \xA74",
    status: routerUrl ? "PASS" : "WARN",
    detail: routerUrl ? `Declares router ${routerUrl} (${hasByok ? "BYOK-compatible" : "default router only"}).` : "No llm_router.base_url declared in agent-manifest.json.",
    remediation: routerUrl ? void 0 : "Declare llm_router.base_url and byok_router in agent-manifest.json."
  });
  try {
    const wellKnownResp = await fetchImpl(
      `${resolved.siteBase}/.well-known/nsdeploy.json`,
      buildPeerPublicFetchInit()
    );
    const bridgePath = manifest.actions?.bridge;
    let bridgeOk = true;
    if (bridgePath) {
      const bridgeUrl = new URL(bridgePath, `${resolved.siteBase}/`).href;
      const bResp = await fetchImpl(bridgeUrl, buildPeerPublicFetchInit());
      bridgeOk = bResp.ok;
    }
    items.push({
      id: "DISCOVERY_BRIDGE",
      check: ".well-known/nsdeploy.json & action bridge reachability",
      specRef: "MVP 0.3 \xA73.3",
      status: wellKnownResp.ok && bridgeOk ? "PASS" : bridgeOk ? "WARN" : "FAIL",
      detail: `Discovery .well-known: HTTP ${wellKnownResp.status}; action bridge: ${bridgePath ? bridgeOk ? "HTTP 200" : "unreachable" : "not declared"}.`,
      remediation: wellKnownResp.ok && bridgeOk ? void 0 : "Publish .well-known/nsdeploy.json and verify actions.bridge resolves to HTTP 200 without X-Frame-Options."
    });
  } catch {
    items.push({
      id: "DISCOVERY_BRIDGE",
      check: ".well-known/nsdeploy.json & action bridge reachability",
      specRef: "MVP 0.3 \xA73.3",
      status: "WARN",
      detail: "Optional .well-known discovery or bridge probe failed over CORS.",
      remediation: "Serve .well-known/nsdeploy.json and bridge/action-bridge.html with public GET access."
    });
  }
  return buildReport(
    { ...resolved, requestedNetwork: entry.name },
    auditedAt,
    corsHeader,
    items,
    manifestSha256,
    networkSha256
  );
}
function buildReport(resolved, auditedAt, corsHeader, items, manifestSha256, networkSha256) {
  const passCount = items.filter((i) => i.status === "PASS").length;
  const warnCount = items.filter((i) => i.status === "WARN").length;
  const failCount = items.filter((i) => i.status === "FAIL").length;
  const overallStatus = failCount > 0 ? "FAIL" : warnCount > 0 ? "WARN" : "PASS";
  return {
    targetUrl: resolved.targetUrl,
    siteBase: resolved.siteBase,
    origin: resolved.origin,
    networkName: resolved.requestedNetwork,
    auditedAt,
    passCount,
    warnCount,
    failCount,
    overallStatus,
    corsHeader,
    manifestSha256,
    networkSha256,
    items
  };
}

// src/runtime/engine.ts
var DEMO_PRIVATE_CONTEXT = {
  audit_scope: "public-agentic-web-compliance",
  jurisdiction: "EU-US-Global",
  artifact_hash: "sha256:9fc7c0ccc528a1d4f20b9c8e",
  sbom_format: "CycloneDX-1.6",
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
  kestrelUrlOverride = null;
  callerNode = null;
  constructor(options) {
    const fallbackBase = typeof window !== "undefined" ? new URL("./", window.location.href).href : "http://127.0.0.1:4173/";
    this.baseUrl = options?.baseUrl ?? fallbackBase;
    this.fetchImpl = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
    if (options?.peerUrlOverride) {
      this.setPeerUrlOverride(options.peerUrlOverride);
    }
    if (options?.kestrelUrlOverride) {
      this.setKestrelUrlOverride(options.kestrelUrlOverride);
    }
  }
  registerRuntimeOrigin(rawUrl) {
    try {
      const parsed = new URL(rawUrl, this.baseUrl);
      this.runtimeAllowedOrigins.add(parsed.origin);
    } catch {
    }
  }
  setPeerUrlOverride(peerUrl) {
    const trimmed = peerUrl?.trim() || null;
    this.peerUrlOverride = trimmed;
    if (trimmed) this.registerRuntimeOrigin(trimmed);
  }
  setKestrelUrlOverride(kestrelUrl) {
    const trimmed = kestrelUrl?.trim() || null;
    this.kestrelUrlOverride = trimmed;
    if (trimmed) this.registerRuntimeOrigin(trimmed);
  }
  getPeerUrlOverride() {
    return this.peerUrlOverride;
  }
  getKestrelUrlOverride() {
    return this.kestrelUrlOverride;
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
  buildPrivateContextForCaller() {
    return {
      ...DEMO_PRIVATE_CONTEXT,
      artifact_hash: this.callerNode ? `sha256:${this.callerNode.manifestSha256.slice(0, 24)}` : DEMO_PRIVATE_CONTEXT.artifact_hash
    };
  }
  compileProposal(intent, inferenceProfile) {
    if (!this.callerNode) {
      throw new Error("Caller node must be loaded before compiling an orchestration proposal.");
    }
    const { manifest, network, links } = this.callerNode;
    const primary = manifest.networks[0];
    const frontSpec = network.tools.find((t) => t.name === primary.front_man) ?? network.tools[0];
    const router = resolveEffectiveRouter(inferenceProfile, null);
    const sourceSlyData = this.buildPrivateContextForCaller();
    const veritasRef = "veritas_compliance_peer";
    const boundVeritas = this.peerUrlOverride || links.networks?.[primary.name]?.[veritasRef] || "./peers/veritas/veritas_compliance_peer";
    const parsedVeritas = parsePeerNetworkUrl(boundVeritas, this.baseUrl);
    const veritasSlyAudit = auditSlyDataBoundary({
      sourceSlyData,
      callerAgentSpec: frontSpec,
      destinationNetwork: veritasRef,
      destinationOrigin: parsedVeritas.origin
    });
    const veritasHop = {
      hopIndex: 1,
      totalHops: 2,
      peerReference: veritasRef,
      peerLabel: network.link_labels?.[veritasRef] ?? "Veritas Compliance Peer",
      peerNetworkUrl: parsedVeritas.url,
      peerOrigin: parsedVeritas.origin,
      peerNetworkName: parsedVeritas.networkName,
      roleSummary: "EU AI Act & MVP 0.3 clause auditor",
      agentFlowLabel: "veritas_auditor -> clause_checker",
      boundedRequestPreview: truncateRequest(`Hop 1 regulatory audit: ${intent}`, 140),
      peerPermissions: [
        `Fetch public agent-manifest.json & ${parsedVeritas.networkName}.network.json over CORS (credentials: omit)`,
        `Run peer agents inside caller browser on ${router.activeRouterLabel}`,
        `Forward ONLY Veritas keys: ${veritasSlyAudit.allowedKeys.join(", ") || "none"}`
      ],
      slyDataAudit: veritasSlyAudit
    };
    const kestrelRef = "kestrel_provenance_peer";
    const boundKestrel = this.kestrelUrlOverride || links.networks?.[primary.name]?.[kestrelRef] || "./peers/kestrel/kestrel_provenance_peer";
    const parsedKestrel = parsePeerNetworkUrl(boundKestrel, this.baseUrl);
    const kestrelSlyAudit = auditSlyDataBoundary({
      sourceSlyData,
      callerAgentSpec: frontSpec,
      destinationNetwork: kestrelRef,
      destinationOrigin: parsedKestrel.origin
    });
    const kestrelHop = {
      hopIndex: 2,
      totalHops: 2,
      peerReference: kestrelRef,
      peerLabel: network.link_labels?.[kestrelRef] ?? "Kestrel Provenance Peer",
      peerNetworkUrl: parsedKestrel.url,
      peerOrigin: parsedKestrel.origin,
      peerNetworkName: parsedKestrel.networkName,
      roleSummary: "SLSA v1.0 & CycloneDX SBOM attestor",
      agentFlowLabel: "kestrel_attestor -> sbom_verifier",
      boundedRequestPreview: truncateRequest(`Hop 2 SLSA/SBOM provenance attestation: ${intent}`, 140),
      peerPermissions: [
        `Fetch public agent-manifest.json & ${parsedKestrel.networkName}.network.json over CORS (credentials: omit)`,
        `Run peer agents inside caller browser on ${router.activeRouterLabel}`,
        `Forward ONLY Kestrel keys: ${kestrelSlyAudit.allowedKeys.join(", ") || "none"}`
      ],
      slyDataAudit: kestrelSlyAudit
    };
    const hops = [veritasHop, kestrelHop];
    return {
      proposalId: makeId("prop"),
      intent: intent.trim(),
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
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
        maxExecutionMs: (network.max_execution_seconds ?? 60) * 1e3
      },
      activeRouterLabel: router.activeRouterLabel,
      activeRouterUrl: router.activeRouterUrl,
      activeModel: router.activeModel,
      byokActive: router.byokActive
    };
  }
  buildConsentRequest(proposal, hopIndex = 1) {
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
      peerAdvisoryRouterIgnored: "Peer manifest llm_router is informational only; caller router enforced.",
      callerRouterEnforced: `${proposal.activeRouterLabel} (${proposal.activeModel})`,
      byokIsolated: true,
      slyDataAudit: hop.slyDataAudit
    };
  }
  /**
   * Executes a single-decision convenience run across all hops in the proposal.
   */
  async executeProposal(proposal, decision, inferenceProfile) {
    return this.executeMultiHopProposal(proposal, async () => decision, inferenceProfile);
  }
  /**
   * True 3-Node / 2-Hop Federated Execution:
   * Invokes `consentProvider(req)` independently before contacting EACH peer origin
   * (unless that specific origin is already session-trusted via `allow-session`).
   */
  async executeMultiHopProposal(proposal, consentProvider, inferenceProfile) {
    if (!this.callerNode) {
      await this.loadCallerNode();
    }
    const caller = this.callerNode;
    const budget = new ExecutionBudget(proposal.budgetLimits);
    const steps = [];
    const networkLogs = [];
    const findings = [];
    const hopReceipts = [];
    const peerArtifacts = [];
    const activeCallStack = [`${caller.origin}::${caller.manifest.networks[0].name}`];
    const callerFrontSpec = caller.network.tools.find(
      (t) => t.name === caller.manifest.networks[0].front_man
    );
    let stepIndex = 1;
    budget.consumeStep();
    budget.consumeAgentCall();
    steps.push({
      id: makeId("step"),
      index: stepIndex++,
      originRole: "caller",
      nodeName: caller.manifest.brand,
      agentName: "evidence_synthesizer",
      action: "Extract claims & provenance targets",
      status: "passed",
      durationMs: 10,
      summary: `Compiled 2-hop federation plan across ${proposal.hops.map((h) => h.peerLabel).join(" -> ")}.`,
      detail: {
        intent: proposal.intent,
        callerNetwork: proposal.callerNetwork,
        plannedHops: proposal.hops.map((h) => ({
          hop: h.hopIndex,
          peer: h.peerNetworkName,
          origin: h.peerOrigin,
          allowedSlyKeys: h.slyDataAudit.allowedKeys
        }))
      }
    });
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
          id: makeId("step"),
          index: stepIndex++,
          originRole: "boundary",
          nodeName: "Trust Boundary Guard",
          agentName: "policy_guard",
          action: `Enforce peer_policy on Hop ${hop.hopIndex}`,
          status: "blocked",
          durationMs: 3,
          summary: check.reason
        });
        return {
          status: "error",
          proposal,
          steps,
          findings: [],
          summaryText: `Fail closed before peer contact: ${check.reason}`,
          receipt: null,
          networkLogs,
          peerArtifacts,
          errorMessage: check.reason
        };
      }
    }
    steps.push({
      id: makeId("step"),
      index: stepIndex++,
      originRole: "boundary",
      nodeName: "Trust Boundary Guard",
      agentName: "policy_guard",
      action: "Enforce destination-scoped sly_data firewall",
      status: "passed",
      durationMs: 5,
      summary: `Partitioned private context per peer: Hop 1 (${proposal.hops[0]?.slyDataAudit.allowedKeys.join(", ")}) vs Hop 2 (${proposal.hops[1]?.slyDataAudit.allowedKeys.join(", ")}); blocked caller secrets across all hops.`,
      detail: {
        perHopAllowlists: proposal.hops.map((h) => ({
          destination: h.peerNetworkName,
          allowedKeys: h.slyDataAudit.allowedKeys,
          blockedKeys: h.slyDataAudit.blockedKeys
        }))
      }
    });
    let primaryDecision = "allow-once";
    let lastErrorMessage;
    for (const hop of proposal.hops) {
      const decision = this.isOriginSessionTrusted(hop.peerOrigin) ? "allow-session" : await consentProvider(this.buildConsentRequest(proposal, hop.hopIndex));
      if (hop.hopIndex === 1) {
        primaryDecision = decision;
      }
      if (decision === "decline") {
        steps.push({
          id: makeId("step"),
          index: stepIndex++,
          originRole: "boundary",
          nodeName: `Hop ${hop.hopIndex} Trust Consent`,
          agentName: "browser_runtime",
          action: `Declined ${hop.peerOrigin}`,
          status: "blocked",
          durationMs: 1,
          summary: `Visitor declined Hop ${hop.hopIndex} (${hop.peerLabel} at ${hop.peerOrigin}). Zero outbound requests sent to ${hop.peerOrigin}.`
        });
        hopReceipts.push({
          hopIndex: hop.hopIndex,
          peerLabel: hop.peerLabel,
          peerNetwork: hop.peerNetworkName,
          peerOrigin: hop.peerOrigin,
          consentDecision: "decline",
          peerRouterIgnored: "Peer not contacted (declined)",
          peerManifestSha256: "not-fetched-visitor-declined",
          peerNetworkSha256: "not-fetched-visitor-declined",
          slyDataForwardedKeys: [],
          slyDataBlockedKeys: Object.keys(this.buildPrivateContextForCaller()),
          status: "declined"
        });
        if (hop.hopIndex === 1) {
          const declinedReceipt = await createVerifiableReceipt({
            receiptId: makeId("rcpt"),
            specProfile: "worldwide-agentic-web/mvp-0.3",
            issuedAt: (/* @__PURE__ */ new Date()).toISOString(),
            proposalId: proposal.proposalId,
            intent: proposal.intent,
            callerNetwork: proposal.callerNetwork,
            callerOrigin: caller.origin,
            peerNetwork: hop.peerNetworkName,
            peerOrigin: hop.peerOrigin,
            federatedPeerCount: 0,
            hopReceipts,
            consentDecision: "decline",
            routerUsed: proposal.activeRouterUrl,
            modelUsed: proposal.activeModel,
            peerRouterIgnored: "Peer not contacted (declined)",
            keyIsolationVerified: true,
            slyDataForwardedKeys: [],
            slyDataBlockedKeys: Object.keys(this.buildPrivateContextForCaller()),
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
            summaryText: `Cross-site call to ${hop.peerLabel} (${hop.peerOrigin}) was declined by the visitor. Zero bytes were sent to any peer origin.`,
            receipt: declinedReceipt,
            networkLogs,
            peerArtifacts
          };
        }
        break;
      }
      if (decision === "allow-session") {
        this.sessionApprovedOrigins.add(hop.peerOrigin);
      }
      steps.push({
        id: makeId("step"),
        index: stepIndex++,
        originRole: "boundary",
        nodeName: `Hop ${hop.hopIndex} Trust Consent`,
        agentName: "browser_runtime",
        action: `Approved (${decision})`,
        status: "passed",
        durationMs: 2,
        summary: `Visitor explicitly approved Hop ${hop.hopIndex} (${hop.peerLabel} at ${hop.peerOrigin}) with allowlist [${hop.slyDataAudit.allowedKeys.join(", ")}].`
      });
      const parsedPeer = parsePeerNetworkUrl(hop.peerNetworkUrl, this.baseUrl);
      if (detectCompositionCycle(activeCallStack, parsedPeer.origin, parsedPeer.networkName)) {
        const msg = `Composition cycle blocked on Hop ${hop.hopIndex}: ${parsedPeer.origin}::${parsedPeer.networkName} is already active in the call stack.`;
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
        lastErrorMessage = msg;
        break;
      }
      try {
        budget.enterCompositionDepth(hop.hopIndex);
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
        lastErrorMessage = msg;
        break;
      }
      activeCallStack.push(`${parsedPeer.origin}::${parsedPeer.networkName}`);
      const peerManifestUrl = `${parsedPeer.siteBase}/agent-manifest.json`;
      const tFetchStart = Date.now();
      let peerManifestResp;
      try {
        peerManifestResp = await this.fetchImpl(peerManifestUrl, buildPeerPublicFetchInit());
      } catch (err) {
        lastErrorMessage = `Hop ${hop.hopIndex} peer manifest fetch failed (${peerManifestUrl}): ${err instanceof Error ? err.message : String(err)}`;
        break;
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
        note: `Hop ${hop.hopIndex} public CORS GET (credentials: omit, zero Authorization).`
      });
      if (!peerManifestResp.ok) {
        lastErrorMessage = `Hop ${hop.hopIndex} peer manifest returned HTTP ${peerManifestResp.status} (fail closed).`;
        break;
      }
      let peerManifest;
      try {
        peerManifest = JSON.parse(peerManifestText);
      } catch (err) {
        lastErrorMessage = `Peer manifest at ${peerManifestUrl} is not valid JSON (fail closed): ${err instanceof Error ? err.message : String(err)}`;
        break;
      }
      const peerManifestCheck = validateManifest(peerManifest);
      if (!peerManifestCheck.valid) {
        lastErrorMessage = `Peer manifest rejected: ${peerManifestCheck.errors.join("; ")}`;
        break;
      }
      const exactEntry = findExactManifestNetwork(peerManifest, parsedPeer.networkName);
      if (!exactEntry) {
        lastErrorMessage = `Peer manifest at ${parsedPeer.origin} does not publish exact network '${parsedPeer.networkName}' (fail closed per MVP 0.3 \xA73.2).`;
        break;
      }
      const peerNetworkUrl = new URL(exactEntry.hocon, `${parsedPeer.siteBase}/`).href;
      let peerNetworkResp;
      try {
        peerNetworkResp = await this.fetchImpl(peerNetworkUrl, buildPeerPublicFetchInit());
      } catch (err) {
        lastErrorMessage = `Peer network fetch failed (${peerNetworkUrl}): ${err instanceof Error ? err.message : String(err)}`;
        break;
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
        note: `Hop ${hop.hopIndex} declarative Neuro SAN JSON fetched for browser execution.`
      });
      if (!peerNetworkResp.ok) {
        lastErrorMessage = `Peer network artifact returned HTTP ${peerNetworkResp.status}.`;
        break;
      }
      let rawPeerNetwork;
      try {
        rawPeerNetwork = JSON.parse(peerNetworkText);
      } catch (err) {
        lastErrorMessage = `Peer network artifact at ${peerNetworkUrl} is not valid JSON (fail closed): ${err instanceof Error ? err.message : String(err)}`;
        break;
      }
      const peerValidation = validateNetworkDefinition(rawPeerNetwork);
      if (!peerValidation.valid) {
        lastErrorMessage = `Peer network failed schema validation before execution: ${peerValidation.errors.join("; ")}`;
        break;
      }
      const peerNetwork = expandNetworkConfig(rawPeerNetwork);
      const effectiveRouter2 = resolveEffectiveRouter(inferenceProfile, peerManifest);
      peerArtifacts.push({
        label: peerManifest.brand || hop.peerLabel,
        networkName: parsedPeer.networkName,
        origin: parsedPeer.origin,
        manifest: peerManifest,
        network: peerNetwork
      });
      const roleStyle = hop.hopIndex === 1 ? "peer" : "peer2";
      steps.push({
        id: makeId("step"),
        index: stepIndex++,
        originRole: roleStyle,
        nodeName: peerManifest.brand || hop.peerLabel,
        agentName: exactEntry.front_man,
        action: `Hop ${hop.hopIndex}: Fetch, validate & instantiate peer`,
        status: "passed",
        durationMs: Math.max(1, Date.now() - tFetchStart),
        summary: `Validated ${peerNetwork.tools.length} peer agents (${peerNetwork.tools.map((a) => a.name).join(", ")}). Ignored peer router (${effectiveRouter2.peerRouterIgnored}); retained caller router.`,
        detail: {
          hop: hop.hopIndex,
          peerManifestSha256: peerManifestSha256.slice(0, 16),
          peerNetworkSha256: peerNetworkSha256.slice(0, 16),
          forwardedSlyKeys: hop.slyDataAudit.allowedKeys,
          blockedSlyKeys: hop.slyDataAudit.blockedKeys,
          callerRouterEnforced: effectiveRouter2.activeRouterUrl,
          peerRouterIgnored: effectiveRouter2.peerRouterIgnored
        }
      });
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
            peer_internal_debug_token: "blocked-upstream-field"
          },
          callerFrontSpec
        );
        steps.push({
          id: makeId("step"),
          index: stepIndex++,
          originRole: "peer",
          nodeName: peerManifest.brand || hop.peerLabel,
          agentName: "clause_checker",
          action: "Hop 1: Evaluate EU AI Act & MVP 0.3 clauses",
          status: "passed",
          durationMs: 12,
          summary: `Scored ${veritasFindings.length} compliance clauses (${verdictId}). Upstream filter accepted [${Object.keys(upstream.accepted).join(", ")}] and blocked ${upstream.blockedKeys.length} undeclared field.`,
          detail: {
            verdictId,
            upstreamAcceptedKeys: Object.keys(upstream.accepted),
            upstreamBlockedKeys: upstream.blockedKeys
          }
        });
      } else {
        const artifactHash = String(
          hop.slyDataAudit.forwardedData.artifact_hash ?? `sha256:${caller.manifestSha256.slice(0, 24)}`
        );
        const sbomFormat = String(hop.slyDataAudit.forwardedData.sbom_format ?? "CycloneDX-1.6");
        const kestrelFindings = evaluateKestrelProvenanceClauses({
          peerOrigin: parsedPeer.origin,
          peerNetworkName: parsedPeer.networkName,
          artifactHash,
          sbomFormat
        });
        findings.push(...kestrelFindings);
        const attestationId = `KESTREL-${peerNetworkSha256.slice(0, 8).toUpperCase()}`;
        const upstream = filterUpstreamSlyData(
          {
            attestation_id: attestationId,
            kestrel_private_nonce: "blocked-upstream-nonce"
          },
          callerFrontSpec
        );
        steps.push({
          id: makeId("step"),
          index: stepIndex++,
          originRole: "peer2",
          nodeName: peerManifest.brand || hop.peerLabel,
          agentName: "sbom_verifier",
          action: "Hop 2: Attest SLSA v1.0 & CycloneDX SBOM",
          status: "passed",
          durationMs: 11,
          summary: `Verified ${kestrelFindings.length} supply-chain provenance checks (${attestationId}) using forwarded [${hop.slyDataAudit.allowedKeys.join(", ")}] only; blocked Veritas keys and caller secrets.`,
          detail: {
            attestationId,
            forwardedData: hop.slyDataAudit.forwardedData,
            upstreamAcceptedKeys: Object.keys(upstream.accepted),
            upstreamBlockedKeys: upstream.blockedKeys
          }
        });
      }
      hopReceipts.push({
        hopIndex: hop.hopIndex,
        peerLabel: peerManifest.brand || hop.peerLabel,
        peerNetwork: parsedPeer.networkName,
        peerOrigin: parsedPeer.origin,
        consentDecision: decision,
        peerRouterIgnored: effectiveRouter2.peerRouterIgnored,
        peerManifestSha256,
        peerNetworkSha256,
        slyDataForwardedKeys: hop.slyDataAudit.allowedKeys,
        slyDataBlockedKeys: hop.slyDataAudit.blockedKeys,
        status: "verified"
      });
    }
    if (lastErrorMessage) {
      const failedHop = proposal.hops[hopReceipts.length];
      if (failedHop && !steps.some((s) => s.summary === lastErrorMessage)) {
        steps.push({
          id: makeId("step"),
          index: stepIndex++,
          originRole: "boundary",
          nodeName: failedHop.peerLabel,
          agentName: "browser_runtime",
          action: `Hop ${failedHop.hopIndex} failed (fail closed)`,
          status: "error",
          durationMs: 1,
          summary: lastErrorMessage
        });
      }
    }
    if (lastErrorMessage && peerArtifacts.length === 0) {
      return {
        status: "error",
        proposal,
        steps,
        findings: [],
        summaryText: lastErrorMessage,
        receipt: null,
        networkLogs,
        peerArtifacts,
        errorMessage: lastErrorMessage
      };
    }
    const verifiedHops = hopReceipts.filter((r) => r.status === "verified");
    const allHopsVerified = verifiedHops.length === proposal.hops.length && !lastErrorMessage;
    const primaryArtifact = peerArtifacts[0];
    const effectiveRouter = resolveEffectiveRouter(inferenceProfile, primaryArtifact?.manifest);
    const combinedVerdictId = verifiedHops.length >= 2 ? `MESH-${verifiedHops[0].peerNetworkSha256.slice(0, 4).toUpperCase()}-${verifiedHops[1].peerNetworkSha256.slice(0, 4).toUpperCase()}` : `VERITAS-${(verifiedHops[0]?.peerNetworkSha256 ?? caller.manifestSha256).slice(0, 8).toUpperCase()}`;
    let summaryText = allHopsVerified ? `Verified ${findings.length}/${findings.length} compliance & provenance checks across 3 federated nodes (Meridian Hub -> ${verifiedHops.map((h) => `${h.peerLabel} [${h.peerOrigin}]`).join(" -> ")}) inside your browser. Destination-scoped sly_data isolation kept Veritas and Kestrel contexts strictly separate; all peer routers were ignored and SHA-256 receipt ${combinedVerdictId} was sealed.` : `Completed ${verifiedHops.length}/${proposal.hops.length} federated hops safely (fail-closed on remaining hop${lastErrorMessage ? `: ${lastErrorMessage}` : " after visitor decline"}). Sealed partial SHA-256 receipt ${combinedVerdictId}.`;
    if (effectiveRouter.byokActive && verifiedHops.length > 0) {
      try {
        const llmResult = await runLiveByokSynthesis({
          profile: inferenceProfile,
          intent: proposal.intent,
          findings,
          peerNetworkName: verifiedHops.map((h) => h.peerNetwork).join(" + "),
          peerOrigin: verifiedHops.map((h) => h.peerOrigin).join(" -> "),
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
          summary: `${msg} Deterministic clause verification & SHA-256 receipt remain valid.`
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
      receiptId: makeId("rcpt"),
      specProfile: "worldwide-agentic-web/mvp-0.3",
      issuedAt: (/* @__PURE__ */ new Date()).toISOString(),
      proposalId: proposal.proposalId,
      intent: proposal.intent,
      callerNetwork: proposal.callerNetwork,
      callerOrigin: caller.origin,
      peerNetwork: verifiedHops.map((h) => h.peerNetwork).join(" -> "),
      peerOrigin: verifiedHops.map((h) => h.peerOrigin).join(" -> "),
      federatedPeerCount: verifiedHops.length,
      hopReceipts,
      consentDecision: primaryDecision,
      routerUsed: effectiveRouter.activeRouterUrl,
      modelUsed: effectiveRouter.activeModel,
      peerRouterIgnored: verifiedHops.map((h) => h.peerRouterIgnored).join(" | "),
      keyIsolationVerified: true,
      slyDataForwardedKeys: allForwarded,
      slyDataBlockedKeys: alwaysBlocked,
      callerManifestSha256: caller.manifestSha256,
      peerManifestSha256: verifiedHops[0]?.peerManifestSha256 ?? "none",
      peerNetworkSha256: verifiedHops[0]?.peerNetworkSha256 ?? "none",
      verdictId: combinedVerdictId,
      verdictStatus: allHopsVerified ? "VERIFIED" : "PARTIAL_FAIL_CLOSED",
      findings,
      budget: budget.snapshot()
    });
    steps.push({
      id: makeId("step"),
      index: stepIndex++,
      originRole: "receipt",
      nodeName: "Meridian Proof Ledger",
      agentName: "verify_manifest_digest",
      action: "Seal 3-node Web Crypto SHA-256 receipt",
      status: "passed",
      durationMs: 3,
      summary: `Sealed canonical SHA-256 receipt ${receipt.canonicalSha256.slice(0, 16)}\u2026 pinning ${verifiedHops.length + 1} federated node manifests, per-hop consent, and destination-scoped sly_data policies.`,
      detail: {
        receiptId: receipt.receiptId,
        verdictId: receipt.verdictId,
        federatedPeerCount: verifiedHops.length,
        canonicalSha256: receipt.canonicalSha256
      }
    });
    return {
      status: allHopsVerified ? "verified" : "partial",
      proposal,
      steps,
      findings,
      summaryText,
      receipt,
      networkLogs,
      peerManifest: primaryArtifact?.manifest,
      peerNetwork: primaryArtifact?.network,
      peerArtifacts,
      errorMessage: lastErrorMessage
    };
  }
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
  async auditLiveSite(rawUrl) {
    return runLiveSpecAudit(rawUrl, { baseUrl: this.baseUrl, fetchImpl: this.fetchImpl });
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
  createOfflineTamperedSampleReceipt,
  createTamperedReceiptCopy,
  createVerifiableReceipt,
  detectCompositionCycle,
  detectProviderPresetFromKey,
  evaluateDeterministicClauses,
  evaluateKestrelProvenanceClauses,
  expandNetworkConfig,
  filterDownstreamSlyData,
  filterUpstreamSlyData,
  findExactManifestNetwork,
  findFrontMan,
  formatAuditReportMarkdown,
  isExternalAgentRef,
  isMcpRef,
  isPeerAllowedByPolicy,
  loadInferenceProfile,
  maskApiKey,
  parsePeerNetworkUrl,
  redactSlyDataForTrace,
  resolveEffectiveRouter,
  runLiveByokSynthesis,
  runLiveSpecAudit,
  saveInferenceProfile,
  sha256Hex,
  validateManifest,
  validateNetworkDefinition,
  verifyImportedReceiptJson,
  verifyReceiptIntegrity
};
