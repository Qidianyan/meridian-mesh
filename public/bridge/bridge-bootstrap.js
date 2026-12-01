// Origin-checked MessageChannel / postMessage action bridge responder (MVP Profile 0.3)
const registry = new Map();

const readyPromise = (async function bootBridge() {
  try {
    const manifestResp = await fetch('../agent-manifest.json', { cache: 'no-store' });
    const manifest = manifestResp.ok
      ? await manifestResp.json()
      : await fetch('./agent-manifest.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
    const modPath = manifest?.actions?.module;
    let resolvedMod = './bridge-actions.js';
    if (typeof modPath === 'string' && modPath && modPath.includes('bridge-actions')) {
      resolvedMod = modPath.startsWith('./bridge/') ? `./${modPath.slice('./bridge/'.length)}` : modPath;
    }
    const mod = await import(resolvedMod);
    if (typeof mod.registerActions === 'function') {
      mod.registerActions({
        register(def) {
          if (def && typeof def.name === 'string') registry.set(def.name, def);
        },
      });
    }
  } catch {
    // Bridge fails closed if manifest or module cannot be verified.
  }
})();

function sendBridgeReply(event, payload) {
  if (event.ports && event.ports[0]) {
    event.ports[0].postMessage(payload);
    return;
  }
  if (event.source && event.origin && event.origin !== 'null') {
    event.source.postMessage(payload, event.origin);
  }
}

window.addEventListener('message', async (event) => {
  if (!event.origin || event.origin === 'null') return;
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type !== 'meridian.bridge.catalog' && msg.type !== 'meridian.bridge.invoke') return;

  await readyPromise;

  if (msg.type === 'meridian.bridge.catalog') {
    const catalog = [];
    for (const action of registry.values()) {
      const origins = Array.isArray(action.callerOrigins) ? action.callerOrigins : [];
      if (action.effect === 'read' && (origins.includes('*') || origins.includes(event.origin))) {
        catalog.push({
          name: action.name,
          description: action.description,
          effect: action.effect,
          inputSchema: action.inputSchema,
        });
      }
    }
    sendBridgeReply(event, { type: 'meridian.bridge.catalog.result', id: msg.id, catalog });
  } else if (msg.type === 'meridian.bridge.invoke') {
    const action = registry.get(msg.action);
    const origins = Array.isArray(action?.callerOrigins) ? action.callerOrigins : [];
    if (!action || action.effect !== 'read' || !(origins.includes('*') || origins.includes(event.origin))) {
      sendBridgeReply(event, {
        type: 'meridian.bridge.invoke.result',
        id: msg.id,
        ok: false,
        error: 'Action not shared with caller origin.',
      });
      return;
    }
    try {
      const result = await action.execute(msg.args ?? {});
      sendBridgeReply(event, { type: 'meridian.bridge.invoke.result', id: msg.id, ok: true, result });
    } catch (err) {
      sendBridgeReply(event, {
        type: 'meridian.bridge.invoke.result',
        id: msg.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
});

void readyPromise.then(() => {
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ type: 'meridian.bridge.ready', actions: Array.from(registry.keys()) }, '*');
  }
});
