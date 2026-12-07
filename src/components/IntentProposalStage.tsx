import type { FormEvent, KeyboardEvent } from 'react';
import type { LoadedCallerNode } from '../runtime/engine';
import type { OrchestrationProposal } from '../runtime/types';
import { BoundaryShieldIcon } from './MeridianMark';

export interface IntentPreset {
  id: string;
  label: string;
  intent: string;
}

export const INTENT_PRESETS: IntentPreset[] = [
  {
    id: 'eu-ai-act',
    label: 'EU AI Act + SLSA Provenance',
    intent:
      'Audit our EU AI Act Art. 50 transparency dossier across Veritas Compliance Peer and Kestrel Provenance Peer and issue a verifiable receipt',
  },
  {
    id: 'supply-chain',
    label: 'Supply-Chain SBOM Attestation',
    intent:
      'Cross-check supply-chain SLSA provenance and SBOM disclosures against MVP Profile 0.3 trust boundary requirements',
  },
  {
    id: 'cors-sly-data',
    label: 'CORS & sly_data Isolation Check',
    intent:
      'Evaluate Open Agentic Web CORS isolation and per-destination sly_data redaction readiness for a public medical research site',
  },
];

interface IntentProposalStageProps {
  callerNode: LoadedCallerNode | null;
  intentInput: string;
  onIntentInputChange: (value: string) => void;
  onCompileIntent: (nextIntent?: string) => void;
  proposal: OrchestrationProposal | null;
  peerMode: 'cohosted' | 'cross-origin' | 'custom';
  customPeerUrl: string;
  onSelectPeerMode: (mode: 'cohosted' | 'cross-origin' | 'custom') => void;
  onReviewAndRun: () => void;
  isRunning: boolean;
  allHopsTrusted: boolean;
  anyHopTrusted: boolean;
  onRevokeTrust: () => void;
}

export function IntentProposalStage({
  callerNode,
  intentInput,
  onIntentInputChange,
  onCompileIntent,
  proposal,
  peerMode,
  customPeerUrl,
  onSelectPeerMode,
  onReviewAndRun,
  isRunning,
  allHopsTrusted,
  anyHopTrusted,
  onRevokeTrust,
}: IntentProposalStageProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onCompileIntent();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onCompileIntent();
    }
  };

  const isLoopbackHost = (() => {
    const origin = callerNode?.origin;
    if (origin) {
      try {
        const host = new URL(origin).hostname.toLowerCase();
        return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
      } catch {
        // Fall back to window.location check below.
      }
    }
    if (typeof window !== 'undefined') {
      const host = window.location.hostname.toLowerCase();
      return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
    }
    return true;
  })();

  const callerAlwaysBlocked = proposal
    ? proposal.hops[0]?.slyDataAudit.blockedKeys.filter(
        (key) => !proposal.hops.some((h) => h.slyDataAudit.allowedKeys.includes(key))
      ) ?? []
    : [];

  return (
    <>
      <section className="intent-header" id="top" aria-labelledby="workbench-heading">
        <div>
          <h1 id="workbench-heading" className="intent-title">
            Verify federated web agents inside your browser
          </h1>
          <p className="intent-lead">
            Compile a 3-node multi-hop plan, approve each peer trust boundary before contact, and seal a tamper-evident SHA-256 receipt locally.
          </p>
        </div>

        <div className="node-coordinates tabular" aria-label="Published node metadata">
          <div className="coord-row">
            <span className="coord-label">Caller network</span>
            <span className="coord-value mono">
              {callerNode?.manifest.networks[0]?.name ?? 'meridian_research_hub'}
            </span>
          </div>
          <div className="coord-row">
            <span className="coord-label">Federation</span>
            <span className="coord-value">3-node · 2-hop browser</span>
          </div>
          <div className="coord-row">
            <span className="coord-label">Manifest SHA-256</span>
            <span className="coord-value mono">
              {callerNode ? `${callerNode.manifestSha256.slice(0, 12)}…` : 'loading…'}
            </span>
          </div>
        </div>
      </section>

      <section className="composer-block" aria-label="Protocol task intent entry">
        <form className="composer-form" onSubmit={handleSubmit}>
          <label htmlFor="protocol-intent-input" className="sr-only">
            Protocol audit task intent
          </label>
          <textarea
            id="protocol-intent-input"
            rows={2}
            className="composer-textarea"
            value={intentInput}
            onChange={(e) => onIntentInputChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Describe a cross-site compliance or provenance audit to orchestrate…"
            data-testid="intent-input"
          />
          <button type="submit" className="composer-submit" data-testid="compile-plan-btn">
            Update Proposal
          </button>
        </form>

        <div className="preset-strip" role="group" aria-label="Sample cross-site audit scenarios">
          {INTENT_PRESETS.map((preset) => {
            const active = intentInput.trim() === preset.intent;
            return (
              <button
                key={preset.id}
                type="button"
                className={`preset-btn ${active ? 'active' : ''}`}
                onClick={() => {
                  onIntentInputChange(preset.intent);
                  onCompileIntent(preset.intent);
                }}
                data-testid={`preset-${preset.id}`}
              >
                <span className="preset-title">{preset.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {proposal && (
        <section className="proposal-sheet" aria-labelledby="proposal-heading" data-testid="orchestration-proposal">
          <div className="sheet-header">
            <div>
              <h2 id="proposal-heading" className="sheet-heading">
                Pre-validated 3-node orchestration proposal
              </h2>
              <p className="sheet-subtitle">
                Compiled locally from <span className="mono">agent-manifest.json</span>; zero outbound packets sent to any peer yet.
              </p>
            </div>

            <div className="peer-target-selector">
              <label htmlFor="peer-target-select" className="coord-label">
                Mesh topology
              </label>
              <select
                id="peer-target-select"
                className="peer-select"
                value={peerMode}
                onChange={(e) =>
                  onSelectPeerMode(e.target.value as 'cohosted' | 'cross-origin' | 'custom')
                }
                data-testid="peer-mode-select"
              >
                <option value="cohosted">3-Node Mesh (Co-hosted)</option>
                {(isLoopbackHost || peerMode === 'cross-origin') && (
                  <option value="cross-origin">3-Node Mesh (4174 + 4175)</option>
                )}
                {customPeerUrl && <option value="custom">3-Node Mesh (Live Origins)</option>}
              </select>
            </div>
          </div>

          <div className="boundary-split">
            <div className="boundary-column caller-col">
              <div className="col-title-row">
                <h3 className="col-heading">Caller Origin · Meridian Research Hub</h3>
                <span className="origin-tag">{callerNode?.origin ?? 'local origin'}</span>
              </div>
              <ul className="agent-lineup">
                <li>
                  <span className="mono">meridian_orchestrator</span>
                  <span className="agent-role-note">Front agent · 2-hop planner</span>
                </li>
                <li>
                  <span className="mono">evidence_synthesizer</span>
                  <span className="agent-role-note">Claim &amp; SBOM extractor</span>
                </li>
                <li>
                  <span className="mono">policy_guard</span>
                  <span className="agent-role-note">Per-peer sly_data firewall</span>
                </li>
              </ul>

              <div className="sly-grid">
                <div>
                  <div className="sly-col-label allow">Per-peer sly_data isolation</div>
                  <ul className="sly-keys">
                    {proposal.hops.map((hop) => (
                      <li key={hop.peerReference}>
                        {hop.peerLabel.split(' ')[0]}: {hop.slyDataAudit.allowedKeys.join(', ') || 'none'}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="sly-col-label deny">Always blocked (caller secrets)</div>
                  <ul className="sly-keys">
                    {callerAlwaysBlocked.map((key) => (
                      <li key={key}>{key}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            <div className="boundary-column peer-col">
              <div className="col-title-row">
                <h3 className="col-heading">Federated Hops · Veritas + Kestrel</h3>
                <span className="origin-tag">2 independent consent gates</span>
              </div>

              <div className="hop-card-list">
                {proposal.hops.map((hop) => (
                  <div key={hop.peerReference} className="hop-row" data-testid={`proposal-hop-${hop.hopIndex}`}>
                    <div className="hop-row-head">
                      <span className="mono">
                        Hop {hop.hopIndex}: {hop.peerNetworkName}
                      </span>
                      <span className="origin-tag">{hop.peerOrigin}</span>
                    </div>
                    <div className="hop-row-meta">
                      <span>{hop.agentFlowLabel}</span>
                      <span className="hop-sly-allow mono">
                        allow: {hop.slyDataAudit.allowedKeys.join(', ')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div>
                <div className="sly-col-label peer">Trust boundary guarantees</div>
                <div className="guarantee-strip">
                  <div className="guarantee-item">
                    <span className="mono guarantee-tag">CORS + Bridge</span>
                    <span>Public GET (<span className="mono">credentials: omit</span>) &amp; origin-checked read bridge; 0 BYOK keys sent</span>
                  </div>
                  <div className="guarantee-item">
                    <span className="mono guarantee-tag">Pin + Shield</span>
                    <span>Destination-scoped <span className="mono">sly_data</span>, SHA-256 pin guard &amp; prompt-injection shield</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="proposal-footer">
            <div className="budget-summary tabular">
              <span>
                Router: <strong>{proposal.activeRouterLabel}</strong>
              </span>
              <span>
                Limits:{' '}
                <strong>
                  {proposal.budgetLimits.maxSteps} steps / {proposal.budgetLimits.maxRemoteCalls} remote / depth{' '}
                  {proposal.budgetLimits.maxCompositionDepth}
                </strong>
              </span>
            </div>

            <div className="proposal-cta-group">
              {anyHopTrusted && (
                <button type="button" className="btn btn-ghost" onClick={onRevokeTrust}>
                  Revoke session trust
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={onReviewAndRun}
                disabled={isRunning}
                data-testid="review-and-run-btn"
              >
                <BoundaryShieldIcon />
                <span>
                  {isRunning
                    ? 'Executing 3-node mesh…'
                    : allHopsTrusted
                      ? 'Run 3-Node Mesh'
                      : 'Review Boundary & Run Mesh'}
                </span>
              </button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
