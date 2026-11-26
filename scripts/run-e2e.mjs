import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findLocalChromium, MACOS_SAFE_CHROMIUM_ARGS } from './chrome-finder.mjs';
import { startStaticCorsServer } from './serve-mesh.mjs';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const peerDir = path.join(distDir, 'peers', 'veritas');
const shotsDir = path.join(root, 'shots');
const materialsDir = path.resolve(root, '..', '..', 'materials');
const captureMode = process.argv.includes('--capture');

mkdirSync(shotsDir, { recursive: true });
mkdirSync(materialsDir, { recursive: true });

const hubServer = await startStaticCorsServer(distDir, '127.0.0.1', 0);
const peerServer = await startStaticCorsServer(peerDir, 'localhost', 0);
const peerNetworkUrl = `${peerServer.origin}/veritas_compliance_peer`;

const browser = await chromium.launch({
  executablePath: findLocalChromium(),
  headless: true,
  args: MACOS_SAFE_CHROMIUM_ARGS,
});

function assert(cond, msg) {
  if (!cond) throw new Error(`E2E assertion failed: ${msg}`);
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // Load caller hub bound to distinct second-origin Veritas peer
  const targetUrl = `${hubServer.origin}/?peer=${encodeURIComponent(peerNetworkUrl)}`;
  await page.goto(targetUrl, { waitUntil: 'networkidle' });

  // 1. Verify initial render, SVG logo, and pre-validated proposal card
  await page.waitForSelector('[data-testid="orchestration-proposal"]');
  const titleText = await page.textContent('h1');
  assert(titleText && titleText.includes('Verify federated web agents'), 'Hero heading rendered');

  const brokenImages = await page.evaluate(() =>
    [...document.images].filter((img) => !img.complete || img.naturalWidth === 0).length
  );
  assert(brokenImages === 0, 'Zero broken images on initial load');

  // Verify ZERO peer requests fired before consent
  assert(
    peerServer.requestLog.length === 0,
    `Expected 0 peer requests before consent, got ${peerServer.requestLog.length}`
  );

  if (captureMode) {
    await page.screenshot({ path: path.join(materialsDir, '01_mesh_overview.png'), fullPage: false });
    await page.screenshot({ path: path.join(shotsDir, '01_mesh_overview.png'), fullPage: false });
  }

  // 2. Open Trust Boundary Consent native <dialog>
  await page.click('[data-testid="review-and-run-btn"]');
  await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"]');

  if (captureMode) {
    await page.screenshot({
      path: path.join(materialsDir, '02_peer_consent_boundary.png'),
      fullPage: false,
    });
    await page.screenshot({
      path: path.join(shotsDir, '02_peer_consent_boundary.png'),
      fullPage: false,
    });
  }

  // 3. Test Decline (Fail Closed) -> ZERO peer fetches must occur!
  await page.click('[data-testid="consent-decline-btn"]');
  await page.waitForSelector('[data-testid="outcome-status-badge"]');
  const declinedBadge = await page.textContent('[data-testid="outcome-status-badge"]');
  assert(declinedBadge?.includes('Declined'), `Expected Declined badge, got ${declinedBadge}`);
  assert(
    peerServer.requestLog.length === 0,
    `Expected 0 peer requests after Decline, got ${peerServer.requestLog.length}`
  );

  // 4. Re-open consent and Approve Once -> real cross-origin CORS fetch to Veritas peer!
  await page.click('[data-testid="review-and-run-btn"]');
  await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"]');
  await page.click('[data-testid="consent-allow-once-btn"]');
  await page.waitForSelector('[data-outcome-status="verified"]');
  await page.waitForSelector('[data-testid="verifiable-receipt"]');

  const verifiedBadge = await page.textContent('[data-testid="outcome-status-badge"]');
  assert(verifiedBadge?.includes('Verified'), `Expected Verified badge, got ${verifiedBadge}`);

  // Prove peer server actually received cross-origin CORS GETs with ZERO Authorization headers
  const manifestHit = peerServer.requestLog.find((r) => r.path === '/agent-manifest.json');
  const networkHit = peerServer.requestLog.find(
    (r) => r.path === '/veritas_compliance_peer.network.json'
  );
  assert(Boolean(manifestHit), 'Peer server received real GET /agent-manifest.json');
  assert(Boolean(networkHit), 'Peer server received real GET /veritas_compliance_peer.network.json');
  assert(
    peerServer.requestLog.every((r) => !r.authorizationPresent),
    'Zero Authorization headers ever reached peer origin'
  );

  // 5. Verify live SHA-256 receipt integrity check button
  await page.click('[data-testid="verify-receipt-btn"]');
  const verifyMsg = await page.textContent('[data-testid="verify-receipt-status"]');
  assert(verifyMsg?.includes('SHA-256 verified cleanly'), `Receipt verification failed: ${verifyMsg}`);

  // 6. Trigger a real Fail-Closed Conformance Probe
  await page.click('[data-testid="run-probe-denied-origin"]');
  const probeMsg = await page.textContent('[data-testid="probe-result-denied-origin"]');
  assert(probeMsg?.includes('PASS'), `Expected PASS on denied-origin probe, got ${probeMsg}`);

  if (captureMode) {
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="execution-outcome"]');
      if (el) el.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
    await page.waitForTimeout(150);
    await page.screenshot({
      path: path.join(materialsDir, '03_live_execution_trace.png'),
      fullPage: false,
    });
    await page.screenshot({
      path: path.join(shotsDir, '03_live_execution_trace.png'),
      fullPage: false,
    });
  }

  // 7. Test Protocol & Network Drawer + Custom Peer URL Inspector
  await page.click('[data-testid="open-protocol-drawer"]');
  await page.waitForSelector('[data-testid="protocol-drawer"]');
  await page.click('[data-testid="tab-public-json"]');
  const jsonText = await page.textContent('[data-testid="protocol-json-viewer"]');
  assert(jsonText?.includes('meridian_research_hub'), 'Protocol JSON viewer shows caller manifest');
  await page.click('[data-testid="close-protocol-drawer"]');

  // 8. Test BYOK Inference Drawer save & clear
  await page.click('[data-testid="open-inference-drawer"]');
  await page.waitForSelector('[data-testid="inference-drawer"]');
  await page.fill('[data-testid="byok-key-input"]', 'otk_v1_eu_demo_test_key_1234');
  const detectedBase = await page.inputValue('[data-testid="byok-baseurl-input"]');
  assert(
    detectedBase === 'https://eu.api.otari.ai/api/v1',
    `Expected EU Otari auto-detect, got ${detectedBase}`
  );
  await page.click('[data-testid="clear-byok-btn"]');
  await page.click('[data-testid="close-inference-drawer"]');

  // 9. Mobile 390px viewport responsive check + screenshot
  const mobilePage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await mobilePage.goto(`${hubServer.origin}/`, { waitUntil: 'networkidle' });
  await mobilePage.waitForSelector('[data-testid="orchestration-proposal"]');
  const mobileOverflow = await mobilePage.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  );
  assert(!mobileOverflow, 'Mobile 390px viewport has zero horizontal overflow');

  if (captureMode) {
    await mobilePage.screenshot({
      path: path.join(materialsDir, '04_mobile_390px.png'),
      fullPage: false,
    });
    await mobilePage.screenshot({
      path: path.join(shotsDir, '04_mobile_390px.png'),
      fullPage: false,
    });
  }
  await mobilePage.close();

  assert(consoleErrors.length === 0, `Console errors found: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Uncaught page errors found: ${pageErrors.join('; ')}`);

  console.log(
    `E2E PASS: Cross-origin dual-node flow verified (${hubServer.origin} -> ${peerServer.origin}), 0 console errors, 0 broken images, 0 peer auth leaks.`
  );
} finally {
  await browser.close();
  await hubServer.close();
  await peerServer.close();
}
