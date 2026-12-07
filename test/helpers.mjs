// Test helpers: throwaway git repositories and a sample initiative.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KIT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const WK = join(KIT, 'bin', 'wk');

export function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** A fresh repository with one commit, a package.json-free layout and a `check.sh` helper. */
export function tempRepo(prefix = 'wk-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  git(dir, 'init', '-q', '-b', 'work');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'README.md'), '# sample\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

export function write(dir, rel, text) {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
}

export function wk(cwd, args, { input = '', env = {} } = {}) {
  const r = spawnSync(process.execPath, [WK, ...args], { cwd, input, encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1', WK_ROLE: '', WK_ENV_PASS: 'FIXTURE_*', ...env } });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

/**
 * The sample initiative used across drivers: a greeting module and its documentation.
 *  R1 greet() returns "hello, <name>"     accept: node -e test
 *  R2 the README documents greet()        accept: grep
 *  T0 prerequisite (create src/), T1 greet (traces R1, depends T0), T2 docs (traces R2, depends T1)
 */
export function sampleDefinition(work) {
  work.asks = [
    { id: 'A1', text: 'a greet function', covered_by: ['R1'] },
    { id: 'A2', text: 'documented in the README', covered_by: ['R2'] },
  ];
  work.requirements = [
    { id: 'R1', must: true, text: 'greet(name) returns "hello, <name>"', accept: [{ id: 'R1.a', run: `node -e "import('./src/greet.mjs').then(m=>process.exit(m.greet('ian')==='hello, ian'?0:1))"` }] },
    { id: 'R2', must: true, text: 'the README documents greet()', accept: [{ id: 'R2.a', run: 'grep -q "greet(name)" README.md' }] },
  ];
  work.tasks = [
    { id: 'T0', title: 'create src/', prereq_for: ['T1'], why: 'greet needs a source folder', verify: { run: 'test -d src' }, state: 'todo' },
    { id: 'T1', title: 'write greet()', traces: ['R1'], why: 'R1 is the function itself', depends: ['T0'], verify: { accept: 'R1.a' }, state: 'todo' },
    { id: 'T2', title: 'document greet()', traces: ['R2'], why: 'R2 asks for the README text', depends: ['T1'], verify: { accept: 'R2.a' }, state: 'todo' },
  ];
  return work;
}

/** Three independent tasks (TA, TB, TC: one file each) and one that needs all three (TD). */
export function parallelDefinition(work) {
  const files = ['a', 'b', 'c', 'd'];
  work.asks = [{ id: 'A1', text: 'four files', covered_by: ['R1', 'R2', 'R3', 'R4'] }];
  work.requirements = files.map((f, i) => ({ id: `R${i + 1}`, must: true, text: `${f}.txt exists`, accept: [{ id: `R${i + 1}.a`, run: `test -f ${f}.txt` }] }));
  work.tasks = files.map((f, i) => ({ id: `T${f.toUpperCase()}`, title: `write ${f}.txt`, traces: [`R${i + 1}`], depends: f === 'd' ? ['TA', 'TB', 'TC'] : [], verify: { accept: `R${i + 1}.a` }, state: 'todo' }));
  return work;
}

const append = (dir, rel, text) => write(dir, rel, (existsSync(join(dir, rel)) ? readFileSync(join(dir, rel), 'utf8') : '') + text);

/** What a correct builder does for each sample task. */
export const BUILD = {
  T0: (dir) => write(dir, 'src/.keep', ''),
  T1: (dir) => write(dir, 'src/greet.mjs', 'export const greet = (n) => `hello, ${n}`;\n'),
  T2: (dir) => write(dir, 'README.md', '# sample\n\ngreet(name) returns "hello, <name>".\n'),
  TA: (dir) => write(dir, 'a.txt', 'a\n'),
  TB: (dir) => write(dir, 'b.txt', 'b\n'),
  TC: (dir) => write(dir, 'c.txt', 'c\n'),
  TD: (dir) => write(dir, 'd.txt', 'd\n'),
  TX: (dir) => append(dir, 'shared.txt', 'x\n'),
  TY: (dir) => append(dir, 'shared.txt', 'y\n'),
};
