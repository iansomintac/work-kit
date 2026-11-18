// The sourced-claims check, standalone (no imports). Moved unchanged from sourced-stop.mjs, which re-exports it.

// "you should", "estimated" and a bare "about N" were dropped after the lead's reviewer showed them blocking harmless text
// ("You should see the button", "It was estimated by the previous run", "has about 3 lines"); "about N" counts only after a
// verb that makes it a forecast (takes, costs, saves, room for ...).
const RECOMMENDS = /\b(?:i(?: would|'d)? recommend\b|my recommendation|recommendation:|recommended\b|i(?: would|'d)? suggest\b|i'd go with|best option|we should\b(?!n|\s+not)|i propose\b)|\b(?:i estimate|my estimate|roughly|approximately)\b|\b(?:takes?|costs?|saves?|room for|needs?|lasts?|drops? by|cuts?)\s+(?:about|around|roughly|~)\s*\$?\d/i;
const CMD = '(?:node|npm|npx|git|wc|grep|rg|curl|vitest|python3?|cat|ls|gh|sed|awk|jq)';
const SOURCE = new RegExp(`https?://\\S+|\\bunverified\\b|(?<![\\w./-])[\\w./-]{1,200}\\.test\\.[tj]sx?\\b|\`${CMD}\\b[^\`]*\``, 'i');
// checked line by line: one regex over `label:.*(source)` backtracked for 24.6 s on a 200 KB line (review of fe9cd0b1)
const SOURCE_LABEL = /^\s*[*_]*(?:sources?|evidence)[*_]*\s*:/i;
const hasSourceLine = (t) => t.split('\n').some((l) => SOURCE_LABEL.test(l) && SOURCE.test(l));

/** The sentences of `text` that recommend or estimate with no source beside them (same paragraph). */
export function unsourced(text) {
  // fenced code is not prose; a phrase in quotation marks is quoted, not claimed ("the "roughly half" guess")
  const t = String(text || '').replace(/```[\s\S]*?(?:```|$)/g, '\n\n').replace(/"[^"\n]{1,120}"|“[^”\n]{1,120}”/g, '""');
  if (hasSourceLine(t)) return [];
  const out = [];
  for (const para of t.split(/\n\s*\n/)) {
    if (!RECOMMENDS.test(para) || SOURCE.test(para)) continue;
    for (const s of para.split(/(?<=[.!?])\s+|\n+/)) if (RECOMMENDS.test(s)) out.push(s.trim().slice(0, 160));
  }
  return out;
}

/** The text of the last assistant message in a transcript (JSONL). */
export function lastAssistantText(transcript) {
  let last = '';
  for (const line of String(transcript).split(/\r?\n/)) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (!e || e.type !== 'assistant' || e.isSidechain || !e.message || !Array.isArray(e.message.content)) continue;
    const txt = e.message.content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');
    if (txt.trim()) last = txt;
  }
  return last;
}
