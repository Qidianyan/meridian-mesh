import crypto from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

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

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MCP_VERSION = '2025-06-18';

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id',
    'Access-Control-Expose-Headers': 'Access-Control-Allow-Origin, Mcp-Session-Id',
    ...extra,
  };
}

function encodeWsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsClientFrame(buf) {
  if (buf.length < 2) return null;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let offset = 2;
  let len = buf[1] & 0x7f;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }
  const maskLen = masked ? 4 : 0;
  if (buf.length < offset + maskLen + len) return null;
  const mask = masked ? buf.subarray(offset, offset + 4) : null;
  offset += maskLen;
  const data = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) {
    data[i] = mask ? buf[offset + i] ^ mask[i % 4] : buf[offset + i];
  }
  return { opcode, text: data.toString('utf8'), bytesRead: offset + len };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_048_576) {
        reject(new Error('Request body exceeds 1 MiB limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleMcpPost(req, res, distRoot) {
  const raw = await readBody(req);
  let rpc;
  try {
    rpc = JSON.parse(raw);
  } catch {
    res.writeHead(400, corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }));
    res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
    return;
  }

  const sessionId = req.headers['mcp-session-id'] || crypto.randomUUID();
  const baseHeaders = corsHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Mcp-Session-Id': String(sessionId),
  });

  if (rpc.method === 'notifications/initialized') {
    res.writeHead(204, corsHeaders({ 'Mcp-Session-Id': String(sessionId) }));
    res.end();
    return;
  }

  if (rpc.method === 'initialize') {
    res.writeHead(200, baseHeaders);
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id ?? null,
        result: {
          protocolVersion: MCP_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'meridian-mesh-mcp', version: '0.3.1' },
        },
      })
    );
    return;
  }

  if (rpc.method === 'tools/list') {
    res.writeHead(200, baseHeaders);
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id ?? null,
        result: {
          tools: [
            {
              name: 'list_mesh_nodes',
              description: 'List published Meridian Hub, Veritas Peer, and Kestrel Peer Open Agentic Web endpoints.',
              inputSchema: { type: 'object', properties: {}, additionalProperties: false },
            },
            {
              name: 'verify_sha256_text',
              description: 'Compute deterministic SHA-256 hex digest for a supplied text payload.',
              inputSchema: {
                type: 'object',
                required: ['payload'],
                properties: { payload: { type: 'string' } },
                additionalProperties: false,
              },
            },
          ],
        },
      })
    );
    return;
  }

  if (rpc.method === 'tools/call') {
    const toolName = rpc.params?.name;
    const args = rpc.params?.arguments ?? {};
    if (toolName === 'list_mesh_nodes') {
      const hubManifest = JSON.parse(await readFile(path.join(distRoot, 'agent-manifest.json'), 'utf8'));
      const veritasManifest = JSON.parse(
        await readFile(path.join(distRoot, 'peers', 'veritas', 'agent-manifest.json'), 'utf8')
      );
      const kestrelManifest = JSON.parse(
        await readFile(path.join(distRoot, 'peers', 'kestrel', 'agent-manifest.json'), 'utf8')
      );
      res.writeHead(200, baseHeaders);
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: rpc.id ?? null,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  nodes: [
                    { name: hubManifest.brand, network: hubManifest.networks[0].name, path: '/agent-manifest.json' },
                    { name: veritasManifest.brand, network: veritasManifest.networks[0].name, path: '/peers/veritas/agent-manifest.json' },
                    { name: kestrelManifest.brand, network: kestrelManifest.networks[0].name, path: '/peers/kestrel/agent-manifest.json' },
                  ],
                }),
              },
            ],
          },
        })
      );
      return;
    }

    if (toolName === 'verify_sha256_text') {
      const digest = crypto.createHash('sha256').update(String(args.payload ?? ''), 'utf8').digest('hex');
      res.writeHead(200, baseHeaders);
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: rpc.id ?? null,
          result: { content: [{ type: 'text', text: JSON.stringify({ sha256: digest }) }] },
        })
      );
      return;
    }

    res.writeHead(200, baseHeaders);
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id ?? null,
        result: { isError: true, content: [{ type: 'text', text: `Unknown MCP tool '${toolName}'.` }] },
      })
    );
    return;
  }

  res.writeHead(200, baseHeaders);
  res.end(
    JSON.stringify({
      jsonrpc: '2.0',
      id: rpc.id ?? null,
      error: { code: -32601, message: `Method not found: ${rpc.method}` },
    })
  );
}

export async function startContainerServer(options = {}) {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const distRoot = await realpath(options.distDir ?? path.join(rootDir, 'dist'));
  const host = options.host ?? '0.0.0.0';
  const port = options.port ?? Number(process.env.PORT || 8080);
  const activeSockets = new Set();

  const server = http.createServer(async (req, res) => {
    const rawUrl = req.url || '/';
    const urlPath = new URL(rawUrl, 'http://localhost').pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders());
      res.end();
      return;
    }

    if (urlPath === '/healthz') {
      res.writeHead(200, corsHeaders({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }));
      res.end(
        JSON.stringify({
          ok: true,
          service: 'meridian-mesh',
          specProfile: 'worldwide-agentic-web/mvp-0.3',
          nodes: ['meridian_research_hub', 'veritas_compliance_peer', 'kestrel_provenance_peer'],
          mcpEndpoint: '/mcp',
          wsEndpoint: '/ws/telemetry',
        })
      );
      return;
    }

    if (urlPath === '/mcp' && req.method === 'POST') {
      await handleMcpPost(req, res, distRoot);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, corsHeaders({ Allow: 'GET, POST, HEAD, OPTIONS' }));
      res.end('Method Not Allowed');
      return;
    }

    const decoded = decodeURIComponent(urlPath);
    let candidate = path.resolve(distRoot, `.${path.sep}${decoded}`);
    if (candidate !== distRoot && !candidate.startsWith(`${distRoot}${path.sep}`)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    let info;
    try {
      info = await stat(candidate);
    } catch {
      res.writeHead(404, corsHeaders());
      res.end('Not Found');
      return;
    }

    if (info.isDirectory()) {
      candidate = path.join(candidate, 'index.html');
    }

    try {
      const body = await readFile(candidate);
      const ext = path.extname(candidate).toLowerCase();
      res.writeHead(
        200,
        corsHeaders({
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        })
      );
      res.end(req.method === 'HEAD' ? '' : body);
    } catch {
      res.writeHead(404, corsHeaders());
      res.end('Not Found');
    }
  });

  server.on('connection', (socket) => {
    activeSockets.add(socket);
    socket.on('close', () => activeSockets.delete(socket));
  });

  server.on('upgrade', (req, socket, head) => {
    const reqPath = new URL(req.url || '/', 'http://localhost').pathname;
    const key = req.headers['sec-websocket-key'];
    if (reqPath !== '/ws/telemetry' || !key) {
      socket.destroy();
      return;
    }
    activeSockets.add(socket);
    socket.on('close', () => activeSockets.delete(socket));
    socket.on('end', () => socket.destroy());
    socket.on('error', () => {
      activeSockets.delete(socket);
      socket.destroy();
    });
    const accept = crypto.createHash('sha1').update(`${key}${WS_MAGIC}`).digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n')
    );

    socket.write(
      encodeWsTextFrame(
        JSON.stringify({
          type: 'telemetry.connected',
          service: 'meridian-mesh',
          specProfile: 'worldwide-agentic-web/mvp-0.3',
          nodes: 3,
          timestamp: new Date().toISOString(),
        })
      )
    );

    let buffer = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (true) {
        const frame = decodeWsClientFrame(buffer);
        if (!frame) break;
        buffer = buffer.subarray(frame.bytesRead);
        if (frame.opcode === 0x8) {
          socket.end();
          socket.destroy();
          return;
        }
        if (frame.opcode === 0x1) {
          socket.write(
            encodeWsTextFrame(
              JSON.stringify({
                type: 'telemetry.ack',
                echo: frame.text,
                timestamp: new Date().toISOString(),
              })
            )
          );
        }
      }
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const connectHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  return {
    server,
    port: actualPort,
    origin: `http://${connectHost}:${actualPort}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        for (const sock of activeSockets) {
          sock.destroy();
        }
        activeSockets.clear();
        server.close(() => resolve());
      }),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const srv = await startContainerServer();
  console.log(`Meridian Mesh container server listening on ${srv.origin} (MCP: /mcp, WS: /ws/telemetry, Health: /healthz)`);
}
