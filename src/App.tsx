import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExecutionReceiptStage } from './components/ExecutionReceiptStage';
import {
  FederatedTopologyDiagram,
  type TopologyRuntimeStatus,
} from './components/FederatedTopologyDiagram';
import { InferenceDrawer } from './components/InferenceDrawer';
import { INTENT_PRESETS, IntentProposalStage } from './components/IntentProposalStage';
import { ProtocolDrawer } from './components/ProtocolDrawer';
import { TopBar } from './components/TopBar';
import {
  ExportConfirmDialog,
  McpConsentDialog,
  TrustConsentDialog,
} from './components/TrustConsentDialog';
import { ExecutionBudget } from './runtime/budget';
import { MeridianMeshEngine, type LoadedCallerNode } from './runtime/engine';
import {
  clearInferenceProfile,
  loadInferenceProfile,
  resolveEffectiveRouter,
  saveInferenceProfile,
} from './runtime/inference';
import { formatAuditReportMarkdown, type TrustedSignersInput } from './runtime/receipt';
import type {
  ConformanceProbeResult,
  ConsentDecision,
  ExecutionOutcome,
  InferenceProfile,
  NetworkLogEntry,
  OrchestrationProposal,
  TrustBoundaryConsentRequest,
} from './runtime/types';
import { parsePeerNetworkUrl } from './runtime/validator';

function getValidQueryPeerParam(paramName: string): string | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get(paramName)?.trim();
  if (!raw) return null;
  try {
    return parsePeerNetworkUrl(raw, window.location.href).url;
  } catch {
    return null;
  }
}

export function App() {
  const initialVeritas = useMemo(() => getValidQueryPeerParam('peer'), []);
  const initialKestrel = useMemo(() => getValidQueryPeerParam('kestrel'), []);
  const engineRef = useRef<MeridianMeshEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new MeridianMeshEngine({
      peerUrlOverride: initialVeritas,
      kestrelUrlOverride: initialKestrel,
    });
  }
  const inFlightRef = useRef(false);
  const exportBudgetRef = useRef<ExecutionBudget>(
    new ExecutionBudget({ maxSteps: 100, maxRemoteCalls: 100, maxExecutionMs: 86_400_000 })
  );
  const consentResolverRef = useRef<((decision: ConsentDecision) => void) | null>(null);
  const mcpConsentResolverRef = useRef<((approved: boolean) => void) | null>(null);

  const [callerNode, setCallerNode] = useState<LoadedCallerNode | null>(null);
  const [trustAnchors, setTrustAnchors] = useState<TrustedSignersInput | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [policyBlockNotice, setPolicyBlockNotice] = useState<string | null>(null);
  const [inferenceProfile, setInferenceProfile] = useState<InferenceProfile>(() => loadInferenceProfile());
  const [intentInput, setIntentInput] = useState(INTENT_PRESETS[0].intent);
  const [peerMode, setPeerMode] = useState<'cohosted' | 'cross-origin' | 'custom'>(() => {
    if (initialVeritas || initialKestrel) {
      if (initialVeritas?.includes('localhost:4174') && (!initialKestrel || initialKestrel.includes(':4175'))) {
        return 'cross-origin';
      }
      return 'custom';
    }
    return 'cohosted';
  });
  const [customPeerUrl, setCustomPeerUrl] = useState<string>(() => initialVeritas ?? initialKestrel ?? '');

  const [proposal, setProposal] = useState<OrchestrationProposal | null>(null);
  const [consentRequest, setConsentRequest] = useState<TrustBoundaryConsentRequest | null>(null);
  const [mcpConsentOrigin, setMcpConsentOrigin] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [outcome, setOutcome] = useState<ExecutionOutcome | null>(null);
  const [receiptTampered, setReceiptTampered] = useState(false);
  const [networkLogs, setNetworkLogs] = useState<NetworkLogEntry[]>([]);
  const [probes, setProbes] = useState<Record<string, ConformanceProbeResult>>({});
  const [protocolDrawerOpen, setProtocolDrawerOpen] = useState(false);
  const [inferenceDrawerOpen, setInferenceDrawerOpen] = useState(false);
  const [pendingExportReceiptId, setPendingExportReceiptId] = useState<string | null>(null);
  const [exportStatusMessage, setExportStatusMessage] = useState<string | null>(null);
  const [sessionTrustRevision, setSessionTrustRevision] = useState(0);

  const effectiveRouter = useMemo(
    () => resolveEffectiveRouter(inferenceProfile, outcome?.peerManifest),
    [inferenceProfile, outcome?.peerManifest]
  );

  const recompileProposal = useCallback(
    (nextIntent?: string, profileOverride?: InferenceProfile) => {
      const engine = engineRef.current;
      if (!engine || !engine.getLoadedCallerNode()) return;
      const targetIntent = (nextIntent ?? intentInput).trim() || INTENT_PRESETS[0].intent;
      const compiled = engine.compileProposal(targetIntent, profileOverride ?? inferenceProfile);
      setProposal(compiled);
    },
    [inferenceProfile, intentInput]
  );

  useEffect(() => {
    let active = true;
    const engine = engineRef.current!;
    engine
      .loadCallerNode()
      .then(async (loaded) => {
        if (!active) return;
        const anchors = await engine.getTrustAnchors();
        if (!active) return;
        setCallerNode(loaded);
        setTrustAnchors(anchors);
        setNetworkLogs(loaded.logs);
        const blocked = loaded.logs.filter((l) => l.artifactRole === 'audit' && l.status === 403);
        if (blocked.length > 0) {
          setPolicyBlockNotice(blocked.map((b) => b.note || b.url).join(' | '));
        }
        const compiled = engine.compileProposal(INTENT_PRESETS[0].intent, inferenceProfile);
        setProposal(compiled);
      })
      .catch((err) => {
        if (!active) return;
        setBootError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
    // Initial boot load only; recompileProposal updates on profile changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectPeerMode = (mode: 'cohosted' | 'cross-origin' | 'custom') => {
    const engine = engineRef.current!;
    setPeerMode(mode);
    if (mode === 'cohosted') {
      engine.setPeerUrlOverride(null);
      engine.setKestrelUrlOverride(null);
    } else if (mode === 'cross-origin') {
      engine.setPeerUrlOverride('http://localhost:4174/veritas_compliance_peer');
      engine.setKestrelUrlOverride('http://127.0.0.1:4175/kestrel_provenance_peer');
    } else if (customPeerUrl || initialVeritas) {
      engine.setPeerUrlOverride(customPeerUrl || initialVeritas);
      engine.setKestrelUrlOverride(initialKestrel);
    }
    recompileProposal();
  };

  const handleBindCustomPeer = (url: string) => {
    const engine = engineRef.current!;
    setCustomPeerUrl(url);
    setPeerMode('custom');
    engine.setPeerUrlOverride(url);
    recompileProposal();
  };

  const requestInteractiveConsent = useCallback(
    (req: TrustBoundaryConsentRequest): Promise<ConsentDecision> =>
      new Promise<ConsentDecision>((resolve) => {
        consentResolverRef.current = resolve;
        setConsentRequest(req);
      }),
    []
  );

  const handleConsentDecision = useCallback((decision: ConsentDecision) => {
    const resolver = consentResolverRef.current;
    consentResolverRef.current = null;
    setConsentRequest(null);
    if (resolver) {
      resolver(decision);
    }
  }, []);

  const requestMcpConsent = useCallback(
    (endpointOrigin: string): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        mcpConsentResolverRef.current = resolve;
        setMcpConsentOrigin(endpointOrigin);
      }),
    []
  );

  const handleMcpConsentDecision = useCallback((approved: boolean) => {
    const resolver = mcpConsentResolverRef.current;
    mcpConsentResolverRef.current = null;
    setMcpConsentOrigin(null);
    if (resolver) {
      resolver(approved);
    }
  }, []);

  const handleReviewAndRun = useCallback(async () => {
    if (inFlightRef.current || !proposal) return;
    inFlightRef.current = true;
    const engine = engineRef.current!;
    setIsRunning(true);
    setReceiptTampered(false);
    setExportStatusMessage(null);
    try {
      const result = await engine.executeMultiHopProposal(
        proposal,
        requestInteractiveConsent,
        inferenceProfile
      );
      setOutcome(result);
      setNetworkLogs((prev) => [...prev, ...result.networkLogs]);
      setSessionTrustRevision((v) => v + 1);
    } finally {
      inFlightRef.current = false;
      setIsRunning(false);
    }
  }, [inferenceProfile, proposal, requestInteractiveConsent]);

  const handleSaveProfile = (next: InferenceProfile) => {
    const saved = saveInferenceProfile(next);
    setInferenceProfile(saved);
    recompileProposal(undefined, saved);
  };

  const handleClearProfile = () => {
    const cleared = clearInferenceProfile();
    setInferenceProfile(cleared);
    recompileProposal(undefined, cleared);
  };

  const handleRunProbe = (
    kind:
      | 'denied-origin'
      | 'malformed-network'
      | 'composition-cycle'
      | 'budget-overflow'
      | 'prompt-injection'
  ) => {
    const engine = engineRef.current!;
    const result = engine.runConformanceProbe(kind);
    setProbes((prev) => ({ ...prev, [kind]: result }));
  };

  const triggerBrowserDownload = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleConfirmExportReceipt = async () => {
    setPendingExportReceiptId(null);
    if (!outcome?.receipt || !engineRef.current) return;
    const actionRes = await engineRef.current.executeIrreversibleExportAction(
      outcome.receipt,
      async () => true,
      exportBudgetRef.current
    );
    if (!actionRes.ok) {
      setExportStatusMessage(actionRes.error ?? 'Irreversible export action was blocked.');
      return;
    }
    triggerBrowserDownload(
      JSON.stringify(outcome.receipt, null, 2),
      `${outcome.receipt.receiptId}.json`,
      'application/json'
    );
    setExportStatusMessage(
      `Exported verifiable ECDSA-signed receipt ${outcome.receipt.receiptId}.json via website_export_audit_receipt.`
    );
  };

  const handleExportMarkdownAudit = () => {
    if (!outcome?.receipt || receiptTampered) return;
    const markdown = formatAuditReportMarkdown(outcome.receipt);
    const filename = `${outcome.receipt.receiptId}-audit-report.md`;
    triggerBrowserDownload(markdown, filename, 'text/markdown;charset=utf-8');
    setExportStatusMessage(
      `Exported Markdown audit report ${filename} with ${outcome.receipt.findings.length} grounded findings and SHA-256 fingerprint.`
    );
  };

  const allHopsTrusted = useMemo(() => {
    void sessionTrustRevision;
    if (!proposal || !engineRef.current) return false;
    return proposal.hops.every((hop) => engineRef.current!.isOriginSessionTrusted(hop.peerOrigin));
  }, [proposal, sessionTrustRevision]);

  const anyHopTrusted = useMemo(() => {
    void sessionTrustRevision;
    if (!proposal || !engineRef.current) return false;
    return proposal.hops.some((hop) => engineRef.current!.isOriginSessionTrusted(hop.peerOrigin));
  }, [proposal, sessionTrustRevision]);

  const veritasQuickUrl = proposal?.hops[0]?.peerNetworkUrl ?? './peers/veritas/veritas_compliance_peer';
  const kestrelQuickUrl = proposal?.hops[1]?.peerNetworkUrl ?? './peers/kestrel/kestrel_provenance_peer';

  const topologyStatus: TopologyRuntimeStatus = useMemo(() => {
    if (consentRequest) return 'awaiting-consent';
    if (isRunning) return 'running';
    if (receiptTampered) return 'tampered';
    if (!outcome) return 'idle';
    return outcome.status;
  }, [consentRequest, isRunning, outcome, receiptTampered]);

  const hop1Status = useMemo(() => {
    if (consentRequest?.hopIndex === 1) return 'prompting' as const;
    if (consentRequest?.hopIndex === 2) return 'verified' as const;
    const h1 = outcome?.receipt?.hopReceipts.find((h) => h.hopIndex === 1);
    if (h1) return h1.status;
    if (outcome?.status === 'error') return 'error' as const;
    return 'pending' as const;
  }, [consentRequest, outcome]);

  const hop2Status = useMemo(() => {
    if (consentRequest?.hopIndex === 1) return 'pending' as const;
    if (consentRequest?.hopIndex === 2) return 'prompting' as const;
    const h2 = outcome?.receipt?.hopReceipts.find((h) => h.hopIndex === 2);
    if (h2) return h2.status;
    if (outcome?.status === 'partial' && outcome.errorMessage) return 'error' as const;
    return 'pending' as const;
  }, [consentRequest, outcome]);

  const topologyProps = useMemo(
    () => ({
      status: topologyStatus,
      activeHop: consentRequest?.hopIndex ?? null,
      callerOrigin: callerNode?.origin ?? 'local-origin',
      veritasOrigin: proposal?.hops[0]?.peerOrigin ?? 'co-hosted',
      kestrelOrigin: proposal?.hops[1]?.peerOrigin ?? 'co-hosted',
      veritasKeys: proposal?.hops[0]?.slyDataAudit.allowedKeys ?? ['audit_scope', 'jurisdiction'],
      kestrelKeys: proposal?.hops[1]?.slyDataAudit.allowedKeys ?? ['artifact_hash', 'sbom_format'],
      activeRouterLabel: effectiveRouter.activeRouterLabel,
      receiptDigest: outcome?.receipt?.canonicalSha256 ?? null,
      hop1Status,
      hop2Status,
    }),
    [
      callerNode?.origin,
      consentRequest?.hopIndex,
      effectiveRouter.activeRouterLabel,
      hop1Status,
      hop2Status,
      outcome?.receipt?.canonicalSha256,
      proposal?.hops,
      topologyStatus,
    ]
  );

  return (
    <>
      <TopBar
        activeRouterLabel={effectiveRouter.activeRouterLabel}
        byokActive={effectiveRouter.byokActive}
        onOpenInference={() => setInferenceDrawerOpen(true)}
        onOpenProtocol={() => setProtocolDrawerOpen(true)}
      />

      <main className="workbench-shell">
        {bootError && (
          <div className="panel-block" style={{ padding: '20px', borderTop: '3px solid var(--accent-terracotta)' }}>
            <strong>Failed to load public Open Agentic Web manifest:</strong> {bootError}
          </div>
        )}
        {policyBlockNotice && (
          <div
            className="verify-note tampered"
            role="alert"
            data-testid="policy-block-banner"
          >
            <strong>Closed peer_policy enforced:</strong> {policyBlockNotice}
          </div>
        )}

        <IntentProposalStage
          callerNode={callerNode}
          intentInput={intentInput}
          onIntentInputChange={setIntentInput}
          onCompileIntent={(next) => recompileProposal(next)}
          proposal={proposal}
          peerMode={peerMode}
          customPeerUrl={customPeerUrl}
          onSelectPeerMode={handleSelectPeerMode}
          onReviewAndRun={() => void handleReviewAndRun()}
          isRunning={isRunning}
          allHopsTrusted={allHopsTrusted}
          anyHopTrusted={anyHopTrusted}
          onRevokeTrust={() => {
            engineRef.current?.revokeSessionConsent();
            setSessionTrustRevision((v) => v + 1);
          }}
        />

        <FederatedTopologyDiagram {...topologyProps} variant="workbench" />

        <ExecutionReceiptStage
          outcome={outcome}
          trustedSigners={trustAnchors}
          probes={probes}
          onRunProbe={handleRunProbe}
          onRequestExportReceipt={() => {
            if (outcome?.receipt) {
              setPendingExportReceiptId(outcome.receipt.receiptId);
            }
          }}
          onExportMarkdownAudit={handleExportMarkdownAudit}
          onTamperStateChange={setReceiptTampered}
          exportStatusMessage={exportStatusMessage}
        />
      </main>

      <footer className="footer-bar">
        <span>Meridian Mesh · Open Agentic Web MVP Profile 0.3 3-node static mesh</span>
        <div className="footer-links">
          <a href="./agent-manifest.json">agent-manifest.json</a>
          <a href="./meridian_research_hub.network.json">network.json</a>
          <a href="./peers/veritas/">Veritas Peer</a>
          <a href="./peers/kestrel/">Kestrel Peer</a>
          <a href="./runtime.js">runtime.js (ESM)</a>
        </div>
      </footer>

      <TrustConsentDialog request={consentRequest} onDecide={handleConsentDecision} />

      <McpConsentDialog endpointOrigin={mcpConsentOrigin} onDecide={handleMcpConsentDecision} />

      <ExportConfirmDialog
        receiptId={pendingExportReceiptId}
        digest={outcome?.receipt?.canonicalSha256 ?? ''}
        onConfirm={() => void handleConfirmExportReceipt()}
        onCancel={() => setPendingExportReceiptId(null)}
      />

      <ProtocolDrawer
        open={protocolDrawerOpen}
        onClose={() => setProtocolDrawerOpen(false)}
        callerNode={callerNode}
        trustedSigners={trustAnchors}
        peerArtifacts={outcome?.peerArtifacts ?? []}
        networkLogs={networkLogs}
        currentReceipt={outcome?.receipt ?? null}
        topologyProps={topologyProps}
        veritasQuickUrl={veritasQuickUrl}
        kestrelQuickUrl={kestrelQuickUrl}
        onAuditLiveSite={(url) => engineRef.current!.auditLiveSite(url)}
        onProbeMcpEndpoint={(url) => engineRef.current!.discoverMcpEndpoint(url, requestMcpConsent)}
        onBindCustomPeer={handleBindCustomPeer}
      />

      <InferenceDrawer
        open={inferenceDrawerOpen}
        onClose={() => setInferenceDrawerOpen(false)}
        profile={inferenceProfile}
        onSaveProfile={handleSaveProfile}
        onClearProfile={handleClearProfile}
      />
    </>
  );
}

export default App;
