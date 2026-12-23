import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'vibeproof.mjs');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vibeproof-test-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function run(args, opts = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: opts.cwd || ROOT,
    encoding: 'utf8',
    timeout: 180000,
    env: { ...process.env, ...(opts.env || {}) },
  });
}
function runJson(args, opts = {}) {
  const r = run([...args, '--json'], opts);
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* leave null so the assertion prints stdout */ }
  return { r, json };
}
function runAsync(args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      cwd: opts.cwd || ROOT,
      env: { ...process.env, ...(opts.env || {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill(), 120000);
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
  });
}
async function runJsonAsync(args, opts = {}) {
  const r = await runAsync([...args, '--json'], opts);
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* leave null */ }
  return { r, json };
}
const codesOf = (json) => new Set((json.issues || []).map((i) => i.code));

test('--version prints the package version and the package is publishable as vibeproof-cli', () => {
  assert.equal(PKG.name, 'vibeproof-cli');
  assert.match(PKG.version, /^\d+\.\d+\.\d+$/);
  const r = run(['--version']);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), `vibeproof ${PKG.version}`);
});

test('bad usage exits 2 with a clear message', () => {
  const none = run([]);
  assert.equal(none.status, 2);
  assert.match(none.stderr, /--url|--dir/);

  const unknown = run(['--nope']);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown option/);

  const badState = run(['--dir', 'examples/broken-demo', '--storage-state', 'does-not-exist.json']);
  assert.equal(badState.status, 2);
  assert.match(badState.stderr, /storage state file not found/);

  const badBaseline = run(['--dir', 'examples/broken-demo', '--baseline', 'does-not-exist.json']);
  assert.equal(badBaseline.status, 2);
  assert.match(badBaseline.stderr, /could not read baseline/);
});

test('broken-demo FAILS with the planted bugs and writes md, json and a self-contained html receipt', (t) => {
  const out = tmpDir(t);
  const { r, json } = runJson(['--dir', 'examples/broken-demo', '--out', out]);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(json, `stdout was not JSON:\n${r.stdout}\n${r.stderr}`);
  assert.equal(json.tool, 'vibeproof');
  assert.equal(json.version, PKG.version);
  assert.equal(json.verdict, 'FAIL');
  assert.equal(json.pagesChecked, 2);
  assert.equal(json.totals.blocker, 1);
  assert.ok(json.totals.error >= 8, `expected >= 8 errors, got ${json.totals.error}`);
  assert.ok(json.totals.warn >= 2, `expected >= 2 warnings, got ${json.totals.warn}`);

  const codes = codesOf(json);
  for (const c of [
    'pageerror-on-click', 'dead-control', 'console-error', 'http-error', 'bad-text',
    'broken-image', 'overflow-mobile', 'placeholder-text', 'unlabeled-control', 'empty-link',
  ]) assert.ok(codes.has(c), `missing issue code ${c} (got ${[...codes].join(', ')})`);
  assert.equal(json.controlsClicked, 4);

  assert.ok(fs.existsSync(path.join(out, 'report.md')));
  assert.ok(fs.existsSync(path.join(out, 'report.json')));
  const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
  assert.match(md, /^# vibeproof report/m);
  assert.match(md, /\*\*FAIL\*\*/);
  assert.match(md, /## Checklist for the agent/);

  const htmlPath = path.join(out, 'report.html');
  assert.ok(fs.existsSync(htmlPath));
  assert.equal(path.resolve(ROOT, json.html), path.resolve(htmlPath));
  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.ok(html.length > 100_000, 'html should embed the screenshots');
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /data:image\/png;base64,/);
  assert.match(html, />FAIL</);
  assert.ok(html.includes('dead-control'));

  const withNoHtml = tmpDir(t);
  const noHtml = runJson(['--dir', 'examples/broken-demo', '--out', withNoHtml, '--no-html', '--clicks', '0']);
  assert.ok(noHtml.json);
  assert.equal(fs.existsSync(path.join(withNoHtml, 'report.html')), false);
  assert.equal(noHtml.json.html, undefined);
});

test('clean-site PASSES with a working button, zero issues and a clean html receipt', (t) => {
  const out = tmpDir(t);
  const { r, json } = runJson(['--dir', 'tests/fixtures/clean-site', '--out', out]);
  assert.equal(r.status, 0, r.stderr + JSON.stringify(json, null, 2));
  assert.ok(json, `stdout was not JSON:\n${r.stdout}\n${r.stderr}`);
  assert.equal(json.verdict, 'PASS');
  assert.deepEqual(json.totals, { blocker: 0, error: 0, warn: 0 });
  assert.equal(json.issues.length, 0);
  assert.equal(json.pagesChecked, 2);
  assert.equal(json.controlsFound, 1);
  assert.equal(json.controlsClicked, 1);
  const html = fs.readFileSync(path.join(out, 'report.html'), 'utf8');
  assert.match(html, />PASS</);
  assert.match(html, /No issues/);
});

test('warning-only site passes by default, fails under --fail-on warn, and baseline marks issues as still present', (t) => {
  const out = tmpDir(t);
  const first = runJson(['--dir', 'tests/fixtures/warn-site', '--out', out]);
  assert.equal(first.r.status, 0, first.r.stderr + JSON.stringify(first.json, null, 2));
  assert.equal(first.json.verdict, 'PASS');
  assert.equal(first.json.totals.warn, 3);
  const codes = codesOf(first.json);
  for (const c of ['placeholder-text', 'empty-link', 'duplicate-id']) assert.ok(codes.has(c), `missing ${c}`);

  const second = runJson(['--dir', 'tests/fixtures/warn-site', '--out', out, '--fail-on', 'warn', '--baseline', path.join(out, 'report.json')]);
  assert.equal(second.r.status, 1, second.r.stderr);
  assert.equal(second.json.verdict, 'FAIL');
  assert.equal(second.json.failOn, 'warn');
  assert.equal(second.json.baseline.fixed, 0);
  assert.equal(second.json.baseline.new, 0);
  assert.equal(second.json.baseline.remaining, 3);
});

test('unhandled promise rejections are reported', (t) => {
  const out = tmpDir(t);
  const { r, json } = runJson(['--dir', 'tests/fixtures/rejection-site', '--out', out]);
  assert.equal(r.status, 1, r.stderr);
  assert.ok(json, `stdout was not JSON:\n${r.stdout}\n${r.stderr}`);
  assert.equal(json.verdict, 'FAIL');
  assert.ok(codesOf(json).has('unhandled-rejection'), `codes: ${[...codesOf(json)].join(', ')}`);
  const hit = json.issues.find((i) => i.code === 'unhandled-rejection');
  assert.match(hit.detail, /billing sync failed/);
});

test('baseline diff reports fixed issues when a broken report is the baseline for a clean run', (t) => {
  const outBroken = tmpDir(t);
  const broken = runJson(['--dir', 'examples/broken-demo', '--out', outBroken]);
  assert.equal(broken.r.status, 1);
  const brokenCount = broken.json.issues.length;

  const outClean = tmpDir(t);
  const clean = runJson(['--dir', 'tests/fixtures/clean-site', '--out', outClean, '--baseline', path.join(outBroken, 'report.json')]);
  assert.equal(clean.r.status, 0, clean.r.stderr + JSON.stringify(clean.json, null, 2));
  assert.equal(clean.json.verdict, 'PASS');
  assert.ok(clean.json.baseline, 'baseline section missing');
  assert.equal(clean.json.baseline.fixed, brokenCount);
  assert.equal(clean.json.baseline.new, 0);
  assert.equal(clean.json.baseline.remaining, 0);
  assert.match(clean.json.baseline.verdict, /FAIL/);
  const md = fs.readFileSync(path.join(outClean, 'report.md'), 'utf8');
  assert.match(md, /## Compared to baseline/);
  assert.match(md, /### Fixed since baseline/);
  const html = fs.readFileSync(path.join(outClean, 'report.html'), 'utf8');
  assert.match(html, /Compared to baseline/);
});

test('--ci emits GitHub Actions annotations and appends a job summary', (t) => {
  const out = tmpDir(t);
  const summaryFile = path.join(tmpDir(t), 'step-summary.md');
  const r = run(['--dir', 'tests/fixtures/warn-site', '--out', out, '--ci'], { env: { GITHUB_STEP_SUMMARY: summaryFile } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /::warning title=vibeproof placeholder-text \(\/\)::/);
  assert.match(r.stdout, /::notice title=vibeproof PASS::/);
  const ciMd = fs.readFileSync(summaryFile, 'utf8');
  assert.match(ciMd, /^## vibeproof — PASS/m);
  assert.match(ciMd, /\| `\/` \| warn \| `duplicate-id` \|/);
});

test('third-party asset failures are warnings and do not fail the gate', (t) => {
  const out = tmpDir(t);
  const { r, json } = runJson(['--dir', 'tests/fixtures/third-party-site', '--out', out]);
  assert.equal(r.status, 0, r.stderr + JSON.stringify(json, null, 2));
  assert.equal(json.verdict, 'PASS');
  assert.equal(json.totals.error, 0);
  assert.equal(json.totals.blocker, 0);
  const codes = codesOf(json);
  assert.ok(codes.has('third-party-request-failed'), `codes: ${[...codes].join(', ')}`);
  assert.ok(codes.has('third-party-image'), `codes: ${[...codes].join(', ')}`);
  assert.ok(!codes.has('request-failed'));
  assert.ok(!codes.has('broken-image'));
});

test('scroll and clipboard effects count, and an invalid form submit is skipped instead of called dead', (t) => {
  const out = tmpDir(t);
  const { r, json } = runJson(['--dir', 'tests/fixtures/effect-site', '--out', out]);
  assert.equal(r.status, 0, r.stderr + JSON.stringify(json, null, 2));
  assert.ok(json, `stdout was not JSON:/n${r.stdout}/n${r.stderr}`);
  assert.equal(json.verdict, 'PASS');
  assert.equal(json.issues.length, 0);
  assert.equal(json.controlsFound, 3);
  assert.equal(json.controlsClicked, 2);
  assert.equal(json.controlsSkipped, 1);
  assert.deepEqual(json.pages[0].skippedControls, ['Subscribe (form invalid)']);
});

test('aborted in-flight requests from navigation are ignored', async (t) => {
  const pending = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Abort demo</title></head><body><h1>Abort demo</h1><p>This page starts a fetch that never finishes before the next navigation.</p><a href="/second.html">Second page</a><script>fetch("/hang").catch(function () {});</script></body></html>');
    } else if (req.url === '/second.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Second page</title></head><body><h1>Second page</h1><p>The pending request from the first page is aborted by this navigation, which is normal.</p></body></html>');
    } else if (req.url === '/hang') {
      pending.push(res); // never respond — the browser cancels it on navigation
    } else if (req.url === '/favicon.ico') {
      res.writeHead(204); res.end();
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { for (const res of pending) { try { res.destroy(); } catch { /* ignore */ } } server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const out = tmpDir(t);
  const { r, json } = await runJsonAsync(['--url', url, '--out', out, '--max-pages', '2']);
  assert.equal(r.status, 0, r.stderr + JSON.stringify(json, null, 2));
  assert.ok(json, `stdout was not JSON:/n${r.stdout}/n${r.stderr}`);
  assert.equal(json.verdict, 'PASS');
  assert.equal(json.pagesChecked, 2);
  assert.equal(json.issues.length, 0);
});

test('--storage-state loads a signed-in session; without it the same page fails', async (t) => {
  const siteRoot = path.join(ROOT, 'tests', 'fixtures', 'auth-site');
  const server = http.createServer((req, res) => {
    const file = req.url === '/' || req.url === '/index.html' ? 'index.html' : req.url === '/app.js' ? 'app.js' : null;
    if (!file) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
    res.writeHead(200, { 'content-type': file.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8' });
    fs.createReadStream(path.join(siteRoot, file)).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;

  const outAnon = tmpDir(t);
  const anon = await runJsonAsync(['--url', url, '--out', outAnon]);
  assert.equal(anon.r.status, 1, anon.r.stderr);
  assert.ok(codesOf(anon.json).has('bad-text'), `codes: ${[...codesOf(anon.json)].join(', ')}`);

  const statePath = path.join(tmpDir(t), 'state.json');
  fs.writeFileSync(statePath, JSON.stringify({
    cookies: [],
    origins: [{ origin: url, localStorage: [{ name: 'vp_user', value: 'Ada' }] }],
  }));
  const outAuthed = tmpDir(t);
  const authed = await runJsonAsync(['--url', url, '--out', outAuthed, '--storage-state', statePath]);
  assert.equal(authed.r.status, 0, authed.r.stderr + JSON.stringify(authed.json, null, 2));
  assert.equal(authed.json.verdict, 'PASS');
  assert.equal(authed.json.issues.length, 0);
});
