# vibeproof benchmark — real sites, before/after false-positive fixes

**Run date:** 2026-12-23 · **Engine:** Playwright 1.66.1 / Chromium headless, Node 22 · **Before:** v1.1.1 · **After:** v1.2.0

The bundled `examples/broken-demo` proves vibeproof catches planted bugs. This benchmark tests the other half of the question: **what does it report on real, already-shipped websites, and how much of that is noise?**

## Method

- 14 live public sites, reached from the same machine and network with `--max-pages 2 --clicks 6 --no-html`.
- 1 clean control (`example.com`), 8 Bootstrap/Tailwind landing templates on GitHub Pages, 5 production docs sites.
- Every `blocker` and `error` finding was inspected by hand and classified as:
  - **TP** — a real defect in the target site;
  - **FP** — a vibeproof mistake (the site is fine, the tool misread it);
  - **ENV** — true in this test browser/network only (blocked CDN, site control that does not respond to automation, transient network timeout).
- `warn` findings are excluded from the pass/fail gate and were not individually audited.
- Raw results: `bench/results-1.1.1-before.json`, `bench/results-1.2.0-after.json`, `bench/results-1.2.0-recheck.json`. Re-run with `node bench/run-benchmark.mjs` (targets in `bench/targets.json`).

## Headline

| Metric | v1.1.1 | v1.2.0 |
|---|---:|---:|
| Targets passing the gate | 4 / 14 | **10 / 14** |
| Blocker findings | 3 | 2 (both ENV: blocked CDN) |
| Error findings | 89 | 4 |
| Tool false positives among blocker+error | **86** | **0** |

What the 86 false positives were, and what v1.2.0 changed:

| Noise source (v1.1.1) | Findings | Fix in v1.2.0 |
|---|---:|---|
| `request-failed` for `net::ERR_ABORTED` (Next.js RSC prefetch, images cancelled by navigation) | 74 | Ignore `net::ERR_ABORTED` — cancelled prefetches are normal, not broken resources |
| Third-party requests failing/blocked (analytics, CDNs, blocked external images) counted as errors | 10 | Same-origin failures stay `error`; cross-origin failures become `warn`: `third-party-request-failed`, `third-party-http-error`, `third-party-image` |
| Copy button throwing `NotAllowedError: Clipboard write permission denied` in headless | 1 | Grant `clipboard-read` / `clipboard-write` to the browser context |
| Broken third-party image counted as `broken-image` error | 1 | Cross-origin image failures are `third-party-image` warnings only |

`--fail-on warn` is still available when you want warnings to block too.

## Per-target results

| Target | Kind | v1.1.1 | v1.2.0 |
|---|---|---|---|
| example.com | control | PASS (0B/0E/0W) | PASS (0B/0E/0W) |
| startbootstrap-creative | landing template | FAIL (1B/2E/1W) | FAIL (1B/0E/3W) — ENV |
| startbootstrap-agency | landing template | FAIL (1B/1E/1W) | **PASS** (0B/0E/2W) |
| startbootstrap-landing-page | landing template | FAIL (0B/1E/3W) | **PASS** (0B/0E/5W) |
| startbootstrap-business-frontpage | landing template | FAIL (0B/2E/1W) | **PASS** (0B/0E/2W) |
| startbootstrap-one-page-wonder | landing template | PASS (0B/0E/1W) | PASS (0B/0E/2W) |
| startbootstrap-resume | landing template | FAIL (1B/1E/1W) | FAIL (1B/0E/2W) — ENV |
| tailwindtoolbox Landing-Page | landing template | FAIL (0B/1E/2W) | FAIL (0B/1E/2W) — TP |
| tailwindtoolbox App-Landing-Page | landing template | PASS (0B/0E/2W) | PASS (0B/0E/3W) |
| getbootstrap.com | docs | PASS (0B/0E/0W) | PASS on recheck (one transient `unreachable` timeout in the batch run; no findings on retry) |
| tailwindcss.com | docs | FAIL (0B/33E/1W) | FAIL (0B/3E/1W) — ENV |
| vite.dev | docs | FAIL (0B/2E/1W) | **PASS** (0B/0E/6W) |
| vuejs.org | docs | FAIL (0B/1E/1W) | **PASS** (0B/0E/1W) |
| react.dev | docs | FAIL (0B/45E/2W) | **PASS** (0B/0E/3W) |

## Remaining non-PASS targets in v1.2.0 (all classified)

- **startbootstrap-creative, startbootstrap-resume — ENV (2 blockers).** `ReferenceError: bootstrap is not defined`: both templates load Bootstrap from `cdn.jsdelivr.net`, which is unreachable from this test network (`net::ERR_CONNECTION_RESET`). The page really did crash here, so the blocker is accurate; it is not a site or tool bug. On a network where jsDelivr resolves, these findings disappear.
- **tailwindtoolbox Landing-Page — TP (1 error).** `button "Action" did nothing when clicked`: the template ships three `<button>` elements with no handler, no form and no link. Genuine dead controls in a real template.
- **tailwindcss.com — ENV (3 errors).** `button "Select version of library"`, `button "Ctrl K"`, `button "Quick search Ctrl K"` produce no DOM mutation, dialog, request or URL change in this Chromium — confirmed in both headless and headed runs, with synthetic and real pointer events. The tool is reporting what happened accurately; the site's controls do not respond to this browser/network, so these are not tool false positives.

## v1.2.0 changes driven by this benchmark

1. Ignore `net::ERR_ABORTED` request failures (navigation/prefetch cancellations).
2. Classify cross-origin failures as warnings (`third-party-request-failed`, `third-party-http-error`, `third-party-image`); keep same-origin failures as blocking errors.
3. Grant clipboard permissions to the context so copy buttons are tested, not broken.
4. Treat **scroll position** changes and **clipboard writes** as click effects, so scroll-to buttons and copy buttons are not false dead controls.
5. Skip submit buttons on forms that fail native validation (`form.checkValidity() === false`) instead of calling them dead; listed as `skipped` with `(form invalid)`.
6. Four regression tests added (aborted request, third-party assets, scroll+clipboard+invalid form); suite is now **12 tests**.

## Limitations of this benchmark

- 14 sites, live content, one network, one Chromium build. Sites change; CDN reachability changes; results are a snapshot, not a permanent score.
- Error/blocker findings were hand-classified; `warn` findings were not individually reviewed.
- The landing templates are static sites; this does not measure vibeproof on authenticated SPAs or multi-step flows.
- No site was modified to "fix" it; "passing" means no blocking finding on the pages touched within the 2-page / 6-click caps.
