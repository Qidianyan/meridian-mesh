import type { AgentSpec, SlyDataBoundaryAudit } from './types';

/**
 * MVP Profile 0.3 §1.2, §2.1 & §5 (Destination-scoped private-context policies):
 * Private context (`sly_data`) is strictly deny-by-default across agent-site boundaries.
 * When `allow.to_downstream.by_destination[destinationNetwork]` is declared, only the
 * keys explicitly allowlisted for THAT specific destination network may cross.
 */
export function filterDownstreamSlyData(
  slyData: Record<string, unknown> | null | undefined,
  agentSpec: AgentSpec | null | undefined,
  destinationNetwork?: string
): { forwarded: Record<string, unknown>; blockedKeys: string[]; allowedKeys: string[] } {
  if (!slyData || typeof slyData !== 'object') {
    return { forwarded: {}, blockedKeys: [], allowedKeys: [] };
  }
  const byDest = agentSpec?.allow?.to_downstream?.by_destination;
  let allowedKeys: string[] = [];
  if (
    destinationNetwork &&
    byDest &&
    Object.prototype.hasOwnProperty.call(byDest, destinationNetwork) &&
    Array.isArray(byDest[destinationNetwork])
  ) {
    allowedKeys = [...byDest[destinationNetwork]];
  } else if (Array.isArray(agentSpec?.allow?.to_downstream?.sly_data)) {
    allowedKeys = [...agentSpec.allow.to_downstream.sly_data];
  }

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
    params.callerAgentSpec,
    params.destinationNetwork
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
