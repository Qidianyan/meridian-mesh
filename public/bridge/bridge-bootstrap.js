// Cognizant Open Agentic Web official `nsdeploy-actions-v1` + MessageChannel Action Bridge Responder
// Strictly enforces origin pinning, cloneData prototype-pollution guards, replay-safe requestIds,
// and JSON Schema input/output validation before executing any site action.
const PROTOCOL = 'nsdeploy-actions-v1';
const BAD_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const registry = new Map();

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function cloneData(value) {
  const text = JSON.stringify(value);
  if (!text || text.length > 65536) {
    throw new Error('Action data exceeds 64 KB limit.');
  }
  return JSON.parse(text, (key, v) => {
    if (BAD_KEYS.has(key)) {
      throw new Error(`Unsafe object key '${key}' rejected.`);
    }
    return v;
  });
}

function validateData(schema, value, path = 'arguments') {
  if (!schema) return;
  const fail = (detail) => {
    throw new Error(detail ? `Invalid ${path}: ${detail}` : `Invalid ${path}.`);
  };
  if (schema.type === 'object') {
    if (!isPlainObject(value)) fail('expected object');
    for (const key of schema.required || []) {
      if (!Object.hasOwn(value, key) || value[key] === undefined || value[key] === null) {
        throw new Error(`Missing ${path}.${key}.`);
      }
    }
    const props = isPlainObject(schema.properties) ? schema.properties : {};
    for (const [key, v] of Object.entries(value)) {
      if (BAD_KEYS.has(key) || !Object.hasOwn(props, key)) {
        if (schema.additionalProperties === false || !Object.hasOwn(props, key)) {
          throw new Error(`Unexpected ${path}.${key}.`);
        }
        continue;
      }
      validateData(props[key], v, `${path}.${key}`);
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? 1000)) {
      fail('invalid array');
    }
    if (schema.items) {
      value.forEach((v, i) => validateData(schema.items, v, `${path}[${i}]`));
    }
  } else if (schema.type === 'integer' || schema.type === 'number') {
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      (schema.type === 'integer' && !Number.isInteger(value)) ||
      value < (schema.minimum ?? -Infinity) ||
      value > (schema.maximum ?? Infinity)
    ) {
      fail('expected valid number');
    }
  } else if (schema.type === 'string') {
    if (
      typeof value !== 'string' ||
      value.length < (schema.minLength ?? 0) ||
      value.length > (schema.maxLength ?? 65536)
    ) {
      fail('invalid string');
    }
    if (schema.format === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      fail('expected email');
    }
    if (
      schema.format === 'date' &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    ) {
      fail('expected ISO date YYYY-MM-DD');
    }
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') fail('expected boolean');
  }
  if (schema.enum && !schema.enum.some((v) => JSON.stringify(v) === JSON.stringify(value))) {
    fail('value not in enum');
  }
}

const readyPromise = (async function bootBridge() {
  try {
    const manifestResp = await fetch('./agent-manifest.json', { cache: 'no-store' });
    const manifest = manifestResp.ok
      ? await manifestResp.json()
      : await fetch('../agent-manifest.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
    const modPath = manifest?.actions?.module;
    let resolvedMod = './bridge-actions.js';
    if (typeof modPath === 'string' && modPath && modPath.includes('bridge-actions')) {
      resolvedMod = modPath.startsWith('./bridge/') ? `./${modPath.slice('./bridge/'.length)}` : modPath;
    }
    const mod = await import(resolvedMod);
    if (typeof mod.registerActions === 'function') {
      mod.registerActions({
        register(def) {
          if (def && typeof def.name === 'string' && typeof def.execute === 'function') {
            registry.set(def.name, def);
          }
        },
      });
    }
  } catch {
    // Bridge fails closed if manifest or module cannot be verified.
  }
})();

void readyPromise.then(() => {
  const peer = window.opener || (window.parent && window.parent !== window ? window.parent : null);
  if (!peer) return;

  let connected = false;
  const announceReady = () => {
    if (!connected) {
      peer.postMessage({ protocol: PROTOCOL, type: 'ready' }, '*');
    }
  };
  const readyInterval = setInterval(announceReady, 250);
  announceReady();
  window.addEventListener('pagehide', () => clearInterval(readyInterval), { once: true });

  window.addEventListener('message', (event) => {
    if (
      connected ||
      event.source !== peer ||
      !event.origin ||
      event.origin === 'null' ||
      event.data?.protocol !== PROTOCOL ||
      event.data?.type !== 'connect' ||
      !event.ports ||
      event.ports.length !== 1
    ) {
      return;
    }

    connected = true;
    clearInterval(readyInterval);

    const caller = event.origin;
    const allowed = [...registry.values()].filter((entry) => {
      if (entry.availability === 'local-only') return false;
      const origins = Array.isArray(entry.callerOrigins) ? entry.callerOrigins : [];
      return origins.includes('*') || origins.includes(caller);
    });

    const port = event.ports[0];
    const seenRequestIds = new Set();
    let busy = false;

    port.onmessage = async ({ data }) => {
      const id = data?.id;
      if (!Number.isSafeInteger(id)) return;
      try {
        const request = cloneData(data);
        if (request.type === 'catalog') {
          const value = allowed.map(({ name, description, inputSchema, outputSchema, effect, availability }) => ({
            name,
            description,
            inputSchema,
            outputSchema,
            effect,
            availability: availability || 'bridge',
          }));
          port.postMessage({ id, ok: true, value });
          return;
        }

        if (request.type !== 'execute' || busy) {
          throw new Error('Invalid or concurrent action request.');
        }

        const entry = allowed.find((item) => item.name === request.name);
        if (!entry) {
          throw new Error(`Action '${String(request.name)}' is not exposed to caller ${caller}.`);
        }

        if (entry.effect !== 'read' || entry.availability === 'top-level') {
          if (window.top !== window || !window.opener) {
            throw new Error('This action requires its own confirmation window.');
          }
        }

        if (
          typeof request.requestId !== 'string' ||
          request.requestId.length === 0 ||
          request.requestId.length > 200 ||
          seenRequestIds.has(request.requestId)
        ) {
          throw new Error('Invalid or repeated request ID.');
        }

        const args = request.args ?? {};
        validateData(entry.inputSchema, args);

        busy = true;
        try {
          seenRequestIds.add(request.requestId);
          const value = cloneData(
            await entry.execute(args, { requestId: request.requestId, callerOrigin: caller })
          );
          if (entry.outputSchema) {
            validateData(entry.outputSchema, value, 'result');
          }
          port.postMessage({ id, ok: true, value });
        } finally {
          busy = false;
        }
      } catch (err) {
        port.postMessage({
          id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    };
    port.start();
  });
});
