declare module '*/site-actions.js' {
  export interface RegisteredActionDef {
    name: string;
    description: string;
    effect: 'read' | 'write' | 'irreversible';
    availability: 'local-only' | 'bridge';
    execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  }
  export function registerActions(registry: {
    register: (def: RegisteredActionDef) => void;
  }): void;
}

declare module '*/bridge-actions.js' {
  export interface RegisteredBridgeActionDef {
    name: string;
    description: string;
    effect: 'read' | 'write' | 'irreversible';
    availability: 'bridge';
    callerOrigins: string[];
    execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  }
  export function registerActions(registry: {
    register: (def: RegisteredBridgeActionDef) => void;
  }): void;
}
