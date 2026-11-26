import { MeridianMark, MeshLayersIcon, SlidersIcon } from './MeridianMark';

interface TopBarProps {
  activeRouterLabel: string;
  byokActive: boolean;
  onOpenInference: () => void;
  onOpenProtocol: () => void;
}

export function TopBar({
  activeRouterLabel,
  byokActive,
  onOpenInference,
  onOpenProtocol,
}: TopBarProps) {
  return (
    <header className="top-bar">
      <div className="top-bar-inner">
        <a className="brand-lockup" href="#top">
          <MeridianMark />
          <span className="brand-name">Meridian Mesh</span>
          <span className="brand-spec">MVP Profile 0.3</span>
        </a>

        <div className="top-bar-actions">
          <span className="router-readout" title={activeRouterLabel}>
            <span className={`router-dot ${byokActive ? 'byok' : ''}`} aria-hidden="true" />
            <span>{byokActive ? 'BYOK Active' : 'Zero-Key Sandbox'}</span>
          </span>

          <button
            type="button"
            className="btn whitespace-nowrap"
            onClick={onOpenInference}
            data-testid="open-inference-drawer"
          >
            <SlidersIcon />
            <span className="btn-label-full">Inference &amp; BYOK</span>
            <span className="btn-label-short">BYOK</span>
          </button>

          <button
            type="button"
            className="btn whitespace-nowrap"
            onClick={onOpenProtocol}
            data-testid="open-protocol-drawer"
          >
            <MeshLayersIcon />
            <span className="btn-label-full">Protocol &amp; Network</span>
            <span className="btn-label-short">Protocol</span>
          </button>
        </div>
      </div>
    </header>
  );
}
