#!/usr/bin/env node
/**
 * vibeproof — prove a vibecoded web app actually works before shipping it.
 *
 * Drives the app in a real Chromium browser, clicks every control, listens to
 * the console, watches the network, measures layout at phone width, and writes
 * a PASS/FAIL report to .vibeproof/report.md (+ report.json + screenshots).
 *
 * Usage:
 *   node scripts/vibeproof.mjs --url http://localhost:3000
 *   node scripts/vibeproof.mjs --dir ./public
 *   node scripts/vibeproof.mjs --url http://localhost:3000 --routes /,/pricing --json
 *
 * Exit codes: 0 = PASS, 1 = FAIL (blockers or errors), 2 = bad usage/setup.
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, '..');

// ---------- args ----------
function parseArgs(argv) {
  const a = { url: '', dir: '', routes: [], maxPages: 12, clicks: 15, out: '.vibeproof', headed: false, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => { const v = argv[++i]; if (v === undefined) fail(`missing value for ${k}`); return v; };
    if (k === '--url') a.url = next();
    else if (k === '--dir') a.dir = next();
    else if (k === '--routes') a.routes = next().split(',').map(s => s.trim()).filter(Boolean);
    else if (k === '--max-pages') a.maxPages = Math.max(1, parseInt(next(), 10) || 12);
    else if (k === '--clicks') a.clicks = Math.max(0, parseInt(next(), 10) || 0);
    else if (k === '--out') a.out = next();
    else if (k === '--headed') a.headed = true;
    else if (k === '--json') a.json = true;
    else if (k === '-h' || k === '--help') a.help = true;
    else fail(`unknown option: ${k}`);
  }
  return a;
}
function fail(msg) { console.error(`vibeproof: ${msg}`); process.exit(2); }

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(`vibeproof — prove your vibecoded web app actually works

  --url <url>         running app to test, e.g. http://localhost:3000
  --dir <folder>      serve a static folder instead of using --url
  --routes <a,b>      extra paths to visit (crawled links are added automatically)
  --max-pages <n>     page cap (default 12)
  --clicks <n>        max controls clicked per page (default 15)
  --out <folder>      where the report and screenshots go (default .vibeproof)
  --headed            show the browser window
  --json              print machine-readable result to stdout
  -h, --help          this text

Exit code 0 = PASS, 1 = FAIL, 2 = could not run.`);
  process.exit(0);
}
if (!args.url && !args.dir) fail('pass --url <url> of the running app, or --dir <static folder>');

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
const esc = s => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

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

const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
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
page.on('requestfailed', req => {
  const u = req.url();
  if (u.startsWith('data:') || u.startsWith('blob:')) return;
  bucket.failed.push(`${req.method()} ${u} — ${req.failure()?.errorText || 'failed'}`);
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
  const pageRec = { path: p, title: '', httpStatus: null, controls: 0, clicked: 0, skipped: 0, issues: 0 };
  pagesReport.push(pageRec);

  // --- load at desktop width ---
  await page.setViewportSize({ width: 1366, height: 900 });
  const before = await gotoPage(p);
  const resp = await page.evaluate(() => ({ title: document.title || '', url: location.href, textLen: (document.body?.innerText || '').trim().length })).catch(() => null);

  if (!resp) { add('blocker', 'unreachable', p, `page did not load at ${base + p}`); continue; }
  pageRec.title = (resp.title || '').slice(0, 80);

  // --- errors during load ---
  for (const e of bucket.pageErrors.slice(before.pageErrors)) add('blocker', 'pageerror', p, e);
  for (const e of bucket.consoleErrors.slice(before.consoleErrors)) add('error', 'console-error', p, e);
  for (const f of bucket.failed.slice(before.failed)) {
    if (/favicon\.ico/i.test(f)) continue;
    add('error', 'request-failed', p, f.length > 220 ? f.slice(0, 220) + '…' : f);
  }
  for (const b of bucket.bad.slice(before.bad)) {
    const rel = b.url.replace(origin, '') || b.url;
    if (/favicon\.ico/i.test(b.url)) { add('warn', 'favicon-404', p, 'favicon.ico is missing'); continue; }
    add('error', 'http-error', p, `HTTP ${b.status} for ${rel.length > 160 ? rel.slice(0, 160) + '…' : rel}`);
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
    const images = [...document.images].filter(i => i.currentSrc && i.complete && i.naturalWidth === 0).map(i => i.getAttribute('src') || i.currentSrc);

    const controls = [...document.querySelectorAll('button,[role="button"],summary,input[type="submit"],input[type="button"]')].filter(vis);
    const unlabeled = controls.filter(el => !nameOf(el) && !el.querySelector('img[alt]:not([alt=""])') && !el.querySelector('svg title')).map(cssPath);

    const links = [...document.querySelectorAll('a[href]')].filter(vis);
    const unlabeledLinks = links.filter(a => !nameOf(a) && !a.querySelector('img[alt]:not([alt=""])')).map(cssPath);

    const hrefs = [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href') || '');
    return { text, images, controls: controls.length, unlabeled, unlabeledLinks, hrefs };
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

    for (const src of dom.images.slice(0, 6)) add('error', 'broken-image', p, `image failed to render: ${src}`);
    if (dom.images.length > 6) add('error', 'broken-image', p, `…and ${dom.images.length - 6} more broken images`);

    if (dom.unlabeled.length) add('warn', 'unlabeled-control', p, `${dom.unlabeled.length} button(s) have no visible or accessible name: ${dom.unlabeled.slice(0, 4).join(', ')}`);
    if (dom.unlabeledLinks.length) add('warn', 'unlabeled-link', p, `${dom.unlabeledLinks.length} link(s) have no visible or accessible name: ${dom.unlabeledLinks.slice(0, 4).join(', ')}`);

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
    if (DANGEROUS.test(c.label)) { pageRec.skipped++; totalSkipped++; continue; }

    // fresh page state for every click so one click can't poison the next
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(280);
    // pick the idx-th matching control in the fresh DOM
    const prepared = await page.evaluate((i) => {
      const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
      const list = [...document.querySelectorAll('button,[role="button"],summary,input[type="submit"],input[type="button"]')].filter(vis);
      const el = list[i];
      if (!el) return null;
      el.setAttribute('data-vibeproof-target', '1');
      window.__vpMut = 0;
      if (window.__vpObs) window.__vpObs.disconnect();
      window.__vpObs = new MutationObserver(m => { window.__vpMut += m.length; });
      window.__vpObs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      return { href: el.getAttribute('href') || '' };
    }, idx).catch(() => null);
    if (!prepared) continue;

    const snap = { errs: bucket.pageErrors.length, cons: bucket.consoleErrors.length, fails: bucket.failed.length, bad: bucket.bad.length, req: reqCount };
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

    const readState = () => page.evaluate(() => ({ mut: window.__vpMut || 0, url: location.href })).catch(() => ({ mut: 0, url: '' }));
    let st = await readState();
    const effectNow = () => st.mut > 0 || st.url !== targetUrl || dialogMsg !== null || reqCount > snap.req || bucket.pageErrors.length > snap.errs || bucket.consoleErrors.length > snap.cons;
    if (!effectNow()) { await page.waitForTimeout(550); st = await readState(); }
    const noEffect = !effectNow();

    if (noEffect) {
      add('error', 'dead-control', p, `${c.tag} "${c.label}" did nothing when clicked (no navigation, DOM change, dialog, request or error after ~0.8s)`);
    }

    // errors that this click caused (compared against the state right before the click)
    for (const e of bucket.pageErrors.slice(snap.errs)) {
      const key = `p|${e}`;
      if (!reportedClick.has(key)) { reportedClick.add(key); add('blocker', 'pageerror-on-click', p, e); }
    }
    for (const e of bucket.consoleErrors.slice(snap.cons)) {
      const key = `c|${e}`;
      if (!reportedClick.has(key) && !reportedAtLoad.has(e)) { reportedClick.add(key); add('error', 'console-error-on-click', p, e); }
    }
  }
}

// ---------- finalize ----------
await context.close().catch(() => {});
await browser.close().catch(() => {});
if (server) server.close();

const totals = { blocker: 0, error: 0, warn: 0 };
for (const i of issues) totals[i.severity] = (totals[i.severity] || 0) + 1;
const verdict = totals.blocker + totals.error === 0 ? 'PASS' : 'FAIL';
const finishedAt = new Date();
const summary = {
  tool: 'vibeproof',
  version: '1.0.0',
  url: base,
  verdict,
  startedAt: startedAt.toISOString(),
  durationMs: finishedAt - startedAt,
  pagesChecked: pagesReport.length,
  controlsFound: totalControls,
  controlsClicked: totalClicks,
  controlsSkipped: totalSkipped,
  totals,
  issues,
  pages: pagesReport,
  report: path.relative(process.cwd(), path.join(outDir, 'report.md')).replace(/\\/g, '/'),
};

const sevIcon = { blocker: 'BLOCKER', error: 'ERROR', warn: 'warn' };
const md = [];
md.push('# vibeproof report', '');
md.push(`**${verdict}** — ${totals.blocker} blocker · ${totals.error} error · ${totals.warn} warning`, '');
md.push(`- App: \`${base}\``);
md.push(`- Checked: ${finishedAt.toISOString().replace('T', ' ').slice(0, 19)} UTC · ${(summary.durationMs / 1000).toFixed(1)}s`);
md.push(`- Pages: ${pagesReport.length} · controls found: ${totalControls} · clicked: ${totalClicks} · skipped (destructive/monetary): ${totalSkipped}`);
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
  const order = { blocker: 0, error: 1, warn: 2 };
  const sorted = [...issues].sort((a, b) => order[a.severity] - order[b.severity]);
  for (const p of pagesReport.map(r => r.path)) {
    const list = sorted.filter(i => i.page === p);
    if (!list.length) continue;
    md.push(`### \`${p}\``, '');
    for (const i of list) md.push(`- [ ] **${sevIcon[i.severity]}** \`${i.code}\` — ${esc(i.detail)}`);
    md.push('');
  }
}

md.push('## Checklist for the agent', '');
if (verdict === 'FAIL') {
  md.push('1. Fix every **BLOCKER** first (crashes), then every **ERROR** (dead controls, console errors, failed requests, broken images, overflow on phones, bad text).');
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

if (args.json) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  console.log(`vibeproof  ${base}`);
  console.log(`${verdict}  ${totals.blocker} blockers · ${totals.error} errors · ${totals.warn} warnings · ${pagesReport.length} page(s) · ${totalClicks}/${totalControls} controls clicked`);
  for (const i of issues) console.log(`  ${sevIcon[i.severity].padEnd(7)} ${i.code.padEnd(20)} ${i.page}  ${i.detail}`);
  console.log(`report: ${summary.report}`);
  console.log(`screens: ${path.join(args.out, 'screens')}`);
}
process.exit(verdict === 'PASS' ? 0 : 1);
