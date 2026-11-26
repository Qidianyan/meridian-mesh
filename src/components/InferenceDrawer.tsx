import { useEffect, useRef, useState } from 'react';
import { detectProviderPresetFromKey, maskApiKey } from '../runtime/inference';
import type { InferenceMode, InferenceProfile } from '../runtime/types';

interface InferenceDrawerProps {
  open: boolean;
  onClose: () => void;
  profile: InferenceProfile;
  onSaveProfile: (next: InferenceProfile) => void;
  onClearProfile: () => void;
}

export function InferenceDrawer({
  open,
  onClose,
  profile,
  onSaveProfile,
  onClearProfile,
}: InferenceDrawerProps) {
  const [draft, setDraft] = useState<InferenceProfile>(profile);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      setDraft(profile);
      setStatusNote(null);
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, profile]);

  if (!open) return null;

  const selectMode = (mode: InferenceMode) => {
    if (mode === 'sandbox') {
      setDraft({ ...draft, mode: 'sandbox' });
    } else if (mode === 'otari-us') {
      setDraft({
        ...draft,
        mode: 'otari-us',
        baseUrl: 'https://api.otari.ai/api/v1',
        model: 'alibaba/qwen3.8-flash',
      });
    } else if (mode === 'otari-eu') {
      setDraft({
        ...draft,
        mode: 'otari-eu',
        baseUrl: 'https://eu.api.otari.ai/api/v1',
        model: 'alibaba/qwen3.8-flash',
      });
    } else {
      setDraft({
        ...draft,
        mode: 'openai-compatible',
        baseUrl: draft.baseUrl.includes('otari.ai') ? 'https://openrouter.ai/api/v1' : draft.baseUrl,
        model: draft.model === 'alibaba/qwen3.8-flash' ? 'openai/gpt-4o-mini' : draft.model,
      });
    }
  };

  const handleKeyInput = (value: string) => {
    const detected = detectProviderPresetFromKey(value);
    if (detected) {
      setDraft({ ...draft, ...detected, apiKey: value });
      setStatusNote(`Detected ${detected.mode} endpoint automatically from key prefix.`);
    } else {
      setDraft({ ...draft, apiKey: value });
    }
  };

  const handleSave = () => {
    onSaveProfile(draft);
    setStatusNote(
      draft.mode === 'sandbox' || !draft.apiKey.trim()
        ? 'Saved Zero-Key Deterministic Protocol Sandbox mode.'
        : `Saved BYOK profile (${draft.mode}) locally in browser storage.`
    );
  };

  const handleClear = () => {
    onClearProfile();
    setDraft({
      mode: 'sandbox',
      baseUrl: 'https://api.otari.ai/api/v1',
      model: 'alibaba/qwen3.8-flash',
      apiKey: '',
      maxTokens: 1024,
    });
    setStatusNote('Deleted stored BYOK key from origin localStorage and returned to Zero-Key Sandbox.');
  };

  return (
    <div
      className="drawer-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="drawer-panel" aria-label="Inference router and BYOK configuration" data-testid="inference-drawer">
        <div className="drawer-header">
          <h2 className="panel-heading">Pluggable Inference &amp; BYOK</h2>
          <button type="button" className="btn" onClick={onClose} data-testid="close-inference-drawer">
            Close
          </button>
        </div>

        <div className="drawer-content">
          <p className="field-hint">
            Active credential: <strong className="mono">{maskApiKey(profile.apiKey)}</strong>. Per MVP Profile 0.3
            Section 4, keys remain strictly in your browser and are sent only to the router below, never to peer sites,
            URLs, manifests, or execution receipts.
          </p>

          <div className="field-group">
            <span className="field-label">Inference backend</span>
            <div className="segmented-control" role="group" aria-label="Inference mode selector">
              <button
                type="button"
                className={`seg-btn ${draft.mode === 'sandbox' ? 'active' : ''}`}
                onClick={() => selectMode('sandbox')}
              >
                Zero-Key Sandbox
              </button>
              <button
                type="button"
                className={`seg-btn ${draft.mode === 'otari-us' ? 'active' : ''}`}
                onClick={() => selectMode('otari-us')}
              >
                Otari US
              </button>
              <button
                type="button"
                className={`seg-btn ${draft.mode === 'otari-eu' ? 'active' : ''}`}
                onClick={() => selectMode('otari-eu')}
              >
                Otari EU
              </button>
              <button
                type="button"
                className={`seg-btn ${draft.mode === 'openai-compatible' ? 'active' : ''}`}
                onClick={() => selectMode('openai-compatible')}
              >
                OpenAI / Proxy
              </button>
            </div>
          </div>

          <div className="field-group">
            <label htmlFor="byok-api-key" className="field-label">
              API Key (optional, leave blank for zero-key sandbox)
            </label>
            <input
              id="byok-api-key"
              type="password"
              autoComplete="off"
              className="field-input mono"
              value={draft.apiKey}
              onChange={(e) => handleKeyInput(e.target.value)}
              placeholder="otk_... / otk_v1_eu_... / sk-or-... / sk-..."
              data-testid="byok-key-input"
            />
            <p className="field-hint">
              Pasting a Mozilla Otari key auto-selects the US or EU gateway (<span className="mono">/api/v1</span>) and{' '}
              <span className="mono">alibaba/qwen3.8-flash</span> with an explicit <span className="mono">max_tokens</span> cap.
            </p>
          </div>

          <div className="field-group">
            <label htmlFor="byok-base-url" className="field-label">
              Router Base URL
            </label>
            <input
              id="byok-base-url"
              type="url"
              className="field-input mono"
              value={draft.baseUrl}
              onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
              data-testid="byok-baseurl-input"
            />
          </div>

          <div className="field-group">
            <label htmlFor="byok-model-id" className="field-label">
              Model ID
            </label>
            <input
              id="byok-model-id"
              type="text"
              className="field-input mono"
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
              data-testid="byok-model-input"
            />
          </div>

          <div className="receipt-actions">
            <button type="button" className="btn btn-primary" onClick={handleSave} data-testid="save-byok-btn">
              Save Router Settings
            </button>
            <button type="button" className="btn" onClick={handleClear} data-testid="clear-byok-btn">
              Delete Stored Key
            </button>
          </div>

          {statusNote && (
            <div className="verify-note" role="status" data-testid="byok-status-note">
              {statusNote}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
