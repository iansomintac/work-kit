// Eval bank library. Reads a bank from a directory given by the caller; never decides what the bank says.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_BANK_DIR = join(homedir(), '.claude', 'brain-evals', 'v2');

const FILES = ['questions.json', 'key.json', 'gate-tasks.json'];

export function bankDir(env = process.env) {
  return env.BRAIN_BANK_DIR || DEFAULT_BANK_DIR;
}

export function bankDigest(dir) {
  const h = createHash('sha256');
  FILES.forEach((f, i) => {
    if (i) h.update('\n');
    h.update(readFileSync(join(dir, f)));
  });
  return h.digest('hex');
}

export function loadBank(dir, { sha, requireSha } = {}) {
  const all = [...FILES, 'MANIFEST.json'];
  if (!existsSync(dir) || all.some((f) => !existsSync(join(dir, f)))) {
    throw new Error(`brain bank missing: ${dir}`);
  }
  if (requireSha && !sha) throw new Error('brain bank sha required');
  const digest = bankDigest(dir);
  if (sha && !digest.startsWith(sha)) throw new Error('brain bank digest mismatch');
  const read = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  return { questions: read('questions.json'), key: read('key.json'), gateTasks: read('gate-tasks.json'), digest };
}

export function writeQuestionsOnly(bank, destFile) {
  const text = bank.questions.map((q) => `## ${q.id}\n\n${q.question}\n`).join('\n');
  writeFileSync(destFile, text);
}

export function writeManifest(dir) {
  const m = { digest: bankDigest(dir), count: JSON.parse(readFileSync(join(dir, 'questions.json'), 'utf8')).length };
  writeFileSync(join(dir, 'MANIFEST.json'), JSON.stringify(m, null, 2) + '\n');
  return m;
}

export function addQuestion(dir, { question, answer, source, source_page, match, public: isPublic = true, found }) {
  const qFile = join(dir, 'questions.json');
  const kFile = join(dir, 'key.json');
  const questions = JSON.parse(readFileSync(qFile, 'utf8'));
  const key = JSON.parse(readFileSync(kFile, 'utf8'));
  const max = Math.max(0, ...[...questions, ...key].map((e) => Number(/^Q(\d+)$/.exec(e.id)?.[1] ?? 0)));
  const id = `Q${max + 1}`;
  questions.push({ id, public: isPublic, question });
  key.push({ id, answer, match, source_page, source, found });
  writeFileSync(qFile, JSON.stringify(questions));
  writeFileSync(kFile, JSON.stringify(key));
  const { digest } = writeManifest(dir);
  return { id, digest };
}
