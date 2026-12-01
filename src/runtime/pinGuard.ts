import type { PeerPinRecord, PinVerificationResult } from './types';

export const PIN_STORAGE_KEY = 'meridian_mesh_peer_pins_v1';

type PinStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class PeerPinGuard {
  private readonly memoryPins = new Map<string, PeerPinRecord>();
  private readonly storage?: PinStore;

  constructor(storage?: PinStore) {
    if (storage) {
      this.storage = storage;
    } else if (typeof localStorage !== 'undefined') {
      this.storage = localStorage;
    }
    this.hydrate();
  }

  private hydrate(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(PIN_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, PeerPinRecord>;
      if (!parsed || typeof parsed !== 'object') return;
      for (const [k, rec] of Object.entries(parsed)) {
        if (rec && typeof rec.manifestSha256 === 'string' && typeof rec.networkSha256 === 'string') {
          this.memoryPins.set(k, rec);
        }
      }
    } catch {
      // Corrupt storage fails closed to empty pin store rather than crashing boot.
    }
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      const serialized: Record<string, PeerPinRecord> = {};
      for (const [k, v] of this.memoryPins.entries()) {
        serialized[k] = v;
      }
      this.storage.setItem(PIN_STORAGE_KEY, JSON.stringify(serialized));
    } catch {
      // Ignore storage quota errors in restricted sandboxes; memory pin stays active.
    }
  }

  getPin(peerKey: string): PeerPinRecord | null {
    return this.memoryPins.get(peerKey) ?? null;
  }

  /**
   * Checks a fetched peer manifest + network digest against the pinned record.
   * Per MVP Profile 0.3 §7 (Versioning integrity & caller pinning), any digest drift
   * returns `pin-drift` so the caller can invalidate cached trust and force re-consent.
   */
  verifyOrPin(params: {
    peerKey: string;
    manifestSha256: string;
    networkSha256: string;
  }): PinVerificationResult {
    const existing = this.memoryPins.get(params.peerKey);
    if (!existing) {
      this.memoryPins.set(params.peerKey, {
        peerKey: params.peerKey,
        manifestSha256: params.manifestSha256,
        networkSha256: params.networkSha256,
        pinnedAt: new Date().toISOString(),
      });
      this.persist();
      return {
        status: 'pinned-new',
        peerKey: params.peerKey,
        currentManifestSha256: params.manifestSha256,
        currentNetworkSha256: params.networkSha256,
      };
    }

    if (
      existing.manifestSha256 === params.manifestSha256 &&
      existing.networkSha256 === params.networkSha256
    ) {
      return {
        status: 'pinned-match',
        peerKey: params.peerKey,
        currentManifestSha256: params.manifestSha256,
        currentNetworkSha256: params.networkSha256,
      };
    }

    return {
      status: 'pin-drift',
      peerKey: params.peerKey,
      currentManifestSha256: params.manifestSha256,
      currentNetworkSha256: params.networkSha256,
      previousManifestSha256: existing.manifestSha256,
      previousNetworkSha256: existing.networkSha256,
    };
  }

  /**
   * Detects pin drift BEFORE contacting or re-using cached session trust if pre-fetched hashes exist.
   */
  hasPinDrift(peerKey: string, manifestSha256: string, networkSha256: string): boolean {
    const existing = this.memoryPins.get(peerKey);
    if (!existing) return false;
    return existing.manifestSha256 !== manifestSha256 || existing.networkSha256 !== networkSha256;
  }

  acceptPin(peerKey: string, manifestSha256: string, networkSha256: string): void {
    this.memoryPins.set(peerKey, {
      peerKey,
      manifestSha256,
      networkSha256,
      pinnedAt: new Date().toISOString(),
    });
    this.persist();
  }

  clearAll(): void {
    this.memoryPins.clear();
    if (this.storage) {
      this.storage.removeItem(PIN_STORAGE_KEY);
    }
  }
}
