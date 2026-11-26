# Meridian Mesh

**Browser-native Open Agentic Web (MVP Profile 0.3) 3-node multi-hop compliance & provenance mesh with live federated trust-boundary architecture, Live Spec Auditor, offline receipt verifier, and tamper-evident SHA-256 proofs.**

Meridian Mesh publishes **three** interoperable, static, CORS-enabled agentic sites — **Meridian Research Hub** (caller node), **Veritas Compliance Peer** (Hop 1 regulatory auditor), and **Kestrel Provenance Peer** (Hop 2 SLSA/SBOM attestor) — paired with a self-contained browser ES Module runtime (`runtime.js`) that orchestrates multi-hop agent graphs strictly inside the visitor's browser tab with zero backend required.

## Core Capabilities

- **Live Architectural 3-Node Federated Trust Boundary SVG (`FederatedTopologyDiagram.tsx`):** Custom zero-dependency Warm Bauhaus inline SVG diagram (`Meridian Hub [BYOK Locked] -> Gate 1 [audit_scope, jurisdiction] -> Veritas Peer -> Gate 2 [artifact_hash, sbom_format] -> Kestrel Peer -> Local SHA-256 Receipt`) reactive to live runtime states (`idle`, `awaiting-consent`, `verified`, `partial`, `declined`, `tampered`, `error`), with dedicated horizontal desktop and vertical mobile (`390px`) layouts.
- **3-Origin Federated Multi-Hop Mesh (MVP Profile 0.3 Tenet 1):** All three nodes publish standalone `agent-manifest.json`, Neuro SAN-compatible `.network.json` definitions (with `commondefs.replacement_strings`, `allow.to_downstream.by_destination`, `to_upstream`, and `max_steps`), `links.json`, `.well-known/nsdeploy.json`, and origin-checked read-only action bridges (`bridge/action-bridge.html`).
- **Per-Hop Trust Boundaries & Destination-Scoped `sly_data` Firewall (Tenet 2):** Compiles a pre-validated 3-node orchestration plan before touching any peer origin. Each remote hop (`Hop 1: Veritas`, `Hop 2: Kestrel`) opens an independent native HTML `<dialog>` disclosing destination origin, exact network name, bounded request preview (`<=140` chars), caller router lock, and destination-scoped private context allowlists:
  - **Veritas Compliance Peer** receives only `audit_scope, jurisdiction` (blocks `artifact_hash, sbom_format` and all caller secrets).
  - **Kestrel Provenance Peer** receives only `artifact_hash, sbom_format` (blocks `audit_scope, jurisdiction` and all caller secrets).
  - Declining Hop 1 sends 0 requests to either peer (`DECLINED_FAIL_CLOSED`); declining Hop 2 sends 0 requests to Kestrel and seals a `PARTIAL_FAIL_CLOSED` receipt.
- **Built-In Live Spec Auditor & Offline Receipt Verifier (`Protocol & Network` Drawer):**
  - **Spec Auditor:** Audits any live Open Agentic Web site URL directly from the browser (`credentials: omit`, with one-click buttons for all 3 nodes) across 8 real-time MVP Profile 0.3 checks with remediation hints.
  - **Verify Receipt:** Third-party auditors can paste any exported JSON receipt (or click `Load Current Receipt` / `Load Tampered Sample`) to independently recompute canonical Web Crypto `SHA-256` digests offline with zero server calls.
- **Cryptographic Tamper Check & One-Click Compliance Reports:** Seals caller + multi-hop peer digests, per-hop consent, ignored peer routers, destination-scoped `sly_data` keys, multi-hop budgets (`7/12 steps · 2/3 remote · depth 2`), and 7 grounded findings into a canonical Web Crypto `SHA-256` receipt. Supports **Verify SHA-256**, **Simulate Tamper / Restore Sealed** (live-updating both receipt and SVG topology), **Export JSON** (irreversible `<dialog>` gate), and **Export Audit (`.md`)** (human-readable compliance & provenance report).
- **Pluggable Inference & Zero-Key Sandbox (Tenet 3):** Runs end-to-end immediately with zero API key via the Deterministic Protocol Sandbox and supports Bring-Your-Own-Key (BYOK) via **Mozilla Otari** (auto-detecting US `otk_` and EU `otk_v1_eu_` gateways with explicit `max_tokens`) or any OpenAI-compatible router. Peer manifests can never override the caller's router or receive visitor keys.

## Public Protocol Artifacts (`dist/` & `public/`)

| File | Node | Role |
|---|---|---|
| `agent-manifest.json` | Meridian Research Hub | Caller manifest, `peer_policy`, `allowed_peers`, `llm_router`, `actions` |
| `meridian_research_hub.network.json` | Meridian Research Hub | 3-agent declarative Neuro SAN graph with 2 federated link slots + `by_destination` `sly_data` rules |
| `links.json` | Meridian Research Hub | Default symbolic peer binding map (version 1) for Veritas & Kestrel |
| `runtime.js` | Meridian Research Hub | Standalone importable ES Module browser runtime |
| `.well-known/nsdeploy.json` & `agent-card.json` | Meridian Research Hub | Discovery & A2A Agent Card metadata |
| `site-actions.js` & `bridge/action-bridge.html` | Meridian Research Hub | Same-origin actions (`read`, `irreversible`) & read-only bridge |
| `peers/veritas/agent-manifest.json` & `veritas_compliance_peer.network.json` | Veritas Compliance Peer (Hop 1) | Independent callable compliance peer (`veritas_auditor` + `clause_checker`) + read-only bridge |
| `peers/kestrel/agent-manifest.json` & `kestrel_provenance_peer.network.json` | Kestrel Provenance Peer (Hop 2) | Independent callable SLSA/SBOM provenance peer (`kestrel_attestor` + `sbom_verifier`) + read-only bridge |
| `_headers` | Static hosts (Pages / Netlify) | `Access-Control-Allow-Origin: *` and `Access-Control-Expose-Headers` on all public agent artifacts |

## Quickstart

Requires Node.js 22+.

```bash
npm install
npm run typecheck
npm test
npm run build
```

### Run All 3 Nodes Live Across Three Distinct Origins

Serve **Meridian Research Hub** (`http://127.0.0.1:4173`), **Veritas Compliance Peer** (`http://localhost:4174`), and **Kestrel Provenance Peer** (`http://127.0.0.1:4175`) with full CORS headers:

```bash
npm run serve:mesh
```

Then open:

- Hub with co-hosted peers: `http://127.0.0.1:4173/`
- Hub connected to 3 distinct CORS origins:  
  `http://127.0.0.1:4173/?peer=http%3A%2F%2Flocalhost%3A4174%2Fveritas_compliance_peer&kestrel=http%3A%2F%2F127.0.0.1%3A4175%2Fkestrel_provenance_peer`
- Standalone Veritas Compliance Peer page: `http://localhost:4174/`
- Standalone Kestrel Provenance Peer page: `http://127.0.0.1:4175/`

### Verification Commands

```bash
# TypeScript strict check + 45 Vitest & Playwright 3-origin cross-origin browser tests + static build
npm run typecheck && npm test && npm run build

# Official Open Agentic Web check_partner.mjs validation across ALL 3 nodes over CORS (0 errors)
npm run check:interop

# Production dist/ 3-origin Playwright E2E verification
npm run test:e2e

# Record 1080p 30fps silent H.264 walkthrough MP4 from built dist/
npm run record:demo
```

## License

MIT — see [LICENSE](LICENSE).
