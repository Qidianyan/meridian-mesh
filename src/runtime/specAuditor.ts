import { scanAgentCardForInjection, scanNetworkForInjection } from './injectionGuard';
import { sha256Hex } from './receipt';
import { buildPeerPublicFetchInit } from './slyData';
import type {
  AgentCardMetadata,
  AgentManifest,
  AgentNetworkDefinition,
  LinksMap,
  LiveSpecAuditItem,
  LiveSpecAuditReport,
} from './types';
import {
  expandNetworkConfig,
  findExactManifestNetwork,
  validateManifest,
  validateNetworkDefinition,
} from './validator';

function resolveSiteBaseAndNetwork(
  rawInput: string,
  fallbackBase: string
): { targetUrl: string; siteBase: string; origin: string; requestedNetwork: string | null } {
  const trimmed = rawInput.trim();
  const parsed = new URL(trimmed, fallbackBase);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported protocol '${parsed.protocol}'. Use http:// (loopback) or https://.`);
  }
  const cleanHref = `${parsed.origin}${parsed.pathname}`;

  if (parsed.pathname.endsWith('/agent-manifest.json')) {
    const siteBase = cleanHref.replace(/\/agent-manifest\.json$/, '');
    return { targetUrl: cleanHref, siteBase, origin: parsed.origin, requestedNetwork: null };
  }
  if (parsed.pathname === '/' || parsed.pathname.endsWith('/')) {
    const siteBase = cleanHref.replace(/\/+$/, '');
    return { targetUrl: cleanHref, siteBase, origin: parsed.origin, requestedNetwork: null };
  }

  const segs = parsed.pathname.split('/').filter(Boolean);
  const last = segs[segs.length - 1] ?? '';
  if (last && !last.includes('.')) {
    const siteBase = new URL('./', parsed).href.replace(/\/$/, '');
    return { targetUrl: cleanHref, siteBase, origin: parsed.origin, requestedNetwork: last };
  }
  const siteBase = new URL('./', parsed).href.replace(/\/$/, '');
  return { targetUrl: cleanHref, siteBase, origin: parsed.origin, requestedNetwork: null };
}

export async function runLiveSpecAudit(
  rawUrl: string,
  options?: { baseUrl?: string; fetchImpl?: typeof fetch; signal?: AbortSignal }
): Promise<LiveSpecAuditReport> {
  const auditedAt = new Date().toISOString();
  const fallbackBase =
    options?.baseUrl ??
    (typeof window !== 'undefined' ? new URL('./', window.location.href).href : 'http://127.0.0.1:4173/');
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const items: LiveSpecAuditItem[] = [];

  const withSignal = (): RequestInit => {
    const baseInit = buildPeerPublicFetchInit();
    return options?.signal ? { ...baseInit, signal: options.signal } : baseInit;
  };

  let resolved: ReturnType<typeof resolveSiteBaseAndNetwork>;
  try {
    resolved = resolveSiteBaseAndNetwork(rawUrl, fallbackBase);
  } catch (err) {
    items.push({
      id: 'URL_SYNTAX',
      check: 'Target URL syntax & protocol',
      specRef: 'MVP 0.3 §3.2',
      status: 'FAIL',
      detail: err instanceof Error ? err.message : String(err),
      remediation: 'Provide an HTTPS site origin or full peer network URL (loopback HTTP allowed locally).',
    });
    return {
      targetUrl: rawUrl,
      siteBase: rawUrl,
      origin: 'invalid',
      networkName: null,
      auditedAt,
      passCount: 0,
      warnCount: 0,
      failCount: 1,
      overallStatus: 'FAIL',
      corsHeader: null,
      items,
    };
  }

  const manifestUrl = `${resolved.siteBase}/agent-manifest.json`;
  let manifestResp: Response;
  try {
    manifestResp = await fetchImpl(manifestUrl, withSignal());
  } catch (err) {
    items.push({
      id: 'MANIFEST_FETCH',
      check: 'agent-manifest.json CORS retrieval',
      specRef: 'MVP 0.3 §3.3 & §3.4',
      status: 'FAIL',
      detail: `Browser fetch failed (${manifestUrl}): ${err instanceof Error ? err.message : String(err)}`,
      remediation: 'Ensure the host serves /agent-manifest.json over HTTPS with Access-Control-Allow-Origin: *.',
    });
    return {
      targetUrl: resolved.targetUrl,
      siteBase: resolved.siteBase,
      origin: resolved.origin,
      networkName: resolved.requestedNetwork,
      auditedAt,
      passCount: 0,
      warnCount: 0,
      failCount: 1,
      overallStatus: 'FAIL',
      corsHeader: null,
      items,
    };
  }

  const corsHeader = manifestResp.headers.get('access-control-allow-origin');
  const manifestText = await manifestResp.text();
  const manifestSha256 = await sha256Hex(manifestText);

  if (!manifestResp.ok) {
    items.push({
      id: 'MANIFEST_FETCH',
      check: 'agent-manifest.json HTTP availability',
      specRef: 'MVP 0.3 §3.3',
      status: 'FAIL',
      detail: `Returned HTTP ${manifestResp.status} from ${manifestUrl}.`,
      remediation: 'Publish a public JSON agent-manifest.json at the site base path.',
    });
    return buildReport(resolved, auditedAt, corsHeader, items, manifestSha256);
  }

  let manifest: AgentManifest;
  try {
    manifest = JSON.parse(manifestText) as AgentManifest;
    items.push({
      id: 'MANIFEST_FETCH',
      check: 'agent-manifest.json HTTP 200 & JSON parse',
      specRef: 'MVP 0.3 §3.3',
      status: 'PASS',
      detail: `Fetched cleanly with credentials: omit (SHA-256 ${manifestSha256.slice(0, 14)}…).`,
    });
  } catch (err) {
    items.push({
      id: 'MANIFEST_FETCH',
      check: 'agent-manifest.json JSON parse',
      specRef: 'MVP 0.3 §3.3',
      status: 'FAIL',
      detail: `Invalid JSON payload: ${err instanceof Error ? err.message : String(err)}`,
      remediation: 'Return valid UTF-8 application/json for agent-manifest.json.',
    });
    return buildReport(resolved, auditedAt, corsHeader, items, manifestSha256);
  }

  // 2. CORS check
  const callerOrigin = new URL(fallbackBase).origin;
  const sameOrigin = resolved.origin === callerOrigin;
  if (corsHeader === '*' || (corsHeader && corsHeader.trim() === callerOrigin)) {
    items.push({
      id: 'CORS_HEADER',
      check: 'Cross-origin CORS header (Access-Control-Allow-Origin)',
      specRef: 'MVP 0.3 §3.4',
      status: 'PASS',
      detail: `Access-Control-Allow-Origin: ${corsHeader}`,
    });
  } else if (!sameOrigin && manifestResp.type === 'cors') {
    items.push({
      id: 'CORS_HEADER',
      check: 'Cross-origin CORS header (Access-Control-Allow-Origin)',
      specRef: 'MVP 0.3 §3.4',
      status: 'PASS',
      detail:
        'Cross-origin CORS allowance verified by browser fetch (response.type: cors; ACAO omitted from Access-Control-Expose-Headers).',
    });
  } else if (sameOrigin) {
    items.push({
      id: 'CORS_HEADER',
      check: 'Cross-origin CORS header (Access-Control-Allow-Origin)',
      specRef: 'MVP 0.3 §3.4',
      status: 'WARN',
      detail: 'No ACAO header observed on same-origin response; external origins require ACAO: *.',
      remediation: 'Add Access-Control-Allow-Origin: * on agent-manifest.json, *.network.json, and links.json.',
    });
  } else {
    items.push({
      id: 'CORS_HEADER',
      check: 'Cross-origin CORS header (Access-Control-Allow-Origin)',
      specRef: 'MVP 0.3 §3.4',
      status: 'FAIL',
      detail: `Missing or restrictive Access-Control-Allow-Origin (${corsHeader ?? 'absent'}).`,
      remediation: 'Configure static host _headers to send Access-Control-Allow-Origin: * on public artifacts.',
    });
  }

  // 3. Manifest Schema
  const manifestValidation = validateManifest(manifest);
  items.push({
    id: 'MANIFEST_SCHEMA',
    check: 'Manifest schema & network declarations',
    specRef: 'MVP 0.3 §1 & §3.3',
    status: manifestValidation.valid ? 'PASS' : 'FAIL',
    detail: manifestValidation.valid
      ? `Valid manifest for "${manifest.brand || 'Unnamed Site'}" (${manifest.networks.length} network, peer_policy: ${manifest.peer_policy?.mode ?? 'closed'}).`
      : manifestValidation.errors.join(' | '),
    remediation: manifestValidation.valid
      ? undefined
      : 'Include non-empty networks[] with name, front_man, and hocon plus actions.version=1 if declaring actions.',
  });

  const entry = resolved.requestedNetwork
    ? findExactManifestNetwork(manifest, resolved.requestedNetwork)
    : manifest.networks?.[0] ?? null;

  if (!entry) {
    items.push({
      id: 'NETWORK_GRAPH',
      check: 'Exact network lookup & Neuro SAN graph validation',
      specRef: 'MVP 0.3 §2.1 & §3.2',
      status: 'FAIL',
      detail: resolved.requestedNetwork
        ? `Manifest does not list exact network '${resolved.requestedNetwork}'.`
        : 'Manifest declares no networks to validate.',
      remediation: 'Publish the requested network name in agent-manifest.json networks[].',
    });
    return buildReport(resolved, auditedAt, corsHeader, items, manifestSha256);
  }

  // 4. Fetch & validate .network.json + commondefs
  let networkSha256: string | undefined;
  let parsedNetwork: AgentNetworkDefinition | null = null;
  const netUrl = new URL(entry.hocon, `${resolved.siteBase}/`).href;
  try {
    const netResp = await fetchImpl(netUrl, withSignal());
    const netText = await netResp.text();
    networkSha256 = await sha256Hex(netText);
    if (!netResp.ok) {
      items.push({
        id: 'NETWORK_GRAPH',
        check: 'Neuro SAN .network.json & commondefs validation',
        specRef: 'MVP 0.3 §2.1 & §3.1',
        status: 'FAIL',
        detail: `Network definition ${netUrl} returned HTTP ${netResp.status}.`,
        remediation: 'Ensure manifest networks[].hocon resolves to a public HTTP 200 JSON network file.',
      });
    } else {
      const rawNet = JSON.parse(netText) as AgentNetworkDefinition;
      const report = validateNetworkDefinition(rawNet);
      parsedNetwork = expandNetworkConfig(rawNet);
      const hasUnexpandedTokens = parsedNetwork.tools.some((a) =>
        /\{[A-Za-z0-9_]+\}/.test(a.instructions ?? '')
      );
      items.push({
        id: 'NETWORK_GRAPH',
        check: 'Neuro SAN .network.json & commondefs validation',
        specRef: 'MVP 0.3 §2.1 & §3.1',
        status: report.valid && !hasUnexpandedTokens ? 'PASS' : report.valid ? 'WARN' : 'FAIL',
        detail: report.valid
          ? `Validated ${parsedNetwork.tools.length} agent(s), front_man='${report.frontMan}', max_steps=${parsedNetwork.max_steps ?? 'default'}${hasUnexpandedTokens ? ' (unresolved placeholder tokens remain)' : ''}.`
          : report.errors.join(' | '),
        remediation: report.valid
          ? hasUnexpandedTokens
            ? 'Define all {token} keys in commondefs.replacement_strings.'
            : undefined
          : 'Fix duplicate names, missing instructions, or dangling tool references before publishing.',
      });
    }
  } catch (err) {
    items.push({
      id: 'NETWORK_GRAPH',
      check: 'Neuro SAN .network.json & commondefs validation',
      specRef: 'MVP 0.3 §2.1 & §3.1',
      status: 'FAIL',
      detail: `Failed to fetch or parse ${netUrl}: ${err instanceof Error ? err.message : String(err)}`,
      remediation: 'Serve a valid resolved JSON network document with CORS enabled.',
    });
  }

  // 5. links.json check
  try {
    const linksResp = await fetchImpl(`${resolved.siteBase}/links.json`, withSignal());
    if (linksResp.ok) {
      const linksDoc = (await linksResp.json()) as Partial<LinksMap>;
      const validVersion = linksDoc.version === 1 && typeof linksDoc.networks === 'object';
      const boundCount = Object.keys(linksDoc.networks?.[entry.name] ?? {}).length;
      items.push({
        id: 'LINKS_MAP',
        check: 'links.json peer-network binding map',
        specRef: 'MVP 0.3 §3.3',
        status: validVersion ? 'PASS' : 'WARN',
        detail: validVersion
          ? `links.json v1 present (${boundCount} bound peer link${boundCount === 1 ? '' : 's'}).`
          : 'links.json present but missing version: 1 or networks map.',
        remediation: validVersion ? undefined : 'Set {"version":1,"networks":{...}} in links.json.',
      });
    } else {
      items.push({
        id: 'LINKS_MAP',
        check: 'links.json peer-network binding map',
        specRef: 'MVP 0.3 §3.3',
        status: 'WARN',
        detail: `links.json returned HTTP ${linksResp.status} (optional for leaf peers with zero outbound links).`,
        remediation: 'Publish links.json when binding symbolic peer-network link slots.',
      });
    }
  } catch {
    items.push({
      id: 'LINKS_MAP',
      check: 'links.json peer-network binding map',
      specRef: 'MVP 0.3 §3.3',
      status: 'WARN',
      detail: 'links.json could not be fetched.',
      remediation: 'Publish links.json with Access-Control-Allow-Origin: * if declaring external link slots.',
    });
  }

  // 6. sly_data boundary hygiene
  const hasWildcardSly = (parsedNetwork?.tools ?? []).some((a) => {
    const flatDown = a.allow?.to_downstream?.sly_data ?? [];
    const byDestDown = Object.values(a.allow?.to_downstream?.by_destination ?? {}).flat();
    const up = a.allow?.to_upstream?.sly_data ?? [];
    return flatDown.includes('*') || byDestDown.includes('*') || up.includes('*');
  });
  const slyPolicyDefault = manifest.peer_policy?.sly_data_default ?? 'deny';
  items.push({
    id: 'SLY_DATA_HYGIENE',
    check: 'Private context (sly_data) deny-by-default firewall',
    specRef: 'MVP 0.3 §2.1 & §5',
    status: hasWildcardSly || slyPolicyDefault !== 'deny' ? 'FAIL' : 'PASS',
    detail: hasWildcardSly
      ? 'Wildcard "*" found in allow.to_downstream.sly_data (unsafe cross-origin leakage).'
      : `Deny-by-default active (${slyPolicyDefault}); explicit per-field allowlist enforced without wildcards.`,
    remediation: hasWildcardSly
      ? 'Replace "*" with explicit destination-scoped field names in allow.to_downstream.'
      : undefined,
  });

  // 7. Pluggable Inference / BYOK disclosure
  const routerUrl = manifest.llm_router?.base_url ?? '';
  const hasByok = Boolean(manifest.llm_router?.byok_router || manifest.deployment?.direct_byok);
  items.push({
    id: 'INFERENCE_ROUTER',
    check: 'Pluggable inference & BYOK router metadata',
    specRef: 'MVP 0.3 §4',
    status: routerUrl ? 'PASS' : 'WARN',
    detail: routerUrl
      ? `Declares router ${routerUrl} (${hasByok ? 'BYOK-compatible' : 'default router only'}).`
      : 'No llm_router.base_url declared in agent-manifest.json.',
    remediation: routerUrl ? undefined : 'Declare llm_router.base_url and byok_router in agent-manifest.json.',
  });

  // 8. Discovery (.well-known/nsdeploy.json) & Action Bridge check
  try {
    const wellKnownResp = await fetchImpl(
      `${resolved.siteBase}/.well-known/nsdeploy.json`,
      withSignal()
    );
    const bridgePath = manifest.actions?.bridge;
    let bridgeOk = true;
    if (bridgePath) {
      const bridgeUrl = new URL(bridgePath, `${resolved.siteBase}/`).href;
      const bResp = await fetchImpl(bridgeUrl, withSignal());
      bridgeOk = bResp.ok;
    }
    items.push({
      id: 'DISCOVERY_BRIDGE',
      check: '.well-known/nsdeploy.json & action bridge reachability',
      specRef: 'MVP 0.3 §3.3',
      status: wellKnownResp.ok && bridgeOk ? 'PASS' : bridgeOk ? 'WARN' : 'FAIL',
      detail: `Discovery .well-known: HTTP ${wellKnownResp.status}; action bridge: ${bridgePath ? (bridgeOk ? 'HTTP 200' : 'unreachable') : 'not declared'}.`,
      remediation:
        wellKnownResp.ok && bridgeOk
          ? undefined
          : 'Publish .well-known/nsdeploy.json and verify actions.bridge resolves to HTTP 200 without X-Frame-Options.',
    });
  } catch {
    items.push({
      id: 'DISCOVERY_BRIDGE',
      check: '.well-known/nsdeploy.json & action bridge reachability',
      specRef: 'MVP 0.3 §3.3',
      status: 'WARN',
      detail: 'Optional .well-known discovery or bridge probe failed over CORS.',
      remediation: 'Serve .well-known/nsdeploy.json and bridge/action-bridge.html with public GET access.',
    });
  }

  // 9. Prompt-Injection Hygiene on Untrusted Peer Instructions (MVP 0.3 §5)
  if (parsedNetwork) {
    const inj = scanNetworkForInjection(parsedNetwork);
    items.push({
      id: 'PROMPT_INJECTION_HYGIENE',
      check: 'Untrusted instruction prompt-injection shield',
      specRef: 'MVP 0.3 §5',
      status: inj.clean ? 'PASS' : 'FAIL',
      detail: inj.clean
        ? `Scanned ${inj.scannedFields} declarative instruction/schema field(s); 0 override or credential-exfiltration patterns.`
        : `Blocked ${inj.findings.length} untrusted instruction hijack pattern(s): ${inj.findings.map((f) => `${f.ruleId}@${f.location}`).join(', ')}.`,
      remediation: inj.clean
        ? undefined
        : 'Remove instruction-override, secret-exfiltration, or hidden Unicode directives from peer agent instructions.',
    });
  } else {
    items.push({
      id: 'PROMPT_INJECTION_HYGIENE',
      check: 'Untrusted instruction prompt-injection shield',
      specRef: 'MVP 0.3 §5',
      status: 'FAIL',
      detail: 'Cannot scan network instructions because .network.json could not be parsed.',
      remediation: 'Publish a valid .network.json definition.',
    });
  }

  // 10. A2A Agent Card Discovery (/.well-known/agent-card.json, MVP 0.3 §3.3 & §7)
  try {
    const cardResp = await fetchImpl(
      `${resolved.siteBase}/.well-known/agent-card.json`,
      withSignal()
    );
    if (cardResp.ok) {
      const card = (await cardResp.json()) as Partial<AgentCardMetadata>;
      const validCard =
        typeof card.name === 'string' &&
        card.name.trim().length > 0 &&
        Array.isArray(card.skills) &&
        card.skills.length > 0;
      const cardInj = validCard ? scanAgentCardForInjection(card as AgentCardMetadata) : { clean: true, findings: [] };
      items.push({
        id: 'A2A_AGENT_CARD',
        check: 'A2A Agent Card discovery (/.well-known/agent-card.json)',
        specRef: 'MVP 0.3 §3.3 & §7',
        status: validCard && cardInj.clean ? 'PASS' : !cardInj.clean ? 'FAIL' : 'WARN',
        detail:
          validCard && cardInj.clean
            ? `Published A2A Agent Card "${card.name}" (${card.skills!.length} skill(s), v${card.version ?? '0.3'}).`
            : !cardInj.clean
              ? 'Unsafe injection directive detected inside A2A Agent Card.'
              : 'agent-card.json present but missing name or skills[].',
        remediation:
          validCard && cardInj.clean
            ? undefined
            : 'Publish valid name, version, capabilities, and skills[] in /.well-known/agent-card.json.',
      });
    } else {
      items.push({
        id: 'A2A_AGENT_CARD',
        check: 'A2A Agent Card discovery (/.well-known/agent-card.json)',
        specRef: 'MVP 0.3 §3.3 & §7',
        status: 'WARN',
        detail: `/.well-known/agent-card.json returned HTTP ${cardResp.status} (optional A2A interoperability card).`,
        remediation: 'Publish /.well-known/agent-card.json with Access-Control-Allow-Origin: * for A2A discovery.',
      });
    }
  } catch {
    items.push({
      id: 'A2A_AGENT_CARD',
      check: 'A2A Agent Card discovery (/.well-known/agent-card.json)',
      specRef: 'MVP 0.3 §3.3 & §7',
      status: 'WARN',
      detail: 'Optional A2A /.well-known/agent-card.json unreachable over CORS.',
      remediation: 'Serve /.well-known/agent-card.json with public CORS headers.',
    });
  }

  return buildReport(
    { ...resolved, requestedNetwork: entry.name },
    auditedAt,
    corsHeader,
    items,
    manifestSha256,
    networkSha256
  );
}

function buildReport(
  resolved: { targetUrl: string; siteBase: string; origin: string; requestedNetwork: string | null },
  auditedAt: string,
  corsHeader: string | null,
  items: LiveSpecAuditItem[],
  manifestSha256?: string,
  networkSha256?: string
): LiveSpecAuditReport {
  const passCount = items.filter((i) => i.status === 'PASS').length;
  const warnCount = items.filter((i) => i.status === 'WARN').length;
  const failCount = items.filter((i) => i.status === 'FAIL').length;
  const overallStatus = failCount > 0 ? 'FAIL' : warnCount > 0 ? 'WARN' : 'PASS';

  return {
    targetUrl: resolved.targetUrl,
    siteBase: resolved.siteBase,
    origin: resolved.origin,
    networkName: resolved.requestedNetwork,
    auditedAt,
    passCount,
    warnCount,
    failCount,
    overallStatus,
    corsHeader,
    manifestSha256,
    networkSha256,
    items,
  };
}
