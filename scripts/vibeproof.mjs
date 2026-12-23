#!/usr/bin/env node
/**
 * vibeproof — prove a vibecoded web app actually works before shipping it.
 *
 * Drives the app in a real Chromium browser, clicks every control, listens to
 * the console, watches the network, measures layout at phone width, and writes
 * a PASS/FAIL receipt to .vibeproof/:
 *   report.md    agent-facing checklist
 *   report.json  machine-readable result
 *   report.html  self-contained visual receipt (screenshots embedded)
 *   screens/     desktop (1366px) and mobile (390px) screenshots per page
 *
 * Usage:
 *   node scripts/vibeproof.mjs --url http://localhost:3000
 *   node scripts/vibeproof.mjs --dir ./public
 *   node scripts/vibeproof.mjs --url http://localhost:3000 --routes /,/pricing --json
 *
 * Exit codes: 0 = PASS, 1 = FAIL, 2 = bad usage/setup.
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
const VERSION = PKG.version || '0.0.0';

// ---------- args ----------
function parseArgs(argv) {
  const a = {
    url: '', dir: '', routes: [], maxPages: 12, clicks: 15, out: '.vibeproof',
    headed: false, json: false, help: false, version: false, html: true,
    baseline: '', storageState: '', ci: false, failOn: 'error',
    cookies: [], headers: [], basicAuth: '', expectFile: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => { const v = argv[++i]; if (v === undefined) fail(`missing value for ${k}`); return v; };
    if (k === '--url') a.url = next();
    else if (k === '--dir') a.dir = next();
    else if (k === '--routes') a.routes = next().split(',').map(s => s.trim()).filter(Boolean);
    else if (k === '--max-pages') a.maxPages = Math.max(1, parseInt(next(), 10) || 12);
    else if (k === '--clicks') a.clicks = Math.max(0, parseInt(next(), 10) || 0);
    else if (k === '--out') a.out = next();
    else if (k === '--baseline') a.baseline = next();
    else if (k === '--storage-state') a.storageState = next();
    else if (k === '--cookie') a.cookies.push(next());
    else if (k === '--header') a.headers.push(next());
    else if (k === '--basic-auth') a.basicAuth = next();
    else if (k === '--expect') a.expectFile = next();
    else if (k === '--fail-on') {
      const v = next();
      if (v !== 'error' && v !== 'warn') fail(`--fail-on expects "error" or "warn", got "${v}"`);
      a.failOn = v;
    }
    else if (k === '--headed') a.headed = true;
    else if (k === '--json') a.json = true;
    else if (k === '--ci') a.ci = true;
    else if (k === '--no-html') a.html = false;
    else if (k === '--version' || k === '-v') a.version = true;
    else if (k === '-h' || k === '--help') a.help = true;
    else fail(`unknown option: ${k}`);
  }
  return a;
}
function fail(msg) { console.error(`vibeproof: ${msg}`); process.exit(2); }

// ---------- auth session helper subcommand ----------
if (process.argv[2] === 'auth') {
  const { runAuthCommand } = await import('./auth.mjs');
  process.exit(await runAuthCommand(process.argv.slice(3)));
}

// ---------- skill installer subcommand (no browser needed) ----------
if (process.argv[2] === 'skill') {
  const { runSkillCommand } = await import('./skills.mjs');
  process.exit(await runSkillCommand(process.argv.slice(3)));
}

const args = parseArgs(process.argv.slice(2));
if (args.version) { console.log(`vibeproof ${VERSION}`); process.exit(0); }
if (args.help) {
  console.log(`vibeproof ${VERSION} — prove your vibecoded web app actually works

  --url <url>            running app to test, e.g. http://localhost:3000
  --dir <folder>         serve a static folder instead of using --url
  --routes <a,b>         extra paths to visit (crawled links are added automatically)
  --max-pages <n>        page cap (default 12)
  --clicks <n>           max controls clicked per page (default 15)
  --out <folder>         where the receipt and screenshots go (default .vibeproof)
  --baseline <json>      previous report.json — mark issues fixed / new / still failing
  --storage-state <file> Playwright storageState JSON (cookies + localStorage) for logged-in pages
  --cookie "n=v"         cookie sent to the app origin (repeatable)
  --header "Name: Value" extra HTTP header (repeatable), e.g. Authorization: Bearer …
  --basic-auth user:pass HTTP Basic auth header
  --expect <file.json>   business-logic checks: click/fill steps + expect text / url / request
  --fail-on <level>      "error" (default) fails on blocker + error; "warn" also fails on warnings
  --ci                   emit GitHub Actions annotations + job summary
  --no-html              skip the self-contained report.html
  --headed               show the browser window
  --json                 print the machine-readable result to stdout
  --version, -v          print the version
  -h, --help             this text

Logged-in pages (without a browser):
  vibeproof auth --url <login page> [--out auth.json] [--wait <seconds>] [--headless]
  vibeproof ... --storage-state auth.json   (or --cookie / --header / --basic-auth)

Agent Skill (install without a browser):
  vibeproof skill install [--target all|auto|claude,codex,...] [--scope user|project]
                          [--project-dir .] [--source <file|url>] [--dry-run] [--json]
  vibeproof skill list [--json]
  Supported targets: ${'claude, codex, cursor, windsurf, cline, gemini, copilot, opencode'}

Exit code 0 = PASS, 1 = FAIL, 2 = could not run.`);
  process.exit(0);
}
if (!args.url && !args.dir) fail('pass --url <url> of the running app, or --dir <static folder>');

// ---------- baseline (read before launching the browser) ----------
let prevReport = null;
if (args.baseline) {
  const bp = path.resolve(process.cwd(), args.baseline);
  try { prevReport = JSON.parse(await fsp.readFile(bp, 'utf8')); }
  catch (e) { fail(`could not read baseline "${args.baseline}": ${e.message.split('\n')[0]}`); }
  if (!prevReport || !Array.isArray(prevReport.issues)) fail(`baseline "${args.baseline}" is not a vibeproof report.json`);
}
if (args.storageState) {
  const sp = path.resolve(process.cwd(), args.storageState);
  if (!fs.existsSync(sp)) fail(`storage state file not found: ${args.storageState}`);
}

// ---------- auth inputs & business checks (validated before the browser starts) ----------
const extraHeaders = {};
for (const hline of args.headers) {
  const i = hline.indexOf(':');
  if (i < 1) fail(`--header expects "Name: Value", got "${hline}"`);
  extraHeaders[hline.slice(0, i).trim()] = hline.slice(i + 1).trim();
}
if (args.basicAuth) {
  if (!args.basicAuth.includes(':')) fail('--basic-auth expects user:password');
  extraHeaders.Authorization = 'Basic ' + Buffer.from(args.basicAuth, 'utf8').toString('base64');
}
const authCookies = args.cookies.map((c) => {
  const i = c.indexOf('=');
  if (i < 1) fail(`--cookie expects "name=value", got "${c}"`);
  return { name: c.slice(0, i).trim(), value: c.slice(i + 1) };
});
let expectSpec = null;
if (args.expectFile) {
  const ep = path.resolve(process.cwd(), args.expectFile);
  let raw;
  try { raw = JSON.parse(await fsp.readFile(ep, 'utf8')); }
  catch (e) { fail(`could not read --expect "${args.expectFile}": ${e.message.split('\n')[0]}`); }
  const checks = Array.isArray(raw) ? raw : raw && Array.isArray(raw.checks) ? raw.checks : null;
  if (!checks || !checks.length) fail(`--expect "${args.expectFile}" must be an array of checks or { "checks": [ ... ] }`);
  checks.forEach((c, idx) => {
    if (!c || typeof c !== 'object') fail(`--expect check #${idx + 1} must be an object`);
    if (!c.expect || typeof c.expect !== 'object') fail(`--expect check #${idx + 1} ("${c.name || ''}") needs an "expect" object`);
    if (c.steps !== undefined && !Array.isArray(c.steps)) fail(`--expect check #${idx + 1}: "steps" must be an array`);
    if (c.expect.request !== undefined) {
      for (const r of [].concat(c.expect.request).filter(Boolean)) {
        if (typeof r !== 'object') fail(`--expect check #${idx + 1}: "expect.request" items must look like { "method": "POST", "url": "/api/orders", "status": 201 }`);
      }
    }
  });
  expectSpec = { file: args.expectFile, checks };
}

// ---------- playwright ----------
function loadPlaywright() {
  const bases = [path.join(process.cwd(), 'package.json'), path.join(PKG_ROOT, 'package.json')];
  for (const p of (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)) bases.push(path.join(p, 'noop.js'));
  for (const b of bases) {
    try { return createRequire(b)('playwright'); } catch { /* next */ }
  }
  return null;
}
const pw = loadPlaywright();
if (!pw) {
  console.error(`vibeproof: playwright is not installed where this script can see it.
Run this once in your project (or any folder), then try again:

  npm i -D playwright
  npx playwright install chromium

If you installed it somewhere else, set NODE_PATH to that node_modules folder.`);
  process.exit(2);
}

// ---------- tiny static server for --dir ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2' };
function serveDir(dir) {
  const root = path.resolve(dir);
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://x');
      let rel = decodeURIComponent(u.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const file = path.normalize(path.join(root, rel));
      if (!file.startsWith(root)) { res.writeHead(403).end('forbidden'); return; }
      let st = await fsp.stat(file).catch(() => null);
      let target = file;
      if (st && st.isDirectory()) { target = path.join(file, 'index.html'); st = await fsp.stat(target).catch(() => null); }
      if (!st) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
      fs.createReadStream(target).pipe(res);
    } catch (e) { res.writeHead(500).end(String(e)); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

// ---------- helpers ----------
const IGNORE_CONSOLE = [/^Failed to load resource/i, /favicon/i, /Download the React DevTools/i, /React DevTools/i, /\[vite\] connect/i];
const DANGEROUS = /(delete|remove|erase|reset|clear all|log\s?out|sign\s?out|buy|checkout|purchase|\bpay\b|place order|send|publish|deploy|unsubscribe|cancel (plan|subscription))/i;
const DEAD_WAIT_MS = 1500;
const DEAD_STEP_MS = 75;
const SEV_LABEL = { blocker: 'BLOCKER', error: 'ERROR', warn: 'warn' };
const SEV_ORDER = { blocker: 0, error: 1, warn: 2 };

const esc = s => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const escHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const normDetail = s => String(s).replace(/https?:\/\/(?:127\.0\.0\.1|localhost):\d+/g, 'http://127.0.0.1:PORT');
const issueKey = i => `${i.page}|${i.code}|${normDetail(i.detail)}`;
const ghEscape = s => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const SHORT = (s, n = 160) => (s.length > n ? s.slice(0, n) + '…' : s);

function slugOf(p) {
  const s = p.replace(/^\/+/, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'home';
}
function normPath(p) {
  try {
    const u = new URL(p, 'http://x');
    let out = u.pathname || '/';
    if (out.endsWith('/index.html')) out = out.slice(0, -'index.html'.length) || '/';
    if (out.length > 1) out = out.replace(/\/+$/, '');
    return out + u.search;
  } catch { return null; }
}

// ---------- main ----------
const startedAt = new Date();
const outDir = path.resolve(process.cwd(), args.out);
const shotDir = path.join(outDir, 'screens');
await fsp.mkdir(shotDir, { recursive: true });

let server = null;
let base = args.url;
if (args.dir) {
  const s = await serveDir(args.dir);
  server = s.server; base = s.base;
}
base = base.replace(/\/+$/, '');

let browser;
try {
  browser = await pw.chromium.launch({ headless: !args.headed });
} catch (e) {
  console.error(`vibeproof: could not launch Chromium. Run "npx playwright install chromium" and try again.\n${e.message.split('\n')[0]}`);
  process.exit(2);
}

const ctxOptions = { viewport: { width: 1366, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] };
if (args.storageState) ctxOptions.storageState = path.resolve(process.cwd(), args.storageState);
if (Object.keys(extraHeaders).length) ctxOptions.extraHTTPHeaders = extraHeaders;
const context = await browser.newContext(ctxOptions);
if (authCookies.length) await context.addCookies(authCookies.map((c) => ({ ...c, url: base + '/' })));

// Capture unhandled promise rejections (Playwright's pageerror does not
// guarantee them across browsers) into a per-document array we can read back.
await context.addInitScript(() => {
  window.__vpRejections = [];
  window.__vpClip = 0;
  try { window.addEventListener('copy', () => { window.__vpClip++; }); } catch { /* ignore */ }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      const orig = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = (t) => orig(t).then((r) => { window.__vpClip++; return r; });
    }
  } catch { /* ignore */ }
  window.addEventListener('unhandledrejection', (e) => {
    try {
      const r = e.reason;
      const msg = r && typeof r === 'object'
        ? `${r.name || 'Error'}: ${r.message || String(r)}`
        : `Unhandled rejection: ${String(r)}`;
      window.__vpRejections.push(msg);
    } catch { /* ignore */ }
  });
});

const page = await context.newPage();
page.setDefaultTimeout(8000);

const bucket = { consoleErrors: [], pageErrors: [], failed: [], bad: [] };
let reqCount = 0;
let dialogMsg = null;

page.on('console', msg => {
  if (msg.type() !== 'error') return;
  const text = msg.text() || '';
  if (IGNORE_CONSOLE.some(r => r.test(text))) return;
  const loc = msg.location();
  bucket.consoleErrors.push(loc && loc.url ? `${text} (${loc.url}:${loc.lineNumber ?? 0})` : text);
});
page.on('pageerror', err => bucket.pageErrors.push(`${err.name || 'Error'}: ${err.message}`));
const IGNORE_FAILURES = [/net::ERR_ABORTED/i];
page.on('requestfailed', req => {
  const u = req.url();
  if (u.startsWith('data:') || u.startsWith('blob:')) return;
  const err = req.failure()?.errorText || 'failed';
  // Navigations and Next.js/SPA prefetches routinely cancel in-flight requests;
  // ERR_ABORTED is not a broken resource.
  if (IGNORE_FAILURES.some(r => r.test(err))) return;
  bucket.failed.push({ method: req.method(), url: u, error: err });
});
page.on('response', res => {
  if (res.status() >= 400) bucket.bad.push({ url: res.url(), status: res.status() });
});
page.on('request', () => { reqCount++; });
page.on('dialog', async d => { dialogMsg = d.message() || d.type(); try { await d.dismiss(); } catch { /* already gone */ } });

const issues = [];
const pagesReport = [];
function add(sev, code, pagePath, detail) { issues.push({ severity: sev, code, page: pagePath, detail }); }

const origin = new URL(base).origin;
const sameOriginUrl = (u) => { try { const abs = new URL(u, base); return abs.protocol !== 'data:' && abs.protocol !== 'blob:' && abs.origin === origin; } catch { return false; } };
const queue = [];
const seen = new Set();
function enqueue(p) {
  const n = normPath(p);
  if (!n || seen.has(n)) return;
  if (queue.length >= args.maxPages * 2) return;
  seen.add(n); queue.push(n);
}
enqueue('/');
for (const r of args.routes) enqueue(r.startsWith('/') ? r : `/${r}`);

const LINK_EXT = /\.(pdf|zip|png|jpe?g|gif|svg|webp|mp4|mp3|rar|dmg|exe|apk|csv|xlsx?|docx?)$/i;

async function gotoPage(p) {
  const load = { consoleErrors: bucket.consoleErrors.length, pageErrors: bucket.pageErrors.length, failed: bucket.failed.length, bad: bucket.bad.length };
  await page.goto(base + p, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 3500 }).catch(() => {});
  await page.waitForTimeout(350);
  return load;
}

async function snapshotOverflow() {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const docW = document.documentElement.scrollWidth;
    if (docW <= vw + 1) return null;
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      if (r.right > vw + 1 || r.left < -1) {
        const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
        out.push({ sel: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls}`, left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) });
      }
    }
    out.sort((a, b) => b.right - a.right);
    return { vw, docW, offenders: out.slice(0, 4) };
  }).catch(() => null);
}

async function inspect(p, isMobile) {
  const overflow = await snapshotOverflow();
  if (overflow) {
    const detail = `page is ${overflow.docW}px wide on a ${overflow.vw}px viewport` + (overflow.offenders.length ? `; widest: ${overflow.offenders.map(o => `${o.sel} (right:${o.right}px)`).join(', ')}` : '');
    add(isMobile ? 'error' : 'warn', isMobile ? 'overflow-mobile' : 'overflow-desktop', p, detail);
  }
}

let totalClicks = 0, totalSkipped = 0, totalControls = 0;

while (queue.length && pagesReport.length < args.maxPages) {
  const p = queue.shift();
  const slug = slugOf(p);
  const pageRec = { path: p, title: '', httpStatus: null, controls: 0, clicked: 0, skipped: 0, skippedControls: [], issues: 0 };
  pagesReport.push(pageRec);

  // --- load at desktop width ---
  await page.setViewportSize({ width: 1366, height: 900 });
  const before = await gotoPage(p);
  const resp = await page.evaluate(() => ({ title: document.title || '', url: location.href, textLen: (document.body?.innerText || '').trim().length })).catch(() => null);

  if (!resp) { add('blocker', 'unreachable', p, `page did not load at ${base + p}`); continue; }
  pageRec.title = (resp.title || '').slice(0, 80);

  // --- login / auth wall heuristic ---
  const wall = await page.evaluate(() => {
    const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const password = [...document.querySelectorAll('input[type="password"]')].some(vis);
    const path = location.pathname.toLowerCase();
    const looksLikeLogin = /(^|\/)(login|signin|sign-in|signup|register|auth|account)(\/|$)/.test(path);
    return { password, looksLikeLogin, where: location.pathname + location.search };
  }).catch(() => null);
  if (wall && (wall.password || wall.looksLikeLogin)) {
    pageRec.authWall = true;
    const hasAuth = Boolean(args.storageState || authCookies.length || Object.keys(extraHeaders).length);
    add('warn', 'auth-wall', p, `looks like a login/auth page (${wall.password ? 'visible password field' : 'login URL'} at ${wall.where})` +
      (hasAuth ? ' even with the auth state supplied — it may not cover this origin' : '') +
      `; login-protected areas are not tested by default. Capture a session with "vibeproof auth --url <login page> --out auth.json" and pass --storage-state auth.json, or use --cookie / --header / --basic-auth`);
  }

  // --- uncaught rejections during load (read first so pageerror can be deduped against them) ---
  const seenRejections = new Set();
  const loadRejections = await page.evaluate(() => window.__vpRejections || []).catch(() => []);
  const loadRejectionSet = new Set(loadRejections);

  // --- errors during load ---
  for (const e of bucket.pageErrors.slice(before.pageErrors)) {
    if (loadRejectionSet.has(e)) continue; // reported once below as unhandled-rejection
    add('blocker', 'pageerror', p, e);
  }
  for (const e of bucket.consoleErrors.slice(before.consoleErrors)) add('error', 'console-error', p, e);
  for (const f of bucket.failed.slice(before.failed)) {
    if (/favicon\.ico/i.test(f.url)) continue;
    if (sameOriginUrl(f.url)) add('error', 'request-failed', p, SHORT(`${f.method} ${f.url} — ${f.error}`, 220));
    else add('warn', 'third-party-request-failed', p, SHORT(`${f.method} ${f.url} — ${f.error}`, 220));
  }
  for (const b of bucket.bad.slice(before.bad)) {
    const rel = b.url.replace(origin, '') || b.url;
    if (/favicon\.ico/i.test(b.url)) {
      if (sameOriginUrl(b.url)) add('warn', 'favicon-404', p, 'favicon.ico is missing');
      continue;
    }
    if (sameOriginUrl(b.url)) add('error', 'http-error', p, `HTTP ${b.status} for ${SHORT(rel)}`);
    else add('warn', 'third-party-http-error', p, `HTTP ${b.status} for ${SHORT(b.url)}`);
  }

  // --- unhandled promise rejections during load ---
  for (const e of loadRejections) {
    if (seenRejections.has(e)) continue;
    seenRejections.add(e);
    add('error', 'unhandled-rejection', p, e);
  }

  // --- content checks (desktop) ---
  const dom = await page.evaluate(() => {
    const vis = el => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
    };
    const nameOf = el => (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.value || '').replace(/\s+/g, ' ').trim();
    const cssPath = el => {
      if (el.id) return `${el.tagName.toLowerCase()}#${el.id}`;
      const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
      return el.tagName.toLowerCase() + cls;
    };

    const text = (document.body?.innerText || '').replace(/\n{2,}/g, '\n');
    const images = [...document.images].filter(i => i.currentSrc && i.complete && i.naturalWidth === 0).map(i => i.currentSrc || i.src || i.getAttribute('src') || '');

    const controls = [...document.querySelectorAll('button,[role="button"],summary,input[type="submit"],input[type="button"]')].filter(vis);
    const unlabeled = controls.filter(el => !nameOf(el) && !el.querySelector('img[alt]:not([alt=""])') && !el.querySelector('svg title')).map(cssPath);

    const links = [...document.querySelectorAll('a[href]')].filter(vis);
    const unlabeledLinks = links.filter(a => !nameOf(a) && !a.querySelector('img[alt]:not([alt=""])')).map(cssPath);
    const emptyLinks = links.filter(a => { const h = (a.getAttribute('href') || '').trim(); return h === '' || h === '#' || /^javascript:/i.test(h); }).map(a => (nameOf(a) || cssPath(a)).slice(0, 24));

    const idCounts = new Map();
    for (const el of document.querySelectorAll('[id]')) idCounts.set(el.id, (idCounts.get(el.id) || 0) + 1);
    const dupIds = [...idCounts.entries()].filter(([, n]) => n > 1).map(([id, n]) => `#${id} ×${n}`);

    const hrefs = [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href') || '');
    return { text, images, controls: controls.length, unlabeled, unlabeledLinks, emptyLinks, dupIds, hrefs };
  }).catch(() => null);

  if (dom) {
    const text = dom.text || '';
    // bad tokens
    const badTokens = [];
    if (/\bundefined\b/.test(text)) badTokens.push('undefined');
    if (/\bNaN\b/.test(text)) badTokens.push('NaN');
    if (/\[object Object\]/.test(text)) badTokens.push('[object Object]');
    if (badTokens.length) add('error', 'bad-text', p, `visible text contains ${badTokens.map(t => `"${t}"`).join(', ')}`);

    // placeholder / fake content
    const fake = [];
    if (/lorem ipsum/i.test(text)) fake.push('lorem ipsum');
    if (/\bTODO\b/.test(text)) fake.push('TODO');
    if (/\bexample\.com\b/i.test(text)) fake.push('example.com');
    if (/\b(John|Jane) Doe\b/.test(text)) fake.push('John/Jane Doe');
    if (/coming soon/i.test(text)) fake.push('Coming soon');
    if (fake.length) add('warn', 'placeholder-text', p, `placeholder copy is visible to users: ${fake.join(', ')}`);

    if (text.trim().length < 20) add('warn', 'blank-page', p, 'page renders almost no text — it may be a blank screen or stuck behind a spinner');

    const localBroken = dom.images.filter(src => sameOriginUrl(src) || /^data:/i.test(src));
    const foreignBroken = dom.images.filter(src => !sameOriginUrl(src) && !/^data:/i.test(src));
    for (const src of localBroken.slice(0, 6)) add('error', 'broken-image', p, `image failed to render: ${SHORT(src)}`);
    if (localBroken.length > 6) add('error', 'broken-image', p, `…and ${localBroken.length - 6} more broken images`);
    for (const src of foreignBroken.slice(0, 6)) add('warn', 'third-party-image', p, `third-party image failed to render: ${SHORT(src)}`);
    if (foreignBroken.length > 6) add('warn', 'third-party-image', p, `…and ${foreignBroken.length - 6} more third-party images failed`);

    if (dom.unlabeled.length) add('warn', 'unlabeled-control', p, `${dom.unlabeled.length} button(s) have no visible or accessible name: ${dom.unlabeled.slice(0, 4).join(', ')}`);
    if (dom.unlabeledLinks.length) add('warn', 'unlabeled-link', p, `${dom.unlabeledLinks.length} link(s) have no visible or accessible name: ${dom.unlabeledLinks.slice(0, 4).join(', ')}`);
    if (dom.emptyLinks.length) add('warn', 'empty-link', p, `${dom.emptyLinks.length} link(s) go nowhere (href="#"/javascript:): ${dom.emptyLinks.slice(0, 4).join(', ')}`);
    if (dom.dupIds.length) add('warn', 'duplicate-id', p, `duplicate id attribute(s): ${dom.dupIds.slice(0, 4).join(', ')}`);

    // enqueue same-origin links
    for (const href of dom.hrefs) {
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) continue;
      if (/log\s?out|sign\s?out|delete|logout|signout/i.test(href)) continue;
      let u; try { u = new URL(href, base + p); } catch { continue; }
      if (u.origin !== origin) continue;
      if (LINK_EXT.test(u.pathname)) continue;
      enqueue(u.pathname + u.search);
    }
  }

  await inspect(p, false);
  await page.screenshot({ path: path.join(shotDir, `${slug}-desktop.png`), fullPage: true }).catch(() => {});

  // --- mobile viewport ---
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  await inspect(p, true);
  await page.screenshot({ path: path.join(shotDir, `${slug}-mobile.png`), fullPage: true }).catch(() => {});
  await page.setViewportSize({ width: 1366, height: 900 });

  // --- click sweep ---
  const reportedClick = new Set();
  const reportedAtLoad = new Set(bucket.consoleErrors.slice(before.consoleErrors));
  const targetUrl = base + p;
  const controls = (await page.evaluate(() => {
    const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
    const nameOf = el => (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.value || '').replace(/\s+/g, ' ').trim();
    return [...document.querySelectorAll('button,[role="button"],summary,input[type="submit"],input[type="button"]')].filter(vis).map(el => ({
      tag: el.tagName.toLowerCase(),
      label: nameOf(el).slice(0, 48) || '(no name)',
      raw: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}`,
    }));
  }).catch(() => [])) || [];

  pageRec.controls = controls.length;
  totalControls += controls.length;

  const toClick = controls.slice(0, args.clicks);
  for (const [idx, c] of toClick.entries()) {
    if (DANGEROUS.test(c.label)) { pageRec.skipped++; pageRec.skippedControls.push(c.label); totalSkipped++; continue; }

    // fresh page state for every click so one click can't poison the next
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(280);
    // pick the idx-th matching control in the fresh DOM
    const prepared = await page.evaluate((i) => {
      const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
      const list = [...document.querySelectorAll('button,[role="button"],summary,input[type="submit"],input[type="button"]')].filter(vis);
      const el = list[i];
      if (!el) return null;
      // A submit button on a form that fails HTML validation does nothing visible
      // when clicked with empty required fields — that is not a dead control.
      if (el.form && (el.type === 'submit' || (el.tagName === 'BUTTON' && el.type !== 'button' && el.type !== 'reset')) && !el.form.checkValidity()) {
        return { invalidForm: true };
      }
      el.setAttribute('data-vibeproof-target', '1');
      window.__vpMut = 0;
      if (window.__vpObs) window.__vpObs.disconnect();
      window.__vpObs = new MutationObserver(m => { window.__vpMut += m.length; });
      window.__vpObs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      return { invalidForm: false, href: el.getAttribute('href') || '', scrollY: Math.round(window.scrollY), clip: window.__vpClip || 0 };
    }, idx).catch(() => null);
    if (!prepared) continue;
    if (prepared.invalidForm) {
      pageRec.skipped++; pageRec.skippedControls.push(`${c.label} (form invalid)`); totalSkipped++;
      continue;
    }

    const snap = { errs: bucket.pageErrors.length, cons: bucket.consoleErrors.length, fails: bucket.failed.length, bad: bucket.bad.length, req: reqCount, scrollY: prepared.scrollY || 0, clip: prepared.clip || 0 };
    dialogMsg = null;
    let clickError = null;
    try {
      await page.click('[data-vibeproof-target="1"]', { timeout: 1500 });
    } catch (e) {
      clickError = String(e.message || e).split('\n')[0];
    }
    pageRec.clicked++; totalClicks++;

    if (clickError) {
      add('warn', 'unclickable', p, `control ${c.tag} "${c.label}" could not be clicked (covered or disabled): ${clickError}`);
      continue;
    }

    const readState = () => page.evaluate(() => ({ mut: window.__vpMut || 0, url: location.href, scrollY: Math.round(window.scrollY), clip: window.__vpClip || 0 })).catch(() => ({ mut: 0, url: '', scrollY: 0, clip: 0 }));
    let st = await readState();
    const effectNow = () => st.mut > 0 || st.url !== targetUrl || st.scrollY !== snap.scrollY || st.clip > snap.clip || dialogMsg !== null || reqCount > snap.req || bucket.pageErrors.length > snap.errs || bucket.consoleErrors.length > snap.cons;
    // Adaptive settle: bounce out as soon as there is an effect, otherwise wait up to 1.5s
    // so slow async controls are not falsely reported as dead.
    let waited = 0;
    while (waited < DEAD_WAIT_MS && !effectNow()) {
      await page.waitForTimeout(DEAD_STEP_MS);
      waited += DEAD_STEP_MS;
      st = await readState();
    }
    const noEffect = !effectNow();

    if (noEffect) {
      add('error', 'dead-control', p, `${c.tag} "${c.label}" did nothing when clicked (no navigation, DOM change, dialog, request or error after ~${(DEAD_WAIT_MS / 1000).toFixed(1)}s)`);
    }

    // errors that this click caused (compared against the state right before the click)
    const rejNow = await page.evaluate(() => window.__vpRejections || []).catch(() => []);
    const newRejections = rejNow.filter(e => !seenRejections.has(e));
    const newRejectionSet = new Set(newRejections);
    for (const e of bucket.pageErrors.slice(snap.errs)) {
      if (newRejectionSet.has(e)) continue; // reported once below as unhandled-rejection
      const key = `p|${e}`;
      if (!reportedClick.has(key)) { reportedClick.add(key); add('blocker', 'pageerror-on-click', p, e); }
    }
    for (const e of bucket.consoleErrors.slice(snap.cons)) {
      const key = `c|${e}`;
      if (!reportedClick.has(key) && !reportedAtLoad.has(e)) { reportedClick.add(key); add('error', 'console-error-on-click', p, e); }
    }
    for (const e of newRejections) {
      seenRejections.add(e);
      add('error', 'unhandled-rejection', p, `${e} (after clicking "${c.label}")`);
    }
  }
}

// ---------- business-logic checks (--expect) ----------
const checkResults = [];
function expectStatusOk(want, got) {
  if (want === undefined || want === null) return got >= 200 && got < 400;
  if (typeof want === 'number') return got === want;
  if (Array.isArray(want)) return want.some((w) => expectStatusOk(w, got));
  const m = /^(\d)xx$/i.exec(String(want));
  if (m) return String(got)[0] === m[1];
  return String(got) === String(want);
}
function expectRequestMatch(list, exp) {
  const e = typeof exp === 'string' ? { url: exp } : exp;
  const wantUrl = e.url ? String(e.url).replace(origin, '') : '';
  return list.some((r) => {
    if (e.method && r.method.toUpperCase() !== String(e.method).toUpperCase()) return false;
    if (wantUrl && !r.url.includes(wantUrl)) return false;
    return expectStatusOk(e.status, r.status);
  });
}
function describeExpectRequest(exp) {
  const e = typeof exp === 'string' ? { url: exp } : exp;
  return `${e.method ? String(e.method).toUpperCase() + ' ' : ''}${e.url || '*'} → ${e.status === undefined ? '2xx/3xx' : e.status}`;
}
if (expectSpec) {
  const cp = await context.newPage();
  cp.setDefaultTimeout(6000);
  let recorded = [];
  cp.on('response', (res) => {
    const req = res.request();
    recorded.push({ method: req.method(), url: res.url(), status: res.status() });
  });
  for (const chk of expectSpec.checks) {
    const name = String(chk.name || `${normPath(chk.path || '/')} check`);
    const chkPath = normPath(chk.path || '/');
    const exp = chk.expect || {};
    const failures = [];
    recorded = [];
    try {
      await cp.goto(base + chkPath, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch((e) => failures.push(`navigation failed: ${String(e.message).split('\n')[0]}`));
      await cp.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      await cp.waitForTimeout(250);
      for (const step of chk.steps || []) {
        if (step.goto) {
          const target = new URL(step.goto, base).href;
          await cp.goto(target, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch((e) => failures.push(`goto ${step.goto} failed: ${String(e.message).split('\n')[0]}`));
          await cp.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
        }
        if (step.fill) {
          const sel = step.fill.selector || step.fill;
          const val = step.fill.value ?? '';
          await cp.locator(sel).first().fill(String(val), { timeout: 4000 }).catch((e) => failures.push(`fill "${sel}" failed: ${String(e.message).split('\n')[0]}`));
        }
        if (step.click !== undefined) {
          const label = String(step.click);
          const exact = step.exact === true;
          const targets = step.selector
            ? [cp.locator(step.selector).first()]
            : [
                cp.getByRole('button', { name: label, exact }).first(),
                cp.getByRole('link', { name: label, exact }).first(),
                cp.getByText(label, { exact }).first(),
              ];
          let clicked = false; let lastErr = '';
          for (const loc of targets) {
            try { await loc.click({ timeout: 3500 }); clicked = true; break; }
            catch (e) { lastErr = String(e.message).split('\n')[0]; }
          }
          if (!clicked) failures.push(`click "${label}" failed: ${lastErr}`);
          await cp.waitForTimeout(step.waitMs ?? 300);
        } else if (step.waitMs) {
          await cp.waitForTimeout(step.waitMs);
        }
      }
      const wantReqs = [].concat(exp.request || []).filter(Boolean);
      if (wantReqs.length) {
        for (let w = 0; w < 24; w++) {
          if (wantReqs.every((r) => expectRequestMatch(recorded, r))) break;
          await cp.waitForTimeout(120);
        }
      } else {
        await cp.waitForTimeout(350);
      }
      const bodyText = await cp.locator('body').innerText().catch(() => '');
      for (const t of [].concat(exp.text || []).filter(Boolean)) {
        if (!bodyText.includes(String(t))) failures.push(`expected text not found: "${t}"`);
      }
      for (const t of [].concat(exp.notText || []).filter(Boolean)) {
        if (bodyText.includes(String(t))) failures.push(`unexpected text present: "${t}"`);
      }
      if (exp.url) {
        const want = String(exp.url);
        const got = cp.url();
        if (!got.includes(want) && !got.replace(origin, '').includes(want)) failures.push(`expected URL to include "${want}" (ended at ${got.replace(origin, '') || '/'})`);
      }
      for (const r of wantReqs) {
        if (!expectRequestMatch(recorded, r)) {
          const seen = recorded.slice(-6).map((o) => `${o.method} ${o.url.replace(origin, '') || '/'} → ${o.status}`).join(', ');
          failures.push(`expected request ${describeExpectRequest(r)} was not observed (${seen ? `observed: ${seen}` : 'no requests recorded'})`);
        }
      }
    } catch (e) {
      failures.push(`check crashed: ${String(e.message).split('\n')[0]}`);
    }
    const passed = failures.length === 0;
    checkResults.push({
      name, path: chkPath, passed, failures,
      requests: recorded.slice(-12).map((r) => ({ method: r.method, url: r.url.replace(origin, '') || '/', status: r.status })),
    });
    if (!passed) add('error', 'business-check-failed', chkPath, `${name}: ${failures.join('; ')}`);
  }
  await cp.close().catch(() => {});
}

// ---------- finalize ----------
await context.close().catch(() => {});
await browser.close().catch(() => {});
if (server) server.close();

const totals = { blocker: 0, error: 0, warn: 0 };
for (const i of issues) totals[i.severity] = (totals[i.severity] || 0) + 1;
const failing = args.failOn === 'warn' ? totals.blocker + totals.error + totals.warn : totals.blocker + totals.error;
const verdict = failing === 0 ? 'PASS' : 'FAIL';
const finishedAt = new Date();

for (const rec of pagesReport) rec.issues = issues.filter(i => i.page === rec.path).length;

const summary = {
  tool: 'vibeproof',
  version: VERSION,
  url: base,
  verdict,
  failOn: args.failOn,
  startedAt: startedAt.toISOString(),
  finishedAt: finishedAt.toISOString(),
  durationMs: finishedAt - startedAt,
  pagesChecked: pagesReport.length,
  controlsFound: totalControls,
  controlsClicked: totalClicks,
  controlsSkipped: totalSkipped,
  totals,
  issues,
  pages: pagesReport,
  ...(checkResults.length ? {
    checks: {
      file: expectSpec.file,
      total: checkResults.length,
      passed: checkResults.filter(c => c.passed).length,
      failed: checkResults.filter(c => !c.passed).length,
      results: checkResults,
    },
  } : {}),
  report: path.relative(process.cwd(), path.join(outDir, 'report.md')).replace(/\\/g, '/'),
};

// ---------- baseline diff ----------
if (prevReport) {
  const prevMap = new Map(prevReport.issues.map(i => [issueKey(i), i]));
  const curMap = new Map(issues.map(i => [issueKey(i), i]));
  const fixedIssues = prevReport.issues.filter(i => !curMap.has(issueKey(i)));
  const newIssues = issues.filter(i => !prevMap.has(issueKey(i)));
  const remaining = issues.filter(i => prevMap.has(issueKey(i)));
  summary.baseline = {
    path: args.baseline,
    verdict: prevReport.verdict ?? null,
    checkedAt: prevReport.finishedAt || prevReport.startedAt || null,
    totals: prevReport.totals || null,
    fixed: fixedIssues.length,
    new: newIssues.length,
    remaining: remaining.length,
    fixedIssues,
    newIssues,
  };
}

// ---------- markdown receipt ----------
const md = [];
md.push('# vibeproof report', '');
md.push(`**${verdict}** — ${totals.blocker} blocker · ${totals.error} error · ${totals.warn} warning`, '');
md.push(`- App: \`${base}\``);
md.push(`- Checked: ${finishedAt.toISOString().replace('T', ' ').slice(0, 19)} UTC · ${(summary.durationMs / 1000).toFixed(1)}s · vibeproof ${VERSION}`);
md.push(`- Pages: ${pagesReport.length} · controls found: ${totalControls} · clicked: ${totalClicks} · skipped (destructive/monetary): ${totalSkipped}`);
if (args.failOn === 'warn') md.push('- Gate: `--fail-on warn` (warnings fail the run too)');
md.push(`- Screenshots: \`${args.out.replace(/\\/g, '/')}/screens/\``, '');
md.push('| Page | Title | Controls | Clicked | Blockers | Errors | Warnings |', '|---|---|---:|---:|---:|---:|---:|');
for (const rec of pagesReport) {
  const pIssues = issues.filter(i => i.page === rec.path);
  const n = s => pIssues.filter(i => i.severity === s).length;
  md.push(`| \`${esc(rec.path)}\` | ${esc(rec.title || '—')} | ${rec.controls} | ${rec.clicked} | ${n('blocker')} | ${n('error')} | ${n('warn')} |`);
}
md.push('');
md.push(verdict === 'PASS'
  ? '> Verdict: nothing blocking was found. Warnings are polish items, not failures.'
  : '> Verdict: do not ship yet. Fix every BLOCKER and ERROR below, then run vibeproof again until the verdict is PASS.', '');

if (!issues.length) {
  md.push('## Issues', '', 'None. Every page loaded cleanly and every clicked control did something.', '');
} else {
  md.push('## Issues', '');
  const sorted = [...issues].sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
  for (const p of pagesReport.map(r => r.path)) {
    const list = sorted.filter(i => i.page === p);
    if (!list.length) continue;
    md.push(`### \`${p}\``, '');
    for (const i of list) md.push(`- [ ] **${SEV_LABEL[i.severity]}** \`${i.code}\` — ${esc(i.detail)}`);
    md.push('');
  }
}

if (summary.checks) {
  md.push('## Business checks', '');
  md.push(`- Assertions from \`--expect ${esc(summary.checks.file)}\`: **${summary.checks.passed}/${summary.checks.total}** passed`, '');
  for (const c of summary.checks.results) {
    if (c.passed) {
      md.push(`- [x] **${esc(c.name)}** — \`${esc(c.path)}\` — passed`);
    } else {
      md.push(`- [ ] **${esc(c.name)}** — \`${esc(c.path)}\` — **FAIL**`);
      for (const f of c.failures) md.push(`  - ${esc(f)}`);
    }
  }
  md.push('');
}

if (summary.baseline) {
  const bl = summary.baseline;
  md.push('## Compared to baseline', '');
  md.push(`- Baseline: \`${bl.path}\` — was **${bl.verdict || 'unknown'}** (${bl.totals ? `${bl.totals.blocker} blocker · ${bl.totals.error} error · ${bl.totals.warn} warning` : 'no totals'})`);
  md.push(`- Fixed: **${bl.fixed}** · New: **${bl.new}** · Still present: **${bl.remaining}**`, '');
  if (bl.fixedIssues.length) {
    md.push('### Fixed since baseline', '');
    for (const i of bl.fixedIssues) md.push(`- ~~**${SEV_LABEL[i.severity]}** \`${i.code}\`~~ — \`${i.page}\` — ${esc(i.detail)}`);
    md.push('');
  }
  if (bl.newIssues.length) {
    md.push('### New since baseline', '');
    for (const i of bl.newIssues) md.push(`- **${SEV_LABEL[i.severity]}** \`${i.code}\` — \`${i.page}\` — ${esc(i.detail)}`);
    md.push('');
  }
}

md.push('## Checklist for the agent', '');
if (verdict === 'FAIL') {
  md.push('1. Fix every **BLOCKER** first (crashes), then every **ERROR** (dead controls, console errors, failed requests, broken images, overflow on phones, bad text, unhandled rejections).');
  md.push('2. Fix the cause in the app — never silence the console, never delete a control that should exist, never widen the viewport.');
  md.push('3. Re-run: `node scripts/vibeproof.mjs ' + (args.dir ? `--dir ${args.dir}` : `--url ${base}`) + '` and repeat until verdict is PASS.');
  md.push('4. Tell the user what was broken and what you changed; list remaining warnings as known rough edges.');
} else {
  md.push('1. Report the PASS verdict with the numbers above and the report path.');
  md.push('2. Mention any remaining warnings as optional polish.');
}
md.push('');

await fsp.writeFile(path.join(outDir, 'report.json'), JSON.stringify(summary, null, 2));
await fsp.writeFile(path.join(outDir, 'report.md'), md.join('\n'));

// ---------- HTML receipt (single file, screenshots embedded) ----------
if (args.html) {
  const shotData = async (slug, kind) => {
    try {
      const buf = await fsp.readFile(path.join(shotDir, `${slug}-${kind}.png`));
      return `data:image/png;base64,${buf.toString('base64')}`;
    } catch { return null; }
  };
  const pageShots = [];
  for (const rec of pagesReport) {
    const slug = slugOf(rec.path);
    pageShots.push({ rec, desktop: await shotData(slug, 'desktop'), mobile: await shotData(slug, 'mobile') });
  }
  const html = buildHtml({ summary, totals, pagesReport, issues, baseline: summary.baseline || null, pageShots, args });
  await fsp.writeFile(path.join(outDir, 'report.html'), html);
  summary.html = path.relative(process.cwd(), path.join(outDir, 'report.html')).replace(/\\/g, '/');
  await fsp.writeFile(path.join(outDir, 'report.json'), JSON.stringify(summary, null, 2));
}

// ---------- CI (GitHub Actions annotations + job summary) ----------
if (args.ci) {
  if (process.env.GITHUB_STEP_SUMMARY) {
    const ci = [];
    ci.push(`## vibeproof — ${summary.verdict}`, '');
    ci.push(`**${totals.blocker}** blocker · **${totals.error}** error · **${totals.warn}** warning · ${pagesReport.length} page(s) · ${totalClicks}/${totalControls} controls clicked`, '');
    ci.push(`App: \`${base}\` · vibeproof ${VERSION}`, '');
    if (summary.checks) ci.push(`Business checks: **${summary.checks.passed}/${summary.checks.total}** passed`, '');
    if (summary.baseline) ci.push(`Compared to baseline: **${summary.baseline.fixed}** fixed · **${summary.baseline.new}** new · **${summary.baseline.remaining}** still present`, '');
    if (issues.length) {
      ci.push('| Page | Severity | Code | Detail |', '|---|---|---|---|');
      for (const i of [...issues].sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]).slice(0, 50)) {
        ci.push(`| \`${i.page}\` | ${SEV_LABEL[i.severity]} | \`${i.code}\` | ${esc(i.detail)} |`);
      }
      ci.push('');
    }
    await fsp.appendFile(process.env.GITHUB_STEP_SUMMARY, ci.join('\n') + '\n').catch(() => {});
  }
}

if (args.json) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  console.log(`vibeproof  ${base}  (v${VERSION})`);
  console.log(`${verdict}  ${totals.blocker} blockers · ${totals.error} errors · ${totals.warn} warnings · ${pagesReport.length} page(s) · ${totalClicks}/${totalControls} controls clicked`);
  if (summary.checks) console.log(`checks  ${summary.checks.passed}/${summary.checks.total} business checks passed`);
  for (const i of issues) console.log(`  ${SEV_LABEL[i.severity].padEnd(7)} ${i.code.padEnd(20)} ${i.page}  ${i.detail}`);
  if (summary.baseline) {
    const bl = summary.baseline;
    console.log(`baseline: ${bl.fixed} fixed · ${bl.new} new · ${bl.remaining} still present (was ${bl.verdict || 'unknown'})`);
  }
  console.log(`report: ${summary.report}`);
  if (summary.html) console.log(`html: ${summary.html}`);
  console.log(`screens: ${path.join(args.out, 'screens')}`);
  if (args.ci) {
    for (const i of [...issues].sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity])) {
      const cmd = i.severity === 'warn' ? 'warning' : 'error';
      console.log(`::${cmd} title=vibeproof ${i.code} (${i.page})::${ghEscape(i.detail)}`);
    }
    console.log(`::notice title=vibeproof ${verdict}::${totals.blocker} blocker, ${totals.error} error, ${totals.warn} warning over ${pagesReport.length} page(s)`);
  }
}
process.exit(verdict === 'PASS' ? 0 : 1);

// ---------- HTML builder ----------
function buildHtml({ summary, totals, pagesReport, issues, baseline, pageShots, args }) {
  const h = escHtml;
  const PASS = summary.verdict === 'PASS';
  const dateStr = new Date(summary.finishedAt).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const dur = (summary.durationMs / 1000).toFixed(1) + 's';
  const sorted = [...issues].sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);

  const pageRows = pagesReport.map(rec => {
    const list = issues.filter(i => i.page === rec.path);
    const n = s => list.filter(i => i.severity === s).length;
    return `<tr>
      <td><a href="#page-${h(slugOf(rec.path))}"><code>${h(rec.path)}</code></a></td>
      <td>${h(rec.title || '—')}</td>
      <td class="num">${rec.controls}</td>
      <td class="num">${rec.clicked}</td>
      <td class="num">${n('blocker') ? `<span class="sev blocker">${n('blocker')}</span>` : '0'}</td>
      <td class="num">${n('error') ? `<span class="sev error">${n('error')}</span>` : '0'}</td>
      <td class="num">${n('warn') ? `<span class="sev warn">${n('warn')}</span>` : '0'}</td>
    </tr>`;
  }).join('\n');

  const issueSections = pagesReport.map(rec => {
    const list = sorted.filter(i => i.page === rec.path);
    if (!list.length) return '';
    const items = list.map(i => `<li class="issue ${i.severity}">
      <span class="sev ${i.severity}">${SEV_LABEL[i.severity]}</span>
      <code class="code">${h(i.code)}</code>
      <span class="detail">${h(i.detail)}</span>
    </li>`).join('\n');
    return `<div class="page-block" id="page-${h(slugOf(rec.path))}">
      <h3><code>${h(rec.path)}</code> <span class="muted">${h(rec.title || '')}</span></h3>
      <ul class="issues">${items}</ul>
    </div>`;
  }).filter(Boolean).join('\n');

  const shotsSections = pageShots.map(({ rec, desktop, mobile }) => {
    if (!desktop && !mobile) return '';
    const fig = [];
    if (desktop) fig.push(`<figure><img loading="lazy" alt="Desktop screenshot of ${h(rec.path)}" src="${desktop}"><figcaption>Desktop · 1366px</figcaption></figure>`);
    if (mobile) fig.push(`<figure class="mobile"><img loading="lazy" alt="Mobile screenshot of ${h(rec.path)}" src="${mobile}"><figcaption>Phone · 390px</figcaption></figure>`);
    return `<details class="shot-group" open>
      <summary><code>${h(rec.path)}</code> <span class="muted">${h(rec.title || '')}</span></summary>
      <div class="shots">${fig.join('')}</div>
    </details>`;
  }).filter(Boolean).join('\n');

  const baselineBlock = baseline ? (() => {
    const fixed = baseline.fixedIssues.slice(0, 30).map(i => `<li class="issue fixed"><span class="sev ${i.severity}">${SEV_LABEL[i.severity]}</span><code class="code">${h(i.code)}</code><span class="detail"><s>${h(i.detail)}</s></span></li>`).join('\n');
    const added = baseline.newIssues.slice(0, 30).map(i => `<li class="issue ${i.severity}"><span class="sev ${i.severity}">${SEV_LABEL[i.severity]}</span><code class="code">${h(i.code)}</code><span class="detail">${h(i.detail)}</span></li>`).join('\n');
    return `<section class="card">
      <h2>Compared to baseline</h2>
      <p class="muted">Baseline <code>${h(baseline.path)}</code> — was <b>${h(baseline.verdict || 'unknown')}</b>${baseline.totals ? ` (${baseline.totals.blocker} blocker · ${baseline.totals.error} error · ${baseline.totals.warn} warning)` : ''}</p>
      <div class="delta">
        <div class="delta-item good"><b>${baseline.fixed}</b><span>fixed</span></div>
        <div class="delta-item bad"><b>${baseline.new}</b><span>new</span></div>
        <div class="delta-item"><b>${baseline.remaining}</b><span>still present</span></div>
      </div>
      ${fixed ? `<h4>Fixed since baseline</h4><ul class="issues">${fixed}</ul>` : ''}
      ${added ? `<h4>New since baseline</h4><ul class="issues">${added}</ul>` : ''}
    </section>`;
  })() : '';

  const checksBlock = summary.checks ? `<section class="card">
    <h2>Business checks</h2>
    <p class="muted">Assertions from <code>--expect ${h(summary.checks.file)}</code> — outcomes, not just that a click reacted. ${summary.checks.passed}/${summary.checks.total} passed.</p>
    <ul class="issues">${summary.checks.results.map(c => `<li class="issue"><span class="sev ${c.passed ? 'pass' : 'fail'}">${c.passed ? 'PASS' : 'FAIL'}</span><span class="detail"><b>${h(c.name)}</b> — <code>${h(c.path)}</code>${c.passed ? '' : '<br>' + c.failures.map(f => h(f)).join('<br>')}</span></li>`).join('')}</ul>
  </section>` : '';

  const skipped = pagesReport.flatMap(r => (r.skippedControls || []).map(l => `${r.path} — ${l}`));
  const skippedBlock = skipped.length ? `<section class="card"><h2>Skipped controls</h2>
    <p class="muted">Destructive or monetary controls are never clicked.</p>
    <ul class="skipped">${skipped.map(s => `<li>${h(s)}</li>`).join('')}</ul></section>` : '';

  const nextSteps = PASS
    ? `<ol>
        <li>Report the <b>PASS</b> verdict with the numbers above and the receipt path.</li>
        <li>Mention any remaining warnings as optional polish.</li>
      </ol>`
    : `<ol>
        <li>Fix every <b>BLOCKER</b> first (crashes), then every <b>ERROR</b> (dead controls, console errors, failed requests, broken images, overflow on phones, bad text, unhandled rejections).</li>
        <li>Fix the cause in the app — never silence the console, never delete a control that should exist, never widen the viewport.</li>
        <li>Re-run vibeproof and repeat until the verdict is <b>PASS</b>.</li>
        <li>Tell the user what was broken and what you changed; list remaining warnings as known rough edges.</li>
      </ol>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>vibeproof — ${summary.verdict} · ${h(summary.url)}</title>
<style>
  :root {
    --bg: #f5f5f7; --card: #ffffff; --ink: #1d1d1f; --ink-2: #515154; --ink-3: #6e6e73;
    --hairline: rgba(0, 0, 0, 0.1); --soft: rgba(0, 0, 0, 0.04);
    --accent: #0a66d8; --shadow: 0 1px 2px rgba(0, 0, 0, 0.05), 0 12px 32px -16px rgba(0, 0, 0, 0.18);
    --pass: #157f3c; --pass-bg: #e7f6ec; --fail: #b42318; --fail-bg: #feeceb;
    --warn: #93540a; --warn-bg: #fdf1dc; --blk: #ffffff;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #131315; --card: #1e1e21; --ink: #f5f5f7; --ink-2: #c7c7cc; --ink-3: #9d9da3;
      --hairline: rgba(255, 255, 255, 0.12); --soft: rgba(255, 255, 255, 0.06);
      --accent: #6cb4ff; --shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 18px 40px -18px rgba(0, 0, 0, 0.7);
      --pass: #6ee7a0; --pass-bg: rgba(52, 199, 89, 0.16); --fail: #ff8a80; --fail-bg: rgba(255, 69, 58, 0.16);
      --warn: #f5c26b; --warn-bg: rgba(255, 159, 10, 0.16);
    }
  }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body {
    margin: 0; padding: 28px 16px 56px; color: var(--ink); background: var(--bg);
    font: 15px/1.55 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .wrap { max-width: 1020px; margin: 0 auto; display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; }
  .card { min-width: 0; background: var(--card); border: 0.5px solid var(--hairline); border-radius: 20px; padding: 24px 26px; box-shadow: var(--shadow); }
  header.top { min-width: 0; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; padding: 2px 6px; }
  .brand { display: inline-flex; align-items: center; gap: 9px; font-weight: 650; letter-spacing: -0.01em; }
  .mark { display: inline-grid; place-items: center; width: 26px; height: 26px; border-radius: 8px; background: var(--ink); color: var(--card); font-size: 11px; font-weight: 700; }
  .ver { color: var(--ink-3); font-weight: 500; font-size: 12px; margin-left: 2px; }
  .meta { color: var(--ink-3); font-size: 12.5px; }
  .hero { min-width: 0; display: grid; gap: 10px; padding: 30px 32px; text-align: left; background:
    radial-gradient(120% 140% at 100% 0%, var(--pass-bg) 0%, transparent 55%), var(--card); }
  .hero.fail { background: radial-gradient(120% 140% at 100% 0%, var(--fail-bg) 0%, transparent 55%), var(--card); }
  .verdict { font-size: clamp(48px, 9vw, 76px); line-height: 0.95; letter-spacing: -0.04em; font-weight: 750; color: var(--pass); }
  .hero.fail .verdict { color: var(--fail); }
  .hero .url { margin: 2px 0 0; color: var(--ink-2); font-size: 14.5px; word-break: break-all; }
  .hero .url code { font-size: 13.5px; }
  .chips { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 6px; }
  .chip { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 3px 11px; border-radius: 999px; background: var(--soft); color: var(--ink-2); font-size: 12.5px; font-weight: 500; font-variant-numeric: tabular-nums; }
  .chip b { color: var(--ink); font-weight: 650; }
  .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .stat { min-width: 0; background: var(--card); border: 0.5px solid var(--hairline); border-radius: 16px; padding: 16px 18px; box-shadow: var(--shadow); }
  .stat .n { font-size: 26px; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
  .stat .l { color: var(--ink-3); font-size: 12px; margin-top: 2px; }
  h2 { margin: 0 0 12px; font-size: 17px; letter-spacing: -0.015em; }
  h3 { margin: 0 0 8px; font-size: 14.5px; font-weight: 600; }
  h4 { margin: 16px 0 8px; font-size: 12.5px; color: var(--ink-3); text-transform: uppercase; letter-spacing: 0.05em; }
  .muted { color: var(--ink-3); font-weight: 400; }
  code { font: 12.5px/1.45 ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace; background: var(--soft); padding: 1.5px 5px; border-radius: 6px; word-break: break-word; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  th { text-align: left; color: var(--ink-3); font-weight: 500; font-size: 12px; padding: 8px 10px; border-bottom: 0.5px solid var(--hairline); white-space: nowrap; }
  td { padding: 10px; border-bottom: 0.5px solid var(--hairline); vertical-align: middle; }
  tr:last-child td { border-bottom: 0; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  .table-wrap td code { white-space: nowrap; }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .page-block + .page-block { margin-top: 18px; padding-top: 16px; border-top: 0.5px solid var(--hairline); }
  ul.issues { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
  li.issue { display: flex; align-items: baseline; gap: 9px; flex-wrap: wrap; padding: 9px 12px; border-radius: 12px; background: var(--soft); }
  li.issue.fixed { opacity: 0.72; }
  .sev { display: inline-flex; align-items: center; justify-content: center; min-width: 58px; padding: 2px 8px; border-radius: 999px; font-size: 10.5px; font-weight: 700; letter-spacing: 0.03em; white-space: nowrap; }
  .sev.blocker { background: var(--ink); color: var(--card); }
  .sev.error, .sev.fail { background: var(--fail-bg); color: var(--fail); }
  .sev.warn { background: var(--warn-bg); color: var(--warn); }
  .sev.pass { background: var(--pass-bg); color: var(--pass); }
  .code { flex: none; }
  .detail { flex: 1 1 320px; min-width: 0; color: var(--ink-2); word-break: break-word; }
  .empty { display: grid; place-items: center; gap: 6px; padding: 22px 10px; text-align: center; color: var(--ink-2); }
  .empty .big { font-size: 28px; }
  .delta { display: flex; gap: 10px; flex-wrap: wrap; margin: 12px 0 2px; }
  .delta-item { display: grid; gap: 1px; min-width: 110px; padding: 10px 14px; border-radius: 12px; background: var(--soft); }
  .delta-item b { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .delta-item span { font-size: 12px; color: var(--ink-3); }
  .delta-item.good b { color: var(--pass); }
  .delta-item.bad b { color: var(--fail); }
  .shots { display: grid; gap: 14px; margin-top: 12px; }
  figure { margin: 0; min-width: 0; display: grid; gap: 6px; justify-items: start; }
  figure img { max-width: 100%; height: auto; border-radius: 12px; border: 0.5px solid var(--hairline); background: var(--soft); display: block; }
  figure.mobile img { max-width: 320px; }
  figcaption { color: var(--ink-3); font-size: 11.5px; }
  details.shot-group { border-top: 0.5px solid var(--hairline); padding: 12px 0; }
  details.shot-group:first-of-type { border-top: 0; padding-top: 0; }
  details.shot-group summary { cursor: pointer; font-weight: 500; font-size: 13.5px; }
  .baseline-note { color: var(--ink-2); margin: 0 0 4px; }
  .next ol { margin: 0; padding-left: 20px; display: grid; gap: 6px; color: var(--ink-2); }
  .next b { color: var(--ink); }
  .skipped { margin: 8px 0 0; padding-left: 20px; color: var(--ink-2); font-size: 13px; }
  footer { color: var(--ink-3); font-size: 11.5px; text-align: center; padding-top: 6px; }
  @media (max-width: 720px) {
    .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .card { padding: 20px 18px; border-radius: 18px; }
    .hero { padding: 24px 20px; }
  }
  @media print {
    body { background: #fff; padding: 0; }
    .card, .stat, .stat { box-shadow: none; }
    details.shot-group { break-inside: avoid; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div class="brand"><span class="mark">vp</span>vibeproof <span class="ver">v${h(VERSION)}</span></div>
    <div class="meta">${h(dateStr)} · ${h(dur)} · checked locally</div>
  </header>

  <section class="hero card ${PASS ? '' : 'fail'}">
    <div class="verdict">${summary.verdict}</div>
    <p class="url"><code>${h(summary.url)}</code></p>
    <div class="chips">
      <span class="chip"><b>${totals.blocker}</b> blocker</span>
      <span class="chip"><b>${totals.error}</b> error</span>
      <span class="chip"><b>${totals.warn}</b> warning</span>
      <span class="chip"><b>${pagesReport.length}</b> page${pagesReport.length === 1 ? '' : 's'}</span>
      <span class="chip"><b>${summary.controlsClicked}/${summary.controlsFound}</b> controls clicked</span>
      ${summary.controlsSkipped ? `<span class="chip"><b>${summary.controlsSkipped}</b> skipped</span>` : ''}
      ${args && args.failOn === 'warn' ? '<span class="chip">gate: fail on warn</span>' : ''}
    </div>
  </section>

  <section class="stats" aria-label="Summary">
    <div class="stat"><div class="n">${pagesReport.length}</div><div class="l">Page${pagesReport.length === 1 ? '' : 's'} checked</div></div>
    <div class="stat"><div class="n">${summary.controlsClicked}<span class="muted" style="font-size:15px;font-weight:500"> / ${summary.controlsFound}</span></div><div class="l">Controls clicked</div></div>
    <div class="stat"><div class="n">${summary.controlsSkipped}</div><div class="l">Skipped (destructive)</div></div>
    <div class="stat"><div class="n">${h(dur)}</div><div class="l">Run time</div></div>
  </section>

  <section class="card">
    <h2>Pages</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Page</th><th>Title</th><th class="num">Controls</th><th class="num">Clicked</th><th class="num">Blocker</th><th class="num">Error</th><th class="num">Warn</th></tr></thead>
        <tbody>
${pageRows}
        </tbody>
      </table>
    </div>
  </section>

  ${baselineBlock}

  ${checksBlock}

  <section class="card">
    <h2>Issues</h2>
    ${issueSections || `<div class="empty"><div class="big">✓</div><div>No issues. Every page loaded cleanly and every clicked control did something.</div></div>`}
  </section>

  ${skippedBlock}

  ${shotsSections ? `<section class="card"><h2>Evidence</h2>${shotsSections}</section>` : ''}

  <section class="card next">
    <h2>Next steps</h2>
    ${nextSteps}
  </section>

  <footer>Generated locally by vibeproof ${h(VERSION)} · no telemetry · screenshots embedded in this file</footer>
</div>
</body>
</html>
`;
}
