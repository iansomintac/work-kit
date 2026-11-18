#!/usr/bin/env node
// Stop hook: past the context line, ask the session to write a hand-off and end. Exits 0 always; silent on any fault.
import { readFileSync } from 'node:fs';
import { contextTokensOf, thresholdFrom } from './hook-core.mjs';

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (input && !input.stop_hook_active && !input.agent_id && typeof input.transcript_path === 'string') {
    const limit = thresholdFrom(process.env);
    if (contextTokensOf(readFileSync(input.transcript_path, 'utf8')) >= limit) {
      process.stdout.write(JSON.stringify({
        decision: 'block',
        reason: `Context is past ${limit} tokens. Finish the current task, write the hand-off to .kit/resume.md (done, next, open questions), commit, and end this session; continue in a fresh one.`,
      }));
    }
  }
} catch { /* silent */ }
process.exit(0);
