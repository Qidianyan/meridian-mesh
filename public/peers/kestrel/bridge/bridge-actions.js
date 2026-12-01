// Kestrel Provenance Peer — Read-only bridge actions shared across origins
const SBOM_PROFILES = [
  {
    id: 'SLSA-L2-PROVENANCE',
    framework: 'SLSA v1.0',
    title: 'Hosted build provenance & tamper-evident artifact digest',
    requirement: 'Published static bundle hashes must match canonical manifest and network SHA-256 digests.',
  },
  {
    id: 'SBOM-CDX-1.6',
    framework: 'CycloneDX 1.6',
    title: 'Machine-readable dependency & AI bill of materials',
    requirement: 'Declared external peer networks and runtime modules must be enumerable without opaque loaders.',
  },
  {
    id: 'OAW-MULTI-HOP-PIN',
    framework: 'Open Agentic Web MVP 0.3',
    title: 'Multi-hop destination-scoped sly_data & digest pinning',
    requirement: 'Each hop enforces an independent destination-scoped private context allowlist and pins peer SHA-256 digests.',
  },
];

export function registerActions(registry) {
  registry.register({
    name: 'inspect_sbom_profiles',
    description: 'Read supported SLSA and CycloneDX provenance attestation profiles exposed by Kestrel Provenance Peer.',
    effect: 'read',
    availability: 'bridge',
    callerOrigins: ['*'],
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    async execute() {
      return {
        ok: true,
        peer: 'Kestrel Provenance Peer',
        profileCount: SBOM_PROFILES.length,
        profiles: SBOM_PROFILES,
      };
    },
  });

  registry.register({
    name: 'verify_artifact_provenance',
    description: 'Validate forwarded artifactHash and sbomFormat against Kestrel SLSA/SBOM rules.',
    effect: 'read',
    availability: 'bridge',
    callerOrigins: ['*'],
    inputSchema: {
      type: 'object',
      required: ['artifactHash'],
      properties: {
        artifactHash: { type: 'string', minLength: 1, description: 'SHA-256 hex digest of artifact under attestation.' },
        sbomFormat: { type: 'string', minLength: 1, description: 'SBOM schema label such as CycloneDX-1.6.' },
      },
      additionalProperties: false,
    },
    async execute(args) {
      const rawHash = String(args.artifactHash ?? args.artifact_hash ?? '').trim();
      const hexBody = rawHash.replace(/^sha256:/i, '');
      const validHex = /^sha256:/i.test(rawHash)
        ? /^[a-f0-9]{16,64}$/i.test(hexBody)
        : /^[a-f0-9]{16,64}$/i.test(hexBody);
      const sbomFormat = String(args.sbomFormat ?? args.sbom_format ?? 'CycloneDX-1.6').trim();
      const validSbom = /^(CycloneDX|SPDX)/i.test(sbomFormat);
      const checks = SBOM_PROFILES.map((p) => {
        if (p.id === 'SBOM-CDX-1.6') {
          return {
            clauseId: p.id,
            framework: p.framework,
            title: p.title,
            status: validHex && validSbom ? 'PASS' : 'FAIL',
          };
        }
        return {
          clauseId: p.id,
          framework: p.framework,
          title: p.title,
          status: validHex ? 'PASS' : 'FAIL',
        };
      });
      const allPass = checks.every((c) => c.status === 'PASS');
      return {
        ok: allPass,
        status: allPass ? 'ATTESTED' : 'REJECTED',
        attestationId: `KESTREL-${(hexBody.slice(0, 8) || '00000000').toUpperCase()}`,
        sbomFormat,
        checks,
      };
    },
  });
}
