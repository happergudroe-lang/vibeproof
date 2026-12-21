# vibeproof

**Prove your vibecoded web app actually works before you ship it.**

An agent skill + a zero-config browser smoke test. Your coding agent says "done" — vibeproof opens the running app in a real Chromium browser, clicks every control, reads the console, watches the network, measures the phone layout, and hands back a **PASS/FAIL receipt** your agent has to fix until it's green.

```
FAIL  1 blocker · 9 errors · 2 warnings · 2 pages · 4/4 controls clicked
  BLOCKER pageerror-on-click  /  TypeError: Cannot read properties of undefined (reading 'track')
  ERROR   dead-control        /  button "Start free trial" did nothing when clicked
  ERROR   bad-text            /  visible text contains "undefined"
  ERROR   overflow-mobile     /  page is 820px wide on a 390px viewport; widest: div.marquee
  ...
```

That is the real output on the bundled `examples/broken-demo`.

## Why

Vibecoded apps rarely fail at build time. They fail at the click: a button wired to nothing, a plan name that renders `undefined` because the array has two items, a hero that pushes the page 400px sideways on a phone, a `console.error` nobody read. You don't need a QA department for that — you need someone to actually click everything and tell the truth.

vibeproof is that someone, for your agent.

## What it catches

| Severity | Check |
|---|---|
| **blocker** | Uncaught exception while loading a page or while clicking a control |
| error | `console.error` output |
| error | Failed network requests and HTTP ≥ 400 responses |
| error | **Dead control** — a visible button / `[role=button]` that does nothing when clicked (no navigation, DOM change, dialog, request or error) |
| error | Visible text contains `undefined`, `NaN` or `[object Object]` |
| error | Broken images |
| error | Horizontal overflow on a 390px phone viewport (names the widest offending element) |
| warn | Placeholder copy shown to users: `lorem ipsum`, `TODO`, `example.com`, `John Doe`, `Coming soon` |
| warn | Icon-only controls and links with no accessible name |
| warn | Desktop horizontal overflow, blank-looking pages, missing favicon |

Controls whose label looks destructive or monetary (`delete`, `remove`, `logout`, `buy`, `pay`, `checkout`, `purchase`, `submit`, …) are **never clicked** — they're counted as skipped in the report. External links aren't fetched. Everything runs on your machine; there is no telemetry and screenshots stay in `.vibeproof/`.

## Quick start

Requires Node.js 18+.

**1. Install once** in the project you want to test:

```bash
npm i -D playwright
npx playwright install chromium
```

**2. Give the skill to your agent.** Copy this folder into your agent's skills directory, for example:

- Claude Code: `.claude/skills/vibeproof/`
- Codex: `~/.codex/skills/vibeproof/`
- Anything else: keep it in the repo and say *"Read vibeproof/SKILL.md and follow it."*

**3. Start your app** (e.g. on `http://localhost:3000`) and ask your agent:

> Prove the app works before we ship.

The agent runs the proof, fixes every blocker and error, re-runs until PASS, and reports what was broken.

### Or run it yourself

```bash
# your running dev server
node scripts/vibeproof.mjs --url http://localhost:3000

# a plain static folder (vibeproof serves it itself)
node scripts/vibeproof.mjs --dir examples/broken-demo
```

### See it work on the bundled demo

`examples/broken-demo` is a two-page fake SaaS landing page with ten deliberately planted bugs. Run it and watch vibeproof find them:

```
FAIL  1 blockers · 9 errors · 2 warnings · 2 page(s) · 4/4 controls clicked
  ERROR   console-error     /  Auth0 client id missing - falling back to anonymous mode (app.js:2)
  ERROR   http-error        /  HTTP 404 for /assets/hero.png
  ERROR   bad-text          /  visible text contains "undefined"
  ERROR   broken-image     /  image failed to render: assets/hero.png
  ERROR   overflow-mobile   /  page is 820px wide on a 390px viewport; widest: div.marquee (right:820px)
  ERROR   dead-control      /  button "Start free trial" did nothing when clicked
  BLOCKER pageerror-on-click / TypeError: Cannot read properties of undefined (reading 'track')
  ...
```

Every bug in `app.js` and `styles.css` is marked `BUG (on purpose)` with a comment. Fix them, re-run, and watch it turn PASS — a five-minute exercise that doubles as a tutorial for the skill.

## What you get

```
.vibeproof/
├─ report.md      # verdict, per-page table, checkbox list of issues, what to do next
├─ report.json    # the same data, machine-readable
└─ screens/
   ├─ home-desktop.png   home-mobile.png
   ├─ pricing-desktop.png pricing-mobile.png
   └─ …
```

`report.md` is written for agents as much as humans: every issue carries a stable code (`dead-control`, `overflow-mobile`, `bad-text`, …), the page, and the evidence; the checklist at the bottom tells the agent exactly how to close the loop.

## CLI

```
node scripts/vibeproof.mjs --url http://localhost:3000

  --url <url>        running app to test
  --dir <folder>     serve a static folder instead of --url
  --routes <a,b>     extra paths to visit (same-origin <a href> links are crawled anyway)
  --max-pages <n>    page cap (default 12)
  --clicks <n>       max controls clicked per page (default 15)
  --out <folder>     report folder (default .vibeproof)
  --headed           show the browser window
  --json             print the machine-readable result
```

Exit codes: `0` PASS · `1` FAIL · `2` couldn't run (bad args, missing Playwright, browser missing). That makes it usable as a pre-push or CI gate.

## How it works

1. Opens the start page and every same-origin link it can find (same-origin only, capped by `--max-pages`), plus anything in `--routes`.
2. On each page: records uncaught exceptions, `console.error`, failed requests and HTTP errors; checks visible text for `undefined`/`NaN`/`[object Object]` and placeholder copy; checks for broken images and controls without accessible names; screenshots at 1366px.
3. Switches to a 390×844 phone viewport, measures horizontal overflow and names the widest offender, screenshots again.
4. Reloads and clicks each non-destructive control one at a time (fresh page each time, so one click can't poison the next), watching for navigation, DOM mutations, dialogs, network requests and new errors. A control that produces none of those is reported as a **dead control**.
5. Rebuilds `report.md` / `report.json`, prints the verdict, exits `0` or `1`.

## Limits (read these)

- It is a smoke test, not a replacement for unit or end-to-end tests. It proves the app is clickable and honest on load; it does not know your business rules.
- Logged-in areas are not tested unless the page is reachable without auth. Add auth support yourself if you need it.
- Destructive/monetary controls are skipped by label; a mislabeled destructive button would still be clicked. Review the "skipped" count in the report.
- Flows that need more than ~0.8s after a click to show any effect can be reported as dead controls. Slow async buttons are the one place to double-check by hand.
- No external link checking, no visual-diffing, no accessibility audit beyond missing names.

## Files

```
SKILL.md                  # the agent skill: when to use it, workflow, fix loop, rules
scripts/vibeproof.mjs     # the browser engine (one file, Playwright as the only dependency)
examples/broken-demo/     # two-page demo with planted bugs, for testing and learning
LICENSE                   # MIT
```

## License

MIT — see [LICENSE](LICENSE). Use it, fork it, ship it.
