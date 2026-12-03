#!/usr/bin/env node
// PreToolUse hook on Edit|Write|MultiEdit|NotebookEdit: a file-tool write of a run's .kit/runs/<run>/progress.md is
// denied, because the progress log is written only through bin/run-log.mjs. Bash commands are not parsed.
// Prints a PreToolUse deny on stdout and exits 0; a fault lets the call through.
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';

const PROGRESS_RE = /(^|\/)\.kit\/runs\/[^\s/'"]+\/progress\.md$/;

export function progressWriteRefusal(tool, input = {}) {
  if (!['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) return null;
  const f = String(input.file_path || input.notebook_path || '');
  // Normalise first: `runs/a/../a/progress.md` and `runs//a/./progress.md` name the same file.
  const norm = posix.normalize(f.replace(/\\/g, '/'));
  if (!PROGRESS_RE.test(norm)) return null;
  return `${tool} of ${f} refused: .kit/runs/<run>/progress.md is written only through run-log; use  node "\${CLAUDE_PLUGIN_ROOT}/bin/run-log.mjs" row <run> --task N --role R --status S`;
}

try {
  let input;
  try { input = JSON.parse(readFileSync(0, 'utf8')); } catch { input = null; }
  const why = input && progressWriteRefusal(input.tool_name, input.tool_input || {});
  if (why) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `progress-guard: ${why}` } }));
  }
} catch (e) {
  process.stderr.write(`progress-guard: ${e && e.message}; call not judged.\n`);
}
process.exit(0);
