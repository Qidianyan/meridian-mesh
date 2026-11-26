// Meridian Research Hub — Read-only bridge actions shared with external callers
export function registerActions(registry) {
  registry.register({
    name: 'get_mesh_directory',
    description: 'Read public Meridian Research Hub network metadata and declared capabilities.',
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
        site: 'Meridian Research Hub',
        network: 'meridian_research_hub',
        frontAgent: 'meridian_orchestrator',
        specProfile: 'worldwide-agentic-web/mvp-0.3',
      };
    },
  });
}
