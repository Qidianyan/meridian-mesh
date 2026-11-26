# Meridian Mesh

**Browser-native Open Agentic Web (MVP Profile 0.3) dual-node compliance and research mesh.**

Meridian Mesh publishes two interoperable, static, CORS-enabled agentic sites — **Meridian Research Hub** (caller node) and **Veritas Compliance Peer** (federated peer node) — paired with a self-contained browser ES Module runtime (`runtime.js`) that executes multi-agent graphs strictly inside the visitor's browser tab with zero backend required.

## Core Capabilities

- **Portable Declarative Networks (MVP Profile 0.3 Tenet 1):** Both nodes publish standard `agent-manifest.json`, Neuro SAN-compatible `.network.json` definitions (with `commondefs.replacement_strings`, `allow.to_downstream.sly_data` / `to_upstream`, and `max_steps`), `links.json`, `.well-known/nsdeploy.json`, `.well-known/agent-card.json`, and origin-checked action bridges (`bridge/action-bridge.html`).
- **Browser-Native Tab-Scoped Runtime (Tenet 2):** Parses and validates networks prior to any model call, runs internal agents (`meridian_orchestrator`, `evidence_synthesizer`, `policy_guard`), fetches peer networks over CORS (`credentials: omit`), instantiates peer agents (`veritas_auditor`, `clause_checker`) locally, and enforces step, depth, remote-call, and elapsed-time budgets.
- **Explicit Trust Boundary & `sly_data` Firewall:** Compiles a pre-validated orchestration proposal before touching any peer origin. A native HTML `<dialog>` discloses the destination origin, exact network name, bounded prompt (`<=140` chars), caller router lock, and allowlisted vs. blocked `sly_data` keys. Declining fails closed with zero peer network requests.
- **Pluggable Inference & Zero-Key Sandbox (Tenet 3):** Runs end-to-end immediately with zero API key via the Deterministic Protocol Sandbox (real HTTP manifest/network fetches, schema validation, clause evaluation, and Web Crypto SHA-256 receipts), and supports Bring-Your-Own-Key (BYOK) via **Mozilla Otari** (auto-detecting US `otk_` and EU `otk_v1_eu_` gateways with explicit `max_tokens`) or any OpenAI-compatible router. Peer manifests can never override the caller's router or see the visitor's key.
- **Cryptographic SHA-256 Execution Receipts:** Seals caller/peer artifact digests, consent decision, router isolation proof, redacted `sly_data` diff, and compliance findings into an auditable JSON receipt verifiable in-browser via Web Crypto (`crypto.subtle.digest`).

## Public Protocol Artifacts (`dist/` & `public/`)

| File | Node | Role |
|---|---|---|
| `agent-manifest.json` | Meridian Research Hub | Site manifest, `peer_policy`, `allowed_peers`, `llm_router`, `actions` |
| `meridian_research_hub.network.json` | Meridian Research Hub | 3-agent declarative Neuro SAN graph with `veritas_compliance_peer` link slot |
| `links.json` | Meridian Research Hub | Default symbolic peer binding map (version 1) |
| `runtime.js` | Meridian Research Hub | Standalone importable ES Module browser runtime |
| `.well-known/nsdeploy.json` & `agent-card.json` | Meridian Research Hub | Optional discovery & A2A Agent Card metadata |
| `site-actions.js` & `bridge/action-bridge.html` | Meridian Research Hub | Same-origin actions (`read`, `irreversible`) & read-only bridge |
| `peers/veritas/agent-manifest.json` | Veritas Compliance Peer | Independent callable peer manifest (with informational router to prove isolation) |
| `peers/veritas/veritas_compliance_peer.network.json` | Veritas Compliance Peer | 2-agent EU AI Act / NIST AI RMF / OAW MVP 0.3 clause auditor |
| `peers/veritas/bridge/action-bridge.html` | Veritas Compliance Peer | Cross-origin read-only compliance catalog action bridge |
| `_headers` | Static hosts (Pages / Netlify) | `Access-Control-Allow-Origin: *` headers on all public agent artifacts |

## Quickstart

Requires Node.js 22+.

```bash
npm install
npm run typecheck
npm test
npm run build
```

### Run Both Nodes Live Across Two Distinct Origins

Serve **Meridian Research Hub** on `http://127.0.0.1:4173` and **Veritas Compliance Peer** on `http://localhost:4174` with full CORS headers:

```bash
npm run serve:mesh
```

Then open:

- Hub connected to co-hosted peer: `http://127.0.0.1:4173/`
- Hub connected to distinct cross-origin peer: `http://127.0.0.1:4173/?peer=http%3A%2F%2Flocalhost%3A4174%2Fveritas_compliance_peer`
- Standalone Veritas Compliance Peer page: `http://localhost:4174/`

### Verification Commands

```bash
# TypeScript strict check + 23 Vitest & Playwright cross-origin browser tests + static build
npm run typecheck && npm test && npm run build

# Official Open Agentic Web check_partner.mjs validation on BOTH nodes over CORS
npm run check:interop

# Production dist/ Playwright cross-origin E2E run
npm run test:e2e
```

## License

MIT — see [LICENSE](LICENSE).
