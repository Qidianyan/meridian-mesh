// 3-Origin static CORS server for:
// - Meridian Research Hub   (127.0.0.1:4173)
// - Veritas Compliance Peer (localhost:4174)
// - Kestrel Provenance Peer (127.0.0.1:4175)
import { realpathSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

export async function startStaticCorsServer(folder, host, port) {
  const root = await realpath(folder);
  const requestLog = [];

  async function handleRequest(req, res) {
    const rawUrl = req.url || '/';
    let urlPath;
    let decoded;
    try {
      urlPath = new URL(rawUrl, 'http://localhost').pathname;
      decoded = decodeURIComponent(urlPath);
    } catch {
      res.writeHead(400, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      res.end('Bad Request');
      return;
    }

    if (decoded.includes('\0')) {
      res.writeHead(400, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      res.end('Bad Request');
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Accept',
      });
      res.end();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, {
        Allow: 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Origin': '*',
      });
      res.end('Method Not Allowed');
      return;
    }

    let candidate = path.resolve(root, `.${path.sep}${decoded}`);
    if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) {
      res.writeHead(403, { 'Access-Control-Allow-Origin': '*' });
      res.end('Forbidden');
      return;
    }

    let info;
    try {
      info = await stat(candidate);
    } catch {
      res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
      res.end('Not Found');
      return;
    }

    if (info.isDirectory()) {
      candidate = path.join(candidate, 'index.html');
    }

    try {
      const body = await readFile(candidate);
      const ext = path.extname(candidate).toLowerCase();
      const headers = {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Expose-Headers': 'Access-Control-Allow-Origin',
      };
      requestLog.push({
        method: req.method,
        path: urlPath,
        origin: req.headers.origin || null,
        authorizationPresent: Boolean(req.headers.authorization),
        status: 200,
      });
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? '' : body);
    } catch {
      res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
      res.end('Not Found');
    }
  }

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        res.end('Internal Server Error');
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(port, host, () => resolvePromise());
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return {
    server,
    port: actualPort,
    origin: `http://${host}:${actualPort}`,
    requestLog,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

function isMainEntry(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === metaUrl;
  } catch {
    return pathToFileURL(path.resolve(process.argv[1])).href === metaUrl;
  }
}

if (isMainEntry(import.meta.url)) {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const distDir = path.join(rootDir, 'dist');
  const veritasDir = path.join(distDir, 'peers', 'veritas');
  const kestrelDir = path.join(distDir, 'peers', 'kestrel');
  const hub = await startStaticCorsServer(distDir, '127.0.0.1', 4173);
  const veritas = await startStaticCorsServer(veritasDir, 'localhost', 4174);
  const kestrel = await startStaticCorsServer(kestrelDir, '127.0.0.1', 4175);
  console.log(`Meridian Research Hub:   ${hub.origin}/`);
  console.log(`Veritas Compliance Peer: ${veritas.origin}/veritas_compliance_peer`);
  console.log(`Kestrel Provenance Peer: ${kestrel.origin}/kestrel_provenance_peer`);
  console.log(
    `3-Origin Demo URL:       ${hub.origin}/?peer=${encodeURIComponent(
      `${veritas.origin}/veritas_compliance_peer`
    )}&kestrel=${encodeURIComponent(`${kestrel.origin}/kestrel_provenance_peer`)}`
  );
  console.log('Press Ctrl+C to stop all three nodes.');
}
