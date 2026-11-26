# Benchmark: Meridian Mesh (2026-11-26, Open Agentic Web & Developer Workbenches)

| Product | Role | Surface | Why it is here |
|---|---|---|---|
| **Agent Atlas** (`agent-atlas-phi.vercel.app`) | Category leader (OAW) | Web workbench | Leading Open Agentic Web directory & spec conformance checker; sets baseline expectations for manifest inspection and origin disclosure. |
| **Brief Desk** (`agenticsystemcore.com/desk`) | Category peer (OAW) | Static web app | Zero-key first run with SHA-256 citation digests and dual-peer consent flow; strong proof of browser-only execution. |
| **Linear** (`linear.app`) | Craft leader (Workspace) | Desktop / Web app | Architectural precision, single-line chrome, crisp 1px hairlines, keyboard-first command entry, zero decorative clutter. |
| **Perplexity / Cursor** | Craft leader (AI-native loop) | Web / Desktop | Single intent entry -> structured proposal/plan card -> one-click approve -> raw telemetry/sources tucked into on-demand drawers. |
| **Raycast** (`raycast.com`) | Same structure, other topic | Command palette | Instant zero-friction command execution with explicit confirmation dialogs for consequential external actions. |

## Page inventory

| Job or screen | Agent Atlas | Brief Desk | Linear | Meridian Mesh (planned) |
|---|---|---|---|---|
| Express protocol task & run mesh | Search bar + inspector | Form + prompt | Command bar | **Primary Workbench** (single-line intent -> proposal card) |
| Inspect peer permissions & consent | Inline card | Consent prompt | Action dialog | **Native `<dialog>` Trust Boundary Modal** (state, not page) |
| View live trace & SHA-256 receipt | Tabbed table | Inline log | Activity feed | **Execution Stage** integrated directly below proposal |
| Inspect raw JSON / topology / CORS | Separate route | Inline dump | Side inspector | **Protocol & Network Drawer** (on-demand slide-over) |
| Configure LLM router & BYOK key | Settings modal | Top form | Settings page | **Inference & BYOK Drawer** (on-demand slide-over) |
| Test fail-closed protocol guards | Separate check tab | None | N/A | **Conformance Probe Controls** inside Execution/Drawer |

## Borrow (6 concrete decisions)

1. **Zero-key instant verification on arrival** (Brief Desk): Visitors and judges can run the full real cross-site discovery, schema validation, trust consent, and SHA-256 receipt flow immediately without pasting an API key, while optionally plugging in Otari / OpenAI-compatible BYOK.
2. **Intent-first single-entry workspace** (Cursor / Perplexity): Replace multi-tab admin dashboards with one authoritative intent composer that compiles a pre-validated orchestration proposal card before touching any remote origin.
3. **Architectural 1px grid discipline** (Linear): Separate sections using hairline rules (`#DCD6CB`) and subtle tonal shifts (`#FAF8F4` vs `#F1EDE4`) instead of nested rounded cards and uniform drop shadows.
4. **Native modal interruption strictly for trust boundaries** (Raycast / Web Platform `<dialog>`): Reserve blocking modals exclusively for third-party origin consent and irreversible site actions; keep JSON/topology inspection in non-blocking slide-over drawers.
5. **Cryptographic receipt as a first-class artifact** (Brief Desk): Present the SHA-256 execution digest, isolated key proof, and redacted `sly_data` diff right beside the verdict so reviewers can audit trust properties in 3 seconds.
6. **Compact single-row utility header** (Linear): Keep top chrome under 64px with only brand mark, node status indicator, and two drawer triggers (`Inference & BYOK`, `Protocol & Network`).

## Avoid (Recurring friction -> Design decisions)

| Friction in existing agentic sites | Design decision | Surface |
|---|---|---|
| "API key wall before seeing anything work" | Default to real Deterministic Protocol Sandbox executing actual HTTP manifest/network fetches and Web Crypto hashing; BYOK enhances inference live. | Primary Workbench + Inference Drawer |
| "Raw JSON walls cluttering the first screen" | Tuck `agent-manifest.json`, `.network.json`, `links.json`, SVG topology, and HTTP headers into a collapsible slide-over drawer. | Protocol & Network Drawer |
| "Opaque partner calls hiding what data left the browser" | Consent dialog explicitly displays destination origin, request preview (<=140 chars), allowed vs blocked `sly_data` keys, and caller-router lock before any fetch fires. | Trust Boundary `<dialog>` |
| "Generic dark-mode purple/blue AI chatbot aesthetic" | Lock Warm Bauhaus Architectural Grid (`#FAF8F4` limestone, `#C94A29` terracotta, `#D99B26` ochre, `#3D6B52` sage, 1px grid hairlines, Space Grotesk). | Global Design System |
| "Silent failure or fake success on invalid/denied peers" | Fail closed visibly with structured error cards and dedicated 1-click conformance probes (denied origin, malformed graph, cycle guard, budget cap). | Execution Stage + Conformance Probes |

## The bar

What separates a museum-grade engineering tool from a hackathon demo is visual restraint paired with unmistakable real mechanics. Meridian Mesh opens directly into a warm architectural limestone drafting table bounded by crisp 1px grid lines, with Space Grotesk set in tight geometric hierarchy, tabular numerals on every latency/step/hash metric, and one unmistakable terracotta action path. Every element earns its pixel: zero hero fluff, zero pill soup, zero decorative icons.
