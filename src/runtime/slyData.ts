import type { AgentSpec, SlyDataBoundaryAudit } from './types';

/**
 * MVP Profile 0.3 §1.2, §2.1 & §5:
 * Private context (`sly_data`) is strictly deny-by-default across agent-site boundaries.
 * Only keys explicitly listed in `allow.to_downstream.sly_data` (or `to_upstream`) may cross.
 */
export function filterDownstreamSlyData(
  slyData: Record<string, unknown> | null | undefined,
  agentSpec: AgentSpec | null | undefined
): { forwarded: Record<string, unknown>; blockedKeys: string[]; allowedKeys: string[] } {
  if (!slyData || typeof slyData !== 'object') {
    return { forwarded: {}, blockedKeys: [], allowedKeys: [] };
  }
  const allowedKeys = Array.isArray(agentSpec?.allow?.to_downstream?.sly_data)
    ? [...agentSpec.allow.to_downstream.sly_data]
    : [];
  const allowSet = new Set(allowedKeys);
  const forwarded: Record<string, unknown> = {};
  const blockedKeys: string[] = [];

  for (const [key, value] of Object.entries(slyData)) {
    if (allowSet.has(key)) {
      forwarded[key] = value;
    } else {
      blockedKeys.push(key);
    }
  }
  return { forwarded, blockedKeys, allowedKeys };
}

export function filterUpstreamSlyData(
  returnedSlyData: Record<string, unknown> | null | undefined,
  callerAgentSpec: AgentSpec | null | undefined
): { accepted: Record<string, unknown>; blockedKeys: string[] } {
  if (!returnedSlyData || typeof returnedSlyData !== 'object') {
    return { accepted: {}, blockedKeys: [] };
  }
  const allowed = new Set(callerAgentSpec?.allow?.to_upstream?.sly_data ?? []);
  const accepted: Record<string, unknown> = {};
  const blockedKeys: string[] = [];
  for (const [key, value] of Object.entries(returnedSlyData)) {
    if (allowed.has(key)) {
      accepted[key] = value;
    } else {
      blockedKeys.push(key);
    }
  }
  return { accepted, blockedKeys };
}

/**
 * Redacts all sly_data values for observability traces so sensitive secrets never appear in logs.
 */
export function redactSlyDataForTrace(
  slyData: Record<string, unknown> | null | undefined
): Record<string, string> {
  if (!slyData || typeof slyData !== 'object') return {};
  const out: Record<string, string> = {};
  for (const key of Object.keys(slyData)) {
    out[key] = '<redacted>';
  }
  return out;
}

export function auditSlyDataBoundary(params: {
  sourceSlyData: Record<string, unknown>;
  callerAgentSpec: AgentSpec | null | undefined;
  destinationNetwork: string;
  destinationOrigin: string;
}): SlyDataBoundaryAudit {
  const { forwarded, blockedKeys, allowedKeys } = filterDownstreamSlyData(
    params.sourceSlyData,
    params.callerAgentSpec
  );
  return {
    destinationNetwork: params.destinationNetwork,
    destinationOrigin: params.destinationOrigin,
    defaultPolicy: 'deny',
    allowedKeys,
    forwardedData: forwarded,
    blockedKeys,
    redactedTracePreview: redactSlyDataForTrace(params.sourceSlyData),
  };
}

/**
 * Ensures peer artifact requests NEVER carry caller Authorization headers or credentials (§3.4, §4).
 */
export function buildPeerPublicFetchInit(): RequestInit {
  return {
    method: 'GET',
    mode: 'cors',
    credentials: 'omit',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
    },
  };
}
