#!/usr/bin/env node
// Stop hook: a recommendation or estimate needs a source beside it. Exits 0 always; silent on any fault.
import { readFileSync } from 'node:fs';
import { lastAssistantText, unsourced } from './sourced-core.mjs';

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (input && !input.stop_hook_active && !input.agent_id) {
    let text = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : '';
    if (!text && typeof input.transcript_path === 'string') {
      try { text = lastAssistantText(readFileSync(input.transcript_path, 'utf8')); } catch { /* no transcript */ }
    }
    const bad = unsourced(text);
    if (bad.length) {
      const quoted = bad.slice(0, 4).map((s) => `\n- "${s}"`).join('');
      process.stdout.write(JSON.stringify({
        decision: 'block',
        reason: `Recommendations need a source beside them: a URL you read, a test or command you ran (in backticks) with its result, or the word "unverified".${quoted}`,
      }));
    }
  }
} catch { /* silent */ }
process.exit(0);
