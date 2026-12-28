# Application Page-Load Performance Architecture Standard

- Version: 1.0
- Scope: page-level loading speed, first-paint and interaction performance, route code splitting, entry graph budgets, bundle budgets, static asset delivery, caching, compression, SSR/hydration, high-concurrency web delivery, and performance-security delivery rules for every SDKWork client application root: PC, H5/Capacitor, pad/tablet, static web, Flutter (mobile and web), mini program, uni-app, uni-app x, HarmonyOS, Android, iOS, desktop Tauri/Electron, and Unity
- Related: `PERFORMANCE_SPEC.md`, `LIST_QUERY_SPEC.md`, `PAGINATION_SPEC.md`, `APP_CLIENT_ARCHITECTURE_ALIGNMENT_SPEC.md`, `APP_PC_ARCHITECTURE_SPEC.md`, `APP_PAD_ARCHITECTURE_SPEC.md`, `APP_H5_ARCHITECTURE_SPEC.md`, `APP_STATIC_WEB_ARCHITECTURE_SPEC.md`, `FLUTTER_APP_MOBILE_ARCHITECTURE_SPEC.md`, `MINI_PROGRAM_APP_ARCHITECTURE_SPEC.md`, `UNIAPP_APP_ARCHITECTURE_SPEC.md`, `UNIAPP_X_APP_ARCHITECTURE_SPEC.md`, `ANDROID_APP_MOBILE_ARCHITECTURE_SPEC.md`, `IOS_APP_MOBILE_ARCHITECTURE_SPEC.md`, `HARMONY_APP_MOBILE_ARCHITECTURE_SPEC.md`, `DESKTOP_APP_ARCHITECTURE_SPEC.md`, `UNITY_APP_ARCHITECTURE_SPEC.md`, `FRONTEND_SPEC.md`, `FRONTEND_CODE_SPEC.md`, `UI_ARCHITECTURE_SPEC.md`, `SECURITY_SPEC.md`, `CACHE_SPEC.md`, `SDKWORK_WEBSERVER_SPEC.md`, `NGINX_SPEC.md`, `SDKWORK_DEPLOY_SPEC.md`, `TEST_SPEC.md`, `GOVERNANCE_SPEC.md`
- Reference implementations: `apps/sdkwork-cloudrouter-pc` and `apps/sdkwork-cloudrouter-h5` (route-level lazy loading, vendor chunking, entry-graph bundle budget gates, HTML boot shaping, precompressed assets, dedicated transaction entry, edge performance baseline)

This standard is the architecture authority for **how a client application page loads**. It turns the high-level budgets in `PERFORMANCE_SPEC.md` section 4 into mandatory architecture constraints for every client root. Technology-specific standards own their framework details; where those are silent, this standard applies.

## 1. Non-Negotiable Rules

1. **The first screen must not download the application.** A home, landing, sign-in, payment, or first-route request `MUST NOT` fetch the business feature bundles, admin surfaces, editors, charts, PDF engines, 3D engines, maps, media players, or generated SDKs of unrelated routes. The initial static graph is measured from the built HTML entry (entry script + `modulepreload` + CSS + their static import closure), not from the whole `dist/` directory.
2. **Every route is a split boundary.** PC, pad, H5, and framework-based web routes `MUST` load route components through dynamic `import()` / lazy route registration. A route-table module `MUST NOT` statically import route implementations.
3. **Heavy capabilities are on-demand.** Rich text editors, Markdown/syntax highlighters, charts, PDF generation/viewing, QR/barcode generation, 3D/WebGL, maps, video/audio players, spreadsheets, WASM runtimes, and admin/console bundles `MUST` be reachable only through dynamic import or a dedicated evidence-backed lazy boundary.
4. **Budgets are gates, not advice.** Every web-producing client root `MUST` ship a bundle-budget check wired to its build verification. A build that exceeds the entry budget or lacks the required lazy boundaries `MUST` fail the gate before release.
5. **Performance does not weaken security.** Compression, caching, CDN/edge delivery, and script loading `MUST` preserve the CSP, SRI/third-party, secret-hygiene, and transport-security rules in section 10 and `SECURITY_SPEC.md`.
6. **Scale is static-first.** Public pages, shell assets, and immutable chunks are served from prebuilt static output through caches/edge with content hashes; authenticated APIs keep the budgets in `PERFORMANCE_SPEC.md` sections 2, 3, and 6.1.

## 2. Page Classes And Load Budgets

Every application route `MUST` be classified as one of the following page classes in the application performance contract (`specs/performance.spec.json` or the app's documented equivalent). A route that cannot identify its class inherits the strictest class of its product surface.

| Class | Typical routes | Initial JS (gzip) | Initial CSS (gzip) | Initial total (gzip) | Largest initial chunk | Initial asset count |
| --- | --- | --- | --- | --- | --- | --- |
| `web-desktop` (PC browser, desktop shell renderer, pad) | authenticated home, workspace, console landing, admin landing | <= 400 KiB | <= 48 KiB | <= 448 KiB | <= 160 KiB | <= 96 |
| `web-mobile` (H5 shell, mobile web route) | phone home, console shell, feed list | <= 260 KiB | <= 40 KiB | <= 300 KiB | <= 150 KiB | <= 64 |
| `transactional` (dedicated checkout/payment/auth/reset/callback entry) | cashier, anonymous payment, device authorisation, password reset | <= 120 KiB | <= 10 KiB | <= 130 KiB | <= 32 KiB | <= 32 |
| `static-web` (content/landing/help page) | marketing, docs, help, status | <= 50 KiB JS when JS is used; primary content readable without JS | <= 60 KiB | <= 110 KiB | <= 50 KiB | <= 24 |
| `admin-dense` (internal operator tables/forms) | backend-admin, console admin module | inherits `web-desktop` entry, with all admin routes lazy | inherits `web-desktop` | inherits `web-desktop` | inherits `web-desktop` | inherits `web-desktop` |

Rules:

- **Measurement definition**: initial JS/CSS totals are the sum of the gzip sizes of assets reachable from the built HTML entry through HTML references, module preloads, and static `import`/`export from` statements in emitted JS. Lazy chunks, lazy CSS, and assets referenced only by dynamic import `MUST NOT` be counted as initial; they remain subject to lazy chunk budgets.
- **Gzip size**: computed at level 9 (or the build's deterministic gzip sidecar) over the emitted bytes. Brotli is the preferred transfer encoding when the edge supports it; the gate uses gzip as the common upper bound.
- **Largest initial chunk**: no single initial JS chunk `MUST` exceed the class budget. Splitting a heavy library into the initial chunk graph does not satisfy the budget.
- **Lazy chunks**: a normal lazy route chunk `SHOULD` be <= 300 KiB gzip; any single lazy chunk > 500 KiB gzip `MUST` be split by feature or document a dated exception with split plan. An on-demand chunk for a heavy capability (editor, chart, PDF, 3D, map, media) `MUST` never enter the initial graph regardless of size.
- **Entry count**: a `transactional` or dedicated landing page `MUST` use its own HTML entry and own stylesheet scanning; it `MUST NOT` preload framework/console chunks (e.g. React, router, i18n, console UI). A framework-free entry is preferred when the page does not need the SPA shell.
- **Core Web Vitals** (field p75, or lab equivalent on the declared device baseline): LCP <= 2.5 s, INP <= 200 ms, CLS <= 0.1, TTFB <= 0.8 s, FCP <= 1.8 s. Long tasks on the main thread `SHOULD` stay <= 50 ms; TBT in lab `SHOULD` be <= 200 ms for `web-mobile` and <= 300 ms for `web-desktop`.
- **Native/desktop/mini-program** (non-browser roots): first interactive content p75 <= 2.0 s on the declared mid-tier device baseline; route/page transition <= 300 ms; frame work `MUST` respect the 16.7 ms (60 fps) budget, with jank frames < 5% of rendered frames; first load `MUST NOT` decode or bundle assets for features the user has not opened.

## 3. Entry Graph And Code-Splitting Architecture

Rules:

- **Route-level dynamic import is mandatory** for PC, pad, and H5 React roots and for any web framework that supports route-level code splitting. A router file `MUST` reference route implementations through dynamic import (for example `lazy(() => import(...))` or an equivalent named-export lazy helper). Synchronous static imports of page packages are a violation.
- **Entry imports limited to bootstrap**: root `src/main.*`, `src/index.*`, `src/App.*`, and shell route registries `MUST` only import the bootstrap, providers, shell layout, router, session/auth gate, i18n runtime, theme, and route metadata. Feature packages, page components, feature services, generated admin SDKs, and feature i18n bundles `MUST` stay outside the static entry graph.
- **Forbidden eager imports** in entry files and always-mounted shell modules:
  - charting: `echarts`, `recharts`, `chart.js`, `d3`, `highcharts`, `lightweight-charts`
  - editors/rich text: `@tiptap/*`, `prosemirror-*`, `slate`, `quill`, `monaco-editor`, `@codemirror/*`, `@uiw/react-codemirror`
  - documents: `jspdf`, `pdfjs-dist`, `pdf-lib`, `docx`, `xlsx`, `exceljs`, `mammoth`
  - markdown/syntax: `react-syntax-highlighter`, `prismjs`, `highlight.js`, `shiki`, `react-markdown` in the shell
  - 3D/WASM/ML: `three`, `@react-three/*`, `babylonjs`, `@tensorflow/*`, `onnxruntime-web`, `@mediapipe/*`, `sql.js`
  - media/maps: `video.js`, `hls.js`, `flv.js`, `@ffmpeg/*`, `leaflet`, `mapbox-gl`, `maplibre-gl`
  - heavy utilities that should load at point of use: `qrcode`, `react-qr-code`, `jszip`, `crypto-js` (prefer Web Crypto)
- **Subpath and named imports**: heavy libraries and packages with multi-entry barrels `MUST` be imported through their narrow entrypoint or named export so tree-shaking removes unused code. `import * as` over a large UI/icon/library package is forbidden in entry and shell modules. Icon libraries `MUST` use per-icon or tree-shakeable named imports; a full icon-pack barrel is forbidden.
- **Barrel discipline**: shell and entry modules `MUST NOT` import a package root barrel that re-exports editors, admin pages, or feature screens. When a root barrel would pull route-sized UI into the entry, resolve the narrow subpath or dedicated entry module. Side-effect-free packages should declare `sideEffects: false` (or the bundler config must mark package source modules side-effect-free where verified) so unused exports are removed.
- **Explicit vendor chunk strategy** (Vite/Rollup/Rspack): shared, always-needed runtime libraries `MUST` be grouped into named vendor chunks (for example `vendor-react`, `vendor-router`, `vendor-i18n`); route packages `MUST NOT` be swept into a single vendor catch-all chunk, and route chunks `MUST` keep their lazy assignment so the entry never gains a static dependency on a lazy route. A preload helper `MUST` not be folded into a lazily loaded heavy chunk.
- **Static chunk cycle guard**: the production build `MUST` fail if the emitted static import graph contains a cycle among chunks. Cycles force eager loading of chunks intended to be lazy and defeat the entry budget.
- **Runtime lazy runtimes**: SDK runtimes, auth runtimes, order/membership/messages/community/playground runtimes in H5 shells `MUST` be loaded through `ensure*Runtime()` style dynamic loaders before the route that needs them; an entry provider `MUST NOT` eagerly initialise every feature runtime.
- **No eager generated SDK bundles**: admin/console generated SDK clients (`backend` SDKs) `MUST` stay with their lazy admin routes. An app shell `MUST NOT` eagerly import a generated SDK solely for one route.
- **Reference evidence**: CloudRouter PC resolves route packages lazily, pins `vendor-react`/`vendor-router`/`vendor-i18n`, keeps admin/rich modules and jsPDF out of the home entry, guards static chunk cycles, and enforces the entry graph via `apps/sdkwork-cloudrouter-pc/scripts/audit-bundle-budget.mjs`. CloudRouter H5 makes every top-level route a dynamic import, dynamically loads feature runtimes, isolates the anonymous cashier into its own framework-free HTML entry, and enforces budgets via `apps/sdkwork-cloudrouter-h5/scripts/audit-bundle-budget.mjs`.

## 4. HTML Boot, Rendering, And Hydration

Rules:

- **Module entry**: browser entries `MUST` use `<script type="module" ...>` for the primary bundle. The built HTML `MUST` expose exactly one primary module entry per document unless multiple documents/entries are intentionally delivered.
- **Entry priority and script scheduling**: the primary module script `SHOULD` carry `crossorigin` and `fetchpriority="high"`. Non-critical bootstrap/credential scripts `MUST` be external same-origin scripts loaded with `defer` (or `async` only for genuinely independent telemetry), never render-blocking inline script. Inline scripts are allowed only when the production CSP explicitly authorises them by hash/nonce and `IAM_CREDENTIAL_ENTRY_SPEC.md` allows the carrier.
- **Runtime document**: `/runtime-env.json` (or the profile's runtime env carrier) `MUST` be preloaded in parallel with the entry script using the canonical `rel="preload" as="fetch"` with credentials/crossorigin semantics, so bootstrap does not wait for a serialized round trip. It `MUST` remain non-secret (`BROWSER_RUNTIME_ENV_SPEC.md`, `ENVIRONMENT_SPEC.md`).
- **Critical shell and no-JS fallback**: `index.html` and dedicated transactional entries `MUST` contain the `#root` mount, a minimal inline-size-free loading shell/fallback (text/CSS only, not a heavy image or library), and the viewport/theme metadata needed before JS executes. Static web pages `MUST` render primary content without JavaScript.
- **CSS**: critical first-screen CSS must be small and available from the document; route CSS `MUST` load with its lazy route, not all routes at once. Tailwind scoping follows `TAILWIND_CSS_INTEGRATION_SPEC.md`: a dedicated entry (for example cashier) `MUST` scan only its own sources (`@import "tailwindcss" source(<scoped>)`) so unrelated feature classes never inflate its CSS.
- **SSR/SSG when used**:
  - HTML is produced by the build (SSG) whenever content does not depend on the request; request-time SSR is reserved for personalised first-screen data or SEO-critical dynamic pages.
  - SSR render work `MUST` be bounded by a timeout and concurrency limit, `MUST NOT` run unbounded per-request fan-out to upstream APIs, and `MUST` have a cached/static fallback or CSR shell when the upstream fails or the timeout expires.
  - SSR output `MUST` preserve the CSP and `no-store`/cache policy of the route; personalised SSR responses `MUST NOT` be cached across users.
  - Hydration `MUST` be route/island-bounded where supported; the whole application tree `MUST NOT` hydrate as one unit when a lighter island boundary is available. Auth-dependent data may hydrate after the shell with explicit loading states.
- **Failure experience**: if the runtime env fetch or an eager bootstrap dependency fails, the page `MUST` render a retryable, accessible error/fallback state rather than a blank screen; error boundaries `MUST` cover route subtrees.

## 5. Static Asset Delivery, Compression, And Caching

Rules:

- **Content-hashed filenames**: production JS, CSS, fonts, and media emitted by the build `MUST` carry content hashes. HTML entry files and runtime config `MUST` not be long-term immutable cached.
- **Precompression**: production static builds serving JS/CSS/HTML/JSON/SVG/WASM payloads >= 1 KiB `MUST` emit `.gz` and `.br` sidecars next to the asset, or the edge `MUST` compress dynamically with equivalent settings. A build that emits sidecars `MUST` verify they decompress to the exact source asset; the budget gate fails on missing or mismatched sidecars. The edge enables static gzip (`gzip_static on`) and Brotli static serving when the webserver supports it.
- **Cache policy matrix** (webserver/edge is the authority; app builds emit the hashes and filenames):

| Resource | Cache-Control | Notes |
| --- | --- | --- |
| content-hashed `/assets/*.js`, `*.css`, fonts, images | `public, max-age=31536000, immutable` | Safe because the filename changes with content. |
| `index.html` and other HTML entry documents | `no-cache` (revalidate) or a very short TTL with revalidation | Must pick up a new deployment immediately; no `immutable`. |
| `/runtime-env.json` and runtime env scripts | `no-store` or `no-cache` | Environment/origin selection must never be served stale across deployments. |
| API responses | per `API_SPEC.md` / `CACHE_SPEC.md` | No client static-cache rule overrides API cache semantics. |
| user-uploaded media | content-addressed/immutable where Drive provides stable versioned URLs | `DRIVE_SPEC.md`/`MEDIA_RESOURCE_SPEC.md` authority. |

- **Transport**: public origins `MUST` serve HTTP/2 or HTTP/3 with TLS, keep-alive, and TLS session reuse. `Link: rel=preconnect` or an equivalent preconnect `SHOULD` be emitted by the edge only for the single required API origin (or declared multi-origin set), never for wildcard/unused hosts. `Referrer-Policy`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, and the CSP baseline in section 10 `MUST` be emitted by the webserver edge.
- **Edge/CDN static-first**: immutable static artifacts, HTML, compressed sidecars, and runtime env files are served by the webserver edge or CDN cache from prebuilt output. The origin application server `MUST NOT` stream large static files itself or generate compression on every request. Deployment layout follows `SDKWORK_DEPLOY_SPEC.md`/`SDKWORK_WEBSERVER_SPEC.md`.
- **No oversized inline payloads**: large base64 images/fonts/scripts `MUST NOT` be inlined into HTML or entry JS/CSS. Use external hashed assets; inline only tiny critical placeholders/icons where budgets allow.
- **Source maps**: production public static output `MUST NOT` publish full source maps. If error symbolication needs maps, upload them privately to the error/observability backend and omit public `sourceMappingURL` references (`SUPPLY_CHAIN_SECURITY_SPEC.md`).

## 6. Images, Media, Fonts, And Icons

Rules:

- **Images**: informative images `MUST` declare intrinsic `width`/`height` or a CSS `aspect-ratio` to prevent CLS. Below-the-fold images `MUST` use `loading="lazy"` and `decoding="async"`. Only the LCP image `MAY` use `fetchpriority="high"` (at most one per screen); do not lazy-load the LCP image. Responsive delivery `SHOULD` use `srcset`/`sizes` and modern formats (AVIF/WebP with fallback). List/grid thumbnails `MUST` be requested at rendered size, not original-resolution uploads.
- **Icons**: icon libraries `MUST` be tree-shakeable/per-icon imported. Whole icon-font or full-icon-set JS bundles `MUST NOT` enter the entry graph.
- **Media**: above-the-fold video `MUST NOT` autoplay large files without user intent; use poster images and `preload="metadata"`/`none`; lazy-load players and streaming libraries only when the media surface opens.
- **Fonts**: prefer system font stacks or self-hosted WOFF2 subsets. If custom fonts are required: `font-display: swap` (or `optional`), limited weights/subsets, preload at most the one or two critical fonts, and never block first paint waiting on a remote font origin. Local font files `MUST` be content-hashed and long-term cached.
- **Static web roots**: media `MUST` be optimized at source (dimensions, format, compressed size); `APP_STATIC_WEB_ARCHITECTURE_SPEC.md` owns content-only boundaries and progressive enhancement.
- **Deferred media/worker work**: image decoding, waveform/thumbnail generation, and heavy parsing `SHOULD` move to idle time or a Worker so the first interaction stays within the INP budget.

## 7. Data Fetching, State, And Rendering Runtime

Rules:

- **First-screen network budget**: the home/first route `MUST` request only the data needed to paint it: session/current-user, runtime config, branding, and the visible bounded page. It `MUST NOT` prefetch full catalogs, all menu/sidebar module data, every lazy route's SDK metadata, or unbounded lists. Non-critical data loads after first paint or when its interaction opens.
- **P0 caching**: session/current-user/runtime/branding calls `SHOULD` be cached with explicit invalidation on logout, token refresh failure, tenant/organisation switch, and permission change (`FRONTEND_SPEC.md` §4, `IAM_LOGIN_INTEGRATION_SPEC.md`). Cache keys include scope where required; sensitive state clears on logout.
- **Request hygiene**: network calls `MUST` have timeouts and cancellation (`AbortController`/equivalent); in-flight duplicate requests `SHOULD` be single-flighted/deduplicated; token refresh `MUST` be single-flight so a burst of 401s does not stampede the IAM server. Retries are bounded, jittered, and only for safe/idempotent operations. Polling/WebSocket reconnects use backoff with jitter and stop when the surface is hidden/unmounted.
- **Lists**: lists `MUST` follow `LIST_QUERY_SPEC.md` (no per-row query/SDK/request fan-out or N+1; constant query/request count per page with batch hydration; owner-module list contracts) and use server pagination (`PAGINATION_SPEC.md`, `FRONTEND_SPEC.md` §8.1), and virtualise scrollable data-driven lists beyond ~100 rows; client-side `slice` over a fully downloaded array is forbidden. Images in long lists lazy-load and unmount offscreen work where the framework supports it.
- **Rendering**: main-thread tasks > 50 ms are a review defect. Avoid synchronous layout reads in loops and layout thrash; batch/transition non-urgent updates (`startTransition` or framework equivalent); do not duplicate server state into client stores; derive state during render. Memoisation is applied from measurements, not by default.
- **Scale-safe UI**: chained client calls on page load (waterfalls) `MUST` be eliminated where parallel/aggregated endpoints exist. High-frequency updates (streams, live stats, presence) `MUST` be coalesced/rAF-throttled and paused offscreen/hidden.
- **Degradation**: backend `429`/`503` handling respects retry metadata, backs off, and shows a recoverable state. An optional widget failure `MUST NOT` take down the whole page (error boundary/island isolation).

## 8. High-Concurrency And Massive-User Delivery

Rules:

- **Static-first edge**: public web artifacts (PC/H5/static web bundles, runtime env, precompressed sidecars) `MUST` be cacheable immutable/edge-served so browser traffic does not multiply origin app-server load. Origin serves only cache misses, API calls, and SSR where declared.
- **Bounded SSR/edge compute**: request-time SSR/edge functions `MUST` have a concurrency cap, request timeout, bounded upstream calls, and a static/CSR fallback. They `MUST NOT` open a database transaction/connection per asset request or proxy large static files. Shared content `SHOULD` be cached with explicit invalidation.
- **Stateless replicas**: client-serving API and SSR replicas `MUST` be stateless (shared cache/session store), horizontally scalable behind the gateway, and health-gated. Long-running work stays asynchronous (`API_SPEC.md` §15.4, `PERFORMANCE_SPEC.md` §1).
- **Traffic amp protection**: rate limits protect login, verification, token refresh, exports, search, and write commands (`SECURITY_SPEC.md` §5). Client retry storms are bounded by the single-flight/backoff rules in section 7 and by server `429`/`Retry-After` semantics. Bulk/export work is paginated, cancellable, and bounded.
- **Capacity evidence**: applications declare the concurrency baseline of `PERFORMANCE_SPEC.md` §6.1 and provide load-test evidence (steady state, >= 3x peak headroom, p95 latency budgets, error rate, saturation) before claiming million-user/high-concurrency readiness. Claiming "high concurrency" without test evidence and query/plan budgets is non-compliant.
- **Client scale**: initial payloads stay within the budget under cache-cold conditions on the declared slow-network/device baseline (for example Fast 3G/4G with 4x CPU throttling for `web-mobile`, desktop-class for `web-desktop`); a page that only meets budgets on a warm cache or developer machine is a defect.

## 9. Cross-Architecture Requirements

All roots follow sections 1-8 as applicable and inherit `PERFORMANCE_SPEC.md` budgets. Architecture-specific obligations:

| Architecture | Required splitting / loading mechanism | Additional mandatory rules |
| --- | --- | --- |
| PC web / desktop shell renderer (`-pc`) | Route-level dynamic import for every route package; named vendor chunks; lazy admin/console modules; static chunk cycle guard | Home entry follows `web-desktop`; no admin SDK/editor/chart/PDF in entry; budget gate on built HTML graph; precompressed immutable assets. |
| H5 / Capacitor (`-h5`) | Route-level dynamic import; dynamic feature runtime loaders; dedicated framework-free HTML entry for anonymous transaction pages | Main shell follows `web-mobile`; transactional entries follow `transactional` and must not preload React/router/console chunks; HTML boot shaping (defer boot token, preload runtime env, high-priority module entry); route transition affordances and lazy auth gate. |
| Pad (`-pad`) | Same route splitting and chunking as PC; tablet shell layout must not pull phone-only or desktop-only feature bundles | Entry follows `web-desktop`; window resize/split view must not reload routes or data; memory budget accounts for multi-window and media. |
| Static web (`-static-web`) | Page-group packages; content present in HTML; progressive JS only for interaction | Follows `static-web`; no SPA framework entry; third-party scripts declared with SRI and privacy evidence; primary content readable without JS. |
| Flutter (`-flutter-mobile`, web) | Deferred imports/components (`deferred as`) for heavy feature modules; tree-shaken icons (`--tree-shake-icons`); AOT release builds; split debug info instead of public symbols | Lazy `ListView.builder`/`SliverList`; `cacheWidth`/`cacheHeight`/`ResizeImage` for images; do not precache all routes/assets on startup; first screen must not bundle admin/editor/media assets; measure first frame on mid-tier device. Flutter web follows the web entry budgets. |
| Mini program (`-mini-program`) | Platform subpackages for non-startup capabilities; root package limited to startup/tab/auth/callback pages; `lazyCodeLoading`/component lazy loading where supported; preload only the likely next route | Respect platform package-size limits with headroom (root package target <= 1.5 MiB under a 2 MiB platform limit; total packages within the platform cap); optimize/compress local assets; no large base64 assets; setData payloads bounded and batched; first render measured on mid-tier phone. |
| uni-app / uni-app x (`-uniapp`, `-uniappx`) | Per-platform subpackage projection for `MP_*`; lazy page components/routes on H5/App; conditional compilation must not pull unused platform code | Follow mini-program subpackage rules on mini programs and web/H5 entry budgets on H5; App first-screen assets bounded; image/media optimized per platform. |
| Native HarmonyOS / Android / iOS (`-harmony-mobile`, `-android-mobile`, `-ios-mobile`) | Lazy route/module loading, deferred feature initialisation, resource shrinking/obfuscation in release; App Bundle/dynamic delivery where supported | Virtualised lists (LazyForEach/RecyclerView/LazyVStack); image downsampling and caching; no main-thread IO; baseline profile/startup metrics; cold start and memory budgets recorded for the device baseline. |
| Desktop (`-pc` host packages, `-desktop`) | Renderer assets follow PC web budgets; renderer code split by route; local assets read from installed app directory | No main-thread blocking on host calls; auto-update uses delta/compressed artifacts when supported; cold start <= 3 s on baseline hardware; local cache/offline state scoped per `RUNTIME_DIRECTORY_SPEC.md`. |
| Unity (`-unity`) | Addressables/asset bundles per scene/feature; first scene minimal; shader variant stripping and managed stripping in release; texture compression per platform | Do not load all UI/audio/texture assets in the boot scene; async scene/addressable loading with progress; startup and scene-load time recorded on target hardware baseline. |

## 10. Delivery Security Baseline

Performance delivery `MUST` preserve security; the following are mandatory for browser clients and the edge that serves them:

- **CSP at the edge**: production HTML `MUST` be served with a Content-Security-Policy that at minimum sets `default-src 'self'`, `script-src 'self'` (no `unsafe-inline`/`unsafe-eval`; nonce/hash only for explicitly required inline blocks), `object-src 'none'`, `base-uri 'self'`, `frame-ancestors` per product policy, and `connect-src` limited to the declared API origins. CSP `connect-src` adapts to runtime origins at the edge/server without rebuilding the bundle (as CloudRouter's edge header does); a static `<meta>` CSP `MUST NOT` be the sole mechanism.
- **Third-party resources**: third-party scripts/styles/fonts `MUST` be declared in the app spec, loaded over HTTPS with SRI `integrity` + `crossorigin` where the vendor supports it, and never as render-blocking `<head>` scripts. Undeclared third-party origins are forbidden; `SECURITY_SPEC.md` and `PRIVACY_SPEC.md` govern approval and disclosure.
- **Secret and token hygiene**: no secrets, access tokens, refresh tokens, private endpoints, source maps, or signing material in bundles, HTML, runtime env, or static output. Public application access tokens follow `APP_ACCESS_TOKEN_SPEC.md`/`IAM_CREDENTIAL_ENTRY_SPEC.md`; they are not secrets and must still be delivered as the spec defines (external same-origin script, not inline in hardened builds).
- **Headers**: `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy` baseline are emitted by the edge; no `X-Powered-By`/server version disclosure. Static `index.html` does not hard-code a CSP that would block runtime-configured origins.
- **Cache vs auth**: personalised/authenticated HTML/SSR and runtime env responses use `no-store`/`no-cache`; never place user-specific data in long-lived shared caches. Immutable asset caches contain only public build output.
- **Supply chain**: production bundles are built from locked dependencies with the workspace/provenance rules of `SUPPLY_CHAIN_SECURITY_SPEC.md`; no runtime remote code loading, no `eval`/`new Function` in business code, no dynamic script injection from untrusted strings.
- **Deployment verification**: production deploy verification checks security headers and CSP on HTML and API responses, and confirms HSTS/TLS certificate validity (`CERTIFICATE_SPEC.md`).

## 11. Verification And Gates

Rules:

- **Static architecture gate**: browser client roots `MUST` run
  `node <sdkwork-specs>/tools/check-app-performance-standard.mjs --root <repo-root>` (or `--app-root <app-root>`). It verifies route-level lazy loading evidence, entry-file heavy-import hygiene, and the presence of a bundle-budget gate. Non-browser roots are reported as not applicable and verified under their architecture spec.
- **Built artifact budget gate**: every web build `MUST` run
  `node <sdkwork-specs>/tools/audit-web-app-bundle-budget.mjs --dist <dist-dir> --html <entry.html> --class <page-class>` (a repository-local script such as CloudRouter's `scripts/audit-bundle-budget.mjs` is valid when it enforces the same or stricter budgets and the same initial-graph definition). The gate verifies:
  1. primary module entry exists in the HTML;
  2. initial JS/CSS/total/largest-chunk/asset-count budgets for the page class;
  3. initial asset verification that precompressed `.gz`/`.br` sidecars exist for payloads >= 1 KiB and decompress byte-identically when precompression is declared;
  4. at least the required lazy route chunks exist for a SPA entry (non-initial route chunks are emitted).
- **Per-app contract**: `specs/performance.spec.json` (recommended location; schema `schemas/sdkwork.performance.spec.schema.v1.json`) or the app's documented equivalent records page classes, entry HTML files, budgets, lazy boundaries, and the budget gate command. The gate command `MUST` be reachable from the app's verification/build command (for example `check:size`/`audit-bundle-budget`) and from release preflight. The static gate validates the contract's basic shape (`schemaVersion`, `applicationCode`, non-empty `entries` with valid `pageClass` and `kind`) when the file exists.
- **Runtime evidence**: record Core Web Vitals/lab evidence (Lighthouse or equivalent on the declared baseline) for the home/first route and dedicated transactional entry before launch and when the entry graph changes materially. Record native cold-start/first-frame evidence on the declared device baseline for native/desktop/Flutter builds when performance-sensitive surfaces change.
- **Scale evidence**: load-test report and capacity declaration per `PERFORMANCE_SPEC.md` §6.1 before claiming high-concurrency readiness; include client cache-cold payload sizes and origin/edge cache hit assumptions.
- **Reference verification commands** (CloudRouter reference):
  - `node apps/sdkwork-cloudrouter-pc/scripts/audit-bundle-budget.mjs --dist apps/sdkwork-cloudrouter-pc/dist/cloud/prod`
  - `node apps/sdkwork-cloudrouter-h5/scripts/audit-bundle-budget.mjs apps/sdkwork-cloudrouter-h5/dist/cloud/prod`
  - `node sdkwork-specs/tools/check-app-performance-standard.mjs --root sdkwork-cloudrouter`
  - `node sdkwork-specs/tools/audit-web-app-bundle-budget.mjs --dist apps/sdkwork-cloudrouter-pc/dist/cloud/prod --html index.html --class web-desktop --no-sidecars` (the PC edge compresses dynamically with `gzip on`; H5 emits static `.gz`/`.br` sidecars and passes without `--no-sidecars`)

## 12. Exceptions

- A temporary budget exception `MUST` be recorded in the repository exception register per `GOVERNANCE_SPEC.md`: current measured size, target, cause, owner, removal milestone, and compensating control. An exception `MUST NOT` waive route splitting, the forbidden-eager-import rules, security headers, or the no-large-file-on-first-screen rule.
- Lower-class pages cannot borrow a larger page class budget to hide a regression; a route must match its actual class or be reclassified with justification.

## 13. Acceptance Checklist

- [ ] First route is classified and its entry graph meets the class budget (JS/CSS/total/largest chunk/asset count).
- [ ] Every route in PC/pad/H5/web frameworks is a dynamic import / lazy route boundary; no route implementation is statically imported by the router or shell.
- [ ] No forbidden heavy library, admin SDK, feature barrel, or eager feature runtime is statically reachable from the entry/HTML bootstrap.
- [ ] Dedicated transactional entries use their own HTML/CSS entry, preload no console framework chunks, and meet the `transactional` budget.
- [ ] Vendor chunks are explicit where required; route packages are not swept into the entry vendor chunk; the build fails on static chunk cycles.
- [ ] HTML boot shaping is present: module entry, deferred non-critical bootstrap scripts, runtime-env preload, fetchpriority on the primary entry where applicable, minimal fallback shell.
- [ ] Production build emits content-hashed assets, `.gz`/`.br` sidecars (or edge compression is declared), immutable asset cache headers, no-cache HTML/runtime env, and long-term caching policy is documented.
- [ ] Images/media/fonts follow sizing/lazy/modern-format/subset rules; no oversized base64 payload in HTML/entry chunks; LCP image not lazy-loaded.
- [ ] First-screen data fetching is bounded and deduplicated; P0 caches have invalidation; lists paginate/virtualise; retries/refresh are single-flight and backoff-bounded.
- [ ] Performance budgets are enforced by a CI/release gate and the gate is documented in `specs/performance.spec.json` (or equivalent).
- [ ] Security headers/CSP/SRI/no-public-source-maps/no-secrets are verified on the built and deployed output.
- [ ] Native/mini-program/Flutter/Unity roots meet their architecture-specific first-screen, package-size, lazy-loading, and startup metrics.
- [ ] Load-test and Core Web Vitals/startup evidence is recorded before claiming high-concurrency/launch readiness; any exception is registered with owner and removal milestone.
