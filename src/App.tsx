import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExecutionReceiptStage } from './components/ExecutionReceiptStage';
import { InferenceDrawer } from './components/InferenceDrawer';
import { INTENT_PRESETS, IntentProposalStage } from './components/IntentProposalStage';
import { ProtocolDrawer } from './components/ProtocolDrawer';
import { TopBar } from './components/TopBar';
import { ExportConfirmDialog, TrustConsentDialog } from './components/TrustConsentDialog';
import { MeridianMeshEngine, type LoadedCallerNode } from './runtime/engine';
import {
  clearInferenceProfile,
  loadInferenceProfile,
  resolveEffectiveRouter,
  saveInferenceProfile,
} from './runtime/inference';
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
  const consentResolverRef = useRef<((decision: ConsentDecision) => void) | null>(null);

  const [callerNode, setCallerNode] = useState<LoadedCallerNode | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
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
  const [isRunning, setIsRunning] = useState(false);
  const [outcome, setOutcome] = useState<ExecutionOutcome | null>(null);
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
      .then((loaded) => {
        if (!active) return;
        setCallerNode(loaded);
        setNetworkLogs(loaded.logs);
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

  const handleReviewAndRun = useCallback(async () => {
    if (inFlightRef.current || !proposal) return;
    inFlightRef.current = true;
    const engine = engineRef.current!;
    setIsRunning(true);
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
    kind: 'denied-origin' | 'malformed-network' | 'composition-cycle' | 'budget-overflow'
  ) => {
    const engine = engineRef.current!;
    const result = engine.runConformanceProbe(kind);
    setProbes((prev) => ({ ...prev, [kind]: result }));
  };

  const handleConfirmExportReceipt = () => {
    setPendingExportReceiptId(null);
    if (!outcome?.receipt) return;
    const blob = new Blob([JSON.stringify(outcome.receipt, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${outcome.receipt.receiptId}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExportStatusMessage(
      `Exported verifiable receipt ${outcome.receipt.receiptId}.json after visitor confirmation.`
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

        <ExecutionReceiptStage
          outcome={outcome}
          probes={probes}
          onRunProbe={handleRunProbe}
          onRequestExportReceipt={() => {
            if (outcome?.receipt) {
              setPendingExportReceiptId(outcome.receipt.receiptId);
            }
          }}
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

      <ExportConfirmDialog
        receiptId={pendingExportReceiptId}
        digest={outcome?.receipt?.canonicalSha256 ?? ''}
        onConfirm={handleConfirmExportReceipt}
        onCancel={() => setPendingExportReceiptId(null)}
      />

      <ProtocolDrawer
        open={protocolDrawerOpen}
        onClose={() => setProtocolDrawerOpen(false)}
        callerNode={callerNode}
        peerArtifacts={outcome?.peerArtifacts ?? []}
        networkLogs={networkLogs}
        activeRouterLabel={effectiveRouter.activeRouterLabel}
        veritasQuickUrl={veritasQuickUrl}
        kestrelQuickUrl={kestrelQuickUrl}
        onAuditLiveSite={(url) => engineRef.current!.auditLiveSite(url)}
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
