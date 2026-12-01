import { useEffect, useRef, useState } from 'react';
import type { LoadedCallerNode } from '../runtime/engine';
import {
  createForgedDigestReceiptCopy,
  createOfflineTamperedSampleReceipt,
  createTamperedReceiptCopy,
  getSessionTrustAnchors,
  verifyImportedReceiptJson,
  type TrustedSignersInput,
} from '../runtime/receipt';
import type {
  ImportedReceiptVerificationResult,
  LiveSpecAuditReport,
  McpDiscoveryResult,
  NetworkLogEntry,
  PeerArtifactBundle,
  VerifiableReceipt,
} from '../runtime/types';
import {
  FederatedTopologyDiagram,
  type FederatedTopologyDiagramProps,
} from './FederatedTopologyDiagram';

interface ProtocolDrawerProps {
  open: boolean;
  onClose: () => void;
  callerNode: LoadedCallerNode | null;
  trustedSigners?: TrustedSignersInput | null;
  peerArtifacts: PeerArtifactBundle[];
  networkLogs: NetworkLogEntry[];
  currentReceipt: VerifiableReceipt | null;
  topologyProps: Omit<FederatedTopologyDiagramProps, 'variant'>;
  veritasQuickUrl: string;
  kestrelQuickUrl: string;
  onAuditLiveSite: (url: string) => Promise<LiveSpecAuditReport>;
  onProbeMcpEndpoint: (url: string) => Promise<McpDiscoveryResult>;
  onBindCustomPeer: (url: string) => void;
}

type DrawerTab = 'topology' | 'auditor' | 'verify' | 'json' | 'network';

export function ProtocolDrawer({
  open,
  onClose,
  callerNode,
  trustedSigners,
  peerArtifacts,
  networkLogs,
  currentReceipt,
  topologyProps,
  veritasQuickUrl,
  kestrelQuickUrl,
  onAuditLiveSite,
  onProbeMcpEndpoint,
  onBindCustomPeer,
}: ProtocolDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('topology');
  const [selectedArtifact, setSelectedArtifact] = useState<'manifest' | 'network' | 'veritas' | 'kestrel'>('manifest');
  const [auditUrl, setAuditUrl] = useState(veritasQuickUrl);
  const [auditReport, setAuditReport] = useState<LiveSpecAuditReport | null>(null);
  const [auditing, setAuditing] = useState(false);

  const [mcpUrl, setMcpUrl] = useState(() => `${callerNode?.origin ?? ''}/mcp`);
  const [mcpResult, setMcpResult] = useState<McpDiscoveryResult | null>(null);
  const [probingMcp, setProbingMcp] = useState(false);

  const [receiptJsonInput, setReceiptJsonInput] = useState('');
  const [trustedAnchorInput, setTrustedAnchorInput] = useState(
    () => trustedSigners?.trustedKeyFingerprints?.[0] ?? ''
  );
  const [trustedAnchorTouched, setTrustedAnchorTouched] = useState(false);
  const [offlineResult, setOfflineResult] = useState<ImportedReceiptVerificationResult | null>(null);
  const [verifyingOffline, setVerifyingOffline] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setAuditUrl(veritasQuickUrl);
  }, [veritasQuickUrl]);

  useEffect(() => {
    const defaultFp = trustedSigners?.trustedKeyFingerprints?.[0];
    if (defaultFp && !trustedAnchorTouched) {
      setTrustedAnchorInput(defaultFp);
    }
  }, [trustedAnchorTouched, trustedSigners]);

  useEffect(() => {
    if (callerNode?.origin) {
      setMcpUrl(`${callerNode.origin}/mcp`);
    }
  }, [callerNode?.origin]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open) return null;

  const runAudit = async (targetUrl?: string) => {
    const urlToCheck = (targetUrl ?? auditUrl).trim();
    if (!urlToCheck) return;
    setAuditUrl(urlToCheck);
    setAuditing(true);
    try {
      const report = await onAuditLiveSite(urlToCheck);
      setAuditReport(report);
    } finally {
      setAuditing(false);
    }
  };

  const resolveOfflineTrustAnchors = async (): Promise<TrustedSignersInput | undefined> => {
    const trimmed = trustedAnchorInput.trim();
    if (!trimmed) return undefined;
    const sessionAnchors = trustedSigners ?? (await getSessionTrustAnchors(callerNode?.origin));
    if (sessionAnchors.trustedKeyFingerprints?.includes(trimmed)) {
      return sessionAnchors;
    }
    if (trimmed.startsWith('{')) {
      try {
        const parsedJwk = JSON.parse(trimmed) as JsonWebKey;
        return { trustedPublicKeysJwk: [parsedJwk] };
      } catch {
        return undefined;
      }
    }
    return { trustedKeyFingerprints: [trimmed] };
  };

  const runOfflineVerify = async (rawPayload?: string) => {
    const text = rawPayload ?? receiptJsonInput;
    setVerifyingOffline(true);
    try {
      const anchors = await resolveOfflineTrustAnchors();
      const res = await verifyImportedReceiptJson(text, anchors);
      setOfflineResult(res);
    } finally {
      setVerifyingOffline(false);
    }
  };

  const handleLoadCurrentReceipt = async () => {
    if (!currentReceipt) return;
    const formatted = JSON.stringify(currentReceipt, null, 2);
    setReceiptJsonInput(formatted);
    await runOfflineVerify(formatted);
  };

  const handleLoadTamperedSample = async () => {
    const tampered = currentReceipt
      ? createTamperedReceiptCopy(currentReceipt)
      : await createOfflineTamperedSampleReceipt();
    const formatted = JSON.stringify(tampered, null, 2);
    setReceiptJsonInput(formatted);
    await runOfflineVerify(formatted);
  };

  const handleLoadForgedHashSample = async () => {
    const base = currentReceipt ?? (await createOfflineTamperedSampleReceipt());
    const forged = await createForgedDigestReceiptCopy(base, 'FAILED_CLOSED');
    const formatted = JSON.stringify(forged, null, 2);
    setReceiptJsonInput(formatted);
    await runOfflineVerify(formatted);
  };

  const handleRunMcpProbe = async () => {
    const trimmed = mcpUrl.trim();
    if (!trimmed) return;
    setProbingMcp(true);
    try {
      const res = await onProbeMcpEndpoint(trimmed);
      setMcpResult(res);
    } finally {
      setProbingMcp(false);
    }
  };

  const veritasBundle = peerArtifacts.find((p) => p.networkName.includes('veritas')) ?? peerArtifacts[0];
  const kestrelBundle = peerArtifacts.find((p) => p.networkName.includes('kestrel')) ?? peerArtifacts[1];

  const artifactJson =
    selectedArtifact === 'manifest'
      ? callerNode?.manifest
      : selectedArtifact === 'network'
        ? callerNode?.network
        : selectedArtifact === 'veritas'
          ? veritasBundle?.network ?? { note: 'Approve and run Hop 1 to fetch Veritas Compliance Peer artifact.' }
          : kestrelBundle?.network ?? { note: 'Approve and run Hop 2 to fetch Kestrel Provenance Peer artifact.' };

  const hubQuickUrl = callerNode?.baseUrl ?? './';

  return (
    <div
      className="drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="drawer-panel" aria-label="Protocol and network inspector" data-testid="protocol-drawer">
        <div className="drawer-header">
          <h2 className="panel-heading">Protocol &amp; Network Inspector</h2>
          <button type="button" className="btn" onClick={onClose} data-testid="close-protocol-drawer">
            Close
          </button>
        </div>

        <div className="drawer-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'topology'}
            className={`drawer-tab ${tab === 'topology' ? 'active' : ''}`}
            onClick={() => setTab('topology')}
          >
            Topology
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'auditor'}
            className={`drawer-tab ${tab === 'auditor' ? 'active' : ''}`}
            onClick={() => setTab('auditor')}
            data-testid="tab-spec-auditor"
          >
            Spec Auditor
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'verify'}
            className={`drawer-tab ${tab === 'verify' ? 'active' : ''}`}
            onClick={() => setTab('verify')}
            data-testid="tab-verify-receipt"
          >
            Verify Receipt
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'json'}
            className={`drawer-tab ${tab === 'json' ? 'active' : ''}`}
            onClick={() => setTab('json')}
            data-testid="tab-public-json"
          >
            Public JSON
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'network'}
            className={`drawer-tab ${tab === 'network' ? 'active' : ''}`}
            onClick={() => setTab('network')}
            data-testid="tab-network-log"
          >
            Network ({networkLogs.length})
          </button>
        </div>

        <div className="drawer-content">
          {tab === 'topology' && (
            <>
              <p className="field-hint">
                All three agent networks execute inside the visitor&apos;s browser tab with independent per-hop trust
                boundaries and destination-scoped <span className="mono">sly_data</span> isolation.
              </p>

              <FederatedTopologyDiagram {...topologyProps} variant="drawer" />

              <div className="footer-links">
                <a href="./agent-manifest.json" target="_blank" rel="noreferrer">
                  Meridian manifest
                </a>
                <a href="./peers/veritas/agent-manifest.json" target="_blank" rel="noreferrer">
                  Veritas manifest
                </a>
                <a href="./peers/kestrel/agent-manifest.json" target="_blank" rel="noreferrer">
                  Kestrel manifest
                </a>
                <a href="./links.json" target="_blank" rel="noreferrer">
                  links.json
                </a>
              </div>
            </>
          )}

          {tab === 'auditor' && (
            <>
              <p className="field-hint">
                Fetch any live Open Agentic Web site directly from your browser (<span className="mono">credentials: omit</span>)
                and audit 10 MVP Profile 0.3, A2A Agent Card, and prompt-injection checks in real time.
              </p>

              <div className="audit-quick-row" role="group" aria-label="Quick audit local mesh nodes">
                <button
                  type="button"
                  className="btn"
                  onClick={() => void runAudit(hubQuickUrl)}
                  data-testid="audit-quick-hub"
                >
                  Audit Meridian Hub
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void runAudit(veritasQuickUrl)}
                  data-testid="audit-quick-veritas"
                >
                  Audit Veritas Peer
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void runAudit(kestrelQuickUrl)}
                  data-testid="audit-quick-kestrel"
                >
                  Audit Kestrel Peer
                </button>
              </div>

              <div className="field-group">
                <label htmlFor="live-audit-url" className="field-label">
                  Site Origin or Full Peer Network URL
                </label>
                <input
                  id="live-audit-url"
                  className="field-input mono"
                  type="url"
                  value={auditUrl}
                  onChange={(e) => setAuditUrl(e.target.value)}
                  placeholder="https://peer.example/network_name"
                  data-testid="spec-auditor-url-input"
                />
              </div>

              <div className="receipt-actions">
                <button
                  type="button"
                  className="btn btn-ink"
                  onClick={() => void runAudit()}
                  disabled={auditing}
                  data-testid="run-spec-audit-btn"
                >
                  {auditing ? 'Auditing live site…' : 'Run Live Spec Audit'}
                </button>
                {auditReport && auditReport.overallStatus !== 'FAIL' && auditReport.networkName && (
                  <button
                    type="button"
                    className="btn btn-sage"
                    onClick={() => {
                      onBindCustomPeer(`${auditReport.siteBase}/${auditReport.networkName}`);
                      onClose();
                    }}
                    data-testid="bind-audited-peer-btn"
                  >
                    Bind as Hop 1 Peer
                  </button>
                )}
              </div>

              {auditReport && (
                <div
                  data-testid="spec-audit-report"
                  data-overall-status={auditReport.overallStatus}
                  data-audited-origin={auditReport.origin}
                >
                  <div className="audit-score-bar tabular">
                    <span>
                      <strong>{auditReport.overallStatus}</strong> · {auditReport.passCount} PASS /{' '}
                      {auditReport.warnCount} WARN / {auditReport.failCount} FAIL
                    </span>
                    <span className="mono">{auditReport.origin}</span>
                  </div>

                  <ul className="audit-list">
                    {auditReport.items.map((item) => (
                      <li key={item.id} className="audit-item">
                        <div className="audit-item-head">
                          <strong>{item.check}</strong>
                          <span
                            className={
                              item.status === 'PASS'
                                ? 'audit-status-pass'
                                : item.status === 'WARN'
                                  ? 'audit-status-warn'
                                  : 'audit-status-fail'
                            }
                          >
                            {item.status} ({item.specRef})
                          </span>
                        </div>
                        <span className="field-hint">{item.detail}</span>
                        {item.remediation && (
                          <p className="audit-remediation">Fix: {item.remediation}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <details className="mcp-probe-details">
                <summary>Live Streamable HTTP MCP Endpoint Probe (JSON-RPC 2.0 · 2025-06-18)</summary>
                <div className="mcp-probe-body">
                  <div className="field-group">
                    <label htmlFor="live-mcp-url" className="field-label">
                      CORS-Enabled MCP Endpoint URL
                    </label>
                    <input
                      id="live-mcp-url"
                      className="field-input mono"
                      type="url"
                      value={mcpUrl}
                      onChange={(e) => setMcpUrl(e.target.value)}
                      placeholder="https://example.org/mcp"
                      data-testid="mcp-probe-url-input"
                    />
                  </div>
                  <div className="receipt-actions">
                    <button
                      type="button"
                      className="btn"
                      disabled={probingMcp}
                      onClick={() => void handleRunMcpProbe()}
                      data-testid="run-mcp-probe-btn"
                    >
                      {probingMcp ? 'Probing MCP…' : 'Probe MCP tools/list'}
                    </button>
                  </div>
                  {mcpResult && (
                    <div
                      className={`verify-note ${mcpResult.ok ? '' : 'tampered'}`}
                      role="status"
                      data-testid="mcp-probe-result"
                    >
                      {mcpResult.ok
                        ? `MCP ${mcpResult.protocolVersion} (${mcpResult.serverName ?? 'server'}) · ${mcpResult.tools.length} tool(s): ${mcpResult.tools.map((t) => t.name).join(', ') || 'none'}`
                        : `MCP probe closed: ${mcpResult.error}`}
                    </div>
                  )}
                </div>
              </details>
            </>
          )}

          {tab === 'verify' && (
            <>
              <p className="field-hint">
                Paste any exported Meridian Mesh receipt JSON to independently verify both its canonical{' '}
                <span className="mono">SHA-256</span> digest and <span className="mono">ECDSA-P256-SHA256</span> signature offline in Web Crypto.
              </p>

              <div className="audit-quick-row" role="group" aria-label="Receipt verifier quick actions">
                <button
                  type="button"
                  className="btn"
                  disabled={!currentReceipt}
                  onClick={() => void handleLoadCurrentReceipt()}
                  data-testid="load-current-receipt-btn"
                >
                  Load Current Receipt
                </button>
                <button
                  type="button"
                  className="btn btn-tamper"
                  onClick={() => void handleLoadTamperedSample()}
                  data-testid="load-tampered-sample-btn"
                >
                  Load Tampered Sample
                </button>
                <button
                  type="button"
                  className="btn btn-tamper"
                  onClick={() => void handleLoadForgedHashSample()}
                  data-testid="load-forged-hash-sample-btn"
                >
                  Load Forged-Hash Sample
                </button>
              </div>

              <div className="field-group">
                <label htmlFor="trusted-signer-anchor" className="field-label">
                  Pinned Trusted Signer (ECDSA P-256 Fingerprint or Public JWK)
                </label>
                <input
                  id="trusted-signer-anchor"
                  className="field-input mono"
                  type="text"
                  value={trustedAnchorInput}
                  onChange={(e) => {
                    setTrustedAnchorTouched(true);
                    setTrustedAnchorInput(e.target.value);
                  }}
                  placeholder="16-char key fingerprint or public JWK JSON (required; empty fails closed)"
                  data-testid="trusted-signer-input"
                />
              </div>

              <div className="field-group">
                <label htmlFor="offline-receipt-json" className="field-label">
                  Imported Receipt JSON
                </label>
                <textarea
                  id="offline-receipt-json"
                  rows={8}
                  className="field-input verify-textarea mono"
                  value={receiptJsonInput}
                  onChange={(e) => setReceiptJsonInput(e.target.value)}
                  placeholder='{"receiptId":"rcpt-...","canonicalSha256":"..."}'
                  data-testid="verify-receipt-json-input"
                />
              </div>

              <div className="receipt-actions">
                <button
                  type="button"
                  className="btn btn-sage"
                  disabled={verifyingOffline}
                  onClick={() => void runOfflineVerify()}
                  data-testid="run-offline-verify-btn"
                >
                  {verifyingOffline ? 'Computing SHA-256…' : 'Verify Digest Offline'}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setReceiptJsonInput('');
                    setOfflineResult(null);
                  }}
                >
                  Clear
                </button>
              </div>

              {offlineResult && (
                <div
                  className={`verify-note offline-verify-card ${offlineResult.ok ? '' : 'tampered'}`}
                  role="status"
                  data-testid="offline-verify-result"
                  data-verify-status={offlineResult.status}
                >
                  <div className="audit-item-head">
                    <strong>{offlineResult.status}</strong>
                    {offlineResult.verdictId && <span className="mono">{offlineResult.verdictId}</span>}
                  </div>
                  <p className="offline-verify-msg">{offlineResult.message}</p>
                  {offlineResult.expectedSha256 && offlineResult.computedSha256 && (
                    <dl className="receipt-kv tabular offline-digest-kv">
                      <dt>Expected SHA-256</dt>
                      <dd className="mono">{offlineResult.expectedSha256}</dd>
                      <dt>Computed SHA-256</dt>
                      <dd className="mono">{offlineResult.computedSha256}</dd>
                      {offlineResult.signatureDetail && (
                        <>
                          <dt>ECDSA P-256</dt>
                          <dd className="mono">{offlineResult.signatureDetail}</dd>
                        </>
                      )}
                      {typeof offlineResult.federatedPeerCount === 'number' && (
                        <>
                          <dt>Federated peers</dt>
                          <dd className="mono">
                            {offlineResult.federatedPeerCount} peer(s), {offlineResult.findingCount ?? 0} finding(s)
                          </dd>
                        </>
                      )}
                    </dl>
                  )}
                </div>
              )}
            </>
          )}

          {tab === 'json' && (
            <>
              <div className="segmented-control" role="group" aria-label="Select protocol JSON file">
                <button
                  type="button"
                  className={`seg-btn ${selectedArtifact === 'manifest' ? 'active' : ''}`}
                  onClick={() => setSelectedArtifact('manifest')}
                >
                  manifest.json
                </button>
                <button
                  type="button"
                  className={`seg-btn ${selectedArtifact === 'network' ? 'active' : ''}`}
                  onClick={() => setSelectedArtifact('network')}
                >
                  hub.json
                </button>
                <button
                  type="button"
                  className={`seg-btn ${selectedArtifact === 'veritas' ? 'active' : ''}`}
                  onClick={() => setSelectedArtifact('veritas')}
                >
                  veritas.json
                </button>
                <button
                  type="button"
                  className={`seg-btn ${selectedArtifact === 'kestrel' ? 'active' : ''}`}
                  onClick={() => setSelectedArtifact('kestrel')}
                >
                  kestrel.json
                </button>
              </div>
              <pre className="code-block" data-testid="protocol-json-viewer">
                {JSON.stringify(artifactJson, null, 2)}
              </pre>
            </>
          )}

          {tab === 'network' && (
            <div className="findings-table-wrap">
              <table className="data-table tabular">
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Status</th>
                    <th>CORS Header</th>
                    <th>Auth Sent</th>
                    <th>Endpoint</th>
                  </tr>
                </thead>
                <tbody>
                  {networkLogs.map((log) => (
                    <tr key={log.id}>
                      <td>{log.artifactRole}</td>
                      <td>{log.status}</td>
                      <td className="mono">{log.corsHeader ?? 'same-origin'}</td>
                      <td>{log.authorizationSent ? 'Router Only' : 'None'}</td>
                      <td className="mono">{log.url}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
