import { sha256Hex } from './receipt';
import type { SiteActionDefinition } from './types';

function validateActionArgs(
  schema: Record<string, unknown> | undefined,
  args: Record<string, unknown>
): string | null {
  if (!schema) return null;
  const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
  for (const reqKey of required) {
    if (args[reqKey] === undefined || args[reqKey] === null || args[reqKey] === '') {
      return `Missing required argument '${reqKey}'.`;
    }
  }
  const props =
    schema.properties && typeof schema.properties === 'object'
      ? (schema.properties as Record<string, { type?: string }>)
      : {};
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(args)) {
      if (!Object.prototype.hasOwnProperty.call(props, key)) {
        return `Unexpected argument '${key}' rejected by action schema (additionalProperties: false).`;
      }
    }
  }
  for (const [key, spec] of Object.entries(props)) {
    if (args[key] !== undefined && spec?.type === 'string' && typeof args[key] !== 'string') {
      return `Argument '${key}' must be a string.`;
    }
  }
  return null;
}

export class SiteActionRegistry {
  private readonly actions = new Map<string, SiteActionDefinition>();

  register(def: SiteActionDefinition): void {
    if (!def || typeof def.name !== 'string' || !def.name.trim()) {
      throw new Error('Site action definition requires a non-empty name.');
    }
    this.actions.set(def.name, def);
  }

  get(name: string): SiteActionDefinition | undefined {
    return this.actions.get(name);
  }

  listCatalog(allowedNames?: string[]): SiteActionDefinition[] {
    const allow = allowedNames ? new Set(allowedNames) : null;
    return Array.from(this.actions.values()).filter((a) => !allow || allow.has(a.name));
  }

  async invoke(
    name: string,
    args: Record<string, unknown>,
    options?: {
      allowedNames?: string[];
      confirmIrreversible?: (def: SiteActionDefinition, args: Record<string, unknown>) => Promise<boolean>;
    }
  ): Promise<{ ok: boolean; status: 'succeeded' | 'cancelled' | 'rejected'; result?: Record<string, unknown>; error?: string }> {
    const def = this.actions.get(name);
    if (!def) {
      return { ok: false, status: 'rejected', error: `Action '${name}' is not registered.` };
    }
    if (options?.allowedNames && !options.allowedNames.includes(name)) {
      return {
        ok: false,
        status: 'rejected',
        error: `Action '${name}' is not listed in manifest actions.agentTools.`,
      };
    }
    const schemaErr = validateActionArgs(def.inputSchema, args);
    if (schemaErr) {
      return { ok: false, status: 'rejected', error: schemaErr };
    }
    if (def.effect === 'irreversible') {
      if (!options?.confirmIrreversible) {
        return {
          ok: false,
          status: 'rejected',
          error: `Irreversible action '${name}' requires explicit visitor confirmation handler.`,
        };
      }
      const confirmed = await options.confirmIrreversible(def, args);
      if (!confirmed) {
        return { ok: false, status: 'cancelled', error: `Visitor cancelled irreversible action '${name}'.` };
      }
    }
    const result = await def.execute(args);
    return { ok: true, status: 'succeeded', result };
  }
}

export function createBuiltinMeridianSiteActions(): SiteActionRegistry {
  const registry = new SiteActionRegistry();
  registry.register({
    name: 'get_mesh_directory',
    description: 'Read the published Meridian Research Hub network metadata and declared federated peer bindings.',
    effect: 'read',
    availability: 'local-only',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    async execute() {
      return {
        ok: true,
        site: 'Meridian Research Hub',
        specProfile: 'worldwide-agentic-web/mvp-0.3',
        network: 'meridian_research_hub',
        frontAgent: 'meridian_orchestrator',
        declaredPeers: ['veritas_compliance_peer', 'kestrel_provenance_peer'],
      };
    },
  });

  registry.register({
    name: 'verify_manifest_digest',
    description: 'Compute a Web Crypto SHA-256 integrity digest for a fetched public agent artifact.',
    effect: 'read',
    availability: 'local-only',
    inputSchema: {
      type: 'object',
      required: ['artifactName', 'payload'],
      properties: {
        artifactName: { type: 'string', description: 'Logical artifact label.' },
        payload: { type: 'string', description: 'Serialized JSON payload to hash.' },
      },
      additionalProperties: false,
    },
    async execute(args) {
      const hex = await sha256Hex(String(args.payload ?? ''));
      return { ok: true, artifactName: args.artifactName, sha256: hex };
    },
  });

  registry.register({
    name: 'export_audit_receipt',
    description: 'Persist an irreversible signed-digest compliance receipt into browser download storage after visitor confirmation.',
    effect: 'irreversible',
    availability: 'local-only',
    inputSchema: {
      type: 'object',
      required: ['receiptId', 'digest'],
      properties: {
        receiptId: { type: 'string', description: 'Unique execution receipt identifier.' },
        digest: { type: 'string', description: 'SHA-256 fingerprint of the canonical receipt.' },
      },
      additionalProperties: false,
    },
    async execute(args) {
      return {
        ok: true,
        exported: true,
        receiptId: args.receiptId,
        digest: args.digest,
        timestamp: new Date().toISOString(),
      };
    },
  });
  return registry;
}
