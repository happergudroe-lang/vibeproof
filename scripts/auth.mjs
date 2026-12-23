/**
 * vibeproof auth — capture a logged-in browser session for vibeproof.
 *
 * Opens a real (headed) Chromium window at your login page, lets you sign in
 * (or waits a fixed number of seconds), then saves Playwright's storageState
 * (cookies + localStorage) so `vibeproof --storage-state auth.json` can test
 * pages behind the login.
 *
 * Usage:
 *   vibeproof auth --url http://localhost:3000/login --out auth.json
 *   vibeproof auth --url http://localhost:3000/login --out auth.json --wait 30
 *   vibeproof auth --url http://localhost:3000/login --out auth.json --wait 2 --headless
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
const VERSION = PKG.version || '0.0.0';

function usage() {
  return `vibeproof ${VERSION} — capture a logged-in session for --storage-state

  vibeproof auth --url <login page> [--out auth.json] [--wait <seconds>] [--headless]

  --url <url>       page to open (your app's login page)
  --out <file>      where to write Playwright storageState JSON (default: auth.json)
  --wait <seconds>  save automatically after N seconds (default: wait until you press Enter)
  --headless        do not open a window (only useful with --wait for scripted setups)
  -h, --help        this text

  Then run: vibeproof --url http://localhost:3000 --storage-state auth.json

  The state file contains cookies and localStorage tokens for your app — treat it
  like a password and keep it out of git.`;
}

function parse(argv) {
  const a = { url: '', out: 'auth.json', wait: 0, headless: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => { const v = argv[++i]; if (v === undefined) fail(`missing value for ${k}`); return v; };
    if (k === '--url') a.url = next();
    else if (k === '--out' || k === '-o') a.out = next();
    else if (k === '--wait') { a.wait = Number(next()); if (!Number.isFinite(a.wait) || a.wait < 0) fail('--wait expects seconds >= 0'); }
    else if (k === '--headless') a.headless = true;
    else if (k === '-h' || k === '--help') a.help = true;
    else fail(`unknown option for auth: ${k}`);
  }
  return a;
}

function fail(msg) { console.error(`vibeproof: ${msg}`); process.exit(2); }

function loadPlaywright() {
  const bases = [path.join(process.cwd(), 'package.json'), path.join(PKG_ROOT, 'package.json')];
  for (const p of (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)) bases.push(path.join(p, 'noop.js'));
  for (const b of bases) {
    try { return createRequire(b)('playwright'); } catch { /* next */ }
  }
  return null;
}

export async function runAuthCommand(argv) {
  const a = parse(argv);
  if (a.help) { console.log(usage()); return 0; }
  if (!a.url) fail('pass --url <login page> (e.g. http://localhost:3000/login)');
  let startUrl;
  try { startUrl = new URL(a.url).href; } catch { fail(`--url is not a valid URL: ${a.url}`); }
  const pw = loadPlaywright();
  if (!pw) fail('Playwright is not installed. Run: npm i -D vibeproof-cli && npx playwright install chromium');
  let browser;
  try { browser = await pw.chromium.launch({ headless: a.headless }); }
  catch (e) { fail(`could not launch Chromium. Run "npx playwright install chromium" and try again.\n${String(e.message).split('\n')[0]}`); }
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(e => {
    console.error(`vibeproof: warning — could not fully load ${startUrl}: ${String(e.message).split('\n')[0]}`);
  });
  if (a.wait > 0) {
    console.log(`vibeproof auth: waiting ${a.wait}s for you to sign in…`);
    await page.waitForTimeout(a.wait * 1000);
  } else if (!a.headless) {
    if (!process.stdin.isTTY) {
      await browser.close().catch(() => {});
      fail('stdin is not interactive — pass --wait <seconds> to save automatically after N seconds');
    }
    console.log('vibeproof auth: a browser window is open. Sign in there, then press Enter here to save the session.');
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      try { process.stdin.resume(); process.stdin.once('data', finish); process.stdin.once('end', finish); }
      catch { finish(); }
    });
  } else {
    await page.waitForTimeout(400);
  }
  const outPath = path.resolve(process.cwd(), a.out);
  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  try { await context.storageState({ path: outPath }); }
  catch (e) { console.error(`vibeproof: could not save session: ${String(e.message).split('\n')[0]}`); await browser.close().catch(() => {}); process.exit(2); }
  let cookies = 0, origins = 0;
  try { const st = JSON.parse(await fsp.readFile(outPath, 'utf8')); cookies = (st.cookies || []).length; origins = (st.origins || []).length; } catch { /* ignore */ }
  await browser.close().catch(() => {});
  console.log(`vibeproof auth: saved ${a.out} — ${cookies} cookie(s), ${origins} origin(s)`);
  console.log(`  next: vibeproof --url ${baseOf(startUrl)} --storage-state ${a.out}`);
  console.log('  note: the state file is a credential — keep it out of git (e.g. .vibeproof/ or .gitignore).');
  return 0;
}

function baseOf(u) { const x = new URL(u); return x.origin; }
