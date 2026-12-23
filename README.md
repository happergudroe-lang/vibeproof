# vibeproof

[![CI](https://github.com/happergudroe-lang/vibeproof/actions/workflows/ci.yml/badge.svg)](https://github.com/happergudroe-lang/vibeproof/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/vibeproof-cli?color=cb3837)](https://www.npmjs.com/package/vibeproof-cli)
[![node](https://img.shields.io/node/v/vibeproof-cli)](https://www.npmjs.com/package/vibeproof-cli)
[![license](https://img.shields.io/npm/l/vibeproof-cli)](https://github.com/happergudroe-lang/vibeproof/blob/main/LICENSE)

**Prove your vibecoded web app actually works before you ship it.**

An agent skill + a zero-config browser smoke test. Your coding agent says "done" — vibeproof opens the running app in a real Chromium browser, clicks every control, reads the console, watches the network, measures the phone layout, and hands back a **PASS/FAIL receipt** your agent has to fix until it's green.

[![Watch the vibeproof promo film](assets/promo-poster.png)](demo/vibeproof-promo.mp4)

▶ **[Promo film · 46 s · MP4](demo/vibeproof-promo.mp4)** · [teaser GIF](demo/vibeproof-promo-teaser.gif) · [walkthrough GIF](demo/vibeproof-demo.gif)

![vibeproof demo — run on a broken demo app, read the HTML receipt, then run on a clean app](https://raw.githubusercontent.com/happergudroe-lang/vibeproof/main/demo/vibeproof-demo.gif)

Full benchmark method and per-site results: [BENCHMARK.md](https://github.com/happergudroe-lang/vibeproof/blob/main/BENCHMARK.md) · [demo/vibeproof-demo.mp4](https://github.com/happergudroe-lang/vibeproof/blob/main/demo/vibeproof-demo.mp4)

![vibeproof HTML receipt — FAIL with 1 blocker, 9 errors and 3 warnings](assets/report-preview.png)

```
FAIL  1 blocker · 9 errors · 3 warnings · 2 pages · 4/4 controls clicked
  ERROR   console-error        /  Auth0 client id missing - falling back to anonymous mode (app.js:2)
  ERROR   http-error           /  HTTP 404 for /assets/hero.png
  ERROR   bad-text             /  visible text contains "undefined"
  warn    placeholder-text     /  placeholder copy is visible to users: lorem ipsum, example.com, John/Jane Doe, Coming soon
  ERROR   broken-image         /  image failed to render: assets/hero.png
  warn    unlabeled-control    /  1 button(s) have no visible or accessible name: button.icon-btn
  warn    empty-link           /  1 link(s) go nowhere (href="#"/javascript:): Privacy
  ERROR   overflow-mobile      /  page is 820px wide on a 390px viewport; widest: div.marquee (right:820px)
  ERROR   dead-control         /  button "Start free trial" did nothing when clicked (no navigation, DOM change, dialog, request or error after ~1.5s)
  BLOCKER pageerror-on-click   /  TypeError: Cannot read properties of undefined (reading 'track')
  ...
```

That is the real output on the bundled `examples/broken-demo`. The same run also writes a self-contained `report.html` (screenshots embedded) and a machine-readable `report.json`.

## Why

Vibecoded apps rarely fail at build time. They fail at the click: a button wired to nothing, a plan name that renders `undefined` because the array has two items, a hero that pushes the page 400px sideways on a phone, an unhandled promise rejection nobody logged, a `console.error` nobody read. You don't need a QA department for that — you need someone to actually click everything and tell the truth.

vibeproof is that someone, for your agent.

## What it catches

| Severity | Check |
|---|---|
| **blocker** | Uncaught exception while loading a page or while clicking a control (`pageerror`, `pageerror-on-click`) |
| error | `console.error` output (`console-error`, `console-error-on-click`) |
| error | Failed network requests and HTTP ≥ 400 responses (`request-failed`, `http-error`) |
| error | **Dead control** — a visible button / `[role=button]` that does nothing when clicked (no navigation, DOM change, dialog, request or error within ~1.5s) |
| error | **Unhandled promise rejection** — a rejected promise with no handler, on load or after a click (`unhandled-rejection`) |
| error | Visible text contains `undefined`, `NaN` or `[object Object]` (`bad-text`) |
| error | Broken images (`broken-image`) |
| error | Horizontal overflow on a 390px phone viewport, naming the widest offender (`overflow-mobile`) |
| warn | Placeholder copy shown to users: `lorem ipsum`, `TODO`, `example.com`, `John Doe`, `Coming soon` |
| warn | Icon-only controls and links with no accessible name (`unlabeled-control`, `unlabeled-link`) |
| warn | Links that go nowhere: `href="#"`, empty or `javascript:` (`empty-link`) |
| warn | Duplicate `id` attributes (`duplicate-id`) |
| warn | Desktop horizontal overflow, blank-looking pages, missing favicon |
| warn | Third-party requests, HTTP ≥ 400 responses or images that fail off-origin (`third-party-request-failed`, `third-party-http-error`, `third-party-image`); same-origin failures stay blocking errors |

Controls whose label looks destructive or monetary (`delete`, `remove`, `logout`, `buy`, `pay`, `checkout`, `purchase`, `submit`, …) are **never clicked** — they're counted as skipped in the report. External links aren't fetched. Everything runs on your machine; there is no telemetry and screenshots stay in `.vibeproof/`.

Two kinds of noise are filtered on purpose: in-flight requests cancelled by navigation or an SPA prefetch (`net::ERR_ABORTED`) are ignored, and scroll-to / copy buttons count as working (scroll position and clipboard writes are tracked as effects, and the test browser is granted clipboard permission). Submit buttons on forms that fail native validation are skipped instead of called dead.

## Benchmark on real sites

v1.2.0 was run against **14 live public sites** (Bootstrap/Tailwind landing templates + production docs sites + a clean control) before and after a round of false-positive fixes:

| Metric | v1.1.1 | v1.2.0 |
|---|---:|---:|
| Targets passing the gate | 4 / 14 | **10 / 14** |
| Blocker findings | 3 | 2 (both environment: blocked CDN) |
| Error findings | 89 | 4 |
| Tool false positives among blocker + error | **86** | **0** |

The 86 false positives were aborted/prefetched requests (74), third-party failures counted as errors (10), a clipboard-permission error in headless (1) and a third-party image counted as broken (1) — all fixed or reclassified as warnings. What remains is one real dead button in a template, 2 CDN-blocked crashes, and 3 controls on tailwindcss.com that truly do not respond to clicks in this browser. Full method, per-site table and classification: [BENCHMARK.md](https://github.com/happergudroe-lang/vibeproof/blob/main/BENCHMARK.md). Reproduce with `node bench/run-benchmark.mjs`.

## Quick start

Requires Node.js 20+ (Playwright 1.66 requires Node 20+).

**Run it without installing anything global:**

```bash
npx vibeproof-cli --dir ./public                 # a plain static folder (served by vibeproof)
npx vibeproof-cli --url http://localhost:3000    # or your running dev server
```

**Or install once in the project you want to test:**

```bash
npm i -D vibeproof-cli
npx playwright install chromium
```

**Give the skill to your agent** — one command, no copying:

```bash
npx vibeproof-cli skill install                 # installs into every supported tool detected on this machine
npx vibeproof-cli skill install --target all     # ...or into all eight regardless of detection
npx vibeproof-cli skill install --scope project --project-dir .   # write project-level skill files you can commit
npx vibeproof-cli skill list                     # show supported tools, paths and what is installed
```

**Start your app** (e.g. on `http://localhost:3000`) and ask your agent:

> Prove the app works before we ship.

The agent runs the proof, fixes every blocker and error, re-runs until PASS, and reports what was broken.

## Works with your agent

vibeproof ships as an **Agent Skill** (`SKILL.md`, the open [Agent Skills](https://agentskills.io) standard). `vibeproof skill install` is pure Node code: it writes `SKILL.md` to the directory each tool actually reads. Paths below are taken from the vendors' own documentation (checked 2026-12-23); `~` is your home directory.

| Tool | User-level skill path | Project-level path | Notes |
|---|---|---|---|
| **Claude Code** | `~/.claude/skills/vibeproof/SKILL.md` | `.claude/skills/vibeproof/SKILL.md` | Native; run `/reload-skills` after installing |
| **OpenAI Codex CLI** | `~/.agents/skills/vibeproof/SKILL.md` | `.agents/skills/vibeproof/SKILL.md` | Official path is `.agents/skills` — **not** `.codex/skills`; pick it with `/skills` or `$vibeproof` |
| **Cursor** | `~/.cursor/skills/vibeproof/SKILL.md` | `.cursor/skills/vibeproof/SKILL.md` | Also reads `.agents/skills` and `.claude/skills` |
| **Windsurf** | `~/.codeium/windsurf/skills/vibeproof/SKILL.md` | `.windsurf/skills/vibeproof/SKILL.md` | `@vibeproof` or automatic; also reads `.agents/skills` |
| **Cline** | `~/.cline/skills/vibeproof/SKILL.md` | `.cline/skills/vibeproof/SKILL.md` | Skills panel (v3.48+); switch on the Skills toggle if it is hidden |
| **Gemini CLI** | `~/.gemini/skills/vibeproof/SKILL.md` | `.gemini/skills/vibeproof/SKILL.md` | Experimental: enable `experimental.skills` in settings, then `/skills reload` |
| **GitHub Copilot** | `~/.copilot/skills/vibeproof/SKILL.md` | `.github/skills/vibeproof/SKILL.md` | Copilot CLI, app, VS Code agent mode and cloud agent; also reads `.claude/skills` and `.agents/skills` |
| **OpenCode** | `~/.config/opencode/skills/vibeproof/SKILL.md` | `.opencode/skills/vibeproof/SKILL.md` | Also reads `.claude/skills` and `.agents/skills` |

How the installer behaves:

- `--target auto` (default) detects tools from their config directory or binary on `PATH` and installs only into those. If nothing is detected it writes the two paths that cover all eight: `~/.claude/skills` and `~/.agents/skills`.
- `--target all` or `--target claude,codex,...` writes exactly the tools you name; `--scope project --project-dir .` writes the project-level paths so you can commit them with the repo.
- Content comes from the bundled `SKILL.md` (exact version, works offline); if the package has no bundled file it downloads `SKILL.md` from GitHub. `--source <file|url>` overrides the source, `--dry-run` previews, `--json` prints a machine-readable result, and re-running reports `unchanged` / `updated`.
- `vibeproof skill list` shows every tool, its two paths, detection status and whether the skill is already installed.

Not an Agent Skills host? Keep `SKILL.md` in the repo and say *"Read SKILL.md and follow it"* — or use the CLI gate directly (`npx vibeproof-cli --url ...`).

### See it work on the bundled demo

`examples/broken-demo` is a two-page fake SaaS landing page with ten deliberately planted bugs. Run it and watch vibeproof find them:

```bash
node scripts/vibeproof.mjs --dir examples/broken-demo
```

Every bug in `app.js` and `styles.css` is marked `BUG (on purpose)` with a comment. Fix them, re-run, and watch it turn PASS — a five-minute exercise that doubles as a tutorial for the skill.

## What you get

```
.vibeproof/
├─ report.html    # single-file visual receipt: verdict, tables, issues, embedded screenshots
├─ report.md      # verdict, per-page table, checkbox list of issues, what to do next
├─ report.json    # the same data, machine-readable (for agents, CI, baselines)
└─ screens/
   ├─ home-desktop.png   home-mobile.png
   ├─ pricing-desktop.png pricing-mobile.png
   └─ …
```

`report.md` is written for agents as much as humans: every issue carries a stable code (`dead-control`, `overflow-mobile`, `bad-text`, …), the page, and the evidence; the checklist at the bottom tells the agent exactly how to close the loop. `report.html` is the version you can send to a person — open it from disk, no network needed.

## Fix loop tools

**Compare with the last run** — see what got fixed, what is new, and what is still broken:

```bash
node scripts/vibeproof.mjs --dir ./public --baseline .vibeproof/report.json
```

The summary, `report.md` and `report.html` gain a *Compared to baseline* section (fixed / new / still present). Issue matching ignores the random local port, so two runs of the same app compare cleanly.

**Test logged-in pages** — vibeproof does not guess credentials. Capture a real session once, then reuse it:

```bash
npx vibeproof-cli auth --url http://localhost:3000/login --out auth.json   # sign in in the window, press Enter
npx vibeproof-cli --url http://localhost:3000 --storage-state auth.json
```

`vibeproof auth` opens a real browser at your login page, waits for you to sign in (or `--wait <seconds>` to save automatically), and writes Playwright's storageState (cookies + localStorage). Keep that file like a password and out of git. For token-based or scripted auth, pass instead:

- `--cookie "session=…"` — repeatable, sent to the app origin
- `--header "Authorization: Bearer …"` — repeatable extra HTTP header
- `--basic-auth user:pass` — HTTP Basic auth

If a page opens with a visible password field or on a `/login` path, the report adds a `warn` `auth-wall` telling you exactly which flag to use — logged-in areas are not tested by default.

**Check business outcomes** — a click reacting is not the same as an order existing. `--expect checks.json` runs explicit assertions and fails the gate when one is false:

```json
{
  "checks": [{
    "name": "checkout creates an order",
    "path": "/checkout",
    "steps": [{ "click": "Place order" }],
    "expect": {
      "text": "Order confirmed",
      "notText": "Order failed",
      "url": "/thank-you",
      "request": [{ "method": "POST", "url": "/api/orders", "status": 201 }]
    }
  }]
}
```

```bash
npx vibeproof-cli --url http://localhost:3000 --expect checks.json
```

Steps: `click` (button / link / text, or `selector`), `fill: { selector, value }`, `goto`, `waitMs`. Expect: `text` (all must appear), `notText`, `url` substring, `request` (`method`, URL substring, `status` — number, list, `"2xx"`, default 2xx–3xx). A missing or 500 `POST` is reported as `business-check-failed` with the requests actually observed, so a button that shows "Order confirmed" without creating anything fails. Results appear in `report.md`, `report.json` (`checks`), `report.html` and CI annotations.

**Fail on warnings** for strict gates:

```bash
node scripts/vibeproof.mjs --dir ./public --fail-on warn
```

## CLI

```
node scripts/vibeproof.mjs --url http://localhost:3000

  --url <url>            running app to test
  --dir <folder>         serve a static folder instead of --url
  --routes <a,b>         extra paths to visit (same-origin <a href> links are crawled anyway)
  --max-pages <n>        page cap (default 12)
  --clicks <n>           max controls clicked per page (default 15)
  --out <folder>         receipt folder (default .vibeproof)
  --baseline <json>      previous report.json — mark issues fixed / new / still failing
  --storage-state <file> Playwright storageState JSON for logged-in pages
  --storage-state <file> Playwright storageState JSON (cookies + localStorage) for logged-in pages
  --cookie "n=v"         cookie sent to the app origin (repeatable)
  --header "Name: Value" extra HTTP header (repeatable), e.g. Authorization: Bearer …
  --basic-auth user:pass HTTP Basic auth header
  --expect <file.json>   business-logic checks: click/fill steps + expect text / url / request
  --fail-on <level>      "error" (default) fails on blocker + error; "warn" also fails on warnings
  --ci                   emit GitHub Actions annotations + job summary
  --no-html              skip report.html
  --headed               show the browser window
  --json                 print the machine-readable result to stdout
  --version, -v          print the version
  --help, -h             this text

Logged-in pages (without a browser):
  vibeproof auth --url <login page> [--out auth.json] [--wait <seconds>] [--headless]
  vibeproof ... --storage-state auth.json   (or --cookie / --header / --basic-auth)

Agent Skill installer (no browser needed):
  vibeproof skill install [--target all|auto|claude,codex,...] [--scope user|project]
                          [--project-dir .] [--source <file|url>] [--dry-run] [--json]
  vibeproof skill list [--json]
```

Exit codes: `0` PASS · `1` FAIL · `2` couldn't run (bad args, missing Playwright, browser missing). That makes it usable as a pre-push or CI gate.

### Use it in CI

```yaml
- name: vibeproof
  run: npx --yes vibeproof-cli --url http://localhost:3000 --ci --baseline .vibeproof/report.json
```

`--ci` prints GitHub Actions `::error` / `::warning` annotations (one per issue) and appends a compact summary table to `$GITHUB_STEP_SUMMARY`. The job fails on blockers and errors (or warnings too with `--fail-on warn`). Baseline comparison still works if you commit or cache the previous `report.json`.

## How it works

1. Opens the start page and every same-origin link it can find (same-origin only, capped by `--max-pages`), plus anything in `--routes`.
2. On each page: records uncaught exceptions, unhandled promise rejections, `console.error`, failed requests and HTTP errors; checks visible text for `undefined`/`NaN`/`[object Object]` and placeholder copy; checks for broken images, controls/links without accessible names, empty links and duplicate ids; screenshots at 1366px.
3. Switches to a 390×844 phone viewport, measures horizontal overflow and names the widest offender, screenshots again.
4. Reloads and clicks each non-destructive control one at a time (fresh page each time, so one click can't poison the next), watching for navigation, DOM mutations, dialogs, network requests and new errors. A control that produces none of those within ~1.5s is reported as a **dead control**. The wait is adaptive: it returns as soon as an effect appears, so fast pages stay fast while slow async buttons aren't wrongly flagged.
5. Writes `report.md`, `report.json` and `report.html`, prints the verdict, exits `0` or `1`.

## Limits (read these)

- **Web apps only.** vibeproof drives a Chromium browser, so it covers websites and web apps served over HTTP(S). Native iOS/Android apps, desktop software, WeChat mini-programs and CLI tools are out of scope.
- **Interaction smoke test, not a replacement for unit or E2E tests.** It proves pages load, controls react, and the console / network / layout are honest. Business rules cannot be inferred automatically: use `--expect checks.json` to assert the outcomes you care about (a `POST` that must return 201, confirmation text, URL), because a click can "succeed" in the UI while the order was never created.
- **Logged-in areas are not tested by default.** Capture a session with `vibeproof auth --url … --out auth.json` and pass `--storage-state`, or supply `--cookie` / `--header` / `--basic-auth`. Login walls trigger an `auth-wall` warning, but heuristics can miss custom flows (SSO redirects, OTP forms, magic links).
- Third-party failures are warnings by design: a page that depends on a blocked CDN can still crash its own scripts, which shows up as a blocker; `--fail-on warn` makes any warning fail the run.
- A site whose JavaScript controls do not respond to automation at all will be reported as dead controls; that is an accurate observation of the test browser, not a guarantee about desktop Chrome.
- Destructive/monetary controls are skipped by label; a mislabeled destructive button would still be clicked. Review the "skipped" count in the report.
- A control that needs more than ~1.5s to show any effect can still be reported as a dead control (slow async buttons are the one place to double-check by hand).
- No external link checking, no visual-diffing, no accessibility audit beyond missing names; `--expect` steps are declarative (click / fill / goto), not arbitrary scripts.
- **Maturity:** this is a young, single-maintainer project with a small community (early stars). Pin a version in CI, review `CHANGELOG.md` before upgrading, and report false positives or gaps via issues — long-term maintenance is best-effort.

## Files

```
SKILL.md                    # the agent skill: when to use it, workflow, fix loop, rules
scripts/vibeproof.mjs       # the browser engine + CLI (Playwright as the only dependency)
scripts/auth.mjs            # `vibeproof auth` — capture a logged-in browser session (--storage-state)
scripts/skills.mjs          # `vibeproof skill install/list` — installs SKILL.md into AI tools (pure Node)
examples/broken-demo/       # two-page demo with planted bugs, for testing and learning
tests/                      # 22 node:test tests + clean, warn, rejection, auth, order, effect, third-party fixtures
bench/                      # real-world benchmark targets, runner and raw before/after results
BENCHMARK.md                # method, per-site table, false-positive classification
demo/                       # promo film (46 s MP4 + teaser GIF), walkthrough GIF/MP4, timeline JSON
assets/                     # report preview, promo poster, social preview
CHANGELOG.md
LICENSE                     # MIT
```

## License

MIT — see [LICENSE](LICENSE). Use it, fork it, ship it.
