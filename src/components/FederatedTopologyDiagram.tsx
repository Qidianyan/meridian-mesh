export type TopologyRuntimeStatus =
  | 'idle'
  | 'awaiting-consent'
  | 'running'
  | 'verified'
  | 'partial'
  | 'declined'
  | 'tampered'
  | 'error';

export interface FederatedTopologyDiagramProps {
  status: TopologyRuntimeStatus;
  activeHop?: number | null;
  callerOrigin: string;
  veritasOrigin: string;
  kestrelOrigin: string;
  veritasKeys: string[];
  kestrelKeys: string[];
  activeRouterLabel: string;
  receiptDigest?: string | null;
  hop1Status?: 'pending' | 'prompting' | 'verified' | 'declined' | 'error';
  hop2Status?: 'pending' | 'prompting' | 'verified' | 'declined' | 'error';
  variant?: 'workbench' | 'drawer';
}

function compactHost(origin: string): string {
  const clean = origin.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return clean.length > 22 ? `${clean.slice(0, 21)}…` : clean || 'same-origin';
}

function statusPillLabel(status: TopologyRuntimeStatus, activeHop?: number | null): string {
  switch (status) {
    case 'awaiting-consent':
      return activeHop ? `Awaiting Hop ${activeHop} Consent` : 'Awaiting Consent';
    case 'running':
      return activeHop ? `Executing Hop ${activeHop}` : 'Executing Mesh';
    case 'verified':
      return '3-Node Verified';
    case 'partial':
      return 'Partial Fail-Closed';
    case 'declined':
      return 'Declined Fail-Closed';
    case 'tampered':
      return 'Tamper Detected';
    case 'error':
      return 'Blocked Fail-Closed';
    default:
      return 'Idle · Zero Peer Contact';
  }
}

function gateVisual(state: 'pending' | 'prompting' | 'verified' | 'declined' | 'error') {
  switch (state) {
    case 'prompting':
      return { stroke: '#B03A1C', fill: '#FBF0EC', badgeFill: '#B03A1C', badgeText: '#FDFBF7', label: 'PROMPT' };
    case 'verified':
      return { stroke: '#3D6B52', fill: '#EDF4F0', badgeFill: '#3D6B52', badgeText: '#FDFBF7', label: 'PASSED' };
    case 'declined':
      return { stroke: '#B03A1C', fill: '#FBF0EC', badgeFill: '#B03A1C', badgeText: '#FDFBF7', label: 'DENIED' };
    case 'error':
      return { stroke: '#B03A1C', fill: '#FBF0EC', badgeFill: '#B03A1C', badgeText: '#FDFBF7', label: 'BLOCKED' };
    default:
      return { stroke: '#5E564D', fill: '#F1EDE4', badgeFill: '#1E1B18', badgeText: '#FDFBF7', label: 'LOCKED' };
  }
}

function receiptVisual(status: TopologyRuntimeStatus) {
  switch (status) {
    case 'verified':
      return {
        bar: '#3D6B52',
        fill: '#EDF4F0',
        stroke: '#3D6B52',
        sub: 'Web Crypto Sealed',
        footer: 'Digest Verified',
        footerFill: '#3D6B52',
      };
    case 'tampered':
      return {
        bar: '#B03A1C',
        fill: '#FBF0EC',
        stroke: '#B03A1C',
        sub: 'Tamper Detected',
        footer: 'Digest Mismatch!',
        footerFill: '#B03A1C',
      };
    case 'partial':
      return {
        bar: '#D99B26',
        fill: '#FBF4E2',
        stroke: '#D99B26',
        sub: 'Partial Fail-Closed',
        footer: 'Hop 1 Sealed Only',
        footerFill: '#7A5208',
      };
    case 'declined':
      return {
        bar: '#B03A1C',
        fill: '#FBF0EC',
        stroke: '#B03A1C',
        sub: 'Declined Fail-Closed',
        footer: '0 Peer Packets Sent',
        footerFill: '#B03A1C',
      };
    case 'error':
      return {
        bar: '#B03A1C',
        fill: '#FBF0EC',
        stroke: '#B03A1C',
        sub: 'Stopped Fail-Closed',
        footer: 'Runtime Guard Fired',
        footerFill: '#B03A1C',
      };
    case 'awaiting-consent':
    case 'running':
      return {
        bar: '#C94A29',
        fill: '#FDFBF7',
        stroke: '#C94A29',
        sub: 'Awaiting Hop Sign-Off',
        footer: 'Zero Secrets Leaked',
        footerFill: '#B03A1C',
      };
    default:
      return {
        bar: '#5E564D',
        fill: '#FDFBF7',
        stroke: '#5E564D',
        sub: 'Ready to Seal Locally',
        footer: 'Client-Side Proof',
        footerFill: '#5E564D',
      };
  }
}

export function FederatedTopologyDiagram({
  status,
  activeHop = null,
  callerOrigin,
  veritasOrigin,
  kestrelOrigin,
  veritasKeys,
  kestrelKeys,
  activeRouterLabel,
  receiptDigest,
  hop1Status = 'pending',
  hop2Status = 'pending',
  variant = 'workbench',
}: FederatedTopologyDiagramProps) {
  const g1 = gateVisual(hop1Status);
  const g2 = gateVisual(hop2Status);
  const rcpt = receiptVisual(status);
  const vKey1 = veritasKeys.length === 0 ? 'none (deny-all)' : veritasKeys[0];
  const vKey2 = veritasKeys.length > 1 ? veritasKeys[1] : '';
  const kKey1 = kestrelKeys.length === 0 ? 'none (deny-all)' : kestrelKeys[0];
  const kKey2 = kestrelKeys.length > 1 ? kestrelKeys[1] : '';
  const digestText = receiptDigest ? `${receiptDigest.slice(0, 14)}…` : 'Not sealed yet';
  const statusLabel = statusPillLabel(status, activeHop);

  const horizontalSvg = (
    <svg
      className="topology-svg topology-svg-desktop"
      viewBox="0 0 1120 172"
      role="img"
      aria-label={`3-node federated trust boundary architecture: ${statusLabel}`}
      data-testid={variant === 'workbench' ? 'federated-topology-svg-desktop' : 'drawer-topology-svg'}
    >
      <defs>
        <marker
          id={`arrow-${variant}-ink`}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 8 5 L 0 9 z" fill="#1E1B18" />
        </marker>
        <marker
          id={`arrow-${variant}-sage`}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 8 5 L 0 9 z" fill="#3D6B52" />
        </marker>
      </defs>

      <rect x="0" y="0" width="1120" height="172" fill="#FAF8F4" />

      {/* Horizontal baseline grid rule */}
      <line x1="14" y1="164" x2="1106" y2="164" stroke="#DCD6CB" strokeWidth="1" />

      {/* Node 1: Meridian Research Hub */}
      <rect x="14" y="16" width="194" height="136" fill="#FDFBF7" stroke="#1E1B18" strokeWidth="1.5" />
      <rect x="14" y="16" width="194" height="5" fill="#1E1B18" />
      <text x="26" y="42" fill="#1E1B18" fontSize="13" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
        1. Meridian Hub
      </text>
      <text x="26" y="60" fill="#5E564D" fontSize="11" fontFamily="Space Grotesk, sans-serif">
        Caller, BYOK Locked
      </text>
      <rect x="26" y="72" width="170" height="26" fill="#F1EDE4" stroke="#DCD6CB" strokeWidth="1" />
      <text x="34" y="89" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
        Browser Tab Runtime
      </text>
      <text x="26" y="118" fill="#5E564D" fontSize="10" fontFamily="IBM Plex Mono, monospace">
        {compactHost(callerOrigin)}
      </text>
      <text x="26" y="138" fill="#3D6B52" fontSize="10" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
        0 keys sent to peers
      </text>

      {/* Connector 1 -> Gate 1 */}
      <line
        x1="208"
        y1="84"
        x2="226"
        y2="84"
        stroke={hop1Status === 'verified' ? '#3D6B52' : '#1E1B18'}
        strokeWidth="1.5"
        markerEnd={`url(#arrow-${variant}-${hop1Status === 'verified' ? 'sage' : 'ink'})`}
      />

      {/* Consent Gate 1 */}
      <rect
        x="228"
        y="22"
        width="132"
        height="124"
        fill={g1.fill}
        stroke={g1.stroke}
        strokeWidth="1.5"
        strokeDasharray="4 3"
      />
      <rect x="236" y="30" width="116" height="22" fill={g1.badgeFill} />
      <text
        x="294"
        y="45"
        textAnchor="middle"
        fill={g1.badgeText}
        fontSize="10"
        fontWeight="700"
        fontFamily="Space Grotesk, sans-serif"
      >
        GATE 1 · {g1.label}
      </text>
      <text x="238" y="70" fill="#5E564D" fontSize="10" fontFamily="Space Grotesk, sans-serif">
        sly_data allowlist
      </text>
      <text x="238" y="89" fill="#1E1B18" fontSize="10.5" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
        {vKey1}
      </text>
      <text x="238" y="106" fill="#1E1B18" fontSize="10.5" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
        {vKey2}
      </text>
      <text x="238" y="132" fill="#B03A1C" fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
        secrets stripped
      </text>

      {/* Connector Gate 1 -> Veritas */}
      <line
        x1="360"
        y1="84"
        x2="378"
        y2="84"
        stroke={hop1Status === 'verified' ? '#3D6B52' : '#1E1B18'}
        strokeWidth="1.5"
        markerEnd={`url(#arrow-${variant}-${hop1Status === 'verified' ? 'sage' : 'ink'})`}
      />

      {/* Node 2: Veritas Compliance Peer */}
      <rect
        x="380"
        y="16"
        width="176"
        height="136"
        fill="#FDFBF7"
        stroke={hop1Status === 'verified' ? '#3D6B52' : '#D99B26'}
        strokeWidth="1.5"
      />
      <rect x="380" y="16" width="176" height="5" fill="#D99B26" />
      <text x="392" y="42" fill="#1E1B18" fontSize="13" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
        2. Veritas Peer
      </text>
      <text x="392" y="60" fill="#5E564D" fontSize="11" fontFamily="Space Grotesk, sans-serif">
        EU AI Act, MVP 0.3
      </text>
      <rect x="392" y="72" width="152" height="26" fill="#FBF4E2" stroke="#D99B26" strokeWidth="1" />
      <text x="400" y="89" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
        veritas_auditor
      </text>
      <text x="392" y="118" fill="#5E564D" fontSize="10" fontFamily="IBM Plex Mono, monospace">
        {compactHost(veritasOrigin)}
      </text>
      <text x="392" y="138" fill="#7A5208" fontSize="10" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
        CORS GET, 0 Auth
      </text>

      {/* Connector Veritas -> Gate 2 */}
      <line
        x1="556"
        y1="84"
        x2="574"
        y2="84"
        stroke={hop2Status === 'verified' ? '#3D6B52' : '#1E1B18'}
        strokeWidth="1.5"
        markerEnd={`url(#arrow-${variant}-${hop2Status === 'verified' ? 'sage' : 'ink'})`}
      />

      {/* Consent Gate 2 */}
      <rect
        x="576"
        y="22"
        width="132"
        height="124"
        fill={g2.fill}
        stroke={g2.stroke}
        strokeWidth="1.5"
        strokeDasharray="4 3"
      />
      <rect x="584" y="30" width="116" height="22" fill={g2.badgeFill} />
      <text
        x="642"
        y="45"
        textAnchor="middle"
        fill={g2.badgeText}
        fontSize="10"
        fontWeight="700"
        fontFamily="Space Grotesk, sans-serif"
      >
        GATE 2 · {g2.label}
      </text>
      <text x="586" y="70" fill="#5E564D" fontSize="10" fontFamily="Space Grotesk, sans-serif">
        sly_data allowlist
      </text>
      <text x="586" y="89" fill="#1E1B18" fontSize="10.5" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
        {kKey1}
      </text>
      <text x="586" y="106" fill="#1E1B18" fontSize="10.5" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
        {kKey2}
      </text>
      <text x="586" y="132" fill="#B03A1C" fontSize="9.5" fontFamily="IBM Plex Mono, monospace">
        Veritas keys blocked
      </text>

      {/* Connector Gate 2 -> Kestrel */}
      <line
        x1="708"
        y1="84"
        x2="726"
        y2="84"
        stroke={hop2Status === 'verified' ? '#3D6B52' : '#1E1B18'}
        strokeWidth="1.5"
        markerEnd={`url(#arrow-${variant}-${hop2Status === 'verified' ? 'sage' : 'ink'})`}
      />

      {/* Node 3: Kestrel Provenance Peer */}
      <rect
        x="728"
        y="16"
        width="176"
        height="136"
        fill="#FDFBF7"
        stroke="#3D6B52"
        strokeWidth="1.5"
      />
      <rect x="728" y="16" width="176" height="5" fill="#3D6B52" />
      <text x="740" y="42" fill="#1E1B18" fontSize="13" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
        3. Kestrel Peer
      </text>
      <text x="740" y="60" fill="#5E564D" fontSize="11" fontFamily="Space Grotesk, sans-serif">
        SLSA v1.0, SBOM
      </text>
      <rect x="740" y="72" width="152" height="26" fill="#EDF4F0" stroke="#3D6B52" strokeWidth="1" />
      <text x="748" y="89" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
        kestrel_attestor
      </text>
      <text x="740" y="118" fill="#5E564D" fontSize="10" fontFamily="IBM Plex Mono, monospace">
        {compactHost(kestrelOrigin)}
      </text>
      <text x="740" y="138" fill="#3D6B52" fontSize="10" fontWeight="600" fontFamily="IBM Plex Mono, monospace">
        CORS GET, 0 Auth
      </text>

      {/* Connector Kestrel -> Receipt */}
      <line
        x1="904"
        y1="84"
        x2="922"
        y2="84"
        stroke={status === 'verified' ? '#3D6B52' : '#1E1B18'}
        strokeWidth="1.5"
        markerEnd={`url(#arrow-${variant}-${status === 'verified' ? 'sage' : 'ink'})`}
      />

      {/* Node 4: Local SHA-256 Receipt */}
      <rect
        x="924"
        y="16"
        width="182"
        height="136"
        fill={rcpt.fill}
        stroke={rcpt.stroke}
        strokeWidth="1.5"
      />
      <rect x="924" y="16" width="182" height="5" fill={rcpt.bar} />
      <text x="936" y="42" fill="#1E1B18" fontSize="13" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
        SHA-256 Receipt
      </text>
      <text x="936" y="60" fill="#5E564D" fontSize="11" fontFamily="Space Grotesk, sans-serif">
        {rcpt.sub}
      </text>
      <rect x="936" y="72" width="158" height="26" fill="#FDFBF7" stroke={rcpt.stroke} strokeWidth="1" />
      <text x="944" y="89" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
        {digestText}
      </text>
      <text x="936" y="118" fill="#5E564D" fontSize="10" fontFamily="IBM Plex Mono, monospace">
        Local Web Crypto
      </text>
      <text x="936" y="138" fill={rcpt.footerFill} fontSize="10" fontWeight="700" fontFamily="IBM Plex Mono, monospace">
        {rcpt.footer}
      </text>
    </svg>
  );

  const verticalMobileSvg = (
    <svg
      className="topology-svg topology-svg-mobile"
      viewBox="0 0 340 468"
      role="img"
      aria-label={`Mobile 3-node federated trust boundary flow: ${statusLabel}`}
      data-testid={variant === 'workbench' ? 'federated-topology-svg-mobile' : 'drawer-topology-svg-mobile'}
    >
      <rect x="0" y="0" width="340" height="468" fill="#FAF8F4" />

      {/* 1. Meridian Hub */}
      <rect x="12" y="12" width="316" height="58" fill="#FDFBF7" stroke="#1E1B18" strokeWidth="1.5" />
      <rect x="12" y="12" width="5" height="58" fill="#1E1B18" />
      <text x="26" y="34" fill="#1E1B18" fontSize="12.5" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
        1. Meridian Hub (Caller, BYOK Locked)
      </text>
      <text x="26" y="54" fill="#5E564D" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
        {compactHost(callerOrigin)} (0 keys to peers)
      </text>

      <line x1="170" y1="70" x2="170" y2="86" stroke="#1E1B18" strokeWidth="1.5" />

      {/* Gate 1 */}
      <rect x="24" y="86" width="292" height="46" fill={g1.fill} stroke={g1.stroke} strokeWidth="1.5" strokeDasharray="4 3" />
      <text x="36" y="105" fill={g1.stroke} fontSize="10.5" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
        GATE 1 · {g1.label}
      </text>
      <text x="36" y="122" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
        allow: {veritasKeys.length > 0 ? veritasKeys.join(', ') : 'none (deny-all)'}
      </text>

      <line x1="170" y1="132" x2="170" y2="148" stroke="#1E1B18" strokeWidth="1.5" />

      {/* 2. Veritas Peer */}
      <rect x="12" y="148" width="316" height="58" fill="#FDFBF7" stroke="#D99B26" strokeWidth="1.5" />
      <rect x="12" y="148" width="5" height="58" fill="#D99B26" />
      <text x="26" y="170" fill="#1E1B18" fontSize="12.5" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
        2. Veritas Compliance Peer
      </text>
      <text x="26" y="190" fill="#7A5208" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
        {compactHost(veritasOrigin)} (CORS GET, 0 Auth)
      </text>

      <line x1="170" y1="206" x2="170" y2="222" stroke="#1E1B18" strokeWidth="1.5" />

      {/* Gate 2 */}
      <rect x="24" y="222" width="292" height="46" fill={g2.fill} stroke={g2.stroke} strokeWidth="1.5" strokeDasharray="4 3" />
      <text x="36" y="241" fill={g2.stroke} fontSize="10.5" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
        GATE 2 · {g2.label}
      </text>
      <text x="36" y="258" fill="#1E1B18" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
        allow: {kestrelKeys.length > 0 ? kestrelKeys.join(', ') : 'none (deny-all)'}
      </text>

      <line x1="170" y1="268" x2="170" y2="284" stroke="#1E1B18" strokeWidth="1.5" />

      {/* 3. Kestrel Peer */}
      <rect x="12" y="284" width="316" height="58" fill="#FDFBF7" stroke="#3D6B52" strokeWidth="1.5" />
      <rect x="12" y="284" width="5" height="58" fill="#3D6B52" />
      <text x="26" y="306" fill="#1E1B18" fontSize="12.5" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
        3. Kestrel Provenance Peer
      </text>
      <text x="26" y="326" fill="#3D6B52" fontSize="10.5" fontFamily="IBM Plex Mono, monospace">
        {compactHost(kestrelOrigin)} (CORS GET, 0 Auth)
      </text>

      <line x1="170" y1="342" x2="170" y2="358" stroke="#1E1B18" strokeWidth="1.5" />

      {/* 4. Local SHA-256 Receipt */}
      <rect x="12" y="358" width="316" height="96" fill={rcpt.fill} stroke={rcpt.stroke} strokeWidth="1.5" />
      <rect x="12" y="358" width="5" height="96" fill={rcpt.bar} />
      <text x="26" y="382" fill="#1E1B18" fontSize="12.5" fontWeight="700" fontFamily="Space Grotesk, sans-serif">
        Local SHA-256 Receipt ({rcpt.sub})
      </text>
      <text x="26" y="406" fill="#1E1B18" fontSize="11" fontFamily="IBM Plex Mono, monospace">
        {digestText}
      </text>
      <text x="26" y="432" fill={rcpt.footerFill} fontSize="10.5" fontWeight="700" fontFamily="IBM Plex Mono, monospace">
        {rcpt.footer}
      </text>
    </svg>
  );

  if (variant === 'drawer') {
    return (
      <div
        className="topology-drawer-wrap"
        data-testid="drawer-topology-container"
        data-topology-status={status}
      >
        {horizontalSvg}
        {verticalMobileSvg}
      </div>
    );
  }

  return (
    <section
      className="panel-block topology-stage"
      aria-labelledby="topology-stage-heading"
      data-testid="federated-topology-stage"
      data-topology-status={status}
      data-active-hop={activeHop ?? 0}
    >
      <div className="panel-bar">
        <div>
          <h2 id="topology-stage-heading" className="panel-heading">
            3-Node federated trust boundary architecture
          </h2>
          <p className="sheet-subtitle">
            Active caller router: <span className="mono">{activeRouterLabel}</span> (peer routers ignored)
          </p>
        </div>
        <span
          className={`status-mark ${
            status === 'verified'
              ? 'verified'
              : status === 'partial'
                ? 'partial'
                : status === 'tampered' || status === 'declined' || status === 'error'
                  ? 'error'
                  : 'idle'
          }`}
          data-testid="topology-status-badge"
        >
          {statusLabel}
        </span>
      </div>

      <div className="topology-canvas-body">
        {horizontalSvg}
        {verticalMobileSvg}
      </div>
    </section>
  );
}
