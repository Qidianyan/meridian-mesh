import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function findLocalChromium() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const cacheDir = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const candidates = [];
  if (existsSync(cacheDir)) {
    const entries = readdirSync(cacheDir)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort()
      .reverse();
    for (const entry of entries) {
      for (const arch of ['chrome-mac-arm64', 'chrome-mac']) {
        const bin = join(
          cacheDir,
          entry,
          arch,
          'Google Chrome for Testing.app',
          'Contents',
          'MacOS',
          'Google Chrome for Testing'
        );
        if (existsSync(bin)) candidates.push(bin);
      }
    }
    const shells = readdirSync(cacheDir)
      .filter((d) => /^chromium_headless_shell-\d+$/.test(d))
      .sort()
      .reverse();
    for (const entry of shells) {
      for (const arch of ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell-mac']) {
        const bin = join(cacheDir, entry, arch, 'chrome-headless-shell');
        if (existsSync(bin)) candidates.push(bin);
      }
    }
  }
  candidates.push(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium'
  );
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  return undefined;
}

export const MACOS_SAFE_CHROMIUM_ARGS = [
  '--use-mock-keychain',
  '--password-store=basic',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
];
