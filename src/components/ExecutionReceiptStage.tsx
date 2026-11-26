import { useEffect, useState } from 'react';
import { verifyReceiptIntegrity } from '../runtime/receipt';
import type { ConformanceProbeResult, ExecutionOutcome } from '../runtime/types';

interface ExecutionReceiptStageProps {
  outcome: ExecutionOutcome | null;
  probes: Record<string, ConformanceProbeResult>;
  onRunProbe: (kind: 'denied-origin' | 'malformed-network' | 'composition-cycle' | 'budget-overflow') => void;
  onRequestExportReceipt: () => void;
  exportStatusMessage: string | null;
}

const PROBE_CARDS: Array<{
  kind: 'denied-origin' | 'malformed-network' | 'composition-cycle' | 'budget-overflow';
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
];

export function ExecutionReceiptStage({
  outcome,
  probes,
  onRunProbe,
  onRequestExportReceipt,
  exportStatusMessage,
}: ExecutionReceiptStageProps) {
  const [verifyMessage, setVerifyMessage] = useState<string | null>(null);

  useEffect(() => {
    setVerifyMessage(null);
  }, [outcome?.receipt?.receiptId]);

  const handleVerifyDigest = async () => {
    if (!outcome?.receipt) return;
    const check = await verifyReceiptIntegrity(outcome.receipt);
    setVerifyMessage(
      check.valid
        ? `SHA-256 verified cleanly in browser Web Crypto (${check.computed.slice(0, 16)}…). Zero tampering detected.`
        : `Integrity mismatch: expected ${check.expected.slice(0, 12)}…, computed ${check.computed.slice(0, 12)}…`
    );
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
              <h2 className="panel-heading">Live browser execution trace</h2>
              <span className={`status-mark ${outcome.status}`} data-testid="outcome-status-badge">
                {outcome.status === 'verified'
                  ? 'Verified'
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
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Clause</th>
                      <th>Framework</th>
                      <th>Status</th>
                      <th>Grounded evidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {outcome.findings.map((finding) => (
                      <tr key={finding.clauseId}>
                        <td className="mono">{finding.clauseId}</td>
                        <td>{finding.framework}</td>
                        <td className="clause-pass">{finding.status}</td>
                        <td>{finding.evidence}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {outcome.receipt && (
            <aside className="panel-block receipt-panel" aria-labelledby="receipt-heading" data-testid="verifiable-receipt">
              <div className="panel-bar">
                <h2 id="receipt-heading" className="panel-heading">
                  Verifiable execution receipt
                </h2>
                <span className="mono">{outcome.receipt.verdictId}</span>
              </div>

              <div className="receipt-body">
                <div className="digest-box">
                  <div className="digest-label">Canonical SHA-256 fingerprint</div>
                  <div className="mono tabular" data-testid="receipt-sha256">
                    {outcome.receipt.canonicalSha256}
                  </div>
                </div>

                <dl className="receipt-kv tabular">
                  <dt>Consent decision</dt>
                  <dd className="mono">{outcome.receipt.consentDecision}</dd>
                  <dt>Peer origin</dt>
                  <dd className="mono">{outcome.receipt.peerOrigin}</dd>
                  <dt>Active router</dt>
                  <dd className="mono">{outcome.receipt.routerUsed}</dd>
                  <dt>Peer router ignored</dt>
                  <dd className="mono">{outcome.receipt.peerRouterIgnored}</dd>
                  <dt>BYOK key isolated</dt>
                  <dd>{outcome.receipt.keyIsolationVerified ? 'Verified (Zero peer auth)' : 'Unverified'}</dd>
                  <dt>sly_data forwarded</dt>
                  <dd className="mono">
                    {outcome.receipt.slyDataForwardedKeys.join(', ') || 'none'}
                  </dd>
                  <dt>sly_data blocked</dt>
                  <dd className="mono">
                    {outcome.receipt.slyDataBlockedKeys.length} keys stripped
                  </dd>
                  <dt>Budget consumed</dt>
                  <dd>
                    {outcome.receipt.budget.stepsUsed}/{outcome.receipt.budget.maxSteps} steps ·{' '}
                    {outcome.receipt.budget.remoteCalls}/{outcome.receipt.budget.maxRemoteCalls} remote
                  </dd>
                </dl>

                <div className="receipt-actions">
                  <button
                    type="button"
                    className="btn btn-sage"
                    onClick={handleVerifyDigest}
                    data-testid="verify-receipt-btn"
                  >
                    Verify SHA-256 Digest
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={onRequestExportReceipt}
                    data-testid="export-receipt-btn"
                  >
                    Export Receipt JSON
                  </button>
                </div>

                {verifyMessage && (
                  <div className="verify-note" role="status" data-testid="verify-receipt-status">
                    {verifyMessage}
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
