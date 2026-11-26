import { useEffect, useRef, useState } from 'react';
import type { CustomPeerInspection, LoadedCallerNode } from '../runtime/engine';
import type { AgentManifest, AgentNetworkDefinition, NetworkLogEntry } from '../runtime/types';

interface ProtocolDrawerProps {
  open: boolean;
  onClose: () => void;
  callerNode: LoadedCallerNode | null;
  peerManifest?: AgentManifest;
  peerNetwork?: AgentNetworkDefinition;
  networkLogs: NetworkLogEntry[];
  activeRouterLabel: string;
  onInspectCustomPeer: (url: string) => Promise<CustomPeerInspection>;
  onBindCustomPeer: (url: string) => void;
}

type DrawerTab = 'topology' | 'json' | 'network' | 'inspect';

export function ProtocolDrawer({
  open,
  onClose,
  callerNode,
  peerManifest,
  peerNetwork,
  networkLogs,
  activeRouterLabel,
  onInspectCustomPeer,
  onBindCustomPeer,
}: ProtocolDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('topology');
  const [selectedArtifact, setSelectedArtifact] = useState<'manifest' | 'network' | 'links' | 'peer'>('manifest');
  const [probeUrl, setProbeUrl] = useState('http://localhost:4174/veritas_compliance_peer');
  const [inspection, setInspection] = useState<CustomPeerInspection | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open) return null;

  const handleInspect = async () => {
    setInspecting(true);
    try {
      const res = await onInspectCustomPeer(probeUrl);
      setInspection(res);
    } finally {
      setInspecting(false);
    }
  };

  const artifactJson =
    selectedArtifact === 'manifest'
      ? callerNode?.manifest
      : selectedArtifact === 'network'
        ? callerNode?.network
        : selectedArtifact === 'links'
          ? callerNode?.links
          : peerNetwork ?? peerManifest ?? { note: 'Approve and run the mesh once to fetch the live peer artifact.' };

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
            Live Topology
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
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'inspect'}
            className={`drawer-tab ${tab === 'inspect' ? 'active' : ''}`}
            onClick={() => setTab('inspect')}
            data-testid="tab-inspect-peer"
          >
            Inspect Peer URL
          </button>
        </div>

        <div className="drawer-content">
          {tab === 'topology' && (
            <>
              <p className="field-hint">
                Both agent graphs execute inside the visitor&apos;s browser tab. BYOK inference traffic is strictly
                isolated from peer HTTP fetches.
              </p>

              <svg
                className="topology-svg"
                viewBox="0 0 620 340"
                role="img"
                aria-label="Meridian Mesh dual-node Open Agentic Web topology diagram"
              >
                <rect x="0" y="0" width="620" height="340" fill="#FAF8F4" />
                {/* Caller Box */}
                <rect x="20" y="24" width="245" height="205" fill="#FFFFFF" stroke="#1E1B18" strokeWidth="1.5" />
                <rect x="20" y="24" width="245" height="6" fill="#1E1B18" />
                <text x="34" y="52" fill="#1E1B18" fontSize="13" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
                  Meridian Research Hub (Caller)
                </text>
                <rect x="34" y="68" width="217" height="36" fill="#F1EDE4" stroke="#DCD6CB" />
                <text x="44" y="90" fill="#1E1B18" fontSize="12" fontFamily="IBM Plex Mono, monospace">
                  meridian_orchestrator
                </text>
                <rect x="34" y="114" width="217" height="36" fill="#F1EDE4" stroke="#DCD6CB" />
                <text x="44" y="136" fill="#1E1B18" fontSize="12" fontFamily="IBM Plex Mono, monospace">
                  evidence_synthesizer
                </text>
                <rect x="34" y="160" width="217" height="36" fill="#F1EDE4" stroke="#DCD6CB" />
                <text x="44" y="182" fill="#1E1B18" fontSize="12" fontFamily="IBM Plex Mono, monospace">
                  policy_guard (sly_data)
                </text>

                {/* Trust Boundary Bar */}
                <line x1="310" y1="20" x2="310" y2="236" stroke="#C94A29" strokeWidth="2.5" strokeDasharray="6 4" />
                <rect x="275" y="102" width="70" height="44" fill="#C94A29" />
                <text x="310" y="121" textAnchor="middle" fill="#FFFFFF" fontSize="10" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
                  TRUST
                </text>
                <text x="310" y="135" textAnchor="middle" fill="#FFFFFF" fontSize="10" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
                  CONSENT
                </text>

                {/* Peer Box */}
                <rect x="355" y="24" width="245" height="205" fill="#FFFFFF" stroke="#D99B26" strokeWidth="1.5" />
                <rect x="355" y="24" width="245" height="6" fill="#D99B26" />
                <text x="369" y="52" fill="#1E1B18" fontSize="13" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
                  Veritas Compliance Peer
                </text>
                <rect x="369" y="68" width="217" height="44" fill="#FBF4E2" stroke="#D99B26" />
                <text x="379" y="94" fill="#1E1B18" fontSize="12" fontFamily="IBM Plex Mono, monospace">
                  veritas_auditor (front)
                </text>
                <rect x="369" y="124" width="217" height="44" fill="#FBF4E2" stroke="#D99B26" />
                <text x="379" y="150" fill="#1E1B18" fontSize="12" fontFamily="IBM Plex Mono, monospace">
                  clause_checker (internal)
                </text>
                <text x="369" y="205" fill="#5E564D" fontSize="11" fontFamily="Space Grotesk, sans-serif">
                  CORS GET only · Zero caller BYOK key
                </text>

                {/* Active Router Bar */}
                <rect x="20" y="258" width="580" height="58" fill="#EDF4F0" stroke="#3D6B52" strokeWidth="1.5" />
                <text x="36" y="282" fill="#1E1B18" fontSize="12" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
                  Visitor-Owned Browser Runtime &amp; Active Router: {activeRouterLabel}
                </text>
                <text x="36" y="302" fill="#3D6B52" fontSize="11" fontFamily="IBM Plex Mono, monospace">
                  Both caller &amp; peer execute locally · BYOK key sent ONLY to selected router
                </text>
              </svg>

              <div className="footer-links">
                <a href="./agent-manifest.json" target="_blank" rel="noreferrer">
                  Open agent-manifest.json
                </a>
                <a href="./meridian_research_hub.network.json" target="_blank" rel="noreferrer">
                  Open .network.json
                </a>
                <a href="./links.json" target="_blank" rel="noreferrer">
                  Open links.json
                </a>
                <a href="./peers/veritas/agent-manifest.json" target="_blank" rel="noreferrer">
                  Open Veritas Peer manifest
                </a>
              </div>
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
                  network.json
                </button>
                <button
                  type="button"
                  className={`seg-btn ${selectedArtifact === 'links' ? 'active' : ''}`}
                  onClick={() => setSelectedArtifact('links')}
                >
                  links.json
                </button>
                <button
                  type="button"
                  className={`seg-btn ${selectedArtifact === 'peer' ? 'active' : ''}`}
                  onClick={() => setSelectedArtifact('peer')}
                >
                  peer.json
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

          {tab === 'inspect' && (
            <>
              <div className="field-group">
                <label htmlFor="custom-peer-url" className="field-label">
                  External Open Agentic Web Peer URL
                </label>
                <input
                  id="custom-peer-url"
                  className="field-input mono"
                  type="url"
                  value={probeUrl}
                  onChange={(e) => setProbeUrl(e.target.value)}
                  placeholder="https://peer.example/network_name"
                  data-testid="custom-peer-url-input"
                />
                <p className="field-hint">
                  Enter any MVP Profile 0.3 peer network URL (site base + exact network name) to verify CORS,
                  manifest schema, and Neuro SAN graph validity live from your browser.
                </p>
              </div>

              <div className="receipt-actions">
                <button
                  type="button"
                  className="btn btn-ink"
                  onClick={handleInspect}
                  disabled={inspecting}
                  data-testid="inspect-peer-btn"
                >
                  {inspecting ? 'Validating peer…' : 'Fetch & Validate Peer'}
                </button>
                {inspection?.ok && (
                  <button
                    type="button"
                    className="btn btn-sage"
                    onClick={() => {
                      onBindCustomPeer(inspection.targetUrl);
                      onClose();
                    }}
                  >
                    Bind as Active Peer
                  </button>
                )}
              </div>

              {inspection && (
                <pre className="code-block" data-testid="custom-peer-result">
                  {JSON.stringify(inspection, null, 2)}
                </pre>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
