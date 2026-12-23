#!/usr/bin/env node
/**
 * Real-world benchmark harness for vibeproof.
 * Runs vibeproof against each target in bench/targets.json and writes a
 * compact result summary (no screenshots) to bench/results-<version>.json.
 *
 * Usage: node bench/run-benchmark.mjs [--only name,name] [--label suffix]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'vibeproof.mjs');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const args = process.argv.slice(2);
const onlyArg = args.includes('--only') ? args[args.indexOf('--only') + 1] : '';
const only = onlyArg ? new Set(onlyArg.split(',')) : null;
const labelArg = args.includes('--label') ? args[args.indexOf('--label') + 1] : '';
const targets = JSON.parse(fs.readFileSync(path.join(ROOT, 'bench', 'targets.json'), 'utf8')).filter(t => !only || only.has(t.name));
const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vibeproof-bench-'));
const results = [];

for (const t of targets) {
  const out = path.join(outRoot, t.name);
  const cli = [SCRIPT, '--url', t.url, '--max-pages', String(t.maxPages || 2), '--clicks', String(t.clicks ?? 6), '--out', out, '--json', '--no-html'];
  const started = Date.now();
  const r = spawnSync(process.execPath, cli, { cwd: ROOT, encoding: 'utf8', timeout: 240000, env: { ...process.env } });
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* leave null */ }
  const rec = json ? {
    name: t.name, url: t.url, kind: t.kind, verdict: json.verdict, exit: r.status,
    pages: json.pagesChecked, controlsFound: json.controlsFound, controlsClicked: json.controlsClicked,
    totals: json.totals, durationMs: json.durationMs, issues: json.issues,
  } : {
    name: t.name, url: t.url, kind: t.kind, verdict: 'ERROR', exit: r.status, error: (r.stderr || r.stdout || (r.error && r.error.message) || 'no output').slice(0, 300),
  };
  results.push(rec);
  console.log(`${t.name.padEnd(24)} ${String(rec.verdict).padEnd(6)} ${secs.padStart(6)}s  ` +
    (json ? `${json.totals.blocker}B/${json.totals.error}E/${json.totals.warn}W  pages=${json.pagesChecked} clicks=${json.controlsClicked}/${json.controlsFound}` : `ERR ${rec.error.slice(0, 80)}`));
  fs.writeFileSync(path.join(ROOT, 'bench', `results-${PKG.version}${labelArg ? '-' + labelArg : ''}.json`), JSON.stringify({ tool: 'vibeproof', version: PKG.version, ranAt: new Date().toISOString(), results }, null, 2));
}
fs.rmSync(outRoot, { recursive: true, force: true });
const ok = results.filter(r => r.verdict !== 'ERROR');
console.log(`\n${ok.length}/${results.length} targets completed · results -> bench/results-${PKG.version}${labelArg ? '-' + labelArg : ''}.json`);
