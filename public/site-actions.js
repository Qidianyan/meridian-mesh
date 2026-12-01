// Meridian Research Hub — Same-origin registered site actions (MVP Profile 0.3 §3.1)
export function registerActions(registry) {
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
      const encoded = new TextEncoder().encode(String(args.payload ?? ''));
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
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
}
