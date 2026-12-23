/**
 * vibeproof skill installer — pure Node, no UI, no dependencies.
 *
 * Installs the vibeproof Agent Skill (SKILL.md) into the skill directories that
 * AI coding tools actually read, so `vibeproof skill install` is the only step.
 *
 * Paths below are taken from each vendor's official documentation (checked 2026-12):
 *   Claude Code     https://docs.claude.com/en/docs/claude-code/skills
 *   OpenAI Codex    https://developers.openai.com/codex/skills
 *   Cursor          https://cursor.com/docs/agent-sdk/reference/skills
 *   Windsurf        https://docs.windsurf.com/windsurf/cascade/skills
 *   Cline           https://docs.cline.bot/features/skills
 *   Gemini CLI      https://geminicli.com/docs/cli/skills/
 *   GitHub Copilot  https://docs.github.com/en/copilot/concepts/customizations/agent-skills
 *   OpenCode        https://opencode.ai/docs/skills
 *
 * Note the Codex path: OpenAI's docs say skills live in `.agents/skills/` (user
 * and repo), *not* `.codex/skills/`. Several blogs get this wrong; the Codex
 * entry below follows the official docs. `.agents/skills/` is also the
 * cross-tool location read by Cursor, Windsurf, Gemini CLI, Copilot and OpenCode.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
const VERSION = PKG.version || '0.0.0';
const SKILL_NAME = 'vibeproof';

const REMOTE_SOURCES = [
  'https://raw.githubusercontent.com/happergudroe-lang/vibeproof/main/SKILL.md',
  'https://cdn.jsdelivr.net/gh/happergudroe-lang/vibeproof@main/SKILL.md',
];

/** Supported tools. `user` and `project` are the *skills* directory for each tool. */
export const TOOLS = [
  {
    id: 'claude', name: 'Claude Code',
    user: '.claude/skills', project: '.claude/skills',
    detect: ['.claude'], bin: ['claude'],
    docs: 'https://docs.claude.com/en/docs/claude-code/skills',
    note: 'native skills (project + user)',
  },
  {
    id: 'codex', name: 'OpenAI Codex CLI',
    user: '.agents/skills', project: '.agents/skills',
    detect: ['.codex', '.agents'], bin: ['codex'],
    docs: 'https://developers.openai.com/codex/skills',
    note: 'official path is .agents/skills (not .codex/skills)',
  },
  {
    id: 'cursor', name: 'Cursor',
    user: '.cursor/skills', project: '.cursor/skills',
    detect: ['.cursor'], bin: ['cursor', 'cursor-agent'],
    docs: 'https://cursor.com/docs/agent-sdk/reference/skills',
    note: 'also reads .agents/skills and .claude/skills',
  },
  {
    id: 'windsurf', name: 'Windsurf',
    user: '.codeium/windsurf/skills', project: '.windsurf/skills',
    detect: ['.codeium/windsurf'], bin: ['windsurf'],
    docs: 'https://docs.windsurf.com/windsurf/cascade/skills',
    note: 'also reads .agents/skills',
  },
  {
    id: 'cline', name: 'Cline',
    user: '.cline/skills', project: '.cline/skills',
    detect: ['.cline'], bin: ['cline'],
    docs: 'https://docs.cline.bot/features/skills',
    note: 'Skills panel (v3.48+); enable the Skills toggle if hidden',
  },
  {
    id: 'gemini', name: 'Gemini CLI',
    user: '.gemini/skills', project: '.gemini/skills',
    detect: ['.gemini'], bin: ['gemini'],
    docs: 'https://geminicli.com/docs/cli/skills/',
    note: 'experimental: enable experimental.skills (/skills reload)',
  },
  {
    id: 'copilot', name: 'GitHub Copilot',
    user: '.copilot/skills', project: '.github/skills',
    detect: ['.copilot'], bin: ['copilot', 'gh'],
    docs: 'https://docs.github.com/en/copilot/concepts/customizations/agent-skills',
    note: 'Copilot CLI / app / VS Code / cloud agent; also reads .claude and .agents',
  },
  {
    id: 'opencode', name: 'OpenCode',
    user: '.config/opencode/skills', project: '.opencode/skills',
    detect: ['.config/opencode'], bin: ['opencode'],
    docs: 'https://opencode.ai/docs/skills',
    note: 'also reads .claude/skills and .agents/skills',
  },
];

const TOOL_IDS = TOOLS.map((t) => t.id);
const HOME = process.env.VIBEPROOF_HOME || os.homedir();

export function usage() {
  return `vibeproof ${VERSION} — install the vibeproof Agent Skill into your AI coding tool

  vibeproof skill install [options]
  vibeproof skill list

  --target <ids>       comma-separated ids or "all" or "auto" (default: auto — detected tools;
                       if none is detected, installs to Claude Code + the cross-tool .agents/skills)
  --scope <scope>      "user" (default, ~/) or "project" (inside --project-dir)
  --project-dir <dir>  project root for --scope project (default: current directory)
  --source <path|url>  SKILL.md to install (default: bundled SKILL.md; downloads from GitHub if missing)
  --dry-run            show what would change without writing
  --json               print machine-readable JSON
  -h, --help           this text

  Targets: ${TOOL_IDS.join(', ')}

  The SKILL.md is installed as <skills-dir>/vibeproof/SKILL.md.`;
}

function parseSkillArgs(argv) {
  const a = { action: '', target: 'auto', scope: 'user', projectDir: '', source: '', dryRun: false, json: false, help: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => { const v = argv[++i]; if (v === undefined) fail(`missing value for ${k}`); return v; };
    if (k === 'install' || k === 'list') a.action = k;
    else if (k === '--target' || k === '-t') a.target = next();
    else if (k === '--scope') a.scope = next();
    else if (k === '--project-dir') a.projectDir = next();
    else if (k === '--source' || k === '-s') a.source = next();
    else if (k === '--dry-run') a.dryRun = true;
    else if (k === '--json') a.json = true;
    else if (k === '-h' || k === '--help') a.help = true;
    else if (k.startsWith('-')) fail(`unknown option for skill: ${k}`);
    else rest.push(k);
  }
  if (!a.action && rest.length) a.action = rest[0];
  if (!a.action) a.action = 'list';
  if (a.scope !== 'user' && a.scope !== 'project') fail(`--scope expects "user" or "project", got "${a.scope}"`);
  return a;
}

function fail(msg) {
  console.error(`vibeproof: ${msg}`);
  process.exit(2);
}

function displayPath(p) {
  const home = os.homedir();
  const rel = path.relative(home, p);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return `~/${rel.split(path.sep).join('/')}`;
  return p;
}

function skillRootFor(tool, scope, projectDir) {
  const rel = scope === 'user' ? tool.user : tool.project;
  const base = scope === 'user' ? HOME : path.resolve(projectDir || process.cwd());
  return path.join(base, ...rel.split('/'), SKILL_NAME);
}

function commandOnPath(bin) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? ['.cmd', '.exe', '.ps1', ''] : [''];
  for (const d of dirs) {
    for (const e of exts) {
      try { if (fs.statSync(path.join(d, bin + e)).isFile()) return true; } catch { /* next */ }
    }
  }
  return false;
}

function detectTools(scope, projectDir) {
  const detected = [];
  const base = scope === 'user' ? HOME : path.resolve(projectDir || process.cwd());
  for (const t of TOOLS) {
    const dirHit = t.detect.some((d) => {
      try { return fs.existsSync(path.join(base, ...d.split('/'))) || fs.existsSync(path.join(HOME, ...d.split('/'))); } catch { return false; }
    });
    const binHit = t.bin.some(commandOnPath);
    if (dirHit || binHit) detected.push(t.id);
  }
  return detected;
}

function resolveTargets(a) {
  const raw = (a.target || 'auto').trim();
  if (raw === 'all') return { ids: [...TOOL_IDS], auto: false, fallback: false };
  if (raw === 'auto') {
    const found = detectTools(a.scope, a.projectDir);
    if (found.length) return { ids: found, auto: true, fallback: false };
    // No tool detected: write the two paths that together cover all eight tools.
    return { ids: ['claude', 'codex'], auto: true, fallback: true };
  }
  const ids = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const bad = ids.filter((id) => !TOOL_IDS.includes(id));
  if (!raw || bad.length) fail(`unknown target${bad.length > 1 ? 's' : ''}: ${bad.join(', ') || '(empty)'} — valid: ${TOOL_IDS.join(', ')}, all, auto`);
  return { ids: [...new Set(ids)], auto: false, fallback: false };
}

function validateSkill(text) {
  if (!/^---\r?\n/.test(text)) throw new Error('SKILL.md must start with YAML frontmatter');
  if (!/^name:\s*vibeproof\s*$/m.test(text)) throw new Error('SKILL.md frontmatter must declare "name: vibeproof"');
  if (!/^description:\s*\S/m.test(text)) throw new Error('SKILL.md frontmatter must declare "description"');
  return text;
}

async function fetchText(url, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': `vibeproof-cli/${VERSION}` } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally { clearTimeout(timer); }
}

async function loadSkill(a) {
  // 1. explicit --source
  if (a.source) {
    if (/^https?:\/\//i.test(a.source)) {
      try {
        const text = validateSkill(await fetchText(a.source));
        return { text, from: a.source, kind: 'url' };
      } catch (e) { fail(`could not download SKILL.md from ${a.source}: ${e.message}`); }
    }
    try {
      const p = path.resolve(process.cwd(), a.source);
      const text = validateSkill(await fsp.readFile(p, 'utf8'));
      return { text, from: p, kind: 'file' };
    } catch (e) { fail(`could not read SKILL.md from ${a.source}: ${e.message.split('\n')[0]}`); }
  }
  // 2. bundled SKILL.md (always present in the published npm package)
  const bundled = path.join(PKG_ROOT, 'SKILL.md');
  try {
    const text = validateSkill(await fsp.readFile(bundled, 'utf8'));
    return { text, from: bundled, kind: 'bundled' };
  } catch { /* fall through to download */ }
  // 3. download from GitHub
  const errors = [];
  for (const url of REMOTE_SOURCES) {
    try {
      const text = validateSkill(await fetchText(url));
      return { text, from: url, kind: 'url' };
    } catch (e) { errors.push(`${url}: ${e.message}`); }
  }
  fail(`could not find SKILL.md locally or online:\n  ${errors.join('\n  ')}`);
}

function detectStatusFor(tool, scope, projectDir) {
  const dir = skillRootFor(tool, scope, projectDir);
  const file = path.join(dir, 'SKILL.md');
  return { path: dir, file, installed: fs.existsSync(file) };
}

async function install(a, out) {
  const { ids, auto, fallback } = resolveTargets(a);
  const skill = await loadSkill(a);
  const projectDir = path.resolve(a.projectDir || process.cwd());
  const results = [];
  for (const id of ids) {
    const tool = TOOLS.find((t) => t.id === id);
    const dir = skillRootFor(tool, a.scope, projectDir);
    const file = path.join(dir, 'SKILL.md');
    let status = 'installed';
    let existing = null;
    try { existing = await fsp.readFile(file, 'utf8'); } catch { /* not there yet */ }
    if (existing !== null) status = existing === skill.text ? 'unchanged' : 'updated';
    if (!a.dryRun && status !== 'unchanged') {
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(file, skill.text, 'utf8');
    }
    const shown = a.scope === 'project'
      ? path.relative(projectDir, file).split(path.sep).join('/')
      : displayPath(file);
    results.push({ id, name: tool.name, path: file, display: shown, status, note: tool.note });
  }
  const summary = { installed: 0, updated: 0, unchanged: 0, dryRun: a.dryRun };
  for (const r of results) summary[r.status]++;
  const payload = {
    tool: 'vibeproof', command: 'skill install', version: VERSION, scope: a.scope,
    projectDir: a.scope === 'project' ? projectDir : undefined,
    source: { from: skill.from, kind: skill.kind, bytes: Buffer.byteLength(skill.text) },
    targets: { requested: a.target, resolved: ids, auto, fallback },
    results, summary,
  };
  if (a.json) { out.push(JSON.stringify(payload)); return 0; }
  const lines = [];
  lines.push(`vibeproof ${VERSION} · install Agent Skill (${SKILL_NAME})`);
  lines.push(`source  ${skill.kind === 'bundled' ? 'bundled SKILL.md' : skill.from} · ${payload.source.bytes} bytes · scope ${a.scope}${a.scope === 'project' ? ` (${displayPath(projectDir)})` : ''}`);
  if (fallback) lines.push('detect  no supported tool found — installing to Claude Code and the cross-tool .agents/skills path (use --target all for every tool)');
  else if (auto) lines.push(`detect  ${ids.join(', ')}`);
  for (const r of results) lines.push(`  ${r.status.padEnd(9)} ${r.name.padEnd(16)} ${r.display}`);
  const changed = summary.installed + summary.updated;
  lines.push(a.dryRun ? `dry run · ${changed} would change · ${summary.unchanged} unchanged` : `done · ${summary.installed} installed · ${summary.updated} updated · ${summary.unchanged} unchanged`);
  lines.push('reload your agent if it was running: Claude Code /reload-skills · Codex /skills · Gemini CLI /skills reload · Cline Skills panel');
  out.push(lines.join('\n'));
  return 0;
}

function list(a, out) {
  const projectDir = path.resolve(a.projectDir || process.cwd());
  const detected = detectTools(a.scope, projectDir);
  const rows = TOOLS.map((t) => {
    const u = detectStatusFor(t, 'user', projectDir);
    const p = detectStatusFor(t, 'project', projectDir);
    return {
      id: t.id, name: t.name, note: t.note, docs: t.docs,
      detected: detected.includes(t.id),
      user: { path: displayPath(u.file), installed: u.installed },
      project: { path: path.relative(projectDir, p.file).split(path.sep).join('/'), installed: p.installed },
    };
  });
  if (a.json) { out.push(JSON.stringify({ tool: 'vibeproof', command: 'skill list', version: VERSION, tools: rows }, null, 2)); return 0; }
  const lines = [`vibeproof ${VERSION} · supported AI tools (Agent Skills standard, agentskills.io)`, ''];
  lines.push(`  ${'  id'.padEnd(10)} ${'tool'.padEnd(17)} ${'user scope (~)'.padEnd(42)} project scope`);
  for (const r of rows) {
    const c = r.detected ? '*' : ' ';
    lines.push(`${c} ${r.id.padEnd(9)} ${r.name.padEnd(17)} ${(r.user.path + (r.user.installed ? '  ✓' : '')).padEnd(42)} ${r.project.path}${r.project.installed ? '  ✓' : ''}`);
  }
  lines.push('', '  * = detected on this machine (config dir or binary on PATH)   ✓ = vibeproof skill already installed');
  lines.push('', `  install: vibeproof skill install [--target all] [--scope user|project]`, `  docs:    see the "Works with your agent" table in README.md`);
  out.push(lines.join('\n'));
  return 0;
}

export async function runSkillCommand(argv) {
  const a = parseSkillArgs(argv);
  const c = { push: (s) => console.log(s) };
  if (a.help) { c.push(usage()); return 0; }
  return a.action === 'install' ? install(a, c) : list(a, c);
}
