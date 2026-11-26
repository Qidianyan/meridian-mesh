import type { FormEvent, KeyboardEvent } from 'react';
import type { LoadedCallerNode } from '../runtime/engine';
import type { OrchestrationProposal } from '../runtime/types';
import { BoundaryShieldIcon } from './MeridianMark';

function safePeerHost(rawUrl: string): string {
  try {
    return new URL(rawUrl, 'http://localhost').host;
  } catch {
    return rawUrl.slice(0, 32);
  }
}

export interface IntentPreset {
  id: string;
  label: string;
  scope: string;
  intent: string;
}

export const INTENT_PRESETS: IntentPreset[] = [
  {
    id: 'eu-ai-act',
    label: 'EU AI Act Art. 50 Transparency',
    scope: 'Art. 50/53 + MVP 0.3 provenance',
    intent:
      'Audit our EU AI Act Art. 50 transparency dossier with Veritas Compliance Peer and issue a verifiable receipt',
  },
  {
    id: 'supply-chain',
    label: 'Supply-Chain Provenance Audit',
    scope: 'NIST AI RMF + Trust Boundary',
    intent:
      'Cross-check supply-chain provenance disclosures against MVP Profile 0.3 trust boundary requirements',
  },
  {
    id: 'cors-sly-data',
    label: 'CORS & sly_data Isolation Check',
    scope: 'Zero-key browser isolation check',
    intent:
      'Evaluate Open Agentic Web CORS isolation and sly_data redaction readiness for a public medical research site',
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
  sessionTrusted: boolean;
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
  sessionTrusted,
  onRevokeTrust,
}: IntentProposalStageProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onCompileIntent();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && event.nativeEvent.isComposing) {
      event.preventDefault();
    }
  };

  return (
    <>
      <section className="intent-header" id="top" aria-labelledby="workbench-heading">
        <div>
          <h1 id="workbench-heading" className="intent-title">
            Verify federated web agents inside your browser
          </h1>
          <p className="intent-lead">
            Compile an auditable cross-site plan, approve the trust boundary before contacting Veritas Peer, and seal a local SHA-256 receipt.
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
            <span className="coord-label">Execution scope</span>
            <span className="coord-value">Tab-scoped browser runtime</span>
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
          <input
            id="protocol-intent-input"
            className="composer-input"
            type="text"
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
                Pre-validated cross-site orchestration proposal
              </h2>
              <p className="sheet-subtitle">
                Compiled locally from <span className="mono">agent-manifest.json</span>; zero outbound packets sent to peer yet.
              </p>
            </div>

            <div className="peer-target-selector">
              <label htmlFor="peer-target-select" className="coord-label">
                Peer endpoint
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
                <option value="cohosted">Co-hosted Peer (./peers/veritas)</option>
                <option value="cross-origin">Cross-Origin Peer (localhost:4174)</option>
                {customPeerUrl && (
                  <option value="custom">
                    Cross-Origin Peer ({safePeerHost(customPeerUrl)})
                  </option>
                )}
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
                  <span className="agent-role-note">Front agent · planner</span>
                </li>
                <li>
                  <span className="mono">evidence_synthesizer</span>
                  <span className="agent-role-note">Internal claim extractor</span>
                </li>
                <li>
                  <span className="mono">policy_guard</span>
                  <span className="agent-role-note">Allowlist &amp; sly_data filter</span>
                </li>
              </ul>

              <div className="sly-grid">
                <div>
                  <div className="sly-col-label allow">sly_data allowlist (downstream)</div>
                  <ul className="sly-keys">
                    {proposal.slyDataAudit.allowedKeys.map((key) => (
                      <li key={key}>{key}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="sly-col-label deny">sly_data blocked (deny-by-default)</div>
                  <ul className="sly-keys">
                    {proposal.slyDataAudit.blockedKeys.map((key) => (
                      <li key={key}>{key}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            <div className="boundary-column peer-col">
              <div className="col-title-row">
                <h3 className="col-heading">Federated Peer · {proposal.peerLabel}</h3>
                <span className="origin-tag">{proposal.peerOrigin}</span>
              </div>

              <ul className="agent-lineup">
                <li>
                  <span className="mono">{proposal.peerNetworkName}</span>
                  <span className="agent-role-note">Exact manifest match required</span>
                </li>
                <li>
                  <span className="mono">veritas_auditor &rarr; clause_checker</span>
                  <span className="agent-role-note">Runs inside caller browser</span>
                </li>
              </ul>

              <div>
                <div className="sly-col-label peer">Required peer permissions</div>
                <ul className="permission-list">
                  {proposal.peerPermissions.slice(0, 3).map((perm) => (
                    <li key={perm}>{perm}</li>
                  ))}
                </ul>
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
                  {proposal.budgetLimits.maxSteps} steps / {proposal.budgetLimits.maxRemoteCalls} remote /{' '}
                  {Math.round(proposal.budgetLimits.maxExecutionMs / 1000)}s
                </strong>
              </span>
            </div>

            <div className="proposal-cta-group">
              {sessionTrusted && (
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
                    ? 'Executing mesh…'
                    : sessionTrusted
                      ? 'Run Mesh (Origin Trusted)'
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
