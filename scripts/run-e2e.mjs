import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findLocalChromium, MACOS_SAFE_CHROMIUM_ARGS } from './chrome-finder.mjs';
import { startStaticCorsServer } from './serve-mesh.mjs';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const veritasDir = path.join(distDir, 'peers', 'veritas');
const kestrelDir = path.join(distDir, 'peers', 'kestrel');
const shotsDir = path.join(root, 'shots');
const materialsDir = path.resolve(root, '..', '..', 'materials');
const captureMode = process.argv.includes('--capture');

mkdirSync(shotsDir, { recursive: true });
mkdirSync(materialsDir, { recursive: true });

const hubServer = await startStaticCorsServer(distDir, '127.0.0.1', 0);
const veritasServer = await startStaticCorsServer(veritasDir, 'localhost', 0);
const kestrelServer = await startStaticCorsServer(kestrelDir, '127.0.0.1', 0);
const veritasUrl = `${veritasServer.origin}/veritas_compliance_peer`;
const kestrelUrl = `${kestrelServer.origin}/kestrel_provenance_peer`;

const browser = await chromium.launch({
  executablePath: findLocalChromium(),
  headless: true,
  args: MACOS_SAFE_CHROMIUM_ARGS,
});

function assert(cond, msg) {
  if (!cond) throw new Error(`E2E assertion failed: ${msg}`);
}

async function saveShot(page, filename) {
  await page.screenshot({ path: path.join(materialsDir, filename), fullPage: false });
  await page.screenshot({ path: path.join(shotsDir, filename), fullPage: false });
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

  const targetUrl = `${hubServer.origin}/?peer=${encodeURIComponent(veritasUrl)}&kestrel=${encodeURIComponent(kestrelUrl)}`;
  await page.goto(targetUrl, { waitUntil: 'networkidle' });

  // 1. Verify initial render, SVG topology stage, zero clipping, and zero peer contact pre-consent
  await page.waitForSelector('[data-testid="orchestration-proposal"]');
  await page.waitForSelector('[data-testid="federated-topology-stage"][data-topology-status="idle"]');
  const titleText = await page.textContent('h1');
  assert(titleText && titleText.includes('Verify federated web agents'), 'Hero heading rendered');

  const brokenImages = await page.evaluate(() =>
    [...document.images].filter((img) => !img.complete || img.naturalWidth === 0).length
  );
  assert(brokenImages === 0, 'Zero broken images on initial load');
  assert(veritasServer.requestLog.length === 0, 'Expected 0 Veritas requests pre-consent');
  assert(kestrelServer.requestLog.length === 0, 'Expected 0 Kestrel requests pre-consent');

  if (captureMode) {
    await saveShot(page, '01_mesh_overview.png');
  }

  // 2. Open Hop 1 Trust Boundary Consent native <dialog>
  await page.click('[data-testid="review-and-run-btn"]');
  await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="1"]');

  if (captureMode) {
    await saveShot(page, '02_peer_consent_boundary.png');
  }

  // 3. Test Decline (Fail Closed) -> ZERO peer fetches to Veritas OR Kestrel
  await page.click('[data-testid="consent-decline-btn"]');
  await page.waitForSelector('[data-outcome-status="declined"]');
  assert(veritasServer.requestLog.length === 0, 'Expected 0 Veritas requests after Decline');
  assert(kestrelServer.requestLog.length === 0, 'Expected 0 Kestrel requests after Decline');

  // 4. Re-open consent -> Approve Hop 1 (Veritas) -> Approve Hop 2 (Kestrel)
  await page.click('[data-testid="review-and-run-btn"]');
  await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="1"]');
  await page.click('[data-testid="consent-allow-once-btn"]');

  await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="2"]');
  await page.click('[data-testid="consent-allow-once-btn"]');

  await page.waitForSelector('[data-outcome-status="verified"]');
  await page.waitForSelector('[data-testid="verifiable-receipt"]');
  await page.waitForSelector('[data-testid="federated-topology-stage"][data-topology-status="verified"]');

  const verifiedBadge = await page.textContent('[data-testid="outcome-status-badge"]');
  assert(verifiedBadge?.includes('Verified · 3 Nodes'), `Expected Verified · 3 Nodes, got ${verifiedBadge}`);

  // Prove BOTH peer origins received real CORS GETs with ZERO Authorization headers
  assert(
    veritasServer.requestLog.some((r) => r.path === '/agent-manifest.json'),
    'Veritas server received GET /agent-manifest.json'
  );
  assert(
    veritasServer.requestLog.some((r) => r.path === '/veritas_compliance_peer.network.json'),
    'Veritas server received GET /veritas_compliance_peer.network.json'
  );
  assert(
    kestrelServer.requestLog.some((r) => r.path === '/agent-manifest.json'),
    'Kestrel server received GET /agent-manifest.json'
  );
  assert(
    kestrelServer.requestLog.some((r) => r.path === '/kestrel_provenance_peer.network.json'),
    'Kestrel server received GET /kestrel_provenance_peer.network.json'
  );
  assert(
    veritasServer.requestLog.every((r) => !r.authorizationPresent) &&
      kestrelServer.requestLog.every((r) => !r.authorizationPresent),
    'Zero Authorization headers ever reached any peer origin'
  );

  // Verify Peer column renders compact non-wrapping labels (Veritas / Kestrel) on 1 single line
  const peerCells = await page.locator('[data-testid="finding-peer-cell"]').evaluateAll((els) =>
    els.map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return {
        text: (el.textContent || '').trim(),
        title: el.getAttribute('title') || '',
        lineCount: range.getClientRects().length,
      };
    })
  );
  assert(peerCells.length >= 6, `Expected >= 6 finding rows, got ${peerCells.length}`);
  for (const c of peerCells) {
    assert(c.text === 'Veritas' || c.text === 'Kestrel', `Unexpected peer cell text: ${c.text}`);
    assert(c.lineCount === 1, `Peer cell wrapped onto ${c.lineCount} lines`);
  }

  // 5. Verify live SHA-256 + ECDSA receipt integrity + Markdown audit export + conformance probes
  await page.click('[data-testid="verify-receipt-btn"]');
  const verifyMsg = await page.textContent('[data-testid="verify-receipt-status"]');
  assert(verifyMsg?.includes('verified cleanly'), `Receipt verification failed: ${verifyMsg}`);

  await page.click('[data-testid="run-probe-denied-origin"]');
  const probeMsg = await page.textContent('[data-testid="probe-result-denied-origin"]');
  assert(probeMsg?.includes('PASS'), `Expected PASS on denied-origin probe, got ${probeMsg}`);

  await page.click('[data-testid="run-probe-prompt-injection"]');
  const injProbeMsg = await page.textContent('[data-testid="probe-result-prompt-injection"]');
  assert(injProbeMsg?.includes('PASS'), `Expected PASS on prompt-injection probe, got ${injProbeMsg}`);

  if (captureMode) {
    // Frame 03: Live 3-Node Federated SVG Topology (Verified) + Trace + Sticky Verified Receipt!
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="federated-topology-stage"]');
      if (el) {
        const top = el.getBoundingClientRect().top + window.scrollY - 68;
        window.scrollTo({ top, behavior: 'instant' });
      }
    });
    await page.waitForTimeout(150);
    await saveShot(page, '03_live_execution_trace.png');
  }

  // 6. Trigger Tamper Check simulation for 05_multi_hop_receipt.png (clean Peer column + Kestrel steps + Tamper alert!)
  await page.click('[data-testid="toggle-tamper-btn"]');
  const tamperKind = await page.getAttribute('[data-testid="verify-receipt-status"]', 'data-verify-kind');
  assert(tamperKind === 'tampered', `Expected tampered state, got ${tamperKind}`);

  if (captureMode) {
    await page.evaluate(() => {
      const table = document.querySelector('[data-testid="findings-table"]');
      if (table) {
        const top = table.getBoundingClientRect().top + window.scrollY - 120;
        window.scrollTo({ top, behavior: 'instant' });
      }
    });
    await page.waitForTimeout(150);
    await saveShot(page, '05_multi_hop_receipt.png');
  }

  // Restore Sealed receipt cleanly + test Markdown Audit export
  await page.click('[data-testid="toggle-tamper-btn"]');
  const restoredKind = await page.getAttribute('[data-testid="verify-receipt-status"]', 'data-verify-kind');
  assert(restoredKind === 'ok', `Expected restored ok state, got ${restoredKind}`);

  await page.click('[data-testid="export-audit-md-btn"]');
  const mdMsg = await page.textContent('[data-testid="export-receipt-status"]');
  assert(mdMsg?.includes('Exported Markdown audit report'), `Markdown export failed: ${mdMsg}`);

  // 7. Test Protocol & Network Drawer -> Live Spec Auditor + Offline Verify Receipt
  await page.click('[data-testid="open-protocol-drawer"]');
  await page.waitForSelector('[data-testid="protocol-drawer"]');
  await page.click('[data-testid="tab-spec-auditor"]');
  await page.click('[data-testid="audit-quick-kestrel"]');
  await page.waitForSelector('[data-testid="spec-audit-report"][data-overall-status="PASS"]');
  const auditSummary = await page.textContent('[data-testid="spec-audit-report"]');
  assert(auditSummary?.includes('10 PASS / 0 WARN / 0 FAIL'), `Expected 10 PASS live audit, got ${auditSummary}`);

  await page.click('[data-testid="tab-verify-receipt"]');
  await page.click('[data-testid="load-current-receipt-btn"]');
  await page.waitForSelector('[data-testid="offline-verify-result"][data-verify-status="VERIFIED"]');
  await page.click('[data-testid="load-tampered-sample-btn"]');
  await page.waitForSelector('[data-testid="offline-verify-result"][data-verify-status="TAMPERED"]');
  await page.click('[data-testid="load-forged-hash-sample-btn"]');
  await page.waitForSelector('[data-testid="offline-verify-result"][data-verify-status="TAMPERED"]');
  await page.click('[data-testid="close-protocol-drawer"]');

  // 8. Test BYOK Inference Drawer save & clear
  await page.click('[data-testid="open-inference-drawer"]');
  await page.waitForSelector('[data-testid="inference-drawer"]');
  await page.fill('[data-testid="byok-key-input"]', 'otk_v1_eu_demo_test_key_1234');
  const detectedBase = await page.inputValue('[data-testid="byok-baseurl-input"]');
  assert(detectedBase === 'https://eu.api.otari.ai/api/v1', `Expected EU Otari auto-detect, got ${detectedBase}`);
  await page.click('[data-testid="clear-byok-btn"]');
  await page.click('[data-testid="close-inference-drawer"]');

  // 9. Mobile 390px viewport responsive check + screenshot
  const mobilePage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await mobilePage.goto(`${hubServer.origin}/`, { waitUntil: 'networkidle' });
  await mobilePage.waitForSelector('[data-testid="orchestration-proposal"]');
  await mobilePage.waitForSelector('[data-testid="federated-topology-svg-mobile"]');
  const mobileOverflow = await mobilePage.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  );
  assert(!mobileOverflow, 'Mobile 390px viewport has zero horizontal overflow');

  if (captureMode) {
    await saveShot(mobilePage, '04_mobile_390px.png');
  }
  await mobilePage.close();

  assert(consoleErrors.length === 0, `Console errors found: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Uncaught page errors found: ${pageErrors.join('; ')}`);

  console.log(
    `E2E PASS: V3 3-origin multi-hop flow verified (${hubServer.origin} -> ${veritasServer.origin} -> ${kestrelServer.origin}), SVG Topology + Peer No-Wrap + Markdown Export + Offline Verifier + Live Spec Auditor PASS, 0 console errors.`
  );
} finally {
  await browser.close();
  await kestrelServer.close();
  await veritasServer.close();
  await hubServer.close();
}
