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

async function smoothScrollTo(page, targetY, durationMs = 1100) {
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

  // Scene 1 (0:00 - 0:12): Opening overview — 3-node static mesh & zero pre-consent peer contact
  await page.goto(targetUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="orchestration-proposal"]');
  await page.waitForTimeout(4500);

  // Hover across the 2-hop proposal cards to draw judge attention cleanly
  await page.locator('[data-testid="proposal-hop-1"]').hover();
  await page.waitForTimeout(3000);
  await page.locator('[data-testid="proposal-hop-2"]').hover();
  await page.waitForTimeout(3500);

  // Scene 2 (0:12 - 0:26): Hop 1 Trust Boundary Consent (Veritas Compliance Peer)
  await page.locator('[data-testid="review-and-run-btn"]').hover();
  await page.waitForTimeout(900);
  await page.click('[data-testid="review-and-run-btn"]');
  await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="1"]');
  await page.waitForTimeout(7500);

  // Approve Hop 1 -> Browser executes real cross-origin CORS GET to Veritas
  await page.locator('[data-testid="consent-allow-once-btn"]').hover();
  await page.waitForTimeout(900);
  await page.click('[data-testid="consent-allow-once-btn"]');

  // Scene 3 (0:26 - 0:40): Hop 2 Trust Boundary Consent (Kestrel Provenance Peer + differentiated sly_data)
  await page.waitForSelector('dialog[open][data-testid="trust-consent-dialog"][data-hop-index="2"]');
  await page.waitForTimeout(8000);

  await page.locator('[data-testid="consent-allow-once-btn"]').hover();
  await page.waitForTimeout(900);
  await page.click('[data-testid="consent-allow-once-btn"]');
  await page.waitForSelector('[data-outcome-status="verified"]');
  await page.waitForTimeout(2000);

  // Scene 4 (0:40 - 0:54): Live 3-Node Browser Execution Trace & Findings Table
  const outcomeTop = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="execution-outcome"]');
    return el ? el.getBoundingClientRect().top + window.scrollY - 12 : 420;
  });
  await smoothScrollTo(page, outcomeTop, 1100);
  await page.waitForTimeout(4500);

  // Scroll slightly down to showcase Hop 1 + Hop 2 specialist steps & 7-clause findings table
  await smoothScrollTo(page, outcomeTop + 260, 1200);
  await page.waitForTimeout(4500);

  // Scene 5 (0:54 - 1:10): Cryptographic SHA-256 Receipt Verification + Live Tamper Check + Restore
  await page.locator('[data-testid="verify-receipt-btn"]').hover();
  await page.waitForTimeout(700);
  await page.click('[data-testid="verify-receipt-btn"]');
  await page.waitForTimeout(3800);

  await page.locator('[data-testid="toggle-tamper-btn"]').hover();
  await page.waitForTimeout(700);
  await page.click('[data-testid="toggle-tamper-btn"]');
  await page.waitForTimeout(5200);

  await page.locator('[data-testid="toggle-tamper-btn"]').hover();
  await page.waitForTimeout(700);
  await page.click('[data-testid="toggle-tamper-btn"]');
  await page.waitForTimeout(3600);

  // Scene 6 (1:10 - 1:29): Protocol & Network Drawer -> 3-Node Topology -> Live Spec Auditor -> Network & CORS
  await page.locator('[data-testid="open-protocol-drawer"]').hover();
  await page.waitForTimeout(700);
  await page.click('[data-testid="open-protocol-drawer"]');
  await page.waitForSelector('[data-testid="protocol-drawer"]');
  await page.waitForTimeout(4200);

  await page.click('[data-testid="tab-spec-auditor"]');
  await page.waitForTimeout(1600);
  await page.click('[data-testid="audit-quick-kestrel"]');
  await page.waitForSelector('[data-testid="spec-audit-report"][data-overall-status="PASS"]');
  await page.waitForTimeout(5500);

  await page.click('[data-testid="tab-network-log"]');
  await page.waitForTimeout(4800);
  await page.click('[data-testid="close-protocol-drawer"]');
  await page.waitForTimeout(1200);

  // Scene 7 (1:29 - 1:36): Fail-Closed Conformance Probe & Closing Hold
  const probesTop = await page.evaluate(() => {
    const el = document.querySelector('.probes-section');
    return el ? el.getBoundingClientRect().top + window.scrollY - 24 : 900;
  });
  await smoothScrollTo(page, probesTop, 1000);
  await page.waitForTimeout(1000);
  await page.click('[data-testid="run-probe-denied-origin"]');
  await page.waitForTimeout(1400);
  await page.click('[data-testid="run-probe-composition-cycle"]');
  await page.waitForTimeout(3600);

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
