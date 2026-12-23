# Changelog

## 1.4.0 — 2026-12-24

### Added
- **`vibeproof auth --url <login page> [--out auth.json] [--wait <seconds>] [--headless]`** — opens a real browser at your login page, lets you sign in, and saves Playwright's storageState so `--storage-state auth.json` covers logged-in pages without wiring auth yourself.
- **Quick auth flags**: `--cookie "name=value"` (repeatable, scoped to the app origin), `--header "Name: Value"` (repeatable), `--basic-auth user:pass`.
- **Login-wall heuristic**: pages with a visible password field or a login-like path emit a `warn` `auth-wall` with the exact flag to use (`auth`, `--storage-state`, `--cookie`, `--header`, `--basic-auth`) instead of silently testing the login screen as if it were the app.
- **Business-logic checks (`--expect checks.json`)**: declarative assertions that run after the smoke pass — per check a path, `steps` (`click`, `fill`, `goto`, `waitMs`) and `expect` (`text`, `notText`, `url`, `request` with method / URL substring / status number, list or "2xx"). A fake success (UI says "Order confirmed", no `POST /api/orders`) fails with `business-check-failed`, listing the requests actually observed. Results land in `report.json` (`checks`), `report.md` (§ Business checks), `report.html` (Business checks card) and CI output.
- 5 new tests (22 total): auth capture + reuse end-to-end, login-wall warning, cookie-gated page, HTTP Basic auth, and `--expect` pass/fail/bad-input with real and fake-success fixtures.

### Changed
- README and SKILL.md limits rewritten to match reality: web-only scope, logged-in pages via auth helpers, business rules via `--expect`, and an explicit maturity note (young single-maintainer project — pin versions, report issues).
- npm package now ships `scripts/auth.mjs`.

## 1.3.0 — 2026-12-24

### Added
- **`vibeproof skill install` / `vibeproof skill list`** — a pure-Node Agent Skill installer. It writes `SKILL.md` into the directories the tools actually read (bundled copy, works offline; downloads from GitHub only if the bundle is missing) and supports `--target auto|all|claude,codex,...`, `--scope user|project`, `--project-dir`, `--source <file|url>`, `--dry-run` and `--json`. Auto mode detects tools by config directory or binary on `PATH`; if none is found it installs to `~/.claude/skills` and `~/.agents/skills`, which together cover every supported tool. Re-runs report `installed` / `updated` / `unchanged`.
- **"Works with your agent" matrix** in the README: official skill paths for Claude Code, OpenAI Codex CLI, Cursor, Windsurf, Cline, Gemini CLI, GitHub Copilot and OpenCode, each with the vendor documentation link and caveats (Codex uses `.agents/skills`, not `.codex/skills`; Gemini CLI requires `experimental.skills`; Cline is v3.48+).
- **Promo film** for the repo: `demo/vibeproof-promo.mp4` (46 s, 1440×810, H.264 + synthesized soundtrack, 4 MB), `demo/vibeproof-promo-teaser.gif` (12 s highlights), `assets/promo-poster.png` and `assets/social-preview.png` (1280×640). Generated entirely from code: timeline page → Chromium screen recording → ffmpeg + a Python-synthesized ambient track.
- 5 new tests for the skill installer (17 total): supported tool paths, project-scope install to all 8 tools and idempotence, user-scope with `VIBEPROOF_HOME`, `--dry-run` / `--source` / bad target, auto-detection.

### Fixed
- README's old skill instructions pointed Codex at `~/.codex/skills/`; corrected to the documented `.agents/skills/` and replaced copy-paste instructions with the installer.
- `SKILL.md` now runs the tool with `npx --yes vibeproof-cli` so it works when installed outside the vibeproof repo (the repo path still works via `node scripts/vibeproof.mjs`).

## 1.2.0 — 2026-12-23

### Added
- Real-world benchmark: 14 live public sites before/after (v1.1.1 vs v1.2.0), harness in `bench/` (`targets.json`, `run-benchmark.mjs`, raw result JSON) and the report in `BENCHMARK.md`. Gate pass rate went from 4/14 to 10/14; tool false positives among blockers+errors went from 86 to 0.
- Demo assets: 19-second `demo/vibeproof-demo.gif` (+ `.mp4`) showing a real broken-demo run, the HTML receipt, and a clean PASS run.
- Regression tests for aborted requests, third-party assets, and scroll/clipboard/invalid-form effects; test suite is now 12 tests.

### Changed
- Cross-origin request failures, HTTP ≥ 400 responses and broken images are now **warnings** (`third-party-request-failed`, `third-party-http-error`, `third-party-image`) instead of blocking errors; same-origin failures still fail the gate.
- Noisy unclickable-control warnings on real sites are unchanged, but warnings never block unless `--fail-on warn` is used.

### Fixed
- `net::ERR_ABORTED` request failures (navigation cancellations, Next.js/SPA prefetches) are ignored — this was 74 of the 86 benchmark false positives.
- The browser context is granted `clipboard-read` / `clipboard-write`, so copy buttons work and no longer raise a false `NotAllowedError` console error.
- Scroll position changes and clipboard writes now count as click effects; scroll-to and copy buttons are no longer reported as dead controls.
- Submit buttons on forms that fail native validation are skipped and recorded as `(form invalid)` skipped controls instead of being reported dead.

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
