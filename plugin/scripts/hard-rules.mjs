#!/usr/bin/env node
// PreToolUse hook: no push to master or main, no force push. Exits 0 always; silent on any fault.
import { readFileSync } from 'node:fs';
import { PROTECTED, judgePush } from './push-rules.mjs';

const BASE = 'No push to master or main, and no force push: push a feature branch and open a pull request.';
const deny = (extra) => process.stdout.write(JSON.stringify({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: extra ? `${BASE} ${extra}` : BASE },
}));

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const ti = (input && input.tool_input) || {};
  if (input && input.tool_name === 'Bash' && typeof ti.command === 'string') {
    const r = judgePush(ti.command, { cwd: typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd() });
    if (r && r.deny) deny(r.reason);
  } else if (input && /^mcp__github__(push_files|create_or_update_file|delete_file)$/.test(String(input.tool_name))) {
    if (typeof ti.branch === 'string' && PROTECTED.has(ti.branch)) deny(`The branch ${ti.branch} is protected.`);
  }
} catch { /* silent */ }
process.exit(0);
