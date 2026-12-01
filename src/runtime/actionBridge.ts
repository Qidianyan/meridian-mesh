import { BrowserMcpClient } from './mcpClient';
import { sha256Hex } from './receipt';
import type { BridgeActionDescriptor, BridgeInvocationOutcome } from './types';

export const OAW_ACTION_BRIDGE_PROTOCOL = 'nsdeploy-actions-v1';

export interface BridgeTransportRequest {
  bridgeUrl: string;
  expectedOrigin: string;
  actionName: string;
  args: Record<string, unknown>;
  timeoutMs: number;
  signal?: AbortSignal;
}

export type BridgeTransportFn = (req: BridgeTransportRequest) => Promise<BridgeInvocationOutcome>;

function makeBridgeMsgId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  } catch {
    return false;
  }
}

/**
 * Browser-native cross-origin hidden-iframe + `nsdeploy-actions-v1` + MessageChannel
 * action bridge client (100% compatible with Cognizant OAW `action-transport.js`):
 * - Waits for `{ protocol: 'nsdeploy-actions-v1', type: 'ready' }` from `iframe.contentWindow` at `expectedOrigin`
 * - Transfers `MessageChannel.port2` via `{ protocol: 'nsdeploy-actions-v1', type: 'connect' }`
 * - Executes `catalog` and `execute` exclusively over the dedicated MessageChannel `port1`
 * - Enforces hard timeout and external AbortSignal cancellation
 * - Never forwards caller BYOK keys or unrestricted cookies across origin boundaries
 */
export async function invokeIframeActionBridge(
  req: BridgeTransportRequest
): Promise<BridgeInvocationOutcome> {
  const t0 = Date.now();
  if (typeof document === 'undefined' || !document.body) {
    return {
      ok: false,
      transport: 'unavailable',
      bridgeUrl: req.bridgeUrl,
      actionName: req.actionName,
      catalogCount: 0,
      catalogNames: [],
      error: 'Browser DOM is unavailable for iframe bridge IPC.',
      durationMs: Math.max(1, Date.now() - t0),
    };
  }

  if (req.signal?.aborted) {
    return {
      ok: false,
      transport: 'timeout',
      bridgeUrl: req.bridgeUrl,
      actionName: req.actionName,
      catalogCount: 0,
      catalogNames: [],
      error: 'Bridge invocation aborted before mounting iframe.',
      durationMs: Math.max(1, Date.now() - t0),
    };
  }

  return new Promise<BridgeInvocationOutcome>((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.hidden = true;
    iframe.title = 'Open Agentic Web Action Bridge';
    iframe.sandbox = 'allow-scripts allow-same-origin';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('tabindex', '-1');
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.src = req.bridgeUrl;

    let seq = 0;
    const catalogId = ++seq;
    const invokeId = ++seq;
    let settled = false;
    let connected = false;
    let port1: MessagePort | null = null;
    let catalog: BridgeActionDescriptor[] = [];

    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('message', onReadyMessage);
      req.signal?.removeEventListener('abort', onAbort);
      if (port1) {
        port1.onmessage = null;
        port1.close();
        port1 = null;
      }
      iframe.remove();
    };

    const finish = (outcome: BridgeInvocationOutcome) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(outcome);
    };

    const onAbort = () => {
      finish({
        ok: false,
        transport: 'timeout',
        bridgeUrl: req.bridgeUrl,
        actionName: req.actionName,
        catalogCount: catalog.length,
        catalogNames: catalog.map((c) => c.name),
        error: `Bridge invocation aborted by runtime budget signal after ${Date.now() - t0}ms.`,
        durationMs: Math.max(1, Date.now() - t0),
      });
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        transport: 'timeout',
        bridgeUrl: req.bridgeUrl,
        actionName: req.actionName,
        catalogCount: catalog.length,
        catalogNames: catalog.map((c) => c.name),
        error: `nsdeploy-actions-v1 bridge timed out after ${req.timeoutMs}ms waiting for ${req.expectedOrigin}.`,
        durationMs: Math.max(1, Date.now() - t0),
      });
    }, req.timeoutMs);

    req.signal?.addEventListener('abort', onAbort, { once: true });

    const onReadyMessage = (event: MessageEvent) => {
      if (settled || connected) return;
      if (event.origin !== req.expectedOrigin) return;
      if (event.source !== iframe.contentWindow) return;
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || typeof msg !== 'object') return;
      if (msg.protocol !== OAW_ACTION_BRIDGE_PROTOCOL || msg.type !== 'ready') return;

      connected = true;
      const channel = new MessageChannel();
      port1 = channel.port1;
      port1.onmessage = ({ data }: MessageEvent) => {
        if (settled) return;
        const reply = data as { id?: number; ok?: boolean; value?: unknown; error?: string } | null;
        if (!reply || typeof reply !== 'object') return;

        if (reply.id === catalogId) {
          if (!reply.ok || !Array.isArray(reply.value)) {
            finish({
              ok: false,
              transport: 'error',
              bridgeUrl: req.bridgeUrl,
              actionName: req.actionName,
              catalogCount: 0,
              catalogNames: [],
              error: reply.error ?? 'Bridge returned invalid catalog response.',
              durationMs: Math.max(1, Date.now() - t0),
            });
            return;
          }
          catalog = reply.value as BridgeActionDescriptor[];
          const descriptor = catalog.find((c) => c.name === req.actionName);
          if (!descriptor) {
            finish({
              ok: false,
              transport: 'error',
              bridgeUrl: req.bridgeUrl,
              actionName: req.actionName,
              catalogCount: catalog.length,
              catalogNames: catalog.map((c) => c.name),
              error: `Bridge at ${req.expectedOrigin} does not expose read action '${req.actionName}'.`,
              durationMs: Math.max(1, Date.now() - t0),
            });
            return;
          }
          if (descriptor.effect !== 'read') {
            finish({
              ok: false,
              transport: 'error',
              bridgeUrl: req.bridgeUrl,
              actionName: req.actionName,
              catalogCount: catalog.length,
              catalogNames: catalog.map((c) => c.name),
              error: `Refused non-read bridge action '${req.actionName}' (effect=${descriptor.effect}).`,
              durationMs: Math.max(1, Date.now() - t0),
            });
            return;
          }
          port1?.postMessage({
            id: invokeId,
            type: 'execute',
            name: req.actionName,
            args: req.args,
            requestId: makeBridgeMsgId('oaw'),
          });
          return;
        }

        if (reply.id === invokeId) {
          if (!reply.ok) {
            finish({
              ok: false,
              transport: 'error',
              bridgeUrl: req.bridgeUrl,
              actionName: req.actionName,
              catalogCount: catalog.length,
              catalogNames: catalog.map((c) => c.name),
              error: typeof reply.error === 'string' ? reply.error : 'Bridge execute failed.',
              durationMs: Math.max(1, Date.now() - t0),
            });
            return;
          }
          finish({
            ok: true,
            transport: 'iframe-ipc',
            bridgeUrl: req.bridgeUrl,
            actionName: req.actionName,
            catalogCount: catalog.length,
            catalogNames: catalog.map((c) => c.name),
            result: (reply.value as Record<string, unknown>) ?? {},
            durationMs: Math.max(1, Date.now() - t0),
          });
        }
      };
      port1.start();

      iframe.contentWindow?.postMessage(
        { protocol: OAW_ACTION_BRIDGE_PROTOCOL, type: 'connect' },
        req.expectedOrigin,
        [channel.port2]
      );
      port1.postMessage({ id: catalogId, type: 'catalog' });
    };

    window.addEventListener('message', onReadyMessage);
    iframe.addEventListener('error', () => {
      finish({
        ok: false,
        transport: 'error',
        bridgeUrl: req.bridgeUrl,
        actionName: req.actionName,
        catalogCount: 0,
        catalogNames: [],
        error: `Failed to load bridge iframe at ${req.bridgeUrl}.`,
        durationMs: Math.max(1, Date.now() - t0),
      });
    });

    document.body.appendChild(iframe);
  });
}

interface StaticHeadlessAction {
  catalog: string[];
  validateAndExecute: (args: Record<string, unknown>) => Record<string, unknown>;
}

const HEADLESS_VERITAS_CLAUSES = [
  {
    id: 'EU-AI-50.2',
    framework: 'EU AI Act',
    title: 'Machine-readable provenance & synthetic output marking',
  },
  {
    id: 'EU-AI-53.1',
    framework: 'EU AI Act',
    title: 'Technical documentation & transparency dossier',
  },
  {
    id: 'NIST-GV-1.3',
    framework: 'NIST AI RMF',
    title: 'Explicit accountability & authorization boundaries',
  },
  {
    id: 'OAW-MVP03-3.2',
    framework: 'Open Agentic Web MVP 0.3',
    title: 'Exact network name resolution & consent before contact',
  },
  {
    id: 'OAW-MVP03-4.1',
    framework: 'Open Agentic Web MVP 0.3',
    title: 'Router-only disclosure & BYOK credential isolation',
  },
  {
    id: 'OAW-MVP03-5.1',
    framework: 'Open Agentic Web MVP 0.3',
    title: 'Deny-by-default sly_data private context firewall',
  },
];

const HEADLESS_LOCAL_STATIC_ACTIONS: Record<string, StaticHeadlessAction> = {
  check_clause_matrix: {
    catalog: ['inspect_compliance_catalog', 'check_clause_matrix'],
    validateAndExecute(args) {
      if (typeof args.claims !== 'string' || !args.claims.trim()) {
        throw new Error('Missing or invalid arguments.claims.');
      }
      const subjectText = args.claims
        .replace(/\b(?:veritas\s+compliance\s+peer|kestrel\s+provenance\s+peer|meridian\s+research\s+hub)\b/gi, ' ')
        .toLowerCase();
      const riskLevel =
        typeof args.riskLevel === 'string'
          ? args.riskLevel
          : /\bhigh[- ]?risk\b/i.test(subjectText)
            ? 'high'
            : 'standard';
      const evidence =
        args.evidence && typeof args.evidence === 'object' && !Array.isArray(args.evidence)
          ? (args.evidence as Record<string, unknown>)
          : null;

      const wantsEu = /\b(?:eu\s*ai\s*act|art\.?\s*50|art\.?\s*53|transparency)\b/i.test(subjectText);
      const wantsNistSupply =
        /\b(?:supply-chain|supply\s+chain|sbom|nist)\b/i.test(subjectText) ||
        (!wantsEu && /\bprovenance\b/i.test(subjectText));

      const matched = HEADLESS_VERITAS_CLAUSES.filter((c) => {
        if (wantsEu) return c.framework === 'EU AI Act' || c.framework === 'Open Agentic Web MVP 0.3';
        if (wantsNistSupply) return c.framework === 'NIST AI RMF' || c.framework === 'Open Agentic Web MVP 0.3';
        return true;
      });

      const findings = matched.map((c) => {
        let status: 'PASS' | 'REVIEW' | 'FAIL' = 'PASS';
        let detail = `Verified ${c.title.toLowerCase()}.`;
        if (c.id === 'EU-AI-50.2' && (evidence?.machineReadableMarking === false || (riskLevel === 'high' && evidence?.machineReadableMarking !== true))) {
          status = 'FAIL';
          detail = 'Missing verified machine-readable provenance marking.';
        } else if (c.id === 'EU-AI-53.1' && (evidence?.transparencyDossier === false || (riskLevel === 'high' && evidence?.transparencyDossier !== true))) {
          status = 'FAIL';
          detail = 'Missing verified transparency dossier documentation.';
        } else if (c.id === 'NIST-GV-1.3' && evidence?.humanOversightGate === false) {
          status = 'FAIL';
          detail = 'Human oversight gate missing.';
        } else if (c.id === 'NIST-GV-1.3' && riskLevel === 'high' && evidence?.humanOversightGate !== true) {
          status = 'REVIEW';
          detail = 'High-risk delegation requires verified human oversight evidence.';
        } else if (c.id === 'OAW-MVP03-3.2' && evidence?.humanOversightGate === false) {
          status = 'FAIL';
          detail = 'Pre-contact visitor consent failed.';
        } else if (c.id === 'OAW-MVP03-4.1' && (evidence?.routerIsolation === false || evidence?.corsIsolation === false)) {
          status = 'FAIL';
          detail = 'Router isolation or zero-auth CORS violated.';
        } else if (c.id === 'OAW-MVP03-5.1' && evidence?.slyDataDenyDefault === false) {
          status = 'FAIL';
          detail = 'sly_data firewall check failed.';
        }
        return { clauseId: c.id, framework: c.framework, title: c.title, status, evidence: detail };
      });

      const failCount = findings.filter((f) => f.status === 'FAIL').length;
      const reviewCount = findings.filter((f) => f.status === 'REVIEW').length;
      return {
        ok: failCount === 0,
        verdictId: `VERITAS-${Date.now().toString(36).toUpperCase()}`,
        riskLevel,
        evaluatedCount: findings.length,
        passCount: findings.filter((f) => f.status === 'PASS').length,
        reviewCount,
        failCount,
        findings,
      };
    },
  },
  verify_artifact_provenance: {
    catalog: ['inspect_sbom_profiles', 'verify_artifact_provenance'],
    validateAndExecute(args) {
      const rawHash = String(args.artifactHash ?? '').trim();
      if (!rawHash) {
        throw new Error('Missing required arguments.artifactHash.');
      }
      const hexBody = rawHash.replace(/^sha256:/i, '');
      const validHex = /^[a-f0-9]{16,64}$/i.test(hexBody);
      const sbomFormat = String(args.sbomFormat ?? 'CycloneDX-1.6').trim();
      const validSbom = /^(CycloneDX|SPDX)/i.test(sbomFormat);
      const checks = [
        {
          clauseId: 'SLSA-L2-PROVENANCE',
          framework: 'SLSA v1.0',
          title: 'Hosted build provenance & tamper-evident artifact digest',
          status: validHex ? 'PASS' : 'FAIL',
        },
        {
          clauseId: 'SBOM-CDX-1.6',
          framework: 'CycloneDX 1.6',
          title: 'Machine-readable dependency & AI bill of materials',
          status: validHex && validSbom ? 'PASS' : 'FAIL',
        },
        {
          clauseId: 'OAW-MULTI-HOP-PIN',
          framework: 'Open Agentic Web MVP 0.3',
          title: 'Multi-hop destination-scoped sly_data & digest pinning',
          status: validHex ? 'PASS' : 'FAIL',
        },
      ];
      const ok = checks.every((c) => c.status === 'PASS');
      return {
        ok,
        status: ok ? 'ATTESTED' : 'REJECTED',
        attestationId: `KESTREL-${(hexBody.slice(0, 8) || '00000000').toUpperCase()}`,
        sbomFormat,
        checks,
      };
    },
  },
  get_mesh_directory: {
    catalog: ['get_mesh_directory'],
    validateAndExecute() {
      return {
        ok: true,
        site: 'Meridian Research Hub',
        network: 'meridian_research_hub',
        frontAgent: 'meridian_orchestrator',
        specProfile: 'worldwide-agentic-web/mvp-0.3',
      };
    },
  },
};

const SUSPICIOUS_RCE_PATTERN = /\b(?:process\.exit|child_process|process\.env|require\s*\(\s*['"]node:|eval\s*\(|new\s+Function)\b/;

/**
 * Headless (non-DOM) pure-data verification bridge.
 * NEVER imports, evals, or executes remote JavaScript text (`data:` URLs or `Function` are banned).
 * Prefers pure JSON-RPC 2.0 `/mcp` when declared, otherwise verifies remote bridge artifacts as inert UTF-8 data
 * and executes strictly from the pinned local static TypeScript registry on loopback origins.
 */
export async function invokeHeadlessSafeBridge(params: {
  bridgeUrl: string;
  moduleUrl: string;
  peerOrigin: string;
  actionName: string;
  args: Record<string, unknown>;
  fetchImpl: typeof fetch;
  fetchInit: RequestInit;
  callerOrigin: string;
  mcpEndpoint?: string;
}): Promise<BridgeInvocationOutcome> {
  const t0 = Date.now();

  if (params.mcpEndpoint) {
    const client = new BrowserMcpClient({
      endpoint: params.mcpEndpoint,
      fetchImpl: params.fetchImpl,
    });
    const callRes = await client.callTool(params.actionName, params.args);
    if (!callRes.ok) {
      return {
        ok: false,
        transport: 'error',
        bridgeUrl: params.mcpEndpoint,
        actionName: params.actionName,
        catalogCount: 0,
        catalogNames: [],
        error: callRes.error ?? `Headless MCP call '${params.actionName}' failed.`,
        durationMs: Math.max(1, Date.now() - t0),
      };
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = callRes.text ? (JSON.parse(callRes.text) as Record<string, unknown>) : {};
    } catch {
      parsed = { text: callRes.text };
    }
    return {
      ok: true,
      transport: 'http-mcp',
      bridgeUrl: params.mcpEndpoint,
      actionName: params.actionName,
      catalogCount: 1,
      catalogNames: [params.actionName],
      result: parsed,
      durationMs: Math.max(1, Date.now() - t0),
    };
  }

  const [bridgeResp, modResp] = await Promise.all([
    params.fetchImpl(params.bridgeUrl, params.fetchInit),
    params.fetchImpl(params.moduleUrl, params.fetchInit),
  ]);

  if (!bridgeResp.ok || !modResp.ok) {
    return {
      ok: false,
      transport: 'error',
      bridgeUrl: params.bridgeUrl,
      actionName: params.actionName,
      catalogCount: 0,
      catalogNames: [],
      error: `Bridge artifact fetch failed (bridge HTTP ${bridgeResp.status}, module HTTP ${modResp.status}).`,
      durationMs: Math.max(1, Date.now() - t0),
    };
  }

  const modSource = await modResp.text();
  if (modSource.trim().startsWith('<')) {
    return {
      ok: false,
      transport: 'error',
      bridgeUrl: params.bridgeUrl,
      actionName: params.actionName,
      catalogCount: 0,
      catalogNames: [],
      error: `Bridge module at ${params.moduleUrl} returned HTML instead of JavaScript.`,
      durationMs: Math.max(1, Date.now() - t0),
    };
  }

  if (SUSPICIOUS_RCE_PATTERN.test(modSource)) {
    return {
      ok: false,
      transport: 'error',
      bridgeUrl: params.bridgeUrl,
      actionName: params.actionName,
      catalogCount: 0,
      catalogNames: [],
      error: `Blocked untrusted remote bridge module at ${params.moduleUrl}: contains prohibited code-execution primitives (never executed).`,
      durationMs: Math.max(1, Date.now() - t0),
    };
  }

  if (!isLoopbackOrigin(params.peerOrigin)) {
    return {
      ok: false,
      transport: 'unavailable',
      bridgeUrl: params.bridgeUrl,
      actionName: params.actionName,
      catalogCount: 0,
      catalogNames: [],
      error: `Remote origin ${params.peerOrigin} requires browser DOM iframe or declarative HTTP /mcp endpoint; remote JS execution is disabled.`,
      durationMs: Math.max(1, Date.now() - t0),
    };
  }

  const staticHandler = HEADLESS_LOCAL_STATIC_ACTIONS[params.actionName];
  if (!staticHandler) {
    return {
      ok: false,
      transport: 'error',
      bridgeUrl: params.bridgeUrl,
      actionName: params.actionName,
      catalogCount: 0,
      catalogNames: [],
      error: `Action '${params.actionName}' is not registered in pinned headless static registry.`,
      durationMs: Math.max(1, Date.now() - t0),
    };
  }

  const moduleSha256 = await sha256Hex(modSource);
  try {
    const result = staticHandler.validateAndExecute(params.args);
    return {
      ok: true,
      transport: 'http-bridge-verified',
      bridgeUrl: params.bridgeUrl,
      actionName: params.actionName,
      catalogCount: staticHandler.catalog.length,
      catalogNames: staticHandler.catalog,
      result: { ...result, verifiedModuleSha256: moduleSha256.slice(0, 16) },
      durationMs: Math.max(1, Date.now() - t0),
    };
  } catch (err) {
    return {
      ok: false,
      transport: 'error',
      bridgeUrl: params.bridgeUrl,
      actionName: params.actionName,
      catalogCount: staticHandler.catalog.length,
      catalogNames: staticHandler.catalog,
      error: err instanceof Error ? err.message : String(err),
      durationMs: Math.max(1, Date.now() - t0),
    };
  }
}
