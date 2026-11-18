#!/usr/bin/env node
// SessionStart hook: keep .kit/ out of git by a line in the repository's info/exclude (never .gitignore). Exits 0 always.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { projectRoot } from './hook-core.mjs';

try {
  try { readFileSync(0, 'utf8'); } catch { /* stdin is not needed */ }
  const root = projectRoot(process.env, process.cwd());
  const out = execFileSync('git', ['-C', root, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  if (out) {
    const common = isAbsolute(out) ? out : resolve(root, out);
    const file = join(common, 'info', 'exclude');
    const had = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (!had.split(/\r?\n/).some((l) => l.trim() === '.kit/')) {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, (had && !had.endsWith('\n') ? '\n' : '') + '.kit/\n');
    }
  }
} catch { /* not a repo, or any fault: nothing */ }
process.exit(0);
