import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findLocalChromium, MACOS_SAFE_CHROMIUM_ARGS } from '../scripts/chrome-finder.mjs';
import { startStaticCorsServer } from '../scripts/serve-mesh.mjs';

const ROOT_DIR = path.resolve(__dirname, '..');
const VERITAS_DIR = path.join(ROOT_DIR, 'public', 'peers', 'veritas');
const KESTREL_DIR = path.join(ROOT_DIR, 'public', 'peers', 'kestrel');

describe('Playwright 3-Origin Cross-Origin E2E — Meridian Hub -> Veritas -> Kestrel', () => {
  let viteServer: Awaited<ReturnType<typeof createServer>>;
  let hubOrigin = '';
  let veritasServer: Awaited<ReturnType<typeof startStaticCorsServer>>;
  let kestrelServer: Awaited<ReturnType<typeof startStaticCorsServer>>;
  let browser: Awaited<ReturnType<typeof chromium.launch>>;

  beforeAll(async () => {
    viteServer = await createServer({
      root: ROOT_DIR,
      server: { host: '127.0.0.1', port: 0 },
      logLevel: 'silent',
    });
    await viteServer.listen();
    const addr = viteServer.httpServer?.address();
    const port = typeof addr === 'object' && addr ? addr.port : 4173;
    hubOrigin = `http://127.0.0.1:${port}`;

    veritasServer = await startStaticCorsServer(VERITAS_DIR, 'localhost', 0);
    kestrelServer = await startStaticCorsServer(KESTREL_DIR, '127.0.0.1', 0);

    browser = await chromium.launch({
      executablePath: findLocalChromium(),
      headless: true,
      args: MACOS_SAFE_CHROMIUM_ARGS,
    });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    await kestrelServer?.close();
    await veritasServer?.close();
    await viteServer?.close();
  });

  it('executes full 3-origin 2-hop consent, differentiated sly_data, tamper check & restore, and irreversible export', async () => {
    veritasServer.requestLog.length = 0;
    kestrelServer.requestLog.length = 0;
    const veritasUrl = `${veritasServer.origin}/veritas_compliance_peer`;
    const kestrelUrl = `${kestrelServer.origin}/kestrel_provenance_peer`;

    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });

    await page.goto(
      `${hubOrigin}/?peer=${encodeURIComponent(veritasUrl)}&kestrel=${encodeURIComponent(kestrelUrl)}`,
      { waitUntil: 'networkidle' }
    );

    await page.waitForSelector('[data-testid="orchestration-proposal"]');
    expect(veritasServer.requestLog).toHaveLength(0);
    expect(kestrelServer.requestLog).toHaveLength(0);

    // 1. Open Hop 1 Trust Boundary <dialog> and Decline -> zero requests to EITHER peer!
    await page.click('[data-testid="review-and-run-btn"]');
    await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="1"]');
    expect(await page.textContent('[data-testid="trust-consent-dialog"]')).toContain('audit_scope, jurisdiction');
    await page.click('[data-testid="consent-decline-btn"]');
    await page.waitForSelector('[data-outcome-status="declined"]');
    expect(veritasServer.requestLog).toHaveLength(0);
    expect(kestrelServer.requestLog).toHaveLength(0);

    // 2. Re-run -> Approve Hop 1 (Veritas) -> Approve Hop 2 (Kestrel) -> 3-Node Verified Receipt!
    await page.click('[data-testid="review-and-run-btn"]');
    await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="1"]');
    await page.click('[data-testid="consent-allow-once-btn"]');

    // Hop 2 dialog pops with Kestrel origin and Kestrel-only sly_data keys!
    await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="2"]');
    const hop2Text = await page.textContent('[data-testid="trust-consent-dialog"]');
    expect(hop2Text).toContain('Kestrel Provenance Peer');
    expect(hop2Text).toContain('artifact_hash, sbom_format');
    await page.click('[data-testid="consent-allow-once-btn"]');

    await page.waitForSelector('[data-outcome-status="verified"]');
    await page.waitForSelector('[data-testid="verifiable-receipt"]');
    expect(await page.textContent('[data-testid="outcome-status-badge"]')).toContain('Verified · 3 Nodes');

    // Prove both remote origins received real CORS GETs with ZERO Authorization headers
    expect(veritasServer.requestLog.some((r) => r.path === '/agent-manifest.json')).toBe(true);
    expect(
      veritasServer.requestLog.some((r) => r.path === '/veritas_compliance_peer.network.json')
    ).toBe(true);
    expect(veritasServer.requestLog.some((r) => r.path === '/bridge/action-bridge.html')).toBe(true);
    expect(veritasServer.requestLog.some((r) => r.path === '/bridge/bridge-actions.js')).toBe(true);
    expect(kestrelServer.requestLog.some((r) => r.path === '/agent-manifest.json')).toBe(true);
    expect(
      kestrelServer.requestLog.some((r) => r.path === '/kestrel_provenance_peer.network.json')
    ).toBe(true);
    expect(kestrelServer.requestLog.some((r) => r.path === '/bridge/action-bridge.html')).toBe(true);
    expect(kestrelServer.requestLog.some((r) => r.path === '/bridge/bridge-actions.js')).toBe(true);
    expect(veritasServer.requestLog.every((r) => !r.authorizationPresent)).toBe(true);
    expect(kestrelServer.requestLog.every((r) => !r.authorizationPresent)).toBe(true);
    expect(await page.textContent('[data-testid="verifiable-receipt"]')).toContain('iframe-ipc');
    expect(await page.textContent('[data-testid="receipt-ecdsa-key"]')).toContain('ECDSA-P256-SHA256');

    // 3. Live Web Crypto SHA-256 verification + Tamper Simulation + Restore Sealed
    await page.click('[data-testid="verify-receipt-btn"]');
    expect(await page.getAttribute('[data-testid="verify-receipt-status"]', 'data-verify-kind')).toBe('ok');

    await page.click('[data-testid="toggle-tamper-btn"]');
    expect(await page.getAttribute('[data-testid="verify-receipt-status"]', 'data-verify-kind')).toBe(
      'tampered'
    );
    expect(await page.textContent('[data-testid="verify-receipt-status"]')).toContain(
      'Tamper detected · Digest & ECDSA mismatch'
    );
    expect(await page.isDisabled('[data-testid="export-receipt-btn"]')).toBe(true);

    await page.click('[data-testid="toggle-tamper-btn"]');
    expect(await page.getAttribute('[data-testid="verify-receipt-status"]', 'data-verify-kind')).toBe('ok');
    expect(await page.isDisabled('[data-testid="export-receipt-btn"]')).toBe(false);

    // 4. Irreversible local site action confirmation <dialog> for exporting receipt JSON
    await page.click('[data-testid="export-receipt-btn"]');
    await page.waitForSelector('dialog[open][data-testid="export-confirm-dialog"]');
    await page.click('[data-testid="confirm-export-btn"]');
    expect(await page.textContent('[data-testid="export-receipt-status"]')).toContain(
      'Exported verifiable ECDSA-signed receipt'
    );

    expect(errors).toEqual([]);
    await page.close();
  }, 30_000);

  it('seals partial fail-closed receipt and sends zero requests to Kestrel when Hop 2 is declined', async () => {
    veritasServer.requestLog.length = 0;
    kestrelServer.requestLog.length = 0;
    const veritasUrl = `${veritasServer.origin}/veritas_compliance_peer`;
    const kestrelUrl = `${kestrelServer.origin}/kestrel_provenance_peer`;

    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(
      `${hubOrigin}/?peer=${encodeURIComponent(veritasUrl)}&kestrel=${encodeURIComponent(kestrelUrl)}`,
      { waitUntil: 'networkidle' }
    );
    await page.waitForSelector('[data-testid="orchestration-proposal"]');

    await page.click('[data-testid="review-and-run-btn"]');
    await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="1"]');
    await page.click('[data-testid="consent-allow-once-btn"]');

    await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="2"]');
    await page.click('[data-testid="consent-decline-btn"]');

    await page.waitForSelector('[data-outcome-status="partial"]');
    expect(await page.textContent('[data-testid="outcome-status-badge"]')).toContain('Partial · Fail Closed');
    expect(veritasServer.requestLog.length).toBeGreaterThanOrEqual(2);
    expect(kestrelServer.requestLog).toHaveLength(0);

    await page.close();
  }, 25_000);

  it('runs Live Spec Auditor inside Protocol Drawer across live cross-origin Veritas & Kestrel peers', async () => {
    const veritasUrl = `${veritasServer.origin}/veritas_compliance_peer`;
    const kestrelUrl = `${kestrelServer.origin}/kestrel_provenance_peer`;

    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(
      `${hubOrigin}/?peer=${encodeURIComponent(veritasUrl)}&kestrel=${encodeURIComponent(kestrelUrl)}`,
      { waitUntil: 'networkidle' }
    );
    await page.waitForSelector('[data-testid="orchestration-proposal"]');

    await page.click('[data-testid="open-protocol-drawer"]');
    await page.waitForSelector('[data-testid="protocol-drawer"]');
    await page.click('[data-testid="tab-spec-auditor"]');

    await page.click('[data-testid="audit-quick-kestrel"]');
    await page.waitForSelector(
      `[data-testid="spec-audit-report"][data-overall-status="PASS"][data-audited-origin="${kestrelServer.origin}"]`
    );
    expect(await page.textContent('[data-testid="spec-audit-report"]')).toContain('10 PASS / 0 WARN / 0 FAIL');

    await page.click('[data-testid="audit-quick-veritas"]');
    await page.waitForSelector(
      `[data-testid="spec-audit-report"][data-overall-status="PASS"][data-audited-origin="${veritasServer.origin}"]`
    );
    expect(await page.textContent('[data-testid="spec-audit-report"]')).toContain('10 PASS / 0 WARN / 0 FAIL');

    await page.click('[data-testid="tab-public-json"]');
    expect(await page.textContent('[data-testid="protocol-json-viewer"]')).toContain(
      'meridian_research_hub'
    );
    await page.keyboard.press('Escape');
    expect(await page.locator('[data-testid="protocol-drawer"]').count()).toBe(0);

    await page.close();
  }, 25_000);

  it('discards unsaved BYOK draft on Escape, auto-detects Otari EU, and survives malformed ?peer/?kestrel params', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${hubOrigin}/?peer=http://%5Binvalid&kestrel=not-valid`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('[data-testid="orchestration-proposal"]');

    await page.click('[data-testid="open-inference-drawer"]');
    await page.waitForSelector('[data-testid="inference-drawer"]');
    await page.fill('[data-testid="byok-key-input"]', 'otk_v1_eu_unsaved_draft');
    await page.keyboard.press('Escape');
    await page.click('[data-testid="open-inference-drawer"]');
    expect(await page.inputValue('[data-testid="byok-key-input"]')).toBe('');

    await page.fill('[data-testid="byok-key-input"]', 'otk_v1_eu_sample_key_9999');
    expect(await page.inputValue('[data-testid="byok-baseurl-input"]')).toBe(
      'https://eu.api.otari.ai/api/v1'
    );
    await page.click('[data-testid="save-byok-btn"]');
    await page.click('[data-testid="clear-byok-btn"]');
    expect(await page.inputValue('[data-testid="byok-key-input"]')).toBe('');

    await page.close();
  }, 20_000);

  it('renders multi-line intent textarea cleanly on 390px mobile with zero overflow and working probes', async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${hubOrigin}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="orchestration-proposal"]');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(overflow).toBe(false);

    const textareaBox = await page.locator('[data-testid="intent-input"]').boundingBox();
    expect(textareaBox).not.toBeNull();
    expect(textareaBox!.height).toBeGreaterThanOrEqual(52);
    expect(await page.locator('[data-testid="federated-topology-svg-mobile"]').isVisible()).toBe(true);
    expect(await page.locator('[data-testid="federated-topology-svg-desktop"]').isVisible()).toBe(false);

    await page.click('[data-testid="run-probe-malformed-network"]');
    expect(await page.textContent('[data-testid="probe-result-malformed-network"]')).toContain('PASS');

    await page.close();
  }, 20_000);

  it('transitions live SVG topology across idle -> consent -> verified -> tampered, enforces single-line Peer cells, and exports Markdown audit report', async () => {
    const veritasUrl = `${veritasServer.origin}/veritas_compliance_peer`;
    const kestrelUrl = `${kestrelServer.origin}/kestrel_provenance_peer`;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

    await page.goto(
      `${hubOrigin}/?peer=${encodeURIComponent(veritasUrl)}&kestrel=${encodeURIComponent(kestrelUrl)}`,
      { waitUntil: 'networkidle' }
    );
    await page.waitForSelector('[data-testid="federated-topology-stage"][data-topology-status="idle"]');
    expect(await page.locator('[data-testid="federated-topology-svg-desktop"]').isVisible()).toBe(true);
    expect(await page.locator('[data-testid="federated-topology-svg-mobile"]').isVisible()).toBe(false);

    // Open Hop 1 -> topology reflects awaiting-consent on Hop 1
    await page.click('[data-testid="review-and-run-btn"]');
    await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="1"]');
    expect(await page.getAttribute('[data-testid="federated-topology-stage"]', 'data-topology-status')).toBe(
      'awaiting-consent'
    );
    expect(await page.getAttribute('[data-testid="federated-topology-stage"]', 'data-active-hop')).toBe('1');
    await page.click('[data-testid="consent-allow-once-btn"]');

    // Hop 2 -> topology reflects awaiting-consent on Hop 2
    await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="2"]');
    expect(await page.getAttribute('[data-testid="federated-topology-stage"]', 'data-active-hop')).toBe('2');
    await page.click('[data-testid="consent-allow-once-btn"]');

    await page.waitForSelector('[data-testid="federated-topology-stage"][data-topology-status="verified"]');

    // Regression check: Peer column renders short Veritas/Kestrel on exactly 1 line with full network in title
    const peerCells = await page.locator('[data-testid="finding-peer-cell"]').evaluateAll((els) =>
      els.map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return {
          text: (el.textContent || '').trim(),
          title: el.getAttribute('title') || '',
          lineCount: range.getClientRects().length,
          whiteSpace: getComputedStyle(el).whiteSpace,
        };
      })
    );
    expect(peerCells.length).toBeGreaterThanOrEqual(6);
    for (const cell of peerCells) {
      expect(['Veritas', 'Kestrel']).toContain(cell.text);
      expect(cell.title).toMatch(/(veritas_compliance_peer|kestrel_provenance_peer)/);
      expect(cell.whiteSpace).toBe('nowrap');
      expect(cell.lineCount).toBe(1);
    }

    // Export Markdown audit report cleanly
    await page.click('[data-testid="export-audit-md-btn"]');
    expect(await page.textContent('[data-testid="export-receipt-status"]')).toContain(
      'Exported Markdown audit report'
    );

    // Tamper simulation flips topology live to tampered and disables Markdown export
    await page.click('[data-testid="toggle-tamper-btn"]');
    expect(await page.getAttribute('[data-testid="federated-topology-stage"]', 'data-topology-status')).toBe(
      'tampered'
    );
    expect(await page.isDisabled('[data-testid="export-audit-md-btn"]')).toBe(true);

    // Restoring sealed returns topology to verified
    await page.click('[data-testid="toggle-tamper-btn"]');
    expect(await page.getAttribute('[data-testid="federated-topology-stage"]', 'data-topology-status')).toBe(
      'verified'
    );
    expect(await page.isDisabled('[data-testid="export-audit-md-btn"]')).toBe(false);

    await page.close();
  }, 25_000);

  it('verifies imported receipt JSON offline inside Protocol Drawer (VERIFIED, TAMPERED, INVALID_JSON)', async () => {
    const veritasUrl = `${veritasServer.origin}/veritas_compliance_peer`;
    const kestrelUrl = `${kestrelServer.origin}/kestrel_provenance_peer`;
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

    await page.goto(
      `${hubOrigin}/?peer=${encodeURIComponent(veritasUrl)}&kestrel=${encodeURIComponent(kestrelUrl)}`,
      { waitUntil: 'networkidle' }
    );
    await page.waitForSelector('[data-testid="orchestration-proposal"]');

    // Run 2 hops first so a live sealed receipt exists
    await page.click('[data-testid="review-and-run-btn"]');
    await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="1"]');
    await page.click('[data-testid="consent-allow-once-btn"]');
    await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="2"]');
    await page.click('[data-testid="consent-allow-once-btn"]');
    await page.waitForSelector('[data-outcome-status="verified"]');

    // Open Protocol Drawer -> Verify Receipt tab
    await page.click('[data-testid="open-protocol-drawer"]');
    await page.waitForSelector('[data-testid="protocol-drawer"]');
    await page.click('[data-testid="tab-verify-receipt"]');

    // 1. Load Current Receipt -> VERIFIED
    await page.click('[data-testid="load-current-receipt-btn"]');
    await page.waitForSelector('[data-testid="offline-verify-result"][data-verify-status="VERIFIED"]');
    expect(await page.textContent('[data-testid="offline-verify-result"]')).toContain('Zero tampering detected');

    // 2. Load Tampered Sample -> TAMPERED
    await page.click('[data-testid="load-tampered-sample-btn"]');
    await page.waitForSelector('[data-testid="offline-verify-result"][data-verify-status="TAMPERED"]');
    expect(await page.textContent('[data-testid="offline-verify-result"]')).toContain('Tamper detected');

    // 3. Load Forged-Hash Sample -> ECDSA catches forged canonicalSha256!
    await page.click('[data-testid="load-forged-hash-sample-btn"]');
    await page.waitForSelector('[data-testid="offline-verify-result"][data-verify-status="TAMPERED"]');
    expect(await page.textContent('[data-testid="offline-verify-result"]')).toContain('ECDSA');

    // 4. Malformed JSON -> INVALID_JSON
    await page.fill('[data-testid="verify-receipt-json-input"]', '{broken-json');
    await page.click('[data-testid="run-offline-verify-btn"]');
    await page.waitForSelector('[data-testid="offline-verify-result"][data-verify-status="INVALID_JSON"]');

    await page.close();
  }, 25_000);

  it('passes 8-viewport responsive layout check (320px-1920px) and Probe #5 prompt-injection shield', async () => {
    const viewports = [
      { width: 320, height: 720 },
      { width: 375, height: 812 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
    ];
    const errors: string[] = [];
    for (const vp of viewports) {
      const p = await browser.newPage({ viewport: vp });
      p.on('pageerror', (e) => errors.push(`${vp.width}px pageerror: ${e.message}`));
      p.on('console', (m) => {
        if (m.type() === 'error') errors.push(`${vp.width}px console: ${m.text()}`);
      });
      await p.goto(`${hubOrigin}/`, { waitUntil: 'networkidle' });
      await p.waitForSelector('[data-testid="orchestration-proposal"]');
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflow).toBe(false);
      await p.click('[data-testid="run-probe-prompt-injection"]');
      expect(await p.textContent('[data-testid="probe-result-prompt-injection"]')).toContain('PASS');
      await p.close();
    }
    expect(errors).toEqual([]);
  }, 35_000);
});
