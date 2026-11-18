#!/usr/bin/env node
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { runBrain } from '../lib/brain/cli.mjs';

function realCtx() {
  const data = process.env.CLAUDE_PLUGIN_DATA || join(homedir(), '.claude', 'work-kit-data');
  return {
    root: process.env.BRAIN_ROOT || join(data, 'brain'),
    today: new Date().toLocaleDateString('en-CA'),
    cwd: process.cwd(),
    rateFile: process.env.BRAIN_USAGE_FILE || join(homedir(), '.claude', 'usage-latest.json'),
    jobsDir: process.env.BRAIN_JOBS_DIR || join(homedir(), '.claude', 'jobs'),
    ledgerDir: join(data, 'ledger'),
    // Only `brain triage delete` calls this, and always with argv ['rm', id]; tests inject a fake.
    rm: argv => spawnSync('claude', argv, { encoding: 'utf8' }),
    binPath: process.env.BRAIN_BIN || fileURLToPath(import.meta.url),
  };
}

const { stdout, code } = runBrain(process.argv.slice(2), realCtx());
process.stdout.write(stdout);
process.exitCode = code;
