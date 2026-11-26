import type {
  AgentManifest,
  AgentNetworkDefinition,
  AgentSpec,
  ManifestNetworkEntry,
  ToolReference,
} from './types';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const DEFAULT_PUSH_KEYS: Array<keyof AgentSpec> = [
  'llm_config',
  'max_steps',
  'max_execution_seconds',
];

export interface ValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  frontMan: string | null;
  externals: string[];
  mcps: string[];
  linkSlots: string[];
}

export interface ParsedPeerUrl {
  url: string;
  origin: string;
  siteBase: string;
  networkName: string;
  isHttpsOrLoopback: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function walkReplace(value: unknown, replaceFn: (v: unknown) => unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => walkReplace(item, replaceFn));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = walkReplace(v, replaceFn);
    }
    return out;
  }
  return replaceFn(value);
}

/**
 * Expands Neuro SAN `commondefs.replacement_strings` & `replacement_values`,
 * and pushes top-level defaults down onto agent specs (MVP Profile 0.3 §2).
 */
export function expandNetworkConfig(raw: AgentNetworkDefinition): AgentNetworkDefinition {
  const clone = JSON.parse(JSON.stringify(raw)) as AgentNetworkDefinition;
  const strs = clone.commondefs?.replacement_strings ?? {};
  const vals = clone.commondefs?.replacement_values ?? {};

  const replaced = walkReplace(clone, (v) => {
    if (typeof v !== 'string') return v;
    if (Object.prototype.hasOwnProperty.call(vals, v)) return vals[v];
    return v.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key: string) =>
      Object.prototype.hasOwnProperty.call(strs, key) ? strs[key] : match
    );
  }) as AgentNetworkDefinition;

  if (Array.isArray(replaced.tools)) {
    for (const agent of replaced.tools) {
      if (!isPlainObject(agent)) continue;
      if (typeof agent.name === 'string') agent.name = agent.name.trim();
      for (const key of DEFAULT_PUSH_KEYS) {
        const topVal = replaced[key as keyof AgentNetworkDefinition];
        if (topVal !== undefined && agent[key] === undefined) {
          (agent as unknown as Record<string, unknown>)[key] = JSON.parse(JSON.stringify(topVal));
        }
      }
    }
  }
  return replaced;
}

export function isMcpRef(ref: ToolReference): boolean {
  if (isPlainObject(ref)) return typeof ref.url === 'string';
  if (typeof ref !== 'string' || !/^https?:\/\//i.test(ref)) return false;
  try {
    const u = new URL(ref);
    const hostLabels = u.hostname.toLowerCase().split('.');
    const segs = u.pathname.split('/').filter(Boolean).map((s) => s.toLowerCase());
    return hostLabels.includes('mcp') || segs.includes('mcp');
  } catch {
    return false;
  }
}

export function isExternalAgentRef(ref: ToolReference): boolean {
  if (typeof ref !== 'string') return false;
  return /^https?:\/\//i.test(ref) || ref.startsWith('/');
}

export function findFrontMan(config: AgentNetworkDefinition): string | null {
  if (!Array.isArray(config.tools) || config.tools.length === 0) return null;
  for (const agent of config.tools) {
    if (agent && typeof agent.name === 'string' && agent.instructions && !agent.class && !agent.toolbox) {
      return agent.name;
    }
  }
  return typeof config.tools[0]?.name === 'string' ? config.tools[0].name : null;
}

export function classifyToolRef(
  config: AgentNetworkDefinition,
  ref: ToolReference
): 'mcp' | 'remote' | 'link' | 'coded' | 'toolbox' | 'agent' | 'missing' {
  if (isMcpRef(ref)) return 'mcp';
  if (typeof ref !== 'string') return 'missing';
  const names = new Set((config.tools ?? []).map((t) => t?.name).filter(Boolean));
  if (isExternalAgentRef(ref) && !names.has(ref)) return 'remote';
  const spec = (config.tools ?? []).find((t) => t?.name === ref);
  if (!spec) {
    if (config.link_slots && Object.prototype.hasOwnProperty.call(config.link_slots, ref)) {
      return 'link';
    }
    return 'missing';
  }
  if (spec.class) return 'coded';
  if (spec.toolbox) return 'toolbox';
  return 'agent';
}

export function validateNetworkDefinition(raw: unknown): ValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const externals: string[] = [];
  const mcps: string[] = [];

  if (!isPlainObject(raw)) {
    return {
      valid: false,
      errors: ['Network definition must be a JSON object.'],
      warnings,
      frontMan: null,
      externals,
      mcps,
      linkSlots: [],
    };
  }

  const config = expandNetworkConfig(raw as unknown as AgentNetworkDefinition);
  const linkSlots = Object.keys(config.link_slots ?? {});

  if (!Array.isArray(config.tools) || config.tools.length === 0) {
    errors.push("Network must define a non-empty 'tools' array.");
    return { valid: false, errors, warnings, frontMan: null, externals, mcps, linkSlots };
  }

  const seenNames = new Set<string>();
  for (const agent of config.tools) {
    if (!isPlainObject(agent) || typeof agent.name !== 'string' || !agent.name.trim()) {
      errors.push("Every agent entry in 'tools' must have a non-empty 'name'.");
      continue;
    }
    if (seenNames.has(agent.name)) {
      errors.push(`Duplicate agent name '${agent.name}' within network.`);
    }
    seenNames.add(agent.name);
    if (!agent.class && !agent.toolbox && typeof agent.instructions !== 'string') {
      errors.push(`LLM agent '${agent.name}' is missing required 'instructions'.`);
    }
  }

  const frontMan = findFrontMan(config);
  if (!frontMan) {
    errors.push('No valid front-man agent found.');
  }

  for (const agent of config.tools) {
    if (!Array.isArray(agent.tools)) continue;
    for (const ref of agent.tools) {
      const kind = classifyToolRef(config, ref);
      if (kind === 'missing') {
        errors.push(`Agent '${agent.name}' references missing tool '${String(ref)}'.`);
      } else if (kind === 'remote' && typeof ref === 'string') {
        externals.push(ref);
      } else if (kind === 'mcp') {
        mcps.push(typeof ref === 'string' ? ref : ref.url);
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
    linkSlots,
  };
}

export function validateManifest(raw: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!isPlainObject(raw)) {
    return { valid: false, errors: ['agent-manifest.json must be a JSON object.'] };
  }
  const manifest = raw as unknown as AgentManifest;
  if (!Array.isArray(manifest.networks) || manifest.networks.length === 0) {
    errors.push('Manifest must declare at least one entry in networks[].');
  } else {
    for (const net of manifest.networks) {
      if (!net || typeof net.name !== 'string' || !net.name.trim()) {
        errors.push('Manifest network entry is missing name.');
      }
      if (!net || typeof net.front_man !== 'string' || !net.front_man.trim()) {
        errors.push(`Manifest network '${net?.name ?? '?'}' is missing front_man.`);
      }
      if (!net || typeof net.hocon !== 'string' || !net.hocon.trim()) {
        errors.push(`Manifest network '${net?.name ?? '?'}' is missing hocon path.`);
      }
    }
  }
  if (manifest.actions && manifest.actions.version !== 1) {
    errors.push(`Manifest actions.version must be 1, received ${String(manifest.actions.version)}.`);
  }
  return { valid: errors.length === 0, errors };
}

export function findExactManifestNetwork(
  manifest: AgentManifest,
  requestedName: string
): ManifestNetworkEntry | null {
  for (const entry of manifest.networks ?? []) {
    if (entry.name === requestedName) return entry;
  }
  return null;
}

export function parsePeerNetworkUrl(rawRef: string, baseUrl: string): ParsedPeerUrl {
  const resolved = new URL(rawRef, baseUrl);
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    throw new Error(`Unsupported peer URL protocol '${resolved.protocol}'. Only HTTP(S) is allowed.`);
  }
  if (resolved.pathname.endsWith('/') || resolved.search || resolved.hash) {
    throw new Error(`Peer URL '${rawRef}' must end in an exact network name without trailing '/', query, or hash.`);
  }
  const segments = resolved.pathname.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new Error(`Peer URL '${rawRef}' does not contain a network name path segment.`);
  }
  const networkName = segments[segments.length - 1];
  const siteBase = new URL('./', resolved).href.replace(/\/$/, '');
  const isHttpsOrLoopback =
    resolved.protocol === 'https:' || LOOPBACK_HOSTS.has(resolved.hostname.toLowerCase());

  return {
    url: resolved.href,
    origin: resolved.origin,
    siteBase,
    networkName,
    isHttpsOrLoopback,
  };
}

function safeOriginList(entries?: string[]): Set<string> {
  const out = new Set<string>();
  for (const item of entries ?? []) {
    try {
      out.add(new URL(item).origin);
    } catch {
      // Ignore malformed origin entries cleanly rather than crashing policy checks.
    }
  }
  return out;
}

export function isPeerAllowedByPolicy(
  peerUrl: string,
  callerOrigin: string,
  manifest: AgentManifest,
  runtimeAllowedOrigins: Set<string> = new Set()
): { allowed: boolean; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(peerUrl, callerOrigin);
  } catch {
    return { allowed: false, reason: `Malformed peer URL '${peerUrl}'.` };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { allowed: false, reason: `Protocol '${parsed.protocol}' is prohibited by MVP Profile 0.3.` };
  }

  const isLoopback = LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (parsed.protocol === 'http:' && !isLoopback) {
    return {
      allowed: false,
      reason: `Plain HTTP peer '${parsed.origin}' is blocked outside loopback hosts (MVP Profile 0.3 §3.2).`,
    };
  }

  const denied = safeOriginList(manifest.peer_policy?.deny_origins);
  if (denied.has(parsed.origin)) {
    return {
      allowed: false,
      reason: `Origin '${parsed.origin}' is explicitly listed in peer_policy.deny_origins.`,
    };
  }

  if (parsed.origin === callerOrigin) {
    return { allowed: true, reason: 'Same-origin peer deployment permitted.' };
  }

  if (manifest.peer_policy?.mode === 'open') {
    return { allowed: true, reason: 'Allowed under open peer_policy (subject to visitor consent).' };
  }

  const allowlist = safeOriginList(manifest.allowed_peers);
  if (allowlist.has(parsed.origin) || runtimeAllowedOrigins.has(parsed.origin)) {
    return { allowed: true, reason: 'Origin matched allowed_peers policy.' };
  }

  return {
    allowed: false,
    reason: `Origin '${parsed.origin}' is not in allowed_peers under closed peer_policy (fail closed).`,
  };
}

/**
 * Detects a true composition cycle (re-entering an active origin::network in the current call chain)
 * without prohibiting legitimate sequential repeated calls to an already-finished agent (§3.1).
 */
export function detectCompositionCycle(
  activeCallStack: string[],
  targetOrigin: string,
  targetNetworkName: string
): boolean {
  const key = `${targetOrigin}::${targetNetworkName}`;
  return activeCallStack.includes(key);
}
