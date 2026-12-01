import type { McpDiscoveryResult, McpToolCallResult, McpToolDefinition } from './types';

export const MCP_PROTOCOL_VERSION = '2025-06-18';

function parseMaybeSseResponse(text: string, expectedId: number | null): Record<string, unknown> {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed) as Record<string, unknown>;
  }
  let fallback: Record<string, unknown> | null = null;
  for (const rawLine of trimmed.split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(payload) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!('result' in json) && !('error' in json)) continue;
    if (expectedId === null || json.id === expectedId) return json;
    if (!fallback) fallback = json;
  }
  if (fallback) return fallback;
  throw new Error('Unparseable MCP JSON-RPC / SSE payload.');
}

export function requiresMcpThirdPartyConsent(endpointUrl: string, callerOrigin: string): boolean {
  try {
    const base = new URL(callerOrigin);
    const target = new URL(endpointUrl, base);
    return target.origin !== base.origin || /^\/ext-mcp(?:\/|$)/i.test(target.pathname);
  } catch {
    return true;
  }
}

/**
 * Browser-native MCP (Model Context Protocol 2025-06-18) JSON-RPC 2.0 client.
 * Supports Streamable HTTP (`application/json` & `text/event-stream`),
 * never attaches visitor BYOK LLM credentials, and fails closed on timeout/HTTP error.
 */
export class BrowserMcpClient {
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;
  private readonly customHeaders: Record<string, string>;
  private readonly timeoutMs: number;
  private sessionId: string | null = null;
  private rpcId = 0;
  private serverInfo: { name?: string; version?: string } = {};
  private initialized = false;

  constructor(options: {
    endpoint: string;
    fetchImpl?: typeof fetch;
    headers?: Record<string, string>;
    timeoutMs?: number;
  }) {
    this.endpoint = options.endpoint;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.customHeaders = options.headers ?? {};
    this.timeoutMs = options.timeoutMs ?? 12_000;
  }

  private async rpc(
    method: string,
    params: Record<string, unknown>,
    options?: { notification?: boolean; signal?: AbortSignal }
  ): Promise<Record<string, unknown> | null> {
    const body: Record<string, unknown> = {
      jsonrpc: '2.0',
      method,
      params,
    };
    const id = options?.notification ? null : ++this.rpcId;
    if (id !== null) body.id = id;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
      ...this.customHeaders,
    };
    if (this.sessionId) {
      headers['Mcp-Session-Id'] = this.sessionId;
    }

    const timeoutSignal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(this.timeoutMs)
        : undefined;
    const signal =
      options?.signal && timeoutSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([options.signal, timeoutSignal])
        : options?.signal ?? timeoutSignal;

    const resp = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      headers,
      body: JSON.stringify(body),
      signal,
    });

    const sid = resp.headers.get('Mcp-Session-Id');
    if (sid) this.sessionId = sid;

    if (options?.notification) {
      if (!resp.ok && resp.status !== 202 && resp.status !== 204) {
        throw new Error(`MCP notification '${method}' returned HTTP ${resp.status}.`);
      }
      return null;
    }

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`MCP HTTP ${resp.status}: ${errText.slice(0, 180)}`);
    }

    const rawText = await resp.text();
    const json = parseMaybeSseResponse(rawText, id);
    if (json.error && typeof json.error === 'object') {
      const errObj = json.error as { code?: number; message?: string };
      throw new Error(`MCP RPC error ${errObj.code ?? -1}: ${errObj.message ?? 'unknown error'}`);
    }
    return (json.result as Record<string, unknown>) ?? {};
  }

  async ensureInitialized(signal?: AbortSignal): Promise<void> {
    if (this.initialized) return;
    const initRes = await this.rpc(
      'initialize',
      {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'meridian-mesh', title: 'Meridian Mesh OAW Runtime', version: '0.3.1' },
      },
      { signal }
    );
    const info = (initRes?.serverInfo as { name?: string; version?: string } | undefined) ?? {};
    this.serverInfo = info;
    await this.rpc('notifications/initialized', {}, { notification: true, signal });
    this.initialized = true;
  }

  async discoverTools(signal?: AbortSignal): Promise<McpDiscoveryResult> {
    try {
      await this.ensureInitialized(signal);
      const listRes = await this.rpc('tools/list', {}, { signal });
      const tools = Array.isArray(listRes?.tools) ? (listRes.tools as McpToolDefinition[]) : [];
      return {
        ok: true,
        endpoint: this.endpoint,
        protocolVersion: MCP_PROTOCOL_VERSION,
        serverName: this.serverInfo.name,
        serverVersion: this.serverInfo.version,
        tools,
      };
    } catch (err) {
      return {
        ok: false,
        endpoint: this.endpoint,
        protocolVersion: MCP_PROTOCOL_VERSION,
        tools: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async callTool(
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<McpToolCallResult> {
    try {
      await this.ensureInitialized(signal);
      const res = await this.rpc('tools/call', { name: toolName, arguments: args }, { signal });
      const content = Array.isArray(res?.content)
        ? (res.content as Array<{ type?: string; text?: string }>)
        : [];
      const text = content
        .map((c) => (c.type === 'text' ? c.text ?? '' : JSON.stringify(c)))
        .filter(Boolean)
        .join('\n');
      return {
        ok: !res?.isError,
        endpoint: this.endpoint,
        toolName,
        text,
        raw: res,
        isError: Boolean(res?.isError),
      };
    } catch (err) {
      return {
        ok: false,
        endpoint: this.endpoint,
        toolName,
        text: '',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
