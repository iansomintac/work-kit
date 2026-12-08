// Push rules: shell parsing and the git push / merge checks, moved unchanged out of hard-rules.mjs, plus the
// force-push check and judgePush used by the work kit. No hook wiring and no art or locked-file code lives here.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';

export const PROTECTED = new Set(['master', 'main']);

// Words and operators. Quotes are removed; $(...) and backtick bodies are kept in the word and also returned in `subs`
// so they are judged as commands of their own. Here-document bodies are skipped.
export function tokenize(src) {
  const toks = [], subs = [];
  let i = 0, word = null, heredocs = [];
  const s = String(src);
  const push = () => { if (word !== null) { toks.push({ t: 'w', v: word }); word = null; } };
  const op = (v) => { push(); toks.push({ t: 'o', v }); };
  const readSub = (start) => { // s[start] is after "$(" ; returns index after matching ")"
    let d = 1, j = start, q = null;
    while (j < s.length && d > 0) {
      const c = s[j];
      if (q) { if (c === q) q = null; else if (c === '\\' && q === '"') j++; }
      else if (c === "'" || c === '"') q = c;
      else if (c === '\\') j++;
      else if (c === '(') d++;
      else if (c === ')') d--;
      j++;
    }
    subs.push(s.slice(start, j - 1));
    return j;
  };
  while (i < s.length) {
    const c = s[i];
    if (c === '\n') {
      op('\n'); i++;
      for (const h of heredocs) { // skip the body up to the delimiter line
        while (i < s.length) {
          const e = s.indexOf('\n', i); const line = s.slice(i, e < 0 ? s.length : e); i = e < 0 ? s.length : e + 1;
          if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) break;
        }
      }
      heredocs = [];
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') { push(); i++; continue; }
    if (c === '#' && word === null) { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '\\') { if (s[i + 1] === '\n') { i += 2; continue; } word = (word ?? '') + (s[i + 1] ?? ''); i += 2; continue; }
    if (c === "'") { const e = s.indexOf("'", i + 1); word = (word ?? '') + s.slice(i + 1, e < 0 ? s.length : e); i = e < 0 ? s.length : e + 1; continue; }
    if (c === '"') {
      let j = i + 1, w = '';
      while (j < s.length && s[j] !== '"') {
        if (s[j] === '\\' && '"\\$`\n'.includes(s[j + 1])) { w += s[j + 1]; j += 2; continue; }
        if (s[j] === '$' && s[j + 1] === '(') { const k = readSub(j + 2); w += s.slice(j, k); j = k; continue; }
        if (s[j] === '`') { const e = s.indexOf('`', j + 1); const k = e < 0 ? s.length : e; subs.push(s.slice(j + 1, k)); w += s.slice(j, k + 1); j = k + 1; continue; }
        w += s[j]; j++;
      }
      word = (word ?? '') + w; i = j + 1; continue;
    }
    if (c === '$' && s[i + 1] === '(') { const k = readSub(i + 2); word = (word ?? '') + s.slice(i, k); i = k; continue; }
    if (c === '`') { const e = s.indexOf('`', i + 1); const k = e < 0 ? s.length : e; subs.push(s.slice(i + 1, k)); word = (word ?? '') + s.slice(i, k + 1); i = k + 1; continue; }
    if (c === '&' && s[i + 1] === '&') { op('&&'); i += 2; continue; }
    if (c === '|' && s[i + 1] === '|') { op('||'); i += 2; continue; }
    if (c === '|' && s[i + 1] === '&') { op('|'); i += 2; continue; }
    if (c === '&' && s[i + 1] === '>') { const ap = s[i + 2] === '>'; op(ap ? '&>>' : '&>'); i += ap ? 3 : 2; continue; }
    if (c === ';' || c === '|' || c === '&' || c === '(' || c === ')') { op(c === ';' && s[i + 1] === ';' ? ';' : c); i += c === ';' && s[i + 1] === ';' ? 2 : 1; continue; }
    if (c === '>' || c === '<') {
      if (word !== null && /^\d+$/.test(word)) word = null; // an fd number: 2>file
      let v = c; i++;
      if (c === '>' && (s[i] === '>' || s[i] === '|' || s[i] === '&')) v += s[i++];
      else if (c === '<' && s[i] === '<') { v += s[i++]; if (s[i] === '<') v += s[i++]; else if (s[i] === '-') v += s[i++]; }
      else if (c === '<' && (s[i] === '>' || s[i] === '&')) v += s[i++];
      op(v);
      if (v === '<<' || v === '<<-') { // read the delimiter now
        while (s[i] === ' ' || s[i] === '\t') i++;
        let d = '';
        while (i < s.length && !/[\s;&|<>()]/.test(s[i])) { if (s[i] === "'" || s[i] === '"') { const q = s[i]; const e = s.indexOf(q, i + 1); d += s.slice(i + 1, e < 0 ? s.length : e); i = e < 0 ? s.length : e + 1; } else d += s[i++]; }
        toks.push({ t: 'w', v: d }); heredocs.push({ delim: d, strip: v === '<<-' });
      }
      continue;
    }
    word = (word ?? '') + c; i++;
  }
  push();
  return { toks, subs };
}

const SEP = new Set(['&&', '||', ';', '|', '&', '\n', '(', ')']);
export const REDIR_WRITE = new Set(['>', '>>', '>|', '&>', '&>>', '<>']);

export function segments(src) {
  const { toks, subs } = tokenize(src);
  const segs = []; let cur = { words: [], redirs: [] };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.t === 'o' && SEP.has(t.v)) { if (cur.words.length || cur.redirs.length) segs.push(cur); cur = { words: [], redirs: [] }; continue; }
    if (t.t === 'o') { const n = toks[i + 1]; if (n && n.t === 'w') { cur.redirs.push({ op: t.v, target: n.v }); i++; } continue; }
    cur.words.push(t.v);
  }
  if (cur.words.length || cur.redirs.length) segs.push(cur);
  return { segs, subs };
}

const KEYWORDS = new Set(['!', '{', '}', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until', 'time', 'exec', 'command', 'builtin', 'nohup', 'noglob']);
const base = (w) => w.replace(/\\/g, '/').split('/').pop().replace(/\.(exe|cmd|bat|ps1)$/i, '').toLowerCase();

// The command and its arguments, past assignments, keywords and wrappers (sudo, env, nice, timeout, xargs).
export function commandOf(words) {
  let i = 0, viaXargs = false;
  const w = words;
  for (;;) {
    if (i >= w.length) return null;
    const x = w[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(x) || KEYWORDS.has(x)) { i++; continue; }
    const b = base(x);
    if (b === 'sudo' || b === 'doas') { i++; while (i < w.length && w[i].startsWith('-')) { if (/^-[ugCDhpRrT]$/.test(w[i])) i++; i++; } continue; }
    if (b === 'env') { i++; while (i < w.length && (w[i].startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[i]))) { if (/^-(u|C|S)$/.test(w[i])) i++; i++; } continue; }
    if (b === 'nice' || b === 'ionice' || b === 'stdbuf' || b === 'chrt' || b === 'taskset') { i++; while (i < w.length && w[i].startsWith('-')) { if (/^-[nc]$/.test(w[i])) i++; i++; } continue; }
    if (b === 'timeout') { i++; while (i < w.length && w[i].startsWith('-')) { if (/^-[sk]$/.test(w[i])) i++; i++; } i++; continue; }
    if (b === 'xargs') { i++; while (i < w.length && w[i].startsWith('-')) { if (/^-[IdEeLnPs]$/.test(w[i])) i++; i++; } viaXargs = true; continue; }
    return { cmd: b, args: w.slice(i + 1), viaXargs };
  }
}

// A package runner's inner command (npx npm install x, corepack yarn add x, npm exec -- ..., pnpm dlx ...), or null.
// `npx -c '<cmd>'` / `npm exec -c '<cmd>'` returns { script } to be judged as a command line of its own.
const RUNNER_VALUE_OPTS = new Set(['-p', '--package', '-c', '--call', '--prefix', '-w', '--workspace', '--registry', '--cache', '--userconfig']);
export function unwrapRunner(c) {
  if (!c) return null;
  let args;
  if (c.cmd === 'npx' || c.cmd === 'bunx' || c.cmd === 'corepack') args = c.args;
  else if (c.cmd === 'npm' && (c.args[0] === 'exec' || c.args[0] === 'x')) args = c.args.slice(1);
  else if ((c.cmd === 'pnpm' || c.cmd === 'yarn') && (c.args[0] === 'dlx' || c.args[0] === 'exec')) args = c.args.slice(1);
  else if (c.cmd === 'pnpx') args = c.args;
  else return null;
  let j = 0;
  while (j < args.length && args[j].startsWith('-')) {
    if (args[j] === '--') { j++; break; }
    if (args[j] === '-c' || args[j] === '--call') return { script: args[j + 1] ?? '' };
    if (args[j].startsWith('--call=')) return { script: args[j].slice(7) };
    j += RUNNER_VALUE_OPTS.has(args[j]) ? 2 : 1;
  }
  if (j >= args.length) return null;
  return { cmd: base(args[j]).replace(/@[^/]*$/, ''), args: args.slice(j + 1), viaXargs: c.viaXargs };
}

// ---- rule (b): git push ----------------------------------------------------------------------------------------------

export function gitOut(cwd, args) {
  try {
    const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 3000 });
    return r.status === 0 ? r.stdout.trim() : null;
  } catch { return null; }
}
export const realGit = {
  branch: (cwd) => gitOut(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
  pushDest: (cwd) => { const r = gitOut(cwd, ['rev-parse', '--symbolic-full-name', '@{push}']); return r ? r.replace(/^refs\/remotes\/[^/]+\//, '') : null; },
};

// git expands a short destination: heads/master and refs/heads/master and refs//heads/master all name master.
export const normRef = (r) => r.replace(/^\+/, '').replace(/\/{2,}/g, '/').replace(/^refs\//, '').replace(/^heads\//, '');

// Why this `git merge` (or `git pull` naming master/main) would merge into master or main, or null.
// Merging master into a feature branch is allowed (by design); only the checkout on master/main is guarded.
export function gitMergeIntoProtected(args, cwd, git = realGit) {
  let i = 0, dir = cwd;
  while (i < args.length && args[i].startsWith('-')) {
    const a = args[i];
    if (a === '-C') { dir = path.resolve(dir, args[i + 1] ?? '.'); i += 2; continue; }
    if (a === '-c' || a === '--git-dir' || a === '--work-tree' || a === '--namespace') { i += 2; continue; }
    i++;
  }
  const sub = args[i], rest = args.slice(i + 1);
  if (sub !== 'merge' && sub !== 'pull') return null;
  if (rest.some((a) => ['--abort', '--continue', '--quit'].includes(a))) return null;
  if (sub === 'pull' && !rest.some((a) => PROTECTED.has(normRef(a.replace(/^origin\//, ''))))) return null;
  const b = git.branch(dir);
  return b && PROTECTED.has(b) ? `a git ${sub} while on ${b} merges into ${b}` : null;
}

// Why this `git ...` pushes to master or main, or null.
// `opts.viaXargs`: arguments come from stdin, so the destination cannot be read.
export function gitPushToProtected(args, cwd, git = realGit, opts = {}) {
  let i = 0, dir = cwd;
  const configs = [];
  while (i < args.length && args[i].startsWith('-')) { // git's own options before the subcommand
    const a = args[i];
    if (a === '-C') { dir = path.resolve(dir, args[i + 1] ?? '.'); i += 2; continue; }
    if (a === '-c') { configs.push(args[i + 1] ?? ''); i += 2; continue; }
    if (a === '--git-dir' || a === '--work-tree' || a === '--namespace') { i += 2; continue; }
    i++;
  }
  if (args[i] !== 'push') return null;
  if (opts.viaXargs) return 'a git push fed by xargs has a destination that cannot be checked; use a literal branch name';
  for (const cfg of configs) {
    const m = /^remote\.[^=]*\.push=(.*)$/i.exec(cfg);
    if (m) { const d = m[1].includes(':') ? m[1].slice(m[1].indexOf(':') + 1) : m[1]; if (PROTECTED.has(normRef(d)) || d.includes('*')) return `-c ${cfg} pushes to ${normRef(d)}`; }
  }
  const rest = args.slice(i + 1), pos = [];
  let repoOpt = false;
  for (let j = 0; j < rest.length; j++) {
    const a = rest[j];
    if (a === '--') { pos.push(...rest.slice(j + 1)); break; }
    if (a === '--all' || a === '--mirror' || a === '--branches') return `git push ${a} pushes every branch, master and main included`;
    if (a === '--repo') { repoOpt = true; j++; continue; }
    if (a.startsWith('--repo=')) { repoOpt = true; continue; }
    if (a === '-o' || a === '--push-option' || a === '--receive-pack' || a === '--exec') { j++; continue; }
    if (a.startsWith('-')) continue;
    pos.push(a);
  }
  if (pos.some((p) => /[$`]/.test(p))) return 'a git push whose remote or refspec is a variable or $(...) cannot be checked; use a literal branch name';
  const refspecs = repoOpt ? pos : pos.slice(1);
  if (!refspecs.length) {
    const b = git.branch(dir);
    if (b && PROTECTED.has(b)) return `a git push without a refspec on branch ${b} pushes ${b}`;
    const d = git.pushDest(dir);
    if (d && PROTECTED.has(d)) return `a git push without a refspec here pushes to ${d} (the branch's push destination)`;
    return null;
  }
  for (const spec of refspecs) {
    const r = spec.replace(/^\+/, '').replace(/\/{2,}/g, '/');
    if (r.includes('*')) return `the refspec ${spec} is a wildcard that takes in master and main`;
    const k = r.indexOf(':');
    const src = k < 0 ? r : r.slice(0, k);
    let dst = k < 0 ? r : r.slice(k + 1);
    if (k >= 0 && !dst) dst = src; // "master:" pushes master to master
    if (dst === 'HEAD' || dst === '@') { const b = git.branch(dir); if (b && PROTECTED.has(b)) return `the refspec ${spec} pushes HEAD while on ${b}`; continue; }
    if (PROTECTED.has(normRef(dst))) return `the refspec ${spec} pushes to ${normRef(dst)}`;
  }
  return null;
}


// ---- work kit additions ----------------------------------------------------------------------------------------------

// Why this git argv is a force push, or null. `args` is git's argv; global options before the subcommand are skipped.
export function forcePushReason(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) {
    i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(args[i]) ? 2 : 1;
  }
  if (args[i] !== 'push') return null;
  for (const a of args.slice(i + 1)) {
    if (a === '--') break;
    if (a === '--force' || a === '--force-if-includes' || a === '--force-with-lease' || a.startsWith('--force-with-lease=')) return `git push ${a} is a force push`;
    if (/^-[A-Za-z]+$/.test(a) && a.slice(1).includes('f')) return `git push ${a} is a force push`;
    if (!a.startsWith('-') && a.startsWith('+')) return `the refspec ${a} forces the push`;
  }
  return null;
}

const nonOptWords = (args) => { const out = []; let end = false; for (const a of args) { if (!end && a === '--') { end = true; continue; } if (end || !a.startsWith('-')) out.push(a); } return out; };

// Judge a command line for pushes only: a push to master or main, or a force push.
export function judgePush(command, { cwd, git = realGit, depth = 0 } = {}) {
  if (depth > 4 || typeof command !== 'string') return { deny: false };
  const { segs, subs } = segments(command);
  let dir = cwd;
  for (const seg of segs) {
    let c = commandOf(seg.words);
    for (let n = 0; n < 4; n++) {
      const u = unwrapRunner(c);
      if (!u) break;
      if (u.script !== undefined) { const r = judgePush(u.script, { cwd: dir, git, depth: depth + 1 }); if (r.deny) return r; c = null; break; }
      c = u;
    }
    if (!c) continue;
    if (c.cmd === 'cd' || c.cmd === 'pushd') {
      const t = nonOptWords(c.args)[0];
      if (t && !/[$`]/.test(t) && t !== '-') dir = path.resolve(dir, t === '~' ? homedir() : t.startsWith('~/') ? path.join(homedir(), t.slice(2)) : t);
      else if (!t) dir = homedir();
      continue;
    }
    if (['bash', 'sh', 'zsh', 'dash', 'ksh'].includes(c.cmd)) {
      const k = c.args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a));
      if (k >= 0 && c.args[k + 1] !== undefined) { const r = judgePush(c.args[k + 1], { cwd: dir, git, depth: depth + 1 }); if (r.deny) return r; }
    }
    if (c.cmd === 'eval') { const r = judgePush(c.args.join(' '), { cwd: dir, git, depth: depth + 1 }); if (r.deny) return r; }
    if (c.cmd === 'git') {
      const why = gitPushToProtected(c.args, dir, git, { viaXargs: c.viaXargs }) || forcePushReason(c.args);
      if (why) return { deny: true, reason: `Blocked: ${why}.` };
    }
  }
  for (const sub of subs) { const r = judgePush(sub, { cwd: dir, git, depth: depth + 1 }); if (r.deny) return r; }
  return { deny: false };
}
