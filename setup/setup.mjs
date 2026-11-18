#!/usr/bin/env node
// work-kit setup: merges env defaults into ~/.claude/settings.json and keeps one work-kit block in ~/.claude/CLAUDE.md.
//   node setup/setup.mjs [--home <dir>]
// Refuses (one line, exit 1, nothing written) when settings.json is not valid JSON or the CLAUDE.md markers are broken.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MARK_START = '<!-- work-kit start -->';
export const MARK_END = '<!-- work-kit end -->';

export function upsertBlock(existing, body) {
  const block = `${MARK_START}\n${body.replace(/\s+$/, '')}\n${MARK_END}`;
  const s = existing.indexOf(MARK_START);
  const e = existing.indexOf(MARK_END);
  const sTwice = s !== -1 && existing.indexOf(MARK_START, s + 1) !== -1;
  const eTwice = e !== -1 && existing.indexOf(MARK_END, e + 1) !== -1;
  if (s !== -1 && e !== -1 && s < e && !sTwice && !eTwice) {
    return existing.slice(0, s) + block + existing.slice(e + MARK_END.length);
  }
  if (s === -1 && e === -1) {
    if (existing === '') return `${block}\n`;
    const sep = existing.endsWith('\n\n') || existing.endsWith('\r\n\r\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
    return `${existing}${sep}${block}\n`;
  }
  throw new Error('CLAUDE.md has a broken work-kit block; fix the markers by hand');
}

export function mergeEnv(settings, defaults) {
  const env = settings.env && typeof settings.env === 'object' && !Array.isArray(settings.env) ? { ...settings.env } : {};
  const added = [];
  for (const [k, v] of Object.entries(defaults)) {
    if (!(k in env)) { env[k] = v; added.push(k); }
  }
  return { settings: { ...settings, env }, added };
}

const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);

export function runSetup({ home, kitDir }) {
  const dir = join(home, '.claude');
  const settingsPath = join(dir, 'settings.json');
  const mdPath = join(dir, 'CLAUDE.md');
  const defaults = JSON.parse(readFileSync(join(kitDir, 'setup', 'settings-defaults.json'), 'utf8')).env;
  const body = readFileSync(join(kitDir, 'setup', 'CLAUDE.md'), 'utf8');

  // Work everything out before writing anything, so a refusal leaves both files alone.
  const oldSettings = read(settingsPath);
  let parsed = {};
  if (oldSettings !== null) {
    try { parsed = JSON.parse(oldSettings); } catch { throw new Error(`${settingsPath} is not valid JSON; fix it by hand`); }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${settingsPath} is not a JSON object; fix it by hand`);
  }
  const { settings, added } = mergeEnv(parsed, defaults);
  const newSettings = oldSettings !== null && added.length === 0 ? oldSettings : `${JSON.stringify(settings, null, 2)}\n`;

  const oldMd = read(mdPath);
  let newMd;
  try { newMd = upsertBlock(oldMd ?? '', body); } catch (err) { throw new Error(`${mdPath}: ${err.message}`); }

  const changed = [];
  mkdirSync(dir, { recursive: true });
  if (newSettings !== oldSettings) { writeFileSync(settingsPath, newSettings); changed.push(settingsPath); }
  if (newMd !== oldMd) { writeFileSync(mdPath, newMd); changed.push(mdPath); }
  return { changed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const i = process.argv.indexOf('--home');
  const home = i > 0 ? resolve(process.argv[i + 1]) : homedir();
  const kitDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const { changed } = runSetup({ home, kitDir });
    console.log(changed.length ? `work-kit setup: updated ${changed.join(', ')}` : 'work-kit setup: nothing to change');
  } catch (err) {
    console.log(`work-kit setup: ${err.message}`);
    process.exit(1);
  }
}
