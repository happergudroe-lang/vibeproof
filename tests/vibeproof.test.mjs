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

// ---------- skill installer (pure code: `vibeproof skill ...`) ----------

test('skill list reports the eight supported AI tools with official skill paths', () => {
  const r = run(['skill', 'list', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  const byId = Object.fromEntries(data.tools.map((t) => [t.id, t]));
  assert.deepEqual(Object.keys(byId).sort(), ['claude', 'cline', 'codex', 'copilot', 'cursor', 'gemini', 'opencode', 'windsurf']);
  assert.equal(byId.claude.user.path, '~/.claude/skills/vibeproof/SKILL.md');
  assert.equal(byId.codex.user.path, '~/.agents/skills/vibeproof/SKILL.md', 'Codex official path is .agents/skills, not .codex/skills');
  assert.equal(byId.codex.project.path, '.agents/skills/vibeproof/SKILL.md');
  assert.equal(byId.cursor.user.path, '~/.cursor/skills/vibeproof/SKILL.md');
  assert.equal(byId.windsurf.user.path, '~/.codeium/windsurf/skills/vibeproof/SKILL.md');
  assert.equal(byId.windsurf.project.path, '.windsurf/skills/vibeproof/SKILL.md');
  assert.equal(byId.cline.user.path, '~/.cline/skills/vibeproof/SKILL.md');
  assert.equal(byId.gemini.user.path, '~/.gemini/skills/vibeproof/SKILL.md');
  assert.equal(byId.copilot.user.path, '~/.copilot/skills/vibeproof/SKILL.md');
  assert.equal(byId.copilot.project.path, '.github/skills/vibeproof/SKILL.md');
  assert.equal(byId.opencode.user.path, '~/.config/opencode/skills/vibeproof/SKILL.md');
  assert.equal(byId.opencode.project.path, '.opencode/skills/vibeproof/SKILL.md');
  for (const t of data.tools) assert.ok(t.docs.startsWith('https://'), `${t.id} needs a docs link`);
});

test('skill install --target all writes SKILL.md into every tool directory and is idempotent', (t) => {
  const project = tmpDir(t);
  const first = run(['skill', 'install', '--scope', 'project', '--project-dir', project, '--target', 'all', '--json']);
  assert.equal(first.status, 0, first.stderr);
  const a = JSON.parse(first.stdout);
  assert.equal(a.summary.installed, 8);
  assert.equal(a.source.kind, 'bundled');
  const skill = fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8');
  const expected = [
    '.claude/skills/vibeproof/SKILL.md',
    '.agents/skills/vibeproof/SKILL.md',
    '.cursor/skills/vibeproof/SKILL.md',
    '.windsurf/skills/vibeproof/SKILL.md',
    '.cline/skills/vibeproof/SKILL.md',
    '.gemini/skills/vibeproof/SKILL.md',
    '.github/skills/vibeproof/SKILL.md',
    '.opencode/skills/vibeproof/SKILL.md',
  ];
  for (const rel of expected) {
    const p = path.join(project, ...rel.split('/'));
    assert.ok(fs.existsSync(p), `missing ${rel}`);
    assert.equal(fs.readFileSync(p, 'utf8'), skill, `${rel} content mismatch`);
  }
  assert.deepEqual(a.results.map((r) => r.display).sort(), expected.slice().sort());

  const second = run(['skill', 'install', '--scope', 'project', '--project-dir', project, '--target', 'all', '--json']);
  assert.equal(second.status, 0, second.stderr);
  const b = JSON.parse(second.stdout);
  assert.deepEqual(b.summary, { installed: 0, updated: 0, unchanged: 8, dryRun: false });
});

test('skill install --scope user uses the home directory and --target picks tools', (t) => {
  const home = tmpDir(t);
  const r = run(['skill', 'install', '--scope', 'user', '--target', 'claude,codex', '--json'], { env: { VIBEPROOF_HOME: home, USERPROFILE: home, HOME: home } });
  assert.equal(r.status, 0, r.stderr);
  const a = JSON.parse(r.stdout);
  assert.equal(a.summary.installed, 2);
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'vibeproof', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', 'vibeproof', 'SKILL.md')));
  assert.equal(fs.existsSync(path.join(home, '.cursor')), false, 'non-selected tool must not be touched');
});

test('skill install --dry-run writes nothing, --source replaces content, bad target exits 2', (t) => {
  const project = tmpDir(t);
  const dry = run(['skill', 'install', '--scope', 'project', '--project-dir', project, '--target', 'cursor', '--dry-run', '--json']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).summary.dryRun, true);
  assert.equal(fs.existsSync(path.join(project, '.cursor')), false);

  // custom local source
  const src = path.join(tmpDir(t), 'SKILL.md');
  const custom = '---\nname: vibeproof\ndescription: Custom test skill\n---\n\n# vibeproof test\n';
  fs.writeFileSync(src, custom);
  const put = run(['skill', 'install', '--scope', 'project', '--project-dir', project, '--target', 'claude', '--source', src, '--json']);
  assert.equal(put.status, 0, put.stderr);
  const p = path.join(project, '.claude', 'skills', 'vibeproof', 'SKILL.md');
  assert.equal(fs.readFileSync(p, 'utf8'), custom);
  // second install with default bundled content reports "updated"
  const update = run(['skill', 'install', '--scope', 'project', '--project-dir', project, '--target', 'claude', '--json']);
  assert.equal(update.status, 0, update.stderr);
  assert.equal(JSON.parse(update.stdout).summary.updated, 1);
  assert.match(fs.readFileSync(p, 'utf8'), /^---\nname: vibeproof/);

  const bad = run(['skill', 'install', '--target', 'nope']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown target/);
});

test('skill install --target auto detects an installed tool from its config dir', (t) => {
  const home = tmpDir(t);
  fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });
  const r = run(['skill', 'install', '--scope', 'user', '--json'], { env: { VIBEPROOF_HOME: home, USERPROFILE: home, HOME: home } });
  assert.equal(r.status, 0, r.stderr);
  const a = JSON.parse(r.stdout);
  assert.equal(a.targets.auto, true);
  assert.ok(a.targets.resolved.includes('cursor'));
  assert.ok(fs.existsSync(path.join(home, '.cursor', 'skills', 'vibeproof', 'SKILL.md')));
  assert.equal(a.targets.fallback, false);
});

// ---------- auth helpers & business checks ----------

test('auth command captures a session and --storage-state unlocks the member area', async (t) => {
  const authSite = path.join(ROOT, 'tests', 'fixtures', 'auth-site');
  const server = http.createServer((req, res) => {
    if (req.url === '/login' || req.url === '/login/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Sign in</title></head><body><h1>Sign in</h1><form><input type="email" name="email" /><input type="password" name="password" /><button type="button">Sign in</button></form><script>localStorage.setItem("vp_user","Ada");</script></body></html>');
      return;
    }
    if (req.url === '/' || req.url === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(authSite, 'index.html')));
      return;
    }
    if (req.url === '/app.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(authSite, 'app.js')));
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const statePath = path.join(tmpDir(t), 'auth.json');

  const auth = await runAsync(['auth', '--url', `${base}/login`, '--out', statePath, '--wait', '0.9', '--headless']);
  assert.equal(auth.status, 0, auth.stderr + auth.stdout);
  assert.match(auth.stdout, /saved .*auth\.json/);
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert.ok(state.origins.some((o) => o.origin === base && o.localStorage.some((l) => l.name === 'vp_user' && l.value === 'Ada')), JSON.stringify(state));

  const { r, json } = await runJsonAsync(['--url', base, '--out', tmpDir(t), '--storage-state', statePath, '--clicks', '0']);
  assert.equal(r.status, 0, r.stderr + JSON.stringify(json, null, 2));
  assert.equal(json.verdict, 'PASS');
  assert.equal(codesOf(json).has('auth-wall'), false);
});

test('a visible password field on / is flagged as auth-wall with guidance', async (t) => {
  const out = tmpDir(t);
  const { r, json } = await runJsonAsync(['--dir', 'tests/fixtures/auth-wall-site', '--out', out, '--clicks', '0']);
  assert.equal(r.status, 0, r.stderr + JSON.stringify(json, null, 2));
  assert.equal(json.verdict, 'PASS');
  const issue = json.issues.find((i) => i.code === 'auth-wall');
  assert.ok(issue, `expected auth-wall, got: ${json.issues.map((i) => i.code).join(', ')}`);
  assert.equal(issue.severity, 'warn');
  assert.match(issue.detail, /vibeproof auth/);
  assert.match(issue.detail, /--storage-state/);
});

test('--cookie reaches a cookie-gated page; without it the page shows undefined', async (t) => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>Members</title></head><body><h1>Members</h1><p id="s">Loading</p><script>document.getElementById("s").textContent = document.cookie.includes("vp_user=Ada") ? "Signed in as Ada" : String(undefined);</script></body></html>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const anon = await runJsonAsync(['--url', url, '--out', tmpDir(t), '--clicks', '0']);
  assert.equal(anon.r.status, 1, anon.r.stderr);
  assert.ok(codesOf(anon.json).has('bad-text'), `codes: ${[...codesOf(anon.json)].join(', ')}`);
  const authed = await runJsonAsync(['--url', url, '--out', tmpDir(t), '--clicks', '0', '--cookie', 'vp_user=Ada']);
  assert.equal(authed.r.status, 0, authed.r.stderr + JSON.stringify(authed.json, null, 2));
  assert.equal(authed.json.verdict, 'PASS');
  assert.equal(authed.json.issues.length, 0);
});

test('--basic-auth sends HTTP Basic credentials; a 401 without them fails the run', async (t) => {
  const want = 'Basic ' + Buffer.from('ada:secret').toString('base64');
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== want) {
      res.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'www-authenticate': 'Basic realm="vibeproof"' });
      res.end('<!doctype html><html><head><title>401</title></head><body><h1>Login required</h1><p>Authentication is required to view this page.</p></body></html>');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>Protected</title></head><body><h1>Protected area</h1><p>Signed in with HTTP Basic auth, all content loaded cleanly.</p></body></html>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const denied = await runJsonAsync(['--url', url, '--out', tmpDir(t), '--clicks', '0']);
  assert.equal(denied.r.status, 1, denied.r.stderr);
  assert.ok(codesOf(denied.json).has('http-error'), `codes: ${[...codesOf(denied.json)].join(', ')}`);
  const ok = await runJsonAsync(['--url', url, '--out', tmpDir(t), '--clicks', '0', '--basic-auth', 'ada:secret']);
  assert.equal(ok.r.status, 0, ok.r.stderr + JSON.stringify(ok.json, null, 2));
  assert.equal(ok.json.verdict, 'PASS');
  assert.equal(ok.json.issues.length, 0);
});

test('--expect verifies business outcomes and catches a fake success', async (t) => {
  const orderDir = path.join(ROOT, 'tests', 'fixtures', 'order-site');
  function start(mode) {
    return new Promise((resolve) => {
      const srv = http.createServer((req, res) => {
        if (req.method === 'POST' && req.url === '/api/orders') {
          res.writeHead(201, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ id: 1042 }));
          return;
        }
        if (req.url === '/') {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(fs.readFileSync(path.join(orderDir, mode === 'fake' ? 'fake.html' : 'real.html')));
          return;
        }
        res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found');
      });
      srv.listen(0, '127.0.0.1', () => resolve(srv));
    });
  }
  const realSrv = await start('real'); t.after(() => realSrv.close());
  const fakeSrv = await start('fake'); t.after(() => fakeSrv.close());
  const expectPath = 'tests/fixtures/order-site/expect.json';

  const outPass = tmpDir(t);
  const pass = await runJsonAsync(['--url', `http://127.0.0.1:${realSrv.address().port}`, '--out', outPass, '--expect', expectPath]);
  assert.equal(pass.r.status, 0, pass.r.stderr + JSON.stringify(pass.json, null, 2));
  assert.equal(pass.json.verdict, 'PASS');
  assert.equal(pass.json.checks.total, 1);
  assert.equal(pass.json.checks.passed, 1);
  assert.equal(pass.json.checks.results[0].passed, true);
  assert.equal(pass.json.issues.length, 0);
  const mdPass = fs.readFileSync(path.join(outPass, 'report.md'), 'utf8');
  assert.match(mdPass, /## Business checks/);
  assert.match(mdPass, /- \[x\] \*\*checkout creates an order\*\*/);
  const htmlPass = fs.readFileSync(path.join(outPass, 'report.html'), 'utf8');
  assert.match(htmlPass, /<h2>Business checks<\/h2>/);

  const outFail = tmpDir(t);
  const fail = await runJsonAsync(['--url', `http://127.0.0.1:${fakeSrv.address().port}`, '--out', outFail, '--expect', expectPath]);
  assert.equal(fail.r.status, 1, fail.r.stderr + JSON.stringify(fail.json, null, 2));
  assert.equal(fail.json.verdict, 'FAIL');
  assert.equal(fail.json.checks.failed, 1);
  const issue = fail.json.issues.find((i) => i.code === 'business-check-failed');
  assert.ok(issue, `expected business-check-failed, got: ${fail.json.issues.map((i) => i.code).join(', ')}`);
  assert.match(issue.detail, /expected request POST \/api\/orders → 201 was not observed/);
  const mdFail = fs.readFileSync(path.join(outFail, 'report.md'), 'utf8');
  assert.match(mdFail, /- \[ \] \*\*checkout creates an order\*\*.*FAIL/);

  const bad = run(['--dir', 'tests/fixtures/clean-site', '--expect', 'nope-missing.json']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /could not read --expect/);
  const badJson = path.join(tmpDir(t), 'bad-expect.json');
  fs.writeFileSync(badJson, JSON.stringify({ checks: [{ name: 'no expect' }] }));
  const bad2 = run(['--dir', 'tests/fixtures/clean-site', '--expect', badJson]);
  assert.equal(bad2.status, 2);
  assert.match(bad2.stderr, /needs an "expect" object/);
});
