# Meridian Mesh — Design System Specification (`DESIGN.md`)

## 1. Product Brief & Surface

- **Audience & Market**: Open Agentic Web judges, protocol engineers, compliance architects, and developers evaluating interoperable browser-native multi-agent sites (English, LTR).
- **Primary Surface**: Responsive static Web Application (`320px` to `1920px+`), directly hostable on GitHub Pages / Cloudflare Pages / any CORS-enabled HTTPS origin.
- **P0 User Jobs**:
  1. Enter a natural-language compliance/research intent and inspect a pre-validated cross-site orchestration proposal before contacting any external origin.
  2. Review and explicitly approve or decline a cross-origin peer agent invocation at a clear Trust Boundary (origin, request text, router isolation, `sly_data` allow/deny).
  3. Execute both local (`Meridian Research Hub`) and peer (`Veritas Compliance Peer`) agent networks natively inside the browser and inspect a cryptographically verifiable SHA-256 execution receipt.
  4. Configure pluggable inference (Zero-Key Deterministic Protocol Sandbox, Mozilla Otari US/EU, or OpenAI-compatible BYOK) without ever leaking keys to peer sites.
  5. Inspect live topology, raw MVP Profile 0.3 artifacts (`agent-manifest.json`, `.network.json`, `links.json`, CORS headers), and trigger fail-closed protocol stress probes.

## 2. Aesthetic Direction — Warm Bauhaus Architectural Grid

Cleared via `variety-log.mjs` (`paper=warm-paper`, `accent=terracotta-red`, `face=geometric-sans`, `hero=1-live-artifact`, `shape=workbench`). Zero blue, deep teal, cyan, or purple anywhere in the token set.

| Role | Token | Hex | OKLCH Hue / Chroma | Contrast / Usage |
|---|---|---|---|---|
| Canvas background | `--bg-canvas` | `#FAF8F4` | H 84.6° / C 0.006 | Warm limestone primary surface |
| Recessed surface | `--bg-surface` | `#F1EDE4` | H 86.8° / C 0.013 | Light sandstone structural modules |
| Elevated sheet | `--bg-sheet` | `#FFFFFF` | Neutral | Active proposal sheet & modal surface |
| Primary ink | `--ink-primary` | `#1E1B18` | H 67.4° / C 0.007 | 16.16:1 on canvas; headings & body |
| Secondary ink | `--ink-muted` | `#5E564D` | H 70.6° / C 0.018 | 6.79:1 on canvas; metadata & labels |
| Primary accent (structural) | `--accent-terracotta` | `#C94A29` | H 35.4° / C 0.168 | Bauhaus terracotta markers & focus bars |
| Primary CTA fill | `--accent-terracotta-fill` | `#B03A1C` | H 35.0° / C 0.159 | 6.06:1 white text on fill; single dominant CTA |
| Secondary accent (peer marker) | `--accent-ochre` | `#D99B26` | H 77.6° / C 0.142 | Geometric peer node markers & rules |
| Secondary accent ink | `--accent-ochre-ink` | `#7A5208` | H 75.2° / C 0.096 | 6.52:1 on canvas; peer status text |
| Trust verified accent | `--accent-sage` | `#3D6B52` | H 158.9° / C 0.065 | 5.78:1 on canvas; 6.13:1 white on fill |
| Architectural grid rule | `--border-grid` | `#DCD6CB` | H 82.8° / C 0.016 | Crisp `1px solid` grid divisions |
| Strong structural rule | `--border-strong` | `#1E1B18` | H 67.4° / C 0.007 | High-contrast top/focus structural bar |

## 3. Typography & Strict 3-Size Body Discipline

- **Families (Max 2)**:
  - UI & Display: `'Space Grotesk', system-ui, -apple-system, sans-serif` (bundled locally in `public/fonts/`).
  - Code & Protocol JSON (Drawer / Hashes only): `'IBM Plex Mono', ui-monospace, monospace` (bundled locally in `public/fonts/`).
- **Scale** (Hero `<h1>` and navbar brand wordmark exempt):
  - Display `<h1>`: `clamp(2rem, 3.6vw, 3rem)`, weight `700`, line-height `1.06`, letter-spacing `-0.03em`.
  - `--text-heading`: `1.25rem` (`20px`), weight `600`, line-height `1.3`.
  - `--text-body`: `1rem` (`16px`), weight `400`, line-height `1.55`.
  - `--text-sm`: `0.875rem` (`14px`), weight `500`, line-height `1.45` (never `< 13px` above the fold).
- **Rules**: Sentence case throughout (no tracked-out `ALL CAPS` micro-eyebrows); `font-variant-numeric: tabular-nums` on every latency, step counter, token estimate, and hash metric; prose constrained to `<= 65ch`.

## 4. Page Budget & States

This is a focused single-workspace protocol workbench. Complex tools live in on-demand drawers and modals instead of extra routes.

| # | Surface | Jobs served | Interactions from load | States |
|---|---|---|---|---|
| 1 | **Primary Mesh Workbench** | Enter intent, inspect pre-validated orchestration proposal, run mesh, inspect live trace & SHA-256 receipt | 0 clicks (immediately interactive) | Default pre-populated proposal, Running, Verified Receipt, Declined (Fail Closed), Error / Conformance Failure |
| 2 | **Trust Boundary Modal (`<dialog>`)** | Explicit visitor approval before any cross-origin peer fetch or irreversible local write | 1 click (`Review Boundary & Run Mesh`) | Pending peer consent, Session trusted, Irreversible write confirmation |
| 3 | **Protocol & Network Drawer** | Inspect live SVG mesh topology, raw JSON artifacts, CORS headers, and probe external peer URLs | 1 click (`Protocol & Network`) | Topology view, Raw JSON viewer, Live Network/CORS log, Custom Peer Validator |
| 4 | **Inference & BYOK Drawer** | Switch Deterministic Sandbox vs Mozilla Otari vs OpenAI-compatible BYOK; save/delete key locally | 1 click (`Inference & BYOK`) | Sandbox active, Otari US/EU detected, Custom BYOK active, Key cleared |

**Cut list**: No marketing landing splash page (immediacy wins for a developer protocol tool), no multi-page settings tree, no fake user account/login screen, no synthetic analytics KPI wall.

## 5. Layout, Controls & Motion Hygiene

- **Grid**: Full-bleed architectural `1px solid #DCD6CB` grid on `#FAF8F4`. Single-row compact top bar (`height: 60px`, sticky, `<= 10%` viewport height).
- **AI-Native Flow**:
  1. Single-line protocol intent composer with 3 architectural preset rows underneath.
  2. Immediate **Orchestration Proposal Sheet** (`#FFFFFF` bounded by `1px solid #DCD6CB` + `3px solid #1E1B18` top accent rule) displaying local agents, target peer origin, `sly_data` egress filter summary, step/remote budget, and **one dominant primary CTA** (`Review Boundary & Run Mesh`).
  3. Below the proposal sheet: **Live Execution Trace & Verifiable Receipt** canvas plus 1-click **Fail-Closed Conformance Probes** bar.
- **Native Web Primitives (`modern-web-guidance`)**:
  - Native `<dialog>` opened with `showModal()` for Trust Boundary Consent and Irreversible Action Confirmation, with `overscroll-behavior: contain` on `dialog:modal` and `dialog::backdrop`, `aria-labelledby`, and `autofocus` on the safe `Decline` button.
  - Native `<details>` for collapsible per-step payloads and protocol spec checklists.
  - Explicit transitions (`transform`, `opacity`, `border-color`, `background-color`) at `180ms cubic-bezier(0.22, 1, 0.36, 1)` — **never** `transition: all`; full `@media (prefers-reduced-motion: reduce)` support.
- **Signature Element**: The **Trust Boundary Split-Rule & Cryptographic Receipt Stamp** — a Bauhaus two-column architectural divider physically separating `Caller Browser Origin` (Charcoal + Terracotta) from `Federated Peer Origin` (Ochre + Sage Verified), paired with live SHA-256 verification.
