import crypto from 'node:crypto';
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

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MCP_VERSION = '2025-06-18';
const MAX_MCP_BODY_BYTES = 1_048_576; // 1 MiB
const MAX_WS_FRAME_BYTES = 64 * 1024; // 64 KiB
const MAX_WS_BUFFER_BYTES = 256 * 1024; // 256 KiB

class PayloadTooLargeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id',
    'Access-Control-Expose-Headers': 'Access-Control-Allow-Origin, Mcp-Session-Id',
    ...extra,
  };
}

function encodeWsFrame(opcode, payloadBuffer) {
  const payload = Buffer.isBuffer(payloadBuffer) ? payloadBuffer : Buffer.from(payloadBuffer);
  const len = payload.length;
  const firstByte = 0x80 | (opcode & 0x0f);
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = firstByte;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = firstByte;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = firstByte;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function encodeWsTextFrame(text) {
  return encodeWsFrame(0x1, Buffer.from(text, 'utf8'));
}

function encodeWsCloseFrame(code, reason = '') {
  const reasonBuf = Buffer.from(reason, 'utf8').subarray(0, 123);
  const payload = Buffer.alloc(2 + reasonBuf.length);
  payload.writeUInt16BE(code, 0);
  reasonBuf.copy(payload, 2);
  return encodeWsFrame(0x8, payload);
}

function sendWsClose(socket, code, reason = '') {
  try {
    if (socket.writable && !socket.destroyed) {
      socket.end(encodeWsCloseFrame(code, reason));
    }
  } catch {
    // Ignore write errors on closing sockets.
  }
  setTimeout(() => {
    if (!socket.destroyed) socket.destroy();
  }, 20).unref?.();
}

function decodeWsClientFrame(buf) {
  if (buf.length < 2) return null;
  const fin = (buf[0] & 0x80) !== 0;
  const rsv = buf[0] & 0x70;
  if (rsv !== 0) {
    return { protocolError: 1002, reason: 'Unsupported non-zero WebSocket RSV bits.' };
  }
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  if (!masked) {
    return {
      protocolError: 1002,
      reason: 'RFC 6455 Section 5.1 violation: client frames MUST be masked.',
    };
  }

  let offset = 2;
  let len = buf[1] & 0x7f;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    const bigLen = buf.readBigUInt64BE(2);
    if (bigLen > BigInt(MAX_WS_FRAME_BYTES)) {
      return { protocolError: 1009, reason: 'WebSocket frame exceeds 64 KiB limit.' };
    }
    len = Number(bigLen);
    offset = 10;
  }

  const isControl = opcode >= 0x8;
  if (isControl) {
    if (!fin || len > 125) {
      return {
        protocolError: 1002,
        reason: 'RFC 6455 control frames must have FIN=1 and payload <= 125 bytes.',
      };
    }
    if (opcode !== 0x8 && opcode !== 0x9 && opcode !== 0xa) {
      return { protocolError: 1002, reason: `Unsupported control opcode 0x${opcode.toString(16)}.` };
    }
  } else if (opcode !== 0x0 && opcode !== 0x1 && opcode !== 0x2) {
    return { protocolError: 1002, reason: `Unsupported data opcode 0x${opcode.toString(16)}.` };
  }

  if (len > MAX_WS_FRAME_BYTES) {
    return { protocolError: 1009, reason: 'WebSocket frame exceeds 64 KiB limit.' };
  }

  if (buf.length < offset + 4 + len) return null;
  const mask = buf.subarray(offset, offset + 4);
  offset += 4;
  const payload = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) {
    payload[i] = buf[offset + i] ^ mask[i % 4];
  }
  return { fin, opcode, payload, text: payload.toString('utf8'), bytesRead: offset + len };
}

function readBody(req, maxBytes = MAX_MCP_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
    };

    const onData = (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        settled = true;
        cleanup();
        req.resume();
        reject(new PayloadTooLargeError(`Request body exceeds ${maxBytes} byte limit.`));
        return;
      }
      chunks.push(chunk);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks).toString('utf8'));
    };

    const onError = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

async function handleMcpPost(req, res, distRoot) {
  let raw;
  try {
    raw = await readBody(req, MAX_MCP_BODY_BYTES);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      res.writeHead(
        413,
        corsHeaders({
          'Content-Type': 'application/json; charset=utf-8',
          Connection: 'close',
        })
      );
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32000, message: err.message },
        })
      );
      return;
    }
    res.writeHead(400, corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }));
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Failed to read request body' },
      })
    );
    return;
  }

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

  async function handleRequest(req, res) {
    const rawUrl = req.url || '/';
    let urlPath;
    let urlSearch;
    let decoded;
    try {
      const parsedRawUrl = new URL(rawUrl, 'http://localhost');
      urlPath = parsedRawUrl.pathname;
      urlSearch = parsedRawUrl.search;
      decoded = decodeURIComponent(urlPath);
    } catch {
      res.writeHead(400, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end('Bad Request');
      return;
    }

    if (decoded.includes('\0')) {
      res.writeHead(400, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end('Bad Request');
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders());
      res.end();
      return;
    }

    if (urlPath === '/healthz') {
      res.writeHead(200, corsHeaders({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }));
      res.end(
        req.method === 'HEAD'
          ? ''
          : JSON.stringify({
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

    let candidate = path.resolve(distRoot, `.${path.sep}${decoded}`);
    if (candidate !== distRoot && !candidate.startsWith(`${distRoot}${path.sep}`)) {
      res.writeHead(403, corsHeaders());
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
      if (!urlPath.endsWith('/')) {
        res.writeHead(301, corsHeaders({ Location: `${urlPath}/${urlSearch}`, 'Cache-Control': 'no-store' }));
        res.end();
        return;
      }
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
  }

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      if (!res.headersSent) {
        const status = err instanceof PayloadTooLargeError ? 413 : 500;
        res.writeHead(status, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
        res.end(status === 413 ? 'Payload Too Large' : 'Internal Server Error');
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  server.on('connection', (socket) => {
    activeSockets.add(socket);
    socket.on('close', () => activeSockets.delete(socket));
  });

  server.on('upgrade', (req, socket, head) => {
    let reqPath;
    try {
      reqPath = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    const upgradeHdr = String(req.headers.upgrade || '').toLowerCase();
    if (reqPath !== '/ws/telemetry' || upgradeHdr !== 'websocket' || typeof key !== 'string' || !key.trim()) {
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

    const accept = crypto.createHash('sha1').update(`${key.trim()}${WS_MAGIC}`).digest('base64');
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
    let fragmentOpcode = null;
    let fragments = [];
    let fragmentBytes = 0;
    let closed = false;

    const processWsBuffer = () => {
      while (!closed) {
        const frame = decodeWsClientFrame(buffer);
        if (!frame) break;
        if ('protocolError' in frame && frame.protocolError) {
          closed = true;
          sendWsClose(socket, frame.protocolError, frame.reason);
          return;
        }
        buffer = buffer.subarray(frame.bytesRead);

        if (frame.opcode === 0x8) {
          let closeCode = 1000;
          if (frame.payload.length >= 2) {
            const receivedCode = frame.payload.readUInt16BE(0);
            if (receivedCode >= 1000 && receivedCode <= 4999) {
              closeCode = receivedCode;
            }
          }
          closed = true;
          sendWsClose(socket, closeCode, '');
          return;
        }

        if (frame.opcode === 0x9) {
          if (socket.writable && !socket.destroyed) {
            socket.write(encodeWsFrame(0xa, frame.payload));
          }
          continue;
        }

        if (frame.opcode === 0xa) {
          continue;
        }

        if (frame.opcode === 0x1 || frame.opcode === 0x2) {
          if (fragmentOpcode !== null) {
            closed = true;
            sendWsClose(socket, 1002, 'Unexpected non-continuation frame during fragmented message.');
            return;
          }
          if (frame.fin) {
            if (frame.opcode === 0x1 && socket.writable && !socket.destroyed) {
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
          } else {
            fragmentOpcode = frame.opcode;
            fragments = [frame.payload];
            fragmentBytes = frame.payload.length;
            if (fragmentBytes > MAX_WS_BUFFER_BYTES) {
              closed = true;
              sendWsClose(socket, 1009, 'Fragmented message exceeds buffer limit.');
              return;
            }
          }
          continue;
        }

        if (frame.opcode === 0x0) {
          if (fragmentOpcode === null) {
            closed = true;
            sendWsClose(socket, 1002, 'Unexpected continuation frame without active fragment.');
            return;
          }
          fragmentBytes += frame.payload.length;
          if (fragmentBytes > MAX_WS_BUFFER_BYTES) {
            closed = true;
            sendWsClose(socket, 1009, 'Fragmented message exceeds buffer limit.');
            return;
          }
          fragments.push(frame.payload);
          if (frame.fin) {
            const fullPayload = Buffer.concat(fragments);
            const activeOp = fragmentOpcode;
            fragmentOpcode = null;
            fragments = [];
            fragmentBytes = 0;
            if (activeOp === 0x1 && socket.writable && !socket.destroyed) {
              socket.write(
                encodeWsTextFrame(
                  JSON.stringify({
                    type: 'telemetry.ack',
                    echo: fullPayload.toString('utf8'),
                    timestamp: new Date().toISOString(),
                  })
                )
              );
            }
          }
        }
      }
    };

    if (buffer.length > MAX_WS_BUFFER_BYTES) {
      closed = true;
      sendWsClose(socket, 1009, 'Initial WebSocket buffer exceeds limit.');
      return;
    }
    if (buffer.length > 0) {
      processWsBuffer();
    }

    socket.on('data', (chunk) => {
      if (closed) return;
      if (buffer.length + chunk.length > MAX_WS_BUFFER_BYTES) {
        closed = true;
        sendWsClose(socket, 1009, 'WebSocket read buffer limit exceeded.');
        return;
      }
      buffer = Buffer.concat([buffer, chunk]);
      processWsBuffer();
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

function isMainEntry(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === metaUrl;
  } catch {
    return pathToFileURL(path.resolve(process.argv[1])).href === metaUrl;
  }
}

if (isMainEntry(import.meta.url)) {
  const srv = await startContainerServer();
  console.log(`Meridian Mesh container server listening on ${srv.origin} (MCP: /mcp, WS: /ws/telemetry, Health: /healthz)`);
}
