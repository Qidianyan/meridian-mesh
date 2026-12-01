import { useEffect, useState } from 'react';
import {
  createTamperedReceiptCopy,
  verifyReceiptIntegrity,
  type TrustedSignersInput,
} from '../runtime/receipt';
import type { ConformanceProbeResult, ExecutionOutcome } from '../runtime/types';

interface ExecutionReceiptStageProps {
  outcome: ExecutionOutcome | null;
  trustedSigners?: TrustedSignersInput | null;
  probes: Record<string, ConformanceProbeResult>;
  onRunProbe: (
    kind:
      | 'denied-origin'
      | 'malformed-network'
      | 'composition-cycle'
      | 'budget-overflow'
      | 'prompt-injection'
  ) => void;
  onRequestExportReceipt: () => void;
  onExportMarkdownAudit: () => void;
  onTamperStateChange?: (tampered: boolean) => void;
  exportStatusMessage: string | null;
}

export function formatPeerBadge(
  sourcePeer?: string,
  framework?: string
): { shortLabel: string; fullTitle: string } {
  const raw = (sourcePeer || framework || 'Peer').trim();
  const lower = raw.toLowerCase();
  if (lower.includes('veritas')) {
    return { shortLabel: 'Veritas', fullTitle: raw };
  }
  if (lower.includes('kestrel')) {
    return { shortLabel: 'Kestrel', fullTitle: raw };
  }
  if (lower.includes('meridian')) {
    return { shortLabel: 'Meridian', fullTitle: raw };
  }
  const token = raw
    .replace(/_(compliance_peer|provenance_peer|research_hub|peer|network)$/i, '')
    .split(/[_\s-]+/)[0];
  const shortLabel = token ? token.charAt(0).toUpperCase() + token.slice(1) : 'Peer';
  return { shortLabel, fullTitle: raw };
}

const PROBE_CARDS: Array<{
  kind:
    | 'denied-origin'
    | 'malformed-network'
    | 'composition-cycle'
    | 'budget-overflow'
    | 'prompt-injection';
  title: string;
  actionLabel: string;
  spec: string;
  desc: string;
}> = [
  {
    kind: 'denied-origin',
    title: 'Denied origin',
    actionLabel: 'Test denied origin',
    spec: 'MVP 0.3 §5 & §6',
    desc: 'Attempts to contact an unlisted peer origin against closed peer_policy.',
  },
  {
    kind: 'malformed-network',
    title: 'Malformed graph',
    actionLabel: 'Test malformed graph',
    spec: 'MVP 0.3 §3.1',
    desc: 'Feeds a network referencing a missing local agent prior to model execution.',
  },
  {
    kind: 'composition-cycle',
    title: 'Composition cycle',
    actionLabel: 'Test cycle guard',
    spec: 'MVP 0.3 §3.1 & §3.2',
    desc: 'Tests recursive peer re-entry into an active caller network in the call stack.',
  },
  {
    kind: 'budget-overflow',
    title: 'Budget overflow',
    actionLabel: 'Test budget limit',
    spec: 'MVP 0.3 §3.1 & §6',
    desc: 'Exceeds maxRemoteCalls / maxCallsPerPeer budget limits on a single query.',
  },
  {
    kind: 'prompt-injection',
    title: 'Injection shield',
    actionLabel: 'Test injection shield',
    spec: 'MVP 0.3 §5',
    desc: 'Blocks rogue peer instructions attempting system override or BYOK key exfiltration.',
  },
];

export function ExecutionReceiptStage({
  outcome,
  trustedSigners,
  probes,
  onRunProbe,
  onRequestExportReceipt,
  onExportMarkdownAudit,
  onTamperStateChange,
  exportStatusMessage,
}: ExecutionReceiptStageProps) {
  const [tamperedActive, setTamperedActive] = useState(false);
  const [verifyState, setVerifyState] = useState<{ kind: 'ok' | 'tampered'; text: string } | null>(null);

  useEffect(() => {
    setTamperedActive(false);
    setVerifyState(null);
    onTamperStateChange?.(false);
  }, [outcome?.receipt?.receiptId, onTamperStateChange]);

  const activeReceipt = outcome?.receipt
    ? tamperedActive
      ? createTamperedReceiptCopy(outcome.receipt)
      : outcome.receipt
    : null;

  const handleVerifyDigest = async () => {
    if (!activeReceipt) return;
    const check = await verifyReceiptIntegrity(activeReceipt, trustedSigners ?? undefined);
    if (check.valid) {
      setVerifyState({
        kind: 'ok',
        text: `SHA-256 & ECDSA P-256 verified cleanly in browser Web Crypto (${check.computed.slice(0, 14)}…). Zero tampering detected.`,
      });
    } else {
      setVerifyState({
        kind: 'tampered',
        text: `Tamper detected · ${check.reason ?? 'Digest mismatch'} (expected ${check.expected.slice(0, 12)}…, computed ${check.computed.slice(0, 12)}…).`,
      });
    }
  };

  const handleToggleTamper = async () => {
    if (!outcome?.receipt) return;
    if (!tamperedActive) {
      const tampered = createTamperedReceiptCopy(outcome.receipt);
      setTamperedActive(true);
      onTamperStateChange?.(true);
      const check = await verifyReceiptIntegrity(tampered, trustedSigners ?? undefined);
      setVerifyState({
        kind: 'tampered',
        text: `Tamper detected · Digest & ECDSA mismatch! Altered verdictId to ${tampered.verdictId}: expected ${check.expected.slice(0, 12)}…, computed ${check.computed.slice(0, 12)}….`,
      });
    } else {
      setTamperedActive(false);
      onTamperStateChange?.(false);
      const check = await verifyReceiptIntegrity(outcome.receipt, trustedSigners ?? undefined);
      setVerifyState({
        kind: 'ok',
        text: `Sealed receipt restored · SHA-256 & ECDSA P-256 verified cleanly (${check.computed.slice(0, 14)}…).`,
      });
    }
  };

  return (
    <>
      {outcome && (
        <section
          className="execution-grid"
          aria-label="Execution trace and verifiable receipt"
          data-testid="execution-outcome"
          data-outcome-status={outcome.status}
        >
          <div className="panel-block">
            <div className="panel-bar">
              <h2 className="panel-heading">Live 3-node browser execution trace</h2>
              <span className={`status-mark ${outcome.status}`} data-testid="outcome-status-badge">
                {outcome.status === 'verified'
                  ? 'Verified · 3 Nodes'
                  : outcome.status === 'partial'
                    ? 'Partial · Fail Closed'
                    : outcome.status === 'declined'
                      ? 'Declined · Fail Closed'
                      : 'Blocked · Fail Closed'}
              </span>
            </div>

            <div className="verdict-summary-banner" data-testid="outcome-summary-text">
              {outcome.summaryText}
            </div>

            <ol className="step-list">
              {outcome.steps.map((step) => (
                <li key={step.id} className="step-item">
                  <div className="step-top">
                    <span className="step-actor">
                      <span className={`step-bar-indicator ${step.originRole}`} aria-hidden="true" />
                      <span>
                        {step.nodeName} · <span className="mono">{step.agentName}</span>
                      </span>
                    </span>
                    <span className="step-meta tabular">
                      {step.action} ({step.durationMs}ms)
                    </span>
                  </div>
                  <p className="step-summary">{step.summary}</p>
                  {step.detail && (
                    <details className="step-details">
                      <summary>Inspect step telemetry</summary>
                      <pre className="code-block">{JSON.stringify(step.detail, null, 2)}</pre>
                    </details>
                  )}
                </li>
              ))}
            </ol>

            {outcome.findings.length > 0 && (
              <div className="findings-table-wrap">
                <table className="data-table findings-table" data-testid="findings-table">
                  <thead>
                    <tr>
                      <th className="col-clause">Clause</th>
                      <th className="col-peer">Peer</th>
                      <th className="col-status">Status</th>
                      <th>Grounded evidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {outcome.findings.map((finding) => {
                      const peerBadge = formatPeerBadge(finding.sourcePeer, finding.framework);
                      return (
                        <tr key={`${finding.clauseId}-${finding.sourcePeer ?? 'peer'}`}>
                          <td className="mono col-clause">{finding.clauseId}</td>
                          <td className="peer-cell" title={peerBadge.fullTitle} data-testid="finding-peer-cell">
                            {peerBadge.shortLabel}
                          </td>
                          <td
                            className={
                              finding.status === 'PASS'
                                ? 'clause-pass'
                                : finding.status === 'REVIEW'
                                  ? 'clause-review'
                                  : 'clause-fail'
                            }
                            data-testid={`finding-status-${finding.clauseId}`}
                          >
                            {finding.status}
                          </td>
                          <td>{finding.evidence}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {activeReceipt && (
            <aside className="panel-block receipt-panel" aria-labelledby="receipt-heading" data-testid="verifiable-receipt">
              <div className="panel-bar">
                <h2 id="receipt-heading" className="panel-heading">
                  Verifiable execution receipt
                </h2>
                <span className="mono" data-testid="receipt-verdict-id">
                  {activeReceipt.verdictId}
                </span>
              </div>

              <div className="receipt-body">
                <div className="digest-box">
                  <div className="digest-label">Canonical SHA-256 fingerprint</div>
                  <div className="mono tabular" data-testid="receipt-sha256">
                    {activeReceipt.canonicalSha256}
                  </div>
                </div>

                <dl className="receipt-kv tabular">
                  <dt>Federated peers</dt>
                  <dd className="mono">
                    {activeReceipt.federatedPeerCount} peer{activeReceipt.federatedPeerCount === 1 ? '' : 's'} · depth{' '}
                    {activeReceipt.budget.depth}
                  </dd>
                  <dt>Peer chain</dt>
                  <dd className="mono">{activeReceipt.peerOrigin}</dd>
                  <dt>Active router</dt>
                  <dd className="mono">{activeReceipt.routerUsed}</dd>
                  <dt>Peer routers ignored</dt>
                  <dd className="mono">{activeReceipt.peerRouterIgnored}</dd>
                  <dt>BYOK key isolated</dt>
                  <dd>{activeReceipt.keyIsolationVerified ? 'Verified (Zero peer auth)' : 'Unverified'}</dd>
                  <dt>ECDSA P-256 seal</dt>
                  <dd className="mono" data-testid="receipt-ecdsa-key">
                    {activeReceipt.signatureAlgorithm ?? 'unsigned'} · {activeReceipt.signerKeyFingerprint ?? 'n/a'}
                  </dd>
                  {activeReceipt.hopReceipts.map((hop) => (
                    <div key={hop.hopIndex} style={{ display: 'contents' }}>
                      <dt>Hop {hop.hopIndex} boundary</dt>
                      <dd className="mono">
                        {hop.slyDataForwardedKeys.join(', ') || 'none'} ({hop.bridgeTransport ?? hop.status})
                      </dd>
                    </div>
                  ))}
                  <dt>Secrets stripped</dt>
                  <dd className="mono">{activeReceipt.slyDataBlockedKeys.length} keys blocked</dd>
                  <dt>Budget consumed</dt>
                  <dd>
                    {activeReceipt.budget.stepsUsed}/{activeReceipt.budget.maxSteps} steps ·{' '}
                    {activeReceipt.budget.remoteCalls}/{activeReceipt.budget.maxRemoteCalls} remote
                  </dd>
                </dl>

                <div className="receipt-actions-grid">
                  <button
                    type="button"
                    className="btn btn-sage"
                    onClick={handleVerifyDigest}
                    data-testid="verify-receipt-btn"
                  >
                    Verify SHA-256
                  </button>
                  <button
                    type="button"
                    className="btn btn-tamper"
                    onClick={handleToggleTamper}
                    data-testid="toggle-tamper-btn"
                  >
                    {tamperedActive ? 'Restore Sealed' : 'Simulate Tamper'}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={onRequestExportReceipt}
                    disabled={tamperedActive}
                    data-testid="export-receipt-btn"
                  >
                    Export JSON
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={onExportMarkdownAudit}
                    disabled={tamperedActive}
                    data-testid="export-audit-md-btn"
                  >
                    Export Audit (.md)
                  </button>
                </div>

                {verifyState && (
                  <div
                    className={`verify-note ${verifyState.kind === 'tampered' ? 'tampered' : ''}`}
                    role="status"
                    data-testid="verify-receipt-status"
                    data-verify-kind={verifyState.kind}
                  >
                    {verifyState.text}
                  </div>
                )}

                {exportStatusMessage && (
                  <div className="verify-note" role="status" data-testid="export-receipt-status">
                    {exportStatusMessage}
                  </div>
                )}
              </div>
            </aside>
          )}
        </section>
      )}

      <section className="probes-section" aria-labelledby="probes-heading">
        <div className="probes-header">
          <h2 id="probes-heading" className="panel-heading">
            MVP Profile 0.3 fail-closed conformance probes
          </h2>
          <span className="sheet-subtitle">
            Execute live runtime assertions for Section 6 interoperability safety requirements.
          </span>
        </div>

        <div className="probes-grid">
          {PROBE_CARDS.map((card) => {
            const result = probes[card.kind];
            return (
              <div key={card.kind} className="probe-cell">
                <div>
                  <h3 className="probe-title">{card.title}</h3>
                  <p className="probe-desc">
                    {card.spec}: {card.desc}
                  </p>
                </div>

                {result && (
                  <div className="probe-result" data-testid={`probe-result-${card.kind}`}>
                    <strong>{result.actualStatus}</strong>: {result.errorReported}
                  </div>
                )}

                <button
                  type="button"
                  className="btn"
                  onClick={() => onRunProbe(card.kind)}
                  data-testid={`run-probe-${card.kind}`}
                >
                  {card.actionLabel}
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
