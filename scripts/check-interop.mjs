// Runs the official Open Agentic Web check_partner.mjs validator against ALL THREE
// independent nodes served on 3 distinct local origins with CORS headers:
// 1. Meridian Research Hub   (127.0.0.1)
// 2. Veritas Compliance Peer (localhost)
// 3. Kestrel Provenance Peer (127.0.0.1 on distinct port)
import { spawn } from 'node:child_process';
import path from 'node:path';
import { startStaticCorsServer } from './serve-mesh.mjs';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const veritasDir = path.join(distDir, 'peers', 'veritas');
const kestrelDir = path.join(distDir, 'peers', 'kestrel');
const officialChecker = path.resolve(
  root,
  '..',
  '..',
  'docs',
  'ref-agentic-web',
  'skills',
  'agentify-website',
  'scripts',
  'check_partner.mjs'
);

function runNodeScript(args) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      const s = chunk.toString();
      stdout += s;
      process.stdout.write(s);
    });
    child.stderr.on('data', (chunk) => {
      const s = chunk.toString();
      stderr += s;
      process.stderr.write(s);
    });
    child.on('error', rejectPromise);
    child.on('close', (code) => resolvePromise({ code, stdout, stderr }));
  });
}

const hub = await startStaticCorsServer(distDir, '127.0.0.1', 0);
const veritas = await startStaticCorsServer(veritasDir, 'localhost', 0);
const kestrel = await startStaticCorsServer(kestrelDir, '127.0.0.1', 0);

try {
  const checks = [
    {
      label: '1/3 Meridian Research Hub (from Veritas origin)',
      url: `${hub.origin}/meridian_research_hub`,
      origin: veritas.origin,
    },
    {
      label: '2/3 Veritas Compliance Peer (from Meridian origin)',
      url: `${veritas.origin}/veritas_compliance_peer`,
      origin: hub.origin,
    },
    {
      label: '3/3 Kestrel Provenance Peer (from Meridian origin)',
      url: `${kestrel.origin}/kestrel_provenance_peer`,
      origin: hub.origin,
    },
  ];

  for (const c of checks) {
    console.log(`\n=== Checking ${c.label} ===`);
    const result = await runNodeScript([officialChecker, c.url, '--origin', c.origin]);
    if (result.code !== 0) {
      throw new Error(`Official check_partner.mjs failed for ${c.label} (exit ${result.code})`);
    }
  }
  console.log(
    '\nINTEROP PASS (3/3): Meridian Research Hub, Veritas Compliance Peer, and Kestrel Provenance Peer all passed official check_partner.mjs with 0 errors.'
  );
} finally {
  await hub.close();
  await veritas.close();
  await kestrel.close();
}
