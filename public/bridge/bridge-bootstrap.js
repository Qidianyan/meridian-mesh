// Origin-checked MessageChannel action bridge responder (MVP Profile 0.3)
const registry = new Map();

async function bootBridge() {
  try {
    const manifestResp = await fetch('./agent-manifest.json', { cache: 'no-store' });
    if (!manifestResp.ok) return;
    const manifest = await manifestResp.json();
    const modPath = manifest?.actions?.module;
    if (typeof modPath === 'string' && modPath) {
      const mod = await import(modPath);
      if (typeof mod.registerActions === 'function') {
        mod.registerActions({
          register(def) {
            if (def && typeof def.name === 'string') registry.set(def.name, def);
          },
        });
      }
    }
  } catch {
    // Bridge fails closed if manifest or module cannot be verified.
  }

  window.addEventListener('message', async (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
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
      event.source?.postMessage({ type: 'meridian.bridge.catalog.result', id: msg.id, catalog }, event.origin);
    } else if (msg.type === 'meridian.bridge.invoke') {
      const action = registry.get(msg.action);
      const origins = Array.isArray(action?.callerOrigins) ? action.callerOrigins : [];
      if (!action || action.effect !== 'read' || !(origins.includes('*') || origins.includes(event.origin))) {
        event.source?.postMessage(
          { type: 'meridian.bridge.invoke.result', id: msg.id, ok: false, error: 'Action not shared with caller origin.' },
          event.origin
        );
        return;
      }
      try {
        const result = await action.execute(msg.args ?? {});
        event.source?.postMessage({ type: 'meridian.bridge.invoke.result', id: msg.id, ok: true, result }, event.origin);
      } catch (err) {
        event.source?.postMessage(
          { type: 'meridian.bridge.invoke.result', id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) },
          event.origin
        );
      }
    }
  });
}

void bootBridge();
