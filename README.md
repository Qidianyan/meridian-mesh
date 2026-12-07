# Meridian Mesh

**Zero-mock, browser-native Open Agentic Web (MVP Profile 0.3) 3-node multi-hop compliance & provenance mesh with Cognizant `nsdeploy-actions-v1` `MessageChannel` bridges, non-exportable `ECDSA-P256-SHA256` trusted-anchor receipts, manifest `PeerPinGuard`, `Prompt-Injection Shield`, 10-check Spec Auditor, and Streamable HTTP `MCP 2025-06-18` support.**

Meridian Mesh publishes **three** interoperable CORS-enabled agentic sites — **Meridian Research Hub** (caller node), **Veritas Compliance Peer** (Hop 1 EU AI Act Art. 50/53 + OAW MVP 0.3 auditor), and **Kestrel Provenance Peer** (Hop 2 SLSA L2 / CycloneDX 1.6 attestor) — paired with a browser ES Module runtime (`runtime.js`) deployable either 100% statically (`_headers`) or via a single-command multi-stage Node 22 Docker container (`Dockerfile` + `render.yaml` with `/healthz`, `POST /mcp`, and `GET /ws/telemetry`).

## Core Capabilities

- **Live 3-Node Federated Trust Boundary SVG (`FederatedTopologyDiagram.tsx`):** Custom zero-dependency Warm Bauhaus inline SVG (`Meridian Hub [BYOK Locked] -> Gate 1 [audit_scope, jurisdiction] -> Veritas Peer -> Gate 2 [artifact_hash, sbom_format] -> Kestrel Peer -> Local ECDSA + SHA-256 Receipt`) synchronized in real time (`idle`, `awaiting-consent`, `verified`, `partial`, `declined`, `tampered`, `error`), with desktop horizontal (`1120×172`) and mobile vertical (`340×468`) variants.
- **Genuine Cross-Origin `nsdeploy-actions-v1` Bridges (`actionBridge.ts` & `public/bridge/`):** Executes real hidden peer `<iframe>` read actions (`Veritas` `check_clause_matrix`, `Kestrel` `verify_artifact_provenance`) over Cognizant's official `nsdeploy-actions-v1` `MessageChannel` (`ready -> connect -> catalog -> execute` with replay protection and JSON Schema validation), strictly pinning `event.origin` and `event.source`, plus a zero-exec (`verify-only`, never executing downloaded JS) headless artifact & static evaluator fallback.
- **Per-Hop Consent, Destination-Scoped `sly_data`, `PeerPinGuard` & `Prompt-Injection Shield`:**
  - **Veritas Compliance Peer** receives only `audit_scope, jurisdiction` (blocks `artifact_hash, sbom_format` and all caller secrets).
  - **Kestrel Provenance Peer** receives only `artifact_hash, sbom_format` (blocks `audit_scope, jurisdiction` and all caller secrets).
  - **Closed-Policy & MCP Consent Gates:** `agent-manifest.json` stays `peer_policy: closed` with zero runtime `?peer=` origin allowlist escalation (`403` security audit logged on unauthorized peer URLs), and non-same-origin MCP discovery/calls require explicit native `<dialog>` confirmation.
  - **`PeerPinGuard` (`pinGuard.ts`):** Pins peer manifest SHA-256 hashes across sessions (`meridian_mesh_peer_pins_v1`), auto-revokes cached session trust on `pin-drift`, and surfaces explicit pin-drift warnings inside `<dialog>` consent gates.
  - **`Prompt-Injection Shield` (`injectionGuard.ts`):** Scans `.network.json` (`metadata`, `commondefs`, `tools[].instructions`, `tools[].function`) and A2A `agent-card.json` files for override/exfiltration/script/Bidi attacks (`INJ-001..005`) fail-closed before execution.
- **Cryptographic Non-Exportable `ECDSA-P256-SHA256` Receipts & Trusted-Anchor Verification (`receipt.ts`):**
  - Generates `extractable: false` Web Crypto `ECDSA P-256` session keys, seals canonical RFC 8785 UTF-16 `SHA-256` digests paired with per-hop `parentReceiptHash` chains and mandatory `delegationSignature` tokens.
  - Requires explicit `TrustedSignersInput` anchors (`UNTRUSTED_SIGNER_KEY` fail-closed against self-signed embedded-JWK attacks) and catches 1-character mutations, stripped hop signatures, and forged-digest payloads (`Simulate Tamper` and `Load Forged-Hash Sample`).
  - Supports **Export JSON** (gated by an MVP 0.3 §3.1 irreversible-action `<dialog>` + non-retry guard) and **Export Audit (`.md`)**.
- **Built-In Protocol Drawer (`ProtocolDrawer.tsx`):**
  - **10-Check Live Spec Auditor:** Validates live Open Agentic Web origins over `credentials: omit` across 10 checks (including Prompt-Injection Hygiene and A2A `/.well-known/agent-card.json` discovery).
  - **Live Streamable HTTP `MCP 2025-06-18` Probe (`mcpClient.ts`):** JSON-RPC 2.0 + SSE client (`initialize`, `notifications/initialized`, `tools/list`, `tools/call`) with zero BYOK header forwarding and third-party consent gating.
  - **Offline Receipt Verifier:** Re-verifies pasted JSON receipts (`SHA-256` + `ECDSA-P256-SHA256`) completely offline in browser Web Crypto.
- **Pluggable Inference (`inference.ts` & `siteActions.ts`):** Runs zero-key with deterministic evidence-grounded compliance evaluation (`evaluateGroundedComplianceClauses()`) and supports multi-turn OpenAI function-calling (`website_*` tools) over **Mozilla Otari** US/EU or custom routers with cooperative `AbortController` timeouts.

## Public Protocol Artifacts (`dist/` & `public/`)

| File | Node | Role |
|---|---|---|
| `agent-manifest.json` | Meridian Research Hub | Caller manifest, `peer_policy`, `allowed_peers`, `llm_router`, `actions` |
| `meridian_research_hub.network.json` | Meridian Research Hub | 3-agent declarative Neuro SAN graph with 2 federated link slots + `by_destination` `sly_data` rules |
| `links.json` | Meridian Research Hub | Default symbolic peer binding map for Veritas & Kestrel |
| `runtime.js` | Meridian Research Hub | Standalone importable ES Module browser runtime |
| `.well-known/nsdeploy.json` & `.well-known/agent-card.json` | Meridian Research Hub | OAW discovery & A2A Agent Card metadata |
| `site-actions.js` & `bridge/action-bridge.html` | Meridian Research Hub | Schema-validated same-origin actions (`read`, `irreversible`) & action bridge |
| `peers/veritas/*` | Veritas Compliance Peer (Hop 1) | Manifest, network graph, A2A Agent Card, read-only action bridge |
| `peers/kestrel/*` | Kestrel Provenance Peer (Hop 2) | Manifest, network graph, A2A Agent Card, read-only action bridge |
| `_headers` | Static hosts (Pages / Netlify) | `Access-Control-Allow-Origin: *` and `Access-Control-Expose-Headers` on public artifacts |
| `Dockerfile`, `render.yaml`, `scripts/container-server.mjs` | Container / Render / Cloud | Multi-stage Alpine container serving `dist/`, `/healthz`, `POST /mcp`, and `GET /ws/telemetry` |

## Quickstart & Deployment

Requires Node.js 22+.

```bash
npm install
npm run typecheck
npm test
npm run build
```

### Option A: Serve All 3 Nodes Across 3 Distinct Local Origins (`npm run serve:mesh`)

```bash
npm run serve:mesh
```

Open:
- Hub with co-hosted peers: `http://127.0.0.1:4173/`
- Hub connected across 3 distinct CORS origins:  
  `http://127.0.0.1:4173/?peer=http%3A%2F%2Flocalhost%3A4174%2Fveritas_compliance_peer&kestrel=http%3A%2F%2F127.0.0.1%3A4175%2Fkestrel_provenance_peer`
- Veritas Compliance Peer: `http://localhost:4174/`
- Kestrel Provenance Peer: `http://127.0.0.1:4175/`

### Option B: Container Server with `/healthz`, `/mcp`, and `/ws/telemetry`

```bash
npm run build && npm run serve:container
# Or build & run with Docker (non-root user, port 8080):
docker build -t meridian-mesh . && docker run -p 8080:8080 meridian-mesh
```

### Verification & Media Commands

```bash
# TypeScript check + 64 Vitest (54) & Chromium Playwright (10) tests + static build
npm run typecheck && npm test && npm run build

# Official Open Agentic Web check_partner.mjs validation across all 3 origins (0 errors)
npm run check:interop

# Production dist/ 3-origin Playwright E2E verification
npm run test:e2e

# Record <2-min (89.2s) 1080p 30fps silent H.264 walkthrough MP4 from built dist/
npm run record:demo

# Mux your own human voice recording (required per Devpost rules; zero AI TTS)
node scripts/mux-human-narration.mjs --audio path/to/human-narration.wav
```

## License

MIT — see [LICENSE](LICENSE).
