#!/usr/bin/env node
// PreToolUse hook on Agent: a default nudge to give each helper a model. Never decides permission. Exits 0 always.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { modelClass, opusReason, projectRoot, stripPluginPrefix } from './hook-core.mjs';

const modelLine = (file) => {
  try { const m = /^model:[ \t]*(.*)$/m.exec(readFileSync(file, 'utf8')); return m ? m[1].replace(/^["']|["']\s*$/g, '').trim() : ''; }
  catch { return ''; }
};

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const ti = (input && input.tool_input) || {};
  if (input && input.tool_name === 'Agent') {
    let model = typeof ti.model === 'string' ? ti.model : '';
    const type = typeof ti.subagent_type === 'string' ? ti.subagent_type : '';
    if (!model && type) {
      const name = stripPluginPrefix(type);
      const root = process.env.CLAUDE_PLUGIN_ROOT;
      if (root) model = modelLine(join(root, 'agents', `${name}.md`));
      if (!model) model = modelLine(join(projectRoot(process.env, process.cwd()), '.claude', 'agents', `${name}.md`));
    }
    const cls = modelClass(model);
    let note = '';
    if (cls === 'none' || cls === 'other') {
      note = 'Default: give each helper a model (sonnet for bounded work, haiku for lookups). This is a default; edit it in the work-kit block of ~/.claude/CLAUDE.md.';
    } else if (cls === 'opus' && !opusReason(ti.prompt)) {
      note = 'Default: this helper runs on Opus. Add a line "Opus because: <reason>" to its prompt, or use sonnet for bounded work. This is a default; edit it in the work-kit block of ~/.claude/CLAUDE.md.';
    }
    if (note) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: note } }));
  }
} catch { /* silent */ }
process.exit(0);
