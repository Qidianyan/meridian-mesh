import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findLocalChromium, MACOS_SAFE_CHROMIUM_ARGS } from './chrome-finder.mjs';
import { startStaticCorsServer } from './serve-mesh.mjs';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const veritasDir = path.join(distDir, 'peers', 'veritas');
const kestrelDir = path.join(distDir, 'peers', 'kestrel');
const materialsDir = path.resolve(root, '..', '..', 'materials');
const outputMp4 = path.join(materialsDir, 'meridian_mesh_demo_silent_1080p.mp4');

if (!existsSync(path.join(distDir, 'index.html'))) {
  throw new Error('dist/index.html missing. Run `npm run build` before recording the demo video.');
}

mkdirSync(materialsDir, { recursive: true });
const tempVideoDir = path.join(os.tmpdir(), `meridian-demo-${Date.now()}`);
mkdirSync(tempVideoDir, { recursive: true });

async function startWithPreferredPort(dir, host, preferredPort) {
  try {
    return await startStaticCorsServer(dir, host, preferredPort);
  } catch {
    return await startStaticCorsServer(dir, host, 0);
  }
}

async function smoothScrollTo(page, targetY, durationMs = 1000) {
  await page.evaluate(
    ({ y, ms }) =>
      new Promise((resolve) => {
        const startY = window.scrollY;
        const delta = y - startY;
        const t0 = performance.now();
        function step(now) {
          const p = Math.min(1, (now - t0) / ms);
          const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
          window.scrollTo(0, startY + delta * ease);
          if (p < 1) requestAnimationFrame(step);
          else resolve(undefined);
        }
        requestAnimationFrame(step);
      }),
    { y: targetY, ms: durationMs }
  );
}

const hubServer = await startWithPreferredPort(distDir, '127.0.0.1', 4173);
const veritasServer = await startWithPreferredPort(veritasDir, 'localhost', 4174);
const kestrelServer = await startWithPreferredPort(kestrelDir, '127.0.0.1', 4175);

const veritasUrl = `${veritasServer.origin}/veritas_compliance_peer`;
const kestrelUrl = `${kestrelServer.origin}/kestrel_provenance_peer`;

const browser = await chromium.launch({
  executablePath: findLocalChromium(),
  headless: true,
  args: [...MACOS_SAFE_CHROMIUM_ARGS, '--window-size=1920,1080'],
});

let rawVideoPath = null;

try {
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    recordVideo: {
      dir: tempVideoDir,
      size: { width: 1920, height: 1080 },
    },
  });

  const page = await context.newPage();
  const targetUrl = `${hubServer.origin}/?peer=${encodeURIComponent(veritasUrl)}&kestrel=${encodeURIComponent(kestrelUrl)}`;

  // Scene 1 (0:00 - 0:11): Overview + architectural 3-node SVG topology visible right below proposal
  await page.goto(targetUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="federated-topology-stage"]');
  await page.waitForTimeout(3800);

  await smoothScrollTo(page, 210, 900);
  await page.waitForTimeout(4200);
  await smoothScrollTo(page, 0, 700);
  await page.waitForTimeout(1000);

  // Scene 2 (0:11 - 0:21): Hop 1 Trust Boundary Consent (Veritas Compliance Peer)
  await page.locator('[data-testid="review-and-run-btn"]').hover();
  await page.waitForTimeout(700);
  await page.click('[data-testid="review-and-run-btn"]');
  await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="1"]');
  await page.waitForTimeout(7200);

  await page.locator('[data-testid="consent-allow-once-btn"]').hover();
  await page.waitForTimeout(700);
  await page.click('[data-testid="consent-allow-once-btn"]');

  // Scene 3 (0:21 - 0:30): Hop 2 Trust Boundary Consent (Kestrel Provenance Peer + differentiated sly_data)
  await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="2"]');
  await page.waitForTimeout(7500);

  await page.locator('[data-testid="consent-allow-once-btn"]').hover();
  await page.waitForTimeout(700);
  await page.click('[data-testid="consent-allow-once-btn"]');
  await page.waitForSelector('[data-outcome-status="verified"]');
  await page.waitForTimeout(1400);

  // Scene 4 (0:30 - 0:46): Live 3-Node SVG Topology (Verified) + Trace + Crisp Veritas/Kestrel Findings Table
  const topoTop = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="federated-topology-stage"]');
    return el ? el.getBoundingClientRect().top + window.scrollY - 68 : 680;
  });
  await smoothScrollTo(page, topoTop, 1000);
  await page.waitForTimeout(5500);

  // Scroll cleanly to Kestrel steps + clean non-wrapping Findings Table
  const tableScroll = await page.evaluate(() => {
    const table = document.querySelector('[data-testid="findings-table"]');
    return table ? table.getBoundingClientRect().top + window.scrollY - 420 : 1280;
  });
  await smoothScrollTo(page, tableScroll, 1100);
  await page.waitForTimeout(5500);

  // Scene 5 (0:46 - 1:02): Verify SHA-256 + Live Tamper Check + Restore + Markdown Audit Export
  await page.locator('[data-testid="verify-receipt-btn"]').hover();
  await page.waitForTimeout(600);
  await page.click('[data-testid="verify-receipt-btn"]');
  await page.waitForTimeout(3200);

  await page.locator('[data-testid="toggle-tamper-btn"]').hover();
  await page.waitForTimeout(600);
  await page.click('[data-testid="toggle-tamper-btn"]');
  await page.waitForTimeout(4800);

  await page.locator('[data-testid="toggle-tamper-btn"]').hover();
  await page.waitForTimeout(600);
  await page.click('[data-testid="toggle-tamper-btn"]');
  await page.waitForTimeout(2400);

  await page.locator('[data-testid="export-audit-md-btn"]').hover();
  await page.waitForTimeout(600);
  await page.click('[data-testid="export-audit-md-btn"]');
  await page.waitForTimeout(2600);

  // Scene 6 (1:02 - 1:34): Protocol Drawer -> Live Spec Auditor (10/10 PASS) -> Offline Verify Receipt (VERIFIED + TAMPERED + FORGED-HASH ECDSA) -> Network & CORS
  await page.locator('[data-testid="open-protocol-drawer"]').hover();
  await page.waitForTimeout(500);
  await page.click('[data-testid="open-protocol-drawer"]');
  await page.waitForSelector('[data-testid="protocol-drawer"]');
  await page.waitForTimeout(1600);

  await page.click('[data-testid="tab-spec-auditor"]');
  await page.waitForTimeout(900);
  await page.click('[data-testid="audit-quick-kestrel"]');
  await page.waitForSelector('[data-testid="spec-audit-report"][data-overall-status="PASS"]');
  await page.waitForTimeout(4500);

  await page.click('[data-testid="tab-verify-receipt"]');
  await page.waitForTimeout(900);
  await page.click('[data-testid="load-current-receipt-btn"]');
  await page.waitForSelector('[data-testid="offline-verify-result"][data-verify-status="VERIFIED"]');
  await page.waitForTimeout(3800);

  await page.click('[data-testid="load-tampered-sample-btn"]');
  await page.waitForSelector('[data-testid="offline-verify-result"][data-verify-status="TAMPERED"]');
  await page.waitForTimeout(3200);

  await page.click('[data-testid="load-forged-hash-sample-btn"]');
  await page.waitForSelector('[data-testid="offline-verify-result"][data-verify-status="TAMPERED"]');
  await page.waitForTimeout(3800);

  await page.click('[data-testid="tab-network-log"]');
  await page.waitForTimeout(3200);
  await page.click('[data-testid="close-protocol-drawer"]');
  await page.waitForTimeout(800);

  // Scene 7 (1:34 - 1:46): Fail-Closed Conformance Probes (Denied Origin, Cycle Guard, Injection Shield) & Closing Hold
  const probesTop = await page.evaluate(() => {
    const el = document.querySelector('.probes-section');
    return el ? el.getBoundingClientRect().top + window.scrollY - 68 : 1600;
  });
  await smoothScrollTo(page, probesTop, 900);
  await page.waitForTimeout(700);
  await page.click('[data-testid="run-probe-denied-origin"]');
  await page.waitForTimeout(1100);
  await page.click('[data-testid="run-probe-composition-cycle"]');
  await page.waitForTimeout(1100);
  await page.click('[data-testid="run-probe-prompt-injection"]');
  await page.waitForTimeout(3400);

  const video = page.video();
  await page.close();
  await context.close();
  rawVideoPath = video ? await video.path() : null;
} finally {
  await browser.close();
  await kestrelServer.close();
  await veritasServer.close();
  await hubServer.close();
}

if (!rawVideoPath || !existsSync(rawVideoPath)) {
  throw new Error('Playwright did not produce a recorded video file.');
}

// Transcode to crisp 1080p 30fps silent H.264 MP4 (strictly -an: zero AI voice / zero audio track)
execFileSync(
  'ffmpeg',
  [
    '-y',
    '-i',
    rawVideoPath,
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    '18',
    '-r',
    '30',
    '-pix_fmt',
    'yuv420p',
    '-vf',
    'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=#FAF8F4',
    '-movflags',
    '+faststart',
    outputMp4,
  ],
  { stdio: 'inherit' }
);

rmSync(tempVideoDir, { recursive: true, force: true });

const probeJson = execFileSync(
  'ffprobe',
  ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', outputMp4],
  { encoding: 'utf8' }
);
const probe = JSON.parse(probeJson);
const videoStream = probe.streams.find((s) => s.codec_type === 'video');
const audioStreams = probe.streams.filter((s) => s.codec_type === 'audio');
const durationSec = Number(probe.format.duration);

console.log(
  `DEMO VIDEO READY: ${outputMp4} (${videoStream.width}x${videoStream.height}, ${videoStream.codec_name}, ${durationSec.toFixed(1)}s, audioStreams=${audioStreams.length})`
);
if (audioStreams.length !== 0) {
  throw new Error(`Expected silent video (0 audio streams), found ${audioStreams.length}`);
}
if (videoStream.width !== 1920 || videoStream.height !== 1080) {
  throw new Error(`Expected 1920x1080 video, got ${videoStream.width}x${videoStream.height}`);
}
if (durationSec < 60 || durationSec >= 115) {
  throw new Error(`Expected duration between 60s and 115s, got ${durationSec.toFixed(1)}s`);
}
