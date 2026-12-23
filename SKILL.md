---
name: vibeproof
description: Prove that a vibecoded web app actually works before shipping. Use when the user says "prove it", "verify my app", "test my vibe-coded app", "check if it works", "验收一下", "ship it?", or after finishing any web feature. Drives the running app in a real browser, clicks every control, and reports console errors, uncaught errors, unhandled promise rejections, dead buttons, broken images, placeholder data, empty links, duplicate ids and mobile overflow as a PASS/FAIL receipt (report.md + report.html + report.json), then fixes the failures until it passes.
---

# vibeproof

You can't ship what you haven't clicked. vibeproof is a closing checklist that runs in a real browser: it proves a web app works, or gives you the exact list of what doesn't.

## When to use

- After any change to a web app, before the user says "done" or "ship it".
- When the user asks "does it actually work?", "prove it", "验收一下", "帮我测一下".
- Before sharing a demo link with anyone.

Do not use it to replace unit tests or to load-test. It is a smoke test that a real person would do: click everything, look at every screen, read the console.

## Requirements

- Node.js 20+ (Playwright 1.66 requires Node 20+).
- Run it with `npx --yes vibeproof-cli` (no install needed), or `npm i -D vibeproof-cli` in the project. Playwright's Chromium must be available; if it is missing run `npx playwright install chromium`.
- Inside the vibeproof repo itself you can run `node scripts/vibeproof.mjs` instead of `npx --yes vibeproof-cli`; both take the same flags.

## Workflow

1. **Start the app** (dev server or static server) and note its URL, e.g. `http://localhost:3000`. If the project is a static folder with no server, you can pass the folder instead and vibeproof serves it itself.
2. **Run the proof** from the project root:

   ```bash
   npx --yes vibeproof-cli --url http://localhost:3000 --max-pages 12 --clicks 15
   # or for a plain static folder:
   npx --yes vibeproof-cli --dir ./public
   ```

   Useful flags: `--routes /,/pricing` (extra paths), `--baseline .vibeproof/report.json` (mark fixed / new / still present against the previous run), `--storage-state auth.json` (logged-in pages — capture one with `npx --yes vibeproof-cli auth --url <login page> --out auth.json`), `--cookie "n=v"` / `--header "Name: Value"` / `--basic-auth user:pass` (quick auth), `--expect checks.json` (business-logic assertions: steps + expect text / url / request — see README), `--fail-on warn` (strict gate), `--ci` (GitHub Actions annotations + job summary), `--out .vibeproof`, `--headed`, `--json`, `--no-html`, `--version`.
3. **Read `.vibeproof/report.md`** (or open `.vibeproof/report.html`, a single-file visual receipt with screenshots embedded). Exit code `0` = PASS; `1` = FAIL (there are blockers or errors, or warnings under `--fail-on warn`). Never claim the app works when the report says FAIL.
4. **If FAIL: fix, don't explain.** For each `blocker` and `error` in the report:
   - find the cause in the source (the report includes the page, the selector or console text);
   - fix the root cause in the app, not the test (never silence `console.error`, never swallow an unhandled rejection with an empty `.catch(() => {})`, never delete a control that should exist just to make the report green — only remove a control if it is genuinely not supposed to exist yet);
   - re-run vibeproof. Repeat until the verdict is PASS.
5. **Report back with evidence**: paste the verdict line, the number of pages and controls clicked, and the clickable paths to `.vibeproof/report.md`, `.vibeproof/report.html` and the screenshot folder. If you fixed things, list what was broken and what you changed. On a re-run, mention the baseline diff (fixed / new / still present).
6. `warn` items (placeholder copy, unlabeled icon buttons, empty links, duplicate ids, desktop overflow) do not block the pass. Fix the cheap ones and list the rest as known rough edges for the user.

## What it checks

| Severity | Check |
|---|---|
| blocker | Uncaught exception on load (`pageerror`) or during any click (`pageerror-on-click`) |
| error | `console.error` output, failed network requests, HTTP >= 400 responses |
| error | Dead control: a button or `role=button` that does nothing when clicked (no navigation, scroll, DOM change, dialog, clipboard write, request, or error within ~1.5s) |
| error | Unhandled promise rejection on load or after a click (`unhandled-rejection`) |
| error | Visible text contains `undefined`, `NaN`, `[object Object]` |
| error | Broken images, horizontal overflow on a 390px phone viewport |
| warn | Placeholder text (`lorem ipsum`, `TODO`, `example.com`, `John Doe`, `Coming soon`) |
| warn | Icon-only buttons or links with no accessible name, links that go nowhere (`href="#"`/`javascript:`) |
| warn | Duplicate `id` attributes, desktop horizontal overflow, blank-looking pages |
| warn | Third-party requests, HTTP ≥ 400 responses or images that fail off-origin (`third-party-request-failed`, `third-party-http-error`, `third-party-image`); same-origin failures stay errors |

Controls whose label looks destructive or monetary (`delete`, `remove`, `logout`, `sign out`, `buy`, `pay`, `checkout`, `purchase`, `submit`) are **never clicked**; they are listed as skipped in the report. Submit buttons on forms that fail native validation are skipped too (`form invalid`), and in-flight requests cancelled by navigation (`net::ERR_ABORTED`) are not reported as failures. Scroll-to and copy buttons count as working effects.

## Rules

- The app must be running (or passed with `--dir`) before you run the script. If the port is closed, start the dev server first; don't report a connection error as an app bug.
- Report the truth: if the verdict is FAIL, the user hears FAIL first.
- Keep `.vibeproof/` out of git (it is ignored in this repo).
- Screenshots are saved for desktop (1366px) and mobile (390px) for every page — look at them yourself when a layout issue is reported, and attach or mention the paths. `report.html` already embeds them.
- `report.md` / `report.json` / `report.html` are overwritten on every run; pass `--out` to keep a separate copy, or copy `report.json` aside before fixing if you want a baseline to compare against.
- vibeproof cannot infer business rules. When an outcome matters (an order must be created, a POST must return 2xx), write an `--expect` check instead of trusting a button that merely "reacted". It tests web apps only (Chromium); native apps and mini-programs are out of scope.
- Logged-in areas need a session: `auth --out auth.json` then `--storage-state auth.json` (or `--cookie` / `--header` / `--basic-auth`). An `auth-wall` warning means the page looks like a login screen and the protected area was not tested.
