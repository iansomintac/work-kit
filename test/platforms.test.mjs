// Installation and discovery on the real tools, with no model calls: Claude Code (`claude plugin validate|install|details`)
// and Codex (`codex plugin`, `codex debug prompt-input`, which renders what the model would see). Each part is skipped,
// and says so, when that CLI is not installed. Everything goes to throwaway homes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { install, methodBlock, upsert, hooksFor, codexAgentToml, START, END } from '../install/install.mjs';
import { KIT, tempRepo } from './helpers.mjs';
import { AGENT_PRESETS } from '../lib/driver.mjs';

const has = (cmd) => !spawnSync(cmd, ['--version'], { encoding: 'utf8' }).error;
const run = (cmd, args, home, cwd = home) => spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, HOME: home, CODEX_HOME: join(home, '.codex'), NODE_NO_WARNINGS: '1' }, timeout: 120000 });
const tmpHome = () => mkdtempSync(join(tmpdir(), 'wk-home-'));
const blockOf = (text) => text.slice(text.indexOf(START), text.indexOf(END) + END.length);

test('one method source: the block is identical wherever it is installed, and a v0.1 block is replaced in place', () => {
  const home = tmpHome();
  mkdirSync(join(home, '.claude'), { recursive: true });
  writeFileSync(join(home, '.claude', 'CLAUDE.md'), '# mine\n\n<!-- work-kit start -->\nold method\n<!-- work-kit end -->\n\n# also mine\n');
  const proj = tempRepo();
  writeFileSync(join(proj, 'CLAUDE.md'), '# project rules\n');
  install({ home, targets: ['claude', 'codex'], project: proj, ci: true, runCli: false });
  const claude = readFileSync(join(home, '.claude', 'CLAUDE.md'), 'utf8');
  assert.match(claude, /^# mine\n\n<!-- work-kit:method start -->/);
  assert.match(claude, /# also mine\n$/);
  assert.doesNotMatch(claude, /old method/);
  const canonical = methodBlock();
  for (const f of [join(home, '.claude', 'CLAUDE.md'), join(home, '.codex', 'AGENTS.md'), join(proj, 'AGENTS.md')]) assert.equal(blockOf(readFileSync(f, 'utf8')), canonical, f);
  assert.match(readFileSync(join(proj, 'CLAUDE.md'), 'utf8'), /^@AGENTS\.md\n\n# project rules/);
  assert.ok(existsSync(join(proj, '.github', 'workflows', 'work-check.yml')));
  assert.deepEqual(install({ home, targets: ['claude', 'codex'], project: proj, ci: true, runCli: false }).filter((l) => /wrote/.test(l)), []); // idempotent
});

test('installer refuses to guess with a broken block', () => {
  assert.throws(() => upsert(`x ${START} no end`, 'b'), /broken/);
});

test('Codex helper roles and hooks are generated from the same files Claude Code uses', () => {
  const toml = codexAgentToml(readFileSync(join(KIT, 'agents', 'reviewer.md'), 'utf8'));
  assert.match(toml, /^name = "reviewer"$/m);
  assert.match(toml, /developer_instructions = '''\nYou review work you did not build/);
  const plugin = JSON.parse(readFileSync(join(KIT, 'hooks', 'hooks.json'), 'utf8')).hooks;
  const codex = hooksFor().hooks;
  assert.deepEqual(Object.keys(codex).sort(), Object.keys(plugin).sort());
  for (const ev of Object.keys(plugin)) assert.equal(codex[ev][0].hooks[0].command.split(' hook ')[1], plugin[ev][0].hooks[0].command.split(' hook ')[1]);
});

test('Claude Code: the plugin validates, installs at user scope, and exposes the skills, roles and hooks', { skip: !has('claude') && 'claude CLI not installed' }, () => {
  const v = run('claude', ['plugin', 'validate', KIT], tmpdir());
  assert.equal(v.status, 0, v.stdout + v.stderr);
  const home = tmpHome();
  const lines = install({ home, targets: ['claude'] });
  assert.ok(lines.some((l) => /plugin install work-kit@work-kit --scope user: ok/.test(l)), lines.join('\n'));
  const d = run('claude', ['plugin', 'details', 'work-kit@work-kit'], home);
  assert.match(d.stdout, /Skills \(5\)\s+brainstorming, systematic-debugging, test-driven-development, verification-before-completion, work/);
  assert.match(d.stdout, /Agents \(3\)/);
  assert.match(d.stdout, /Hooks \(3\)\s+SessionStart, Stop, PreToolUse/);
  const always = Number(/Always-on:\s+~([\d,]+) tok/.exec(d.stdout)[1].replace(',', ''));
  assert.ok(always < 800, `always-on cost ${always} tokens`);
});

test('the unattended presets use flags the installed tools accept', { skip: !(has('claude') && has('codex')) && 'needs both CLIs' }, () => {
  // `--help` after the preset's own flags parses them without starting a session: an unknown flag exits non-zero.
  const home = tmpHome();
  for (const [name, p] of Object.entries(AGENT_PRESETS)) {
    const args = p.argv.slice(1).filter((a) => a !== '-');
    const r = run(p.argv[0], [...args, ...(name === 'claude' ? ['--max-budget-usd', '1', '--add-dir', home] : []), '--help'], home);
    assert.equal(r.status, 0, `${name}: ${p.argv.join(' ')}\n${r.stderr.slice(-300)}`);
  }
});

test('Codex: the same plugin and method reach the model prompt', { skip: !has('codex') && 'codex CLI not installed' }, () => {
  const home = tmpHome();
  const lines = install({ home, targets: ['codex'] });
  assert.ok(lines.some((l) => /plugin add work-kit@work-kit: ok/.test(l)), lines.join('\n'));
  const proj = tempRepo();
  const r = run('codex', ['debug', 'prompt-input', 'hello'], home, proj);
  assert.equal(r.status, 0, r.stderr.slice(-400));
  for (const s of ['work', 'test-driven-development', 'systematic-debugging', 'verification-before-completion', 'brainstorming']) assert.ok(r.stdout.includes(`work-kit:${s}`), s);
  assert.ok(r.stdout.includes('Done means the outcome is observed'), 'method block from ~/.codex/AGENTS.md');
  assert.ok(existsSync(join(home, '.codex', 'agents', 'implementer.toml')));
});
