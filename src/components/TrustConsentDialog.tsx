import { useEffect, useId, useRef } from 'react';
import type { ConsentDecision, TrustBoundaryConsentRequest } from '../runtime/types';

interface TrustConsentDialogProps {
  request: TrustBoundaryConsentRequest | null;
  onDecide: (decision: ConsentDecision) => void;
}

export function TrustConsentDialog({ request, onDecide }: TrustConsentDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (request) {
      if (!dialog.open) {
        dialog.returnValue = '';
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [request]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      const value = dialog.returnValue;
      dialog.returnValue = '';
      if (!request) return;
      if (value === 'allow-once' || value === 'allow-session' || value === 'decline') {
        onDecide(value);
      } else {
        onDecide('decline');
      }
    };

    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onDecide, request]);

  return (
    <dialog
      ref={dialogRef}
      className="meridian-dialog"
      aria-labelledby={titleId}
      data-testid="trust-consent-dialog"
      data-hop-index={request?.hopIndex ?? 0}
    >
      {request && (
        <>
          <div className="dialog-head">
            <h1 id={titleId} className="dialog-title">
              Hop {request.hopIndex} of {request.totalHops} · Approve {request.peerLabel}
            </h1>
            <p className="dialog-subtitle">
              No request has been sent to this peer origin yet. Review the destination, bounded prompt, and destination-scoped sly_data boundary before execution.
            </p>
          </div>

          <div className="dialog-body">
            {request.pinDriftWarning && (
              <div className="verify-note tampered" role="alert" data-testid="pin-drift-warning">
                <strong>Pin Guard Alert:</strong> {request.pinDriftWarning}
              </div>
            )}
            <div className="dialog-fact-grid">
              <div className="dialog-fact-row">
                <span className="dialog-fact-label">Destination origin</span>
                <span className="mono">{request.destinationOrigin}</span>
              </div>
              <div className="dialog-fact-row">
                <span className="dialog-fact-label">Exact network</span>
                <span className="mono">{request.destinationNetwork}</span>
              </div>
              <div className="dialog-fact-row">
                <span className="dialog-fact-label">Caller router locked</span>
                <span>{request.callerRouterEnforced}</span>
              </div>
              <div className="dialog-fact-row">
                <span className="dialog-fact-label">Credential boundary</span>
                <span>
                  Visitor BYOK key never leaves caller-to-router requests; peer fetches use{' '}
                  <span className="mono">credentials: omit</span>.
                </span>
              </div>
              <div className="dialog-fact-row">
                <span className="dialog-fact-label">sly_data forwarded</span>
                <span className="mono">
                  {request.slyDataAudit.allowedKeys.length > 0
                    ? request.slyDataAudit.allowedKeys.join(', ')
                    : 'none (deny-by-default)'}
                </span>
              </div>
              <div className="dialog-fact-row">
                <span className="dialog-fact-label">sly_data blocked</span>
                <span className="mono">{request.slyDataAudit.blockedKeys.join(', ')}</span>
              </div>
            </div>

            <div>
              <div className="dialog-fact-label" style={{ marginBottom: '4px' }}>
                Bounded request preview (&le;140 chars)
              </div>
              <p className="dialog-quote">{request.requestPreview}</p>
            </div>
          </div>

          <form method="dialog" className="dialog-actions">
            <button
              type="submit"
              value="decline"
              className="btn"
              autoFocus
              data-testid="consent-decline-btn"
            >
              Decline (Fail Closed)
            </button>
            <button
              type="submit"
              value="allow-session"
              className="btn"
              data-testid="consent-session-btn"
            >
              Trust This Session
            </button>
            <button
              type="submit"
              value="allow-once"
              className="btn btn-primary"
              data-testid="consent-allow-once-btn"
            >
              Allow Once &amp; Run Hop {request.hopIndex}
            </button>
          </form>
        </>
      )}
    </dialog>
  );
}

interface ExportConfirmDialogProps {
  receiptId: string | null;
  digest: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ExportConfirmDialog({
  receiptId,
  digest,
  onConfirm,
  onCancel,
}: ExportConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (receiptId) {
      if (!dialog.open) {
        dialog.returnValue = '';
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [receiptId]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      const value = dialog.returnValue;
      dialog.returnValue = '';
      if (!receiptId) return;
      if (value === 'export') onConfirm();
      else onCancel();
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onCancel, onConfirm, receiptId]);

  return (
    <dialog
      ref={dialogRef}
      className="meridian-dialog"
      aria-labelledby={titleId}
      data-testid="export-confirm-dialog"
    >
      {receiptId && (
        <>
          <div className="dialog-head">
            <h1 id={titleId} className="dialog-title">
              Confirm irreversible local site action
            </h1>
            <p className="dialog-subtitle">
              Per MVP Profile 0.3 Section 3.1, irreversible site actions require explicit visitor confirmation showing the action name and arguments.
            </p>
          </div>
          <div className="dialog-body">
            <div className="dialog-fact-grid">
              <div className="dialog-fact-row">
                <span className="dialog-fact-label">Site action</span>
                <span className="mono">website_export_audit_receipt (effect: irreversible)</span>
              </div>
              <div className="dialog-fact-row">
                <span className="dialog-fact-label">Receipt ID</span>
                <span className="mono">{receiptId}</span>
              </div>
              <div className="dialog-fact-row">
                <span className="dialog-fact-label">SHA-256 digest</span>
                <span className="mono">{digest}</span>
              </div>
            </div>
          </div>
          <form method="dialog" className="dialog-actions">
            <button type="submit" value="cancel" className="btn" autoFocus>
              Cancel
            </button>
            <button type="submit" value="export" className="btn btn-primary" data-testid="confirm-export-btn">
              Download Receipt JSON
            </button>
          </form>
        </>
      )}
    </dialog>
  );
}

interface McpConsentDialogProps {
  endpointOrigin: string | null;
  onDecide: (approved: boolean) => void;
}

export function McpConsentDialog({ endpointOrigin, onDecide }: McpConsentDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (endpointOrigin) {
      if (!dialog.open) {
        dialog.returnValue = '';
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [endpointOrigin]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      const value = dialog.returnValue;
      dialog.returnValue = '';
      if (!endpointOrigin) return;
      onDecide(value === 'approve');
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [endpointOrigin, onDecide]);

  return (
    <dialog
      ref={dialogRef}
      className="meridian-dialog"
      aria-labelledby={titleId}
      data-testid="mcp-consent-dialog"
    >
      {endpointOrigin && (
        <>
          <div className="dialog-head">
            <h1 id={titleId} className="dialog-title">
              Approve third-party MCP endpoint probe
            </h1>
            <p className="dialog-subtitle">
              Per MVP Profile 0.3, contacting a third-party MCP origin requires explicit visitor approval. Zero caller BYOK keys or cookies will be forwarded.
            </p>
          </div>
          <div className="dialog-body">
            <div className="dialog-fact-grid">
              <div className="dialog-fact-row">
                <span className="dialog-fact-label">Target MCP origin</span>
                <span className="mono">{endpointOrigin}</span>
              </div>
              <div className="dialog-fact-row">
                <span className="dialog-fact-label">Credential boundary</span>
                <span className="mono">credentials: omit · 0 BYOK keys</span>
              </div>
            </div>
          </div>
          <form method="dialog" className="dialog-actions">
            <button type="submit" value="decline" className="btn" autoFocus data-testid="mcp-consent-decline-btn">
              Decline (Fail Closed)
            </button>
            <button type="submit" value="approve" className="btn btn-primary" data-testid="mcp-consent-approve-btn">
              Allow MCP Probe
            </button>
          </form>
        </>
      )}
    </dialog>
  );
}
