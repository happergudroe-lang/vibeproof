# Changelog

## 1.1.1 — 2026-12-23

### Fixed
- Require Node.js **20+** in `engines` (the package resolved Playwright 1.66, which requires Node 20+; the Node 18 CI job failed at `playwright install`). CI now runs Node 20 and 22, docs match.

## 1.1.0 — 2026-12-23

### Added
- **Self-contained HTML receipt** `.vibeproof/report.html`: single file, zero network, desktop and phone screenshots embedded as data URIs, PASS/FAIL hero, per-page table, issues grouped by page, evidence gallery, next-step checklist, light/dark appearance and print styles. `--no-html` skips it.
- **`--baseline <report.json>`**: compares the current run with a previous receipt and marks issues **fixed / new / still present** in the summary, `report.md` and `report.html`. Matching ignores random local ports.
- **`--storage-state <file>`**: loads Playwright storage state (cookies + localStorage) so logged-in pages can be tested.
- **`--ci`**: emits GitHub Actions `::error` / `::warning` annotations (one per issue) and appends a summary table to `$GITHUB_STEP_SUMMARY`.
- **`--fail-on warn`**: strict gate where warnings also fail the run; default remains `--fail-on error`.
- **`--version` / `-v`** and a `--no-html` switch.
- New checks: `unhandled-rejection` (unhandled promise rejection on load or after a click, deduped against `pageerror`), `empty-link` (`href="#"`, empty or `javascript:`), `duplicate-id`.
- Adaptive click settle: the dead-control check now polls until an effect appears, up to 1.5 s, instead of a fixed ~0.8 s wait, so slow async controls are not falsely flagged and fast pages respond sooner.
- `node:test` suite (9 tests) with fixtures for a clean site, warning-only site, unhandled rejection and saved session, plus a GitHub Actions CI workflow (Node 20/22).
- Published on npm as **`vibeproof-cli`** (`npx vibeproof-cli --dir ./public`); the bare `vibeproof` name was already taken by an unrelated package.

### Changed
- Version is read from `package.json` (no longer hard-coded in the summary).
- `report.json` gains `finishedAt`, `failOn`, `html`, `baseline`, per-page `skippedControls`; existing fields remain backward compatible.
- `report.md` dead-control wording now says `~1.5s`; checks table documents the new checks.

### Fixed
- Unhandled promise rejections were previously invisible unless the browser emitted `pageerror`; they are now always captured and reported once.

## 1.0.0 — 2026-12-22

- Initial release: zero-config Playwright smoke test + agent skill. Crawls same-origin pages, clicks safe controls, reports console errors, uncaught exceptions, failed requests, dead controls, bad text, broken images and mobile overflow as `report.md` / `report.json` + screenshots.
