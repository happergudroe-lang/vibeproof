---
name: vibeproof
description: Prove that a vibecoded web app actually works before shipping. Use when the user says "prove it", "verify my app", "test my vibe-coded app", "check if it works", "验收一下", "ship it?", or after finishing any web feature. Drives the running app in a real browser, clicks every control, and reports console errors, dead buttons, broken links and images, fake placeholder data and mobile overflow as a PASS/FAIL report, then fixes the failures until it passes.
---

# vibeproof

You can't ship what you haven't clicked. vibeproof is a closing checklist that runs in a real browser: it proves a web app works, or gives you the exact list of what doesn't.

## When to use

- After any change to a web app, before the user says "done" or "ship it".
- When the user asks "does it actually work?", "prove it", "验收一下", "帮我测一下".
- Before sharing a demo link with anyone.

Do not use it to replace unit tests or to load-test. It is a smoke test that a real person would do: click everything, look at every screen, read the console.

## Requirements

- Node.js 18+.
- Playwright with Chromium available where the app lives:
  `npm i -D playwright && npx playwright install chromium`
  (If the project is not a Node project, install Playwright in any folder and set `NODE_PATH` to its `node_modules`.)

## Workflow

1. **Start the app** (dev server or static server) and note its URL, e.g. `http://localhost:3000`. If the project is a static folder with no server, you can pass the folder instead and vibeproof serves it itself.
2. **Run the proof** from the project root:

   ```bash
   node scripts/vibeproof.mjs --url http://localhost:3000 --max-pages 12 --clicks 15
   # or for a plain static folder:
   node scripts/vibeproof.mjs --dir ./public
   ```

   Useful flags: `--routes /,/pricing` (extra paths to visit), `--out .vibeproof` (report folder), `--headed` (watch it run), `--json` (machine-readable stdout).
3. **Read `.vibeproof/report.md`.** Exit code `0` = PASS; `1` = FAIL (there are blockers or errors). Never claim the app works when the report says FAIL.
4. **If FAIL: fix, don't explain.** For each `blocker` and `error` in the report:
   - find the cause in the source (the report includes the page, the selector or console text);
   - fix the root cause in the app, not the test (never silence `console.error` or delete a failing control just to make the report green — only remove a control if it is genuinely not supposed to exist yet);
   - re-run vibeproof. Repeat until the verdict is PASS.
5. **Report back with evidence**: paste the verdict line, the number of pages and controls clicked, and the clickable path to `.vibeproof/report.md` plus the screenshot folder. If you fixed things, list what was broken and what you changed.
6. `warn` items (placeholder copy, unlabeled icon buttons, desktop overflow) do not block the pass. Fix the cheap ones and list the rest as known rough edges for the user.

## What it checks

| Severity | Check |
|---|---|
| blocker | Uncaught exception on load or during any click |
| error | `console.error` output, failed network requests, HTTP >= 400 responses |
| error | Dead control: a button or `role=button` that does nothing when clicked (no navigation, no DOM change, no dialog, no request) |
| error | Visible text contains `undefined`, `NaN`, `[object Object]` |
| error | Broken images, horizontal overflow on a 390px phone viewport |
| warn | Placeholder text (`lorem ipsum`, `TODO`, `example.com`, `John Doe`, `Coming soon`) |
| warn | Icon-only buttons or links with no accessible name, desktop horizontal overflow |

Controls whose label looks destructive or monetary (`delete`, `remove`, `logout`, `sign out`, `buy`, `pay`, `checkout`, `purchase`, `submit`) are **never clicked**; they are listed as skipped in the report.

## Rules

- The app must be running (or passed with `--dir`) before you run the script. If the port is closed, start the dev server first; don't report a connection error as an app bug.
- Report the truth: if the verdict is FAIL, the user hears FAIL first.
- Keep `.vibeproof/` out of git (it is ignored in this repo).
- Screenshots are saved for desktop (1366px) and mobile (390px) for every page — look at them yourself when a layout issue is reported, and attach or mention the paths.
