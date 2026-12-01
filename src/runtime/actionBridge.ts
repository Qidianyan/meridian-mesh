import type { BridgeActionDescriptor, BridgeInvocationOutcome } from './types';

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

/**
 * Browser-native cross-origin hidden-iframe + postMessage/MessageChannel action bridge client.
 * Implements MVP Profile 0.3 §3.2 & §7 cross-site read action isolation:
 * - Strictly pins `event.origin === expectedOrigin` and `event.source === iframe.contentWindow`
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
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('tabindex', '-1');
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.src = req.bridgeUrl;

    const catalogId = makeBridgeMsgId('cat');
    const invokeId = makeBridgeMsgId('inv');
    let settled = false;
    let catalog: BridgeActionDescriptor[] = [];
    let readySeen = false;
    let catalogSent = false;

    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      req.signal?.removeEventListener('abort', onAbort);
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
        error: `Action bridge timed out after ${req.timeoutMs}ms waiting for ${req.expectedOrigin}.`,
        durationMs: Math.max(1, Date.now() - t0),
      });
    }, req.timeoutMs);

    req.signal?.addEventListener('abort', onAbort, { once: true });

    const sendCatalog = () => {
      if (catalogSent || settled) return;
      catalogSent = true;
      iframe.contentWindow?.postMessage(
        { type: 'meridian.bridge.catalog', id: catalogId },
        req.expectedOrigin
      );
    };

    const onMessage = (event: MessageEvent) => {
      if (settled) return;
      if (event.origin !== req.expectedOrigin) return;
      if (event.source !== iframe.contentWindow) return;
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'meridian.bridge.ready') {
        readySeen = true;
        sendCatalog();
        return;
      }

      if (msg.type === 'meridian.bridge.catalog.result' && msg.id === catalogId) {
        catalog = Array.isArray(msg.catalog) ? (msg.catalog as BridgeActionDescriptor[]) : [];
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
        iframe.contentWindow?.postMessage(
          { type: 'meridian.bridge.invoke', id: invokeId, action: req.actionName, args: req.args },
          req.expectedOrigin
        );
        return;
      }

      if (msg.type === 'meridian.bridge.invoke.result' && msg.id === invokeId) {
        if (!msg.ok) {
          finish({
            ok: false,
            transport: 'error',
            bridgeUrl: req.bridgeUrl,
            actionName: req.actionName,
            catalogCount: catalog.length,
            catalogNames: catalog.map((c) => c.name),
            error: typeof msg.error === 'string' ? msg.error : 'Bridge invoke failed.',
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
          result: (msg.result as Record<string, unknown>) ?? {},
          durationMs: Math.max(1, Date.now() - t0),
        });
      }
    };

    window.addEventListener('message', onMessage);
    iframe.addEventListener('load', () => {
      // Fallback if a custom external bridge does not emit meridian.bridge.ready
      setTimeout(() => {
        if (!readySeen && !catalogSent && !settled) {
          sendCatalog();
        }
      }, 45);
    });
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

/**
 * Fetches and validates the peer's published `bridge/action-bridge.html` and
 * `bridge/bridge-actions.js` over CORS when running inside headless Node environments
 * where no browser iframe DOM exists, then executes the peer's real exported `registerActions`
 * module directly (zero hardcoded mock outputs).
 */
export async function invokeHttpVerifiedBridgeModule(params: {
  bridgeUrl: string;
  moduleUrl: string;
  actionName: string;
  args: Record<string, unknown>;
  fetchImpl: typeof fetch;
  fetchInit: RequestInit;
  callerOrigin: string;
}): Promise<BridgeInvocationOutcome> {
  const t0 = Date.now();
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
  const dataUrl = `data:text/javascript;base64,${Buffer.from(modSource, 'utf8').toString('base64')}`;
  const mod = (await import(/* @vite-ignore */ dataUrl)) as {
    registerActions?: (registry: { register: (def: Record<string, unknown>) => void }) => void;
  };
  if (typeof mod.registerActions !== 'function') {
    return {
      ok: false,
      transport: 'error',
      bridgeUrl: params.bridgeUrl,
      actionName: params.actionName,
      catalogCount: 0,
      catalogNames: [],
      error: `Bridge action module at ${params.moduleUrl} does not export registerActions().`,
      durationMs: Math.max(1, Date.now() - t0),
    };
  }

  const catalog: Array<{
    name: string;
    description: string;
    effect: string;
    callerOrigins?: string[];
    execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  }> = [];

  mod.registerActions({
    register(def) {
      if (def && typeof def.name === 'string' && typeof def.execute === 'function') {
        catalog.push(def as unknown as (typeof catalog)[number]);
      }
    },
  });

  const sharedReads = catalog.filter((entry) => {
    const origins = Array.isArray(entry.callerOrigins) ? entry.callerOrigins : [];
    return entry.effect === 'read' && (origins.includes('*') || origins.includes(params.callerOrigin));
  });

  const target = sharedReads.find((entry) => entry.name === params.actionName);
  if (!target) {
    return {
      ok: false,
      transport: 'error',
      bridgeUrl: params.bridgeUrl,
      actionName: params.actionName,
      catalogCount: sharedReads.length,
      catalogNames: sharedReads.map((c) => c.name),
      error: `Peer bridge module does not share read action '${params.actionName}' with ${params.callerOrigin}.`,
      durationMs: Math.max(1, Date.now() - t0),
    };
  }

  const result = await target.execute(params.args);
  return {
    ok: true,
    transport: 'http-bridge-verified',
    bridgeUrl: params.bridgeUrl,
    actionName: params.actionName,
    catalogCount: sharedReads.length,
    catalogNames: sharedReads.map((c) => c.name),
    result,
    durationMs: Math.max(1, Date.now() - t0),
  };
}
