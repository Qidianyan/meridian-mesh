import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findLocalChromium, MACOS_SAFE_CHROMIUM_ARGS } from '../scripts/chrome-finder.mjs';
import { startStaticCorsServer } from '../scripts/serve-mesh.mjs';

const ROOT_DIR = path.resolve(__dirname, '..');
const PEER_DIR = path.join(ROOT_DIR, 'public', 'peers', 'veritas');

describe('Playwright Cross-Origin E2E — Meridian Hub <-> Veritas Peer', () => {
  let viteServer: Awaited<ReturnType<typeof createServer>>;
  let hubOrigin = '';
  let peerServer: Awaited<ReturnType<typeof startStaticCorsServer>>;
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

    peerServer = await startStaticCorsServer(PEER_DIR, 'localhost', 0);

    browser = await chromium.launch({
      executablePath: findLocalChromium(),
      headless: true,
      args: MACOS_SAFE_CHROMIUM_ARGS,
    });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    await peerServer?.close();
    await viteServer?.close();
  });

  it('enforces pre-consent zero-contact, fails closed on decline, and verifies cross-origin CORS execution on allow-once', async () => {
    peerServer.requestLog.length = 0;
    const peerNetworkUrl = `${peerServer.origin}/veritas_compliance_peer`;
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });

    await page.goto(`${hubOrigin}/?peer=${encodeURIComponent(peerNetworkUrl)}`, {
      waitUntil: 'networkidle',
    });

    await page.waitForSelector('[data-testid="orchestration-proposal"]');
    expect(peerServer.requestLog).toHaveLength(0);

    // Open Trust Boundary Consent <dialog> and Decline -> zero peer requests!
    await page.click('[data-testid="review-and-run-btn"]');
    await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"]');
    await page.click('[data-testid="consent-decline-btn"]');
    await page.waitForSelector('[data-testid="outcome-status-badge"]');
    expect(await page.textContent('[data-testid="outcome-status-badge"]')).toContain('Declined');
    expect(peerServer.requestLog).toHaveLength(0);

    // Re-open Consent <dialog> and Allow Once -> real CORS GETs with zero Authorization header!
    await page.click('[data-testid="review-and-run-btn"]');
    await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"]');
    await page.click('[data-testid="consent-allow-once-btn"]');
    await page.waitForSelector('[data-outcome-status="verified"]');
    await page.waitForSelector('[data-testid="verifiable-receipt"]');
    expect(await page.textContent('[data-testid="outcome-status-badge"]')).toContain('Verified');
    expect(peerServer.requestLog.some((r) => r.path === '/agent-manifest.json')).toBe(true);
    expect(
      peerServer.requestLog.some((r) => r.path === '/veritas_compliance_peer.network.json')
    ).toBe(true);
    expect(peerServer.requestLog.every((r) => !r.authorizationPresent)).toBe(true);

    // Live Web Crypto SHA-256 verification inside browser
    await page.click('[data-testid="verify-receipt-btn"]');
    expect(await page.textContent('[data-testid="verify-receipt-status"]')).toContain(
      'SHA-256 verified cleanly'
    );

    // Irreversible local site action confirmation <dialog> for exporting receipt JSON
    await page.click('[data-testid="export-receipt-btn"]');
    await page.waitForSelector('dialog[open][data-testid="export-confirm-dialog"]');
    await page.click('[data-testid="confirm-export-btn"]');
    expect(await page.textContent('[data-testid="export-receipt-status"]')).toContain(
      'Exported verifiable receipt'
    );

    expect(errors).toEqual([]);
    await page.close();
  }, 30_000);

  it('opens Protocol & BYOK drawers, supports Escape close, discards unsaved draft on reopen, and survives malformed ?peer param', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    // Malformed ?peer= URL must never crash initial render
    await page.goto(`${hubOrigin}/?peer=http://%5Binvalid`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="orchestration-proposal"]');

    await page.click('[data-testid="open-protocol-drawer"]');
    await page.waitForSelector('[data-testid="protocol-drawer"]');
    await page.click('[data-testid="tab-public-json"]');
    expect(await page.textContent('[data-testid="protocol-json-viewer"]')).toContain(
      'meridian_research_hub'
    );
    await page.keyboard.press('Escape');
    expect(await page.locator('[data-testid="protocol-drawer"]').count()).toBe(0);

    await page.click('[data-testid="open-inference-drawer"]');
    await page.waitForSelector('[data-testid="inference-drawer"]');
    // Type unsaved key, press Escape, reopen -> unsaved draft must be discarded!
    await page.fill('[data-testid="byok-key-input"]', 'otk_v1_eu_unsaved_draft');
    await page.keyboard.press('Escape');
    await page.click('[data-testid="open-inference-drawer"]');
    expect(await page.inputValue('[data-testid="byok-key-input"]')).toBe('');

    // Now test real save & clear
    await page.fill('[data-testid="byok-key-input"]', 'otk_v1_eu_sample_key_9999');
    expect(await page.inputValue('[data-testid="byok-baseurl-input"]')).toBe(
      'https://eu.api.otari.ai/api/v1'
    );
    await page.click('[data-testid="save-byok-btn"]');
    await page.click('[data-testid="clear-byok-btn"]');
    expect(await page.inputValue('[data-testid="byok-key-input"]')).toBe('');

    await page.close();
  }, 20_000);

  it('runs fail-closed conformance probes in UI and preserves zero overflow on 390px mobile', async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`${hubOrigin}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="orchestration-proposal"]');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(overflow).toBe(false);

    await page.click('[data-testid="run-probe-malformed-network"]');
    expect(await page.textContent('[data-testid="probe-result-malformed-network"]')).toContain(
      'PASS'
    );

    await page.close();
  }, 20_000);
});
