import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findLocalChromium, MACOS_SAFE_CHROMIUM_ARGS } from '../scripts/chrome-finder.mjs';
import { startStaticCorsServer } from '../scripts/serve-mesh.mjs';

const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const VERITAS_DIR = path.join(ROOT_DIR, 'public', 'peers', 'veritas');
const KESTREL_DIR = path.join(ROOT_DIR, 'public', 'peers', 'kestrel');

describe('Playwright 3-Origin Cross-Origin E2E — Meridian Hub -> Veritas -> Kestrel', () => {
  let viteServer: Awaited<ReturnType<typeof createServer>>;
  let hubOrigin = '';
  let veritasServer: Awaited<ReturnType<typeof startStaticCorsServer>>;
  let kestrelServer: Awaited<ReturnType<typeof startStaticCorsServer>>;
  let browser: Awaited<ReturnType<typeof chromium.launch>>;

  beforeAll(async () => {
    veritasServer = await startStaticCorsServer(VERITAS_DIR, 'localhost', 0);
    kestrelServer = await startStaticCorsServer(KESTREL_DIR, '127.0.0.1', 0);

    viteServer = await createServer({
      root: ROOT_DIR,
      server: { host: '127.0.0.1', port: 0 },
      logLevel: 'silent',
      plugins: [
        {
          name: 'test-closed-allowlist-ephemeral-peers',
          configureServer(server) {
            server.middlewares.use('/agent-manifest.json', (req, res, next) => {
              if (req.url && req.url !== '/' && !req.url.startsWith('/?')) return next();
              const raw = JSON.parse(readFileSync(path.join(PUBLIC_DIR, 'agent-manifest.json'), 'utf8')) as {
                allowed_peers?: string[];
                [k: string]: unknown;
              };
              const patched = {
                ...raw,
                allowed_peers: Array.from(
                  new Set([...(raw.allowed_peers ?? []), veritasServer.origin, kestrelServer.origin])
                ),
              };
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.setHeader('Access-Control-Allow-Origin', '*');
              res.end(JSON.stringify(patched));
            });
          },
        },
      ],
    });
    await viteServer.listen();
    const addr = viteServer.httpServer?.address();
    const port = typeof addr === 'object' && addr ? addr.port : 4173;
    hubOrigin = `http://127.0.0.1:${port}`;

    browser = await chromium.launch({
      executablePath: findLocalChromium(),
      headless: true,
      args: MACOS_SAFE_CHROMIUM_ARGS,
    });
  }, 30_000);

  afterAll(async () => {
    await Promise.allSettled([
      browser?.close(),
      kestrelServer?.close(),
      veritasServer?.close(),
      viteServer?.close(),
    ]);
  }, 30_000);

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
    const ctaBox = await page.locator('[data-testid="review-and-run-btn"]').boundingBox();
    expect(ctaBox).not.toBeNull();
    expect(ctaBox!.y + ctaBox!.height).toBeLessThanOrEqual(900);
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

    const tableText = (await page.textContent('[data-testid="findings-table"]')) || '';
    expect(tableText).toContain('EU-AI-50.2');
    expect(tableText).toContain('EU-AI-53.1');
    expect(tableText).toContain('OAW-MVP03-3.2');
    expect(tableText).toContain('OAW-MVP03-4.1');
    expect(tableText).toContain('OAW-MVP03-5.1');
    expect(tableText).toContain('SLSA-L2-PROVENANCE');
    expect(tableText).not.toContain('NIST-GV-1.3');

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

  it('[C2] interoperates natively with Cognizant nsdeploy-actions-v1 + MessageChannel across all 3 peers and enforces inputSchema', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${hubOrigin}/`, { waitUntil: 'networkidle' });

    const targets = [
      {
        name: 'meridian',
        bridgeUrl: `${hubOrigin}/bridge/action-bridge.html`,
        origin: hubOrigin,
        action: 'get_mesh_directory',
        args: {},
      },
      {
        name: 'veritas',
        bridgeUrl: `${veritasServer.origin}/bridge/action-bridge.html`,
        origin: veritasServer.origin,
        action: 'check_clause_matrix',
        args: { claims: 'Audit our EU AI Act Art. 50 transparency dossier' },
      },
      {
        name: 'kestrel',
        bridgeUrl: `${kestrelServer.origin}/bridge/action-bridge.html`,
        origin: kestrelServer.origin,
        action: 'verify_artifact_provenance',
        args: { artifactHash: 'sha256:9fc7c0ccc528a1d4f20b9c8e', sbomFormat: 'CycloneDX-1.6' },
      },
    ];

    const results = await page.evaluate(async (peerTargets) => {
      async function callOfficialBridge(bridgeUrl: string, expectedOrigin: string, actionName: string, args: Record<string, unknown>) {
        return new Promise<{ catalogNames: string[]; ok: boolean; value?: Record<string, unknown>; error?: string }>((resolve) => {
          const iframe = document.createElement('iframe');
          iframe.hidden = true;
          iframe.sandbox = 'allow-scripts allow-same-origin';
          iframe.src = bridgeUrl;
          let connected = false;
          let port1: MessagePort | null = null;
          let catalogNames: string[] = [];

          const timer = setTimeout(() => {
            window.removeEventListener('message', onMsg);
            port1?.close();
            iframe.remove();
            resolve({ catalogNames, ok: false, error: 'Timeout' });
          }, 5000);

          const done = (res: { catalogNames: string[]; ok: boolean; value?: Record<string, unknown>; error?: string }) => {
            clearTimeout(timer);
            window.removeEventListener('message', onMsg);
            port1?.close();
            iframe.remove();
            resolve(res);
          };

          const onMsg = (ev: MessageEvent) => {
            if (connected) return;
            if (ev.source !== iframe.contentWindow || ev.origin !== expectedOrigin) return;
            if (ev.data?.protocol !== 'nsdeploy-actions-v1' || ev.data?.type !== 'ready') return;
            connected = true;
            const channel = new MessageChannel();
            port1 = channel.port1;
            port1.onmessage = ({ data }) => {
              if (data.id === 1) {
                catalogNames = Array.isArray(data.value) ? data.value.map((d: { name: string }) => d.name) : [];
                port1?.postMessage({
                  id: 2,
                  type: 'execute',
                  name: actionName,
                  args,
                  requestId: `oaw-interop-${Date.now()}-${Math.random()}`,
                });
              } else if (data.id === 2) {
                done({ catalogNames, ok: Boolean(data.ok), value: data.value, error: data.error });
              }
            };
            port1.start();
            iframe.contentWindow?.postMessage({ protocol: 'nsdeploy-actions-v1', type: 'connect' }, expectedOrigin, [channel.port2]);
            port1.postMessage({ id: 1, type: 'catalog' });
          };

          window.addEventListener('message', onMsg);
          document.body.appendChild(iframe);
        });
      }

      const out: Record<string, unknown> = {};
      for (const t of peerTargets) {
        out[t.name] = await callOfficialBridge(t.bridgeUrl, t.origin, t.action, t.args);
      }
      // Negative inputSchema checks on Kestrel & Veritas
      out.kestrelMissingReq = await callOfficialBridge(
        peerTargets[2].bridgeUrl,
        peerTargets[2].origin,
        'verify_artifact_provenance',
        {}
      );
      out.veritasExtraField = await callOfficialBridge(
        peerTargets[1].bridgeUrl,
        peerTargets[1].origin,
        'check_clause_matrix',
        { claims: 'EU AI Act', rogueExtraField: true }
      );
      return out;
    }, targets);

    const meridianRes = results.meridian as { ok: boolean; catalogNames: string[]; value: { network: string } };
    const veritasRes = results.veritas as { ok: boolean; catalogNames: string[]; value: { evaluatedCount: number; findings: Array<{ clauseId: string }> } };
    const kestrelRes = results.kestrel as { ok: boolean; catalogNames: string[]; value: { status: string } };
    const kestrelMissingReq = results.kestrelMissingReq as { ok: boolean; error: string };
    const veritasExtraField = results.veritasExtraField as { ok: boolean; error: string };

    expect(meridianRes.ok).toBe(true);
    expect(meridianRes.catalogNames).toContain('get_mesh_directory');
    expect(meridianRes.value.network).toBe('meridian_research_hub');

    expect(veritasRes.ok).toBe(true);
    expect(veritasRes.catalogNames).toContain('check_clause_matrix');
    expect(veritasRes.value.findings.map((f) => f.clauseId)).toContain('EU-AI-50.2');

    expect(kestrelRes.ok).toBe(true);
    expect(kestrelRes.catalogNames).toContain('verify_artifact_provenance');
    expect(kestrelRes.value.status).toBe('ATTESTED');

    expect(kestrelMissingReq.ok).toBe(false);
    expect(kestrelMissingReq.error).toContain('Missing');

    expect(veritasExtraField.ok).toBe(false);
    expect(veritasExtraField.error).toContain('Unexpected');

    await page.close();
  }, 25_000);

  it('[C4 & C1] blocks ?peer= closed-policy bypass, gates third-party MCP via native <dialog>, and rejects untrusted self-signed receipts', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(
      `${hubOrigin}/?peer=${encodeURIComponent('https://rogue-unlisted.example/evil_net')}`,
      { waitUntil: 'networkidle' }
    );
    await page.waitForSelector('[data-testid="policy-block-banner"]');
    expect(await page.textContent('[data-testid="policy-block-banner"]')).toContain('closed peer_policy');

    await page.click('[data-testid="review-and-run-btn"]');
    await page.waitForSelector('[data-outcome-status="error"]');
    expect(await page.textContent('[data-testid="outcome-summary-text"]')).toContain('not in allowed_peers');

    // Open Protocol Drawer -> Probe third-party MCP -> Decline native <dialog>
    await page.click('[data-testid="open-protocol-drawer"]');
    await page.waitForSelector('[data-testid="protocol-drawer"]');
    await page.click('[data-testid="tab-spec-auditor"]');
    await page.click('.mcp-probe-details summary');
    await page.fill('[data-testid="mcp-probe-url-input"]', 'https://external-mcp.example/mcp');
    await page.click('[data-testid="run-mcp-probe-btn"]');
    await page.waitForSelector('dialog[open][data-testid="mcp-consent-dialog"]');
    await page.click('[data-testid="mcp-consent-decline-btn"]');
    await page.waitForSelector('[data-testid="mcp-probe-result"]');
    expect(await page.textContent('[data-testid="mcp-probe-result"]')).toContain('declined');

    // Switch to Verify Receipt -> forge a self-signed receipt with a fresh attacker P-256 keypair -> must reject as UNTRUSTED_SIGNER_KEY
    await page.click('[data-testid="tab-verify-receipt"]');
    const forgedSelfSignedJson = await page.evaluate(async () => {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
      const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
      const canon = (v: unknown): string => {
        if (v === null || typeof v !== 'object') return JSON.stringify(v);
        if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canon(x))).join(',')}]`;
        return `{${Object.entries(v as Record<string, unknown>)
          .filter(([, val]) => val !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, val]) => `${JSON.stringify(k)}:${canon(val)}`)
          .join(',')}}`;
      };
      const sha = async (s: string) => {
        const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
        return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
      };
      const fp = (await sha(canon(jwk))).slice(0, 16);
      const unsigned = {
        receiptId: 'rcpt-forged-1',
        specProfile: 'worldwide-agentic-web/mvp-0.3',
        issuedAt: '2026-12-01T00:00:00.000Z',
        proposalId: 'prop-forged-1',
        intent: 'Forged audit',
        callerNetwork: 'meridian_research_hub',
        callerOrigin: window.location.origin,
        peerNetwork: 'veritas_compliance_peer',
        peerOrigin: 'http://localhost:4174',
        federatedPeerCount: 0,
        hopReceipts: [],
        consentDecision: 'allow-once',
        routerUsed: 'browser://meridian-deterministic-sandbox',
        modelUsed: 'deterministic-clause-verifier/0.3',
        peerRouterIgnored: 'none',
        keyIsolationVerified: true,
        slyDataForwardedKeys: [],
        slyDataBlockedKeys: [],
        callerManifestSha256: '0'.repeat(64),
        peerManifestSha256: '0'.repeat(64),
        peerNetworkSha256: '0'.repeat(64),
        verdictId: 'FORGED-9999',
        verdictStatus: 'VERIFIED',
        findings: [],
        budget: {
          stepsUsed: 1,
          maxSteps: 12,
          agentCalls: 1,
          maxAgentCalls: 10,
          remoteCalls: 0,
          maxRemoteCalls: 3,
          depth: 0,
          maxCompositionDepth: 3,
          elapsedMs: 1,
          maxExecutionMs: 60000,
        },
        signatureAlgorithm: 'ECDSA-P256-SHA256',
        signerKeyFingerprint: fp,
        signerPublicKeyJwk: jwk,
      };
      const c = canon(unsigned);
      const canonicalSha256 = await sha(c);
      const sigBuf = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new TextEncoder().encode(c));
      const signature = btoa(String.fromCharCode(...new Uint8Array(sigBuf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
      return JSON.stringify({ ...unsigned, canonicalSha256, signature });
    });

    await page.fill('[data-testid="verify-receipt-json-input"]', forgedSelfSignedJson);
    await page.click('[data-testid="run-offline-verify-btn"]');
    await page.waitForSelector('[data-testid="offline-verify-result"][data-verify-status="TAMPERED"]');
    expect(await page.textContent('[data-testid="offline-verify-result"]')).toContain('UNTRUSTED_SIGNER_KEY');

    await page.close();
  }, 25_000);
});
