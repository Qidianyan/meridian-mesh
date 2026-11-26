// Runs the official Open Agentic Web check_partner.mjs validator against BOTH
// Meridian Research Hub and Veritas Compliance Peer served over real CORS HTTP.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { startStaticCorsServer } from './serve-mesh.mjs';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const peerDir = path.join(distDir, 'peers', 'veritas');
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
const peer = await startStaticCorsServer(peerDir, 'localhost', 0);

try {
  const checks = [
    {
      label: 'Meridian Research Hub (from Veritas origin)',
      url: `${hub.origin}/meridian_research_hub`,
      origin: peer.origin,
    },
    {
      label: 'Veritas Compliance Peer (from Meridian origin)',
      url: `${peer.origin}/veritas_compliance_peer`,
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
    '\nINTEROP PASS: Both Meridian Research Hub and Veritas Compliance Peer passed official check_partner.mjs with 0 errors.'
  );
} finally {
  await hub.close();
  await peer.close();
}
