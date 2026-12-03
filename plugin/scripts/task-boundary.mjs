#!/usr/bin/env node
// PostToolUse hook on Bash: a `git commit` is where a task ends, so this is where the session checks whether to
// carry on or hand off ("one objective, two sessions"). A run's lead, which hands every task to fresh helpers,
// carries on unless a stop applies. Prints one nudge after a commit; silent otherwise. Exits 0 always.
let input = '';
try {
  for await (const chunk of process.stdin) input += chunk;
} catch { /* no stdin: nothing to check */ }
let hook;
try { hook = JSON.parse(input); } catch { process.exit(0); }
const cmd = String(hook?.tool_input?.command ?? '');
if (!/\bgit\b[^|;&]*\bcommit\b/.test(cmd) || /--dry-run/.test(cmd)) process.exit(0);
const message = [
  'TASK BOUNDARY ("one objective, two sessions"): a commit just landed.',
  'If you are the LEAD of a run (you hand each task to fresh helpers and do not plan or build in your own context):',
  'record the task in the progress log, then carry on to the next task unless a stop applies',
  "(plan approval, merge/push, the same fix failed twice, spend beyond what the owner approved, a decision only the owner can make,",
  'or your own context growing large); at a stop, send a push notification, then ask the owner.',
  'If you are a HELPER inside a run: finish your report (at most ~10 lines) and end.',
  "Otherwise (an ordinary session): is the next step a NEW task? If yes, stop: write the hand-off (progress line and the next session's prompt),",
  'commit it, then start the successor yourself (talk-and-run skill, "Context stop and hand-off") unless the work is finished;',
  'never ask; tell the owner after where you stopped and what the next session does, and end.',
  'Carry on only if the next step finishes THIS task, or is small, short and closely related to it. Say which in one line.',
  'This outranks "execute without pausing" in any skill or prompt.',
].join(' ');
process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PostToolUse',
    additionalContext: message,
  },
}));
process.exit(0);
