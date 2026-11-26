import { useEffect, useRef, useState } from 'react';
import type { LoadedCallerNode } from '../runtime/engine';
import type {
  LiveSpecAuditReport,
  NetworkLogEntry,
  PeerArtifactBundle,
} from '../runtime/types';

interface ProtocolDrawerProps {
  open: boolean;
  onClose: () => void;
  callerNode: LoadedCallerNode | null;
  peerArtifacts: PeerArtifactBundle[];
  networkLogs: NetworkLogEntry[];
  activeRouterLabel: string;
  veritasQuickUrl: string;
  kestrelQuickUrl: string;
  onAuditLiveSite: (url: string) => Promise<LiveSpecAuditReport>;
  onBindCustomPeer: (url: string) => void;
}

type DrawerTab = 'topology' | 'auditor' | 'json' | 'network';

export function ProtocolDrawer({
  open,
  onClose,
  callerNode,
  peerArtifacts,
  networkLogs,
  activeRouterLabel,
  veritasQuickUrl,
  kestrelQuickUrl,
  onAuditLiveSite,
  onBindCustomPeer,
}: ProtocolDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('topology');
  const [selectedArtifact, setSelectedArtifact] = useState<'manifest' | 'network' | 'veritas' | 'kestrel'>('manifest');
  const [auditUrl, setAuditUrl] = useState(veritasQuickUrl);
  const [auditReport, setAuditReport] = useState<LiveSpecAuditReport | null>(null);
  const [auditing, setAuditing] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setAuditUrl(veritasQuickUrl);
  }, [veritasQuickUrl]);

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
            3-Node Topology
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'auditor'}
            className={`drawer-tab ${tab === 'auditor' ? 'active' : ''}`}
            onClick={() => setTab('auditor')}
            data-testid="tab-spec-auditor"
          >
            Live Spec Auditor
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
            Network &amp; CORS ({networkLogs.length})
          </button>
        </div>

        <div className="drawer-content">
          {tab === 'topology' && (
            <>
              <p className="field-hint">
                All three agent networks execute inside the visitor&apos;s browser tab with independent per-hop trust
                boundaries and destination-scoped sly_data isolation.
              </p>

              <svg
                className="topology-svg"
                viewBox="0 0 640 356"
                role="img"
                aria-label="Meridian Mesh 3-node multi-hop Open Agentic Web topology diagram"
              >
                <rect x="0" y="0" width="640" height="356" fill="#FAF8F4" />

                {/* Node 1: Meridian Hub */}
                <rect x="16" y="20" width="182" height="220" fill="#FDFBF7" stroke="#1E1B18" strokeWidth="1.5" />
                <rect x="16" y="20" width="182" height="6" fill="#1E1B18" />
                <text x="26" y="46" fill="#1E1B18" fontSize="12" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
                  1. Meridian Hub
                </text>
                <rect x="26" y="60" width="162" height="34" fill="#F1EDE4" stroke="#DCD6CB" />
                <text x="34" y="81" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
                  meridian_orchestrator
                </text>
                <rect x="26" y="102" width="162" height="34" fill="#F1EDE4" stroke="#DCD6CB" />
                <text x="34" y="123" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
                  evidence_synthesizer
                </text>
                <rect x="26" y="144" width="162" height="34" fill="#F1EDE4" stroke="#DCD6CB" />
                <text x="34" y="165" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
                  policy_guard
                </text>
                <text x="26" y="204" fill="#B03A1C" fontSize="10" fontFamily="IBM Plex Mono, monospace">
                  blocks caller secrets
                </text>
                <text x="26" y="220" fill="#5E564D" fontSize="10" fontFamily="Space Grotesk, sans-serif">
                  Caller Origin (Tab)
                </text>

                {/* Hop 1 Boundary */}
                <line x1="216" y1="20" x2="216" y2="240" stroke="#C94A29" strokeWidth="2" strokeDasharray="5 4" />
                <rect x="199" y="100" width="34" height="40" fill="#B03A1C" />
                <text x="216" y="117" textAnchor="middle" fill="#FDFBF7" fontSize="9" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
                  HOP 1
                </text>
                <text x="216" y="131" textAnchor="middle" fill="#FDFBF7" fontSize="8.5" fontFamily="Space Grotesk, sans-serif">
                  GATE
                </text>

                {/* Node 2: Veritas Peer */}
                <rect x="234" y="20" width="176" height="220" fill="#FDFBF7" stroke="#D99B26" strokeWidth="1.5" />
                <rect x="234" y="20" width="176" height="6" fill="#D99B26" />
                <text x="244" y="46" fill="#1E1B18" fontSize="12" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
                  2. Veritas Peer
                </text>
                <rect x="244" y="60" width="156" height="42" fill="#FBF4E2" stroke="#D99B26" />
                <text x="252" y="85" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
                  veritas_auditor
                </text>
                <rect x="244" y="112" width="156" height="42" fill="#FBF4E2" stroke="#D99B26" />
                <text x="252" y="137" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
                  clause_checker
                </text>
                <text x="244" y="182" fill="#3D6B52" fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
                  allow: audit_scope,
                </text>
                <text x="244" y="196" fill="#3D6B52" fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
                  jurisdiction
                </text>
                <text x="244" y="220" fill="#5E564D" fontSize="10" fontFamily="Space Grotesk, sans-serif">
                  Origin 2 · CORS GET
                </text>

                {/* Hop 2 Boundary */}
                <line x1="428" y1="20" x2="428" y2="240" stroke="#C94A29" strokeWidth="2" strokeDasharray="5 4" />
                <rect x="411" y="100" width="34" height="40" fill="#B03A1C" />
                <text x="428" y="117" textAnchor="middle" fill="#FDFBF7" fontSize="9" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
                  HOP 2
                </text>
                <text x="428" y="131" textAnchor="middle" fill="#FDFBF7" fontSize="8.5" fontFamily="Space Grotesk, sans-serif">
                  GATE
                </text>

                {/* Node 3: Kestrel Peer */}
                <rect x="446" y="20" width="178" height="220" fill="#FDFBF7" stroke="#3D6B52" strokeWidth="1.5" />
                <rect x="446" y="20" width="178" height="6" fill="#3D6B52" />
                <text x="456" y="46" fill="#1E1B18" fontSize="12" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
                  3. Kestrel Peer
                </text>
                <rect x="456" y="60" width="158" height="42" fill="#EDF4F0" stroke="#3D6B52" />
                <text x="464" y="85" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
                  kestrel_attestor
                </text>
                <rect x="456" y="112" width="158" height="42" fill="#EDF4F0" stroke="#3D6B52" />
                <text x="464" y="137" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
                  sbom_verifier
                </text>
                <text x="456" y="182" fill="#3D6B52" fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
                  allow: artifact_hash,
                </text>
                <text x="456" y="196" fill="#3D6B52" fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
                  sbom_format
                </text>
                <text x="456" y="220" fill="#5E564D" fontSize="10" fontFamily="Space Grotesk, sans-serif">
                  Origin 3 · CORS GET
                </text>

                {/* Unified Router Isolation Floor */}
                <rect x="16" y="264" width="608" height="72" fill="#EDF4F0" stroke="#3D6B52" strokeWidth="1.5" />
                <text x="32" y="292" fill="#1E1B18" fontSize="12" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
                  Visitor-Owned Browser Runtime &amp; Active Router: {activeRouterLabel}
                </text>
                <text x="32" y="314" fill="#3D6B52" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
                  All 3 networks run locally; peer routers ignored; BYOK key stays on caller router
                </text>
              </svg>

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
                and audit 8 MVP Profile 0.3 conformance checks in real time.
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
