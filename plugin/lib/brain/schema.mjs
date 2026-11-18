export const TYPES = ['product', 'roadmap', 'decision', 'research', 'unresolved', 'rule', 'person', 'objective'];

// Body-byte caps per type.
export const CAPS = { product: 2500, roadmap: 3500, decision: 1200, research: 1500, unresolved: 600, rule: 800, person: 3000, objective: 1500 };

export const REQUIRED = {
  all: ['type', 'title', 'verified', 'checked'],
  product: ['summary'],
  decision: ['decided_by', 'date', 'status'],
  research: ['source', 'date', 'confidence', 'recheck_by'],
  unresolved: ['searched', 'date'],
  rule: ['area', 'applies_to', 'check'],
  roadmap: [],
  person: [],
  objective: ['quote', 'source', 'date', 'goal', 'done_when', 'status', 'budget'],
};

export const ENUMS = {
  decided_by: ['owner', 'agent'],
  status: ['active', 'superseded', 'dropped'], // decision status
  confidence: ['checked', 'read'],
  roadmapStatus: ['todo', 'doing', 'done', 'paused', 'dropped'],
  objectiveStatus: ['active', 'parked', 'done', 'killed'],
};

export const LINK_FIELDS = ['because', 'supersedes', 'caught_by', 'evidence', 'used_by', 'superseded_by'];

const PROMPTS = {
  product: 'What the product is, in a few lines.',
  roadmap: 'step <id> | <status> | deps: - | <title> | done: <done_when> | kw: <words>',
  decision: 'The ruling, then why.',
  research: 'What was found and where.',
  unresolved: 'The open question and what was already searched.',
  rule: 'The rule, then why.',
  person: 'Who the owner is and how he works.',
  objective: 'Not doing: <list>. Then the plan in a few lines.',
};

function template(type) {
  const keys = [...REQUIRED.all, ...REQUIRED[type]];
  const fm = keys.map(k => (k === 'type' ? `type: ${type}` : `${k}: `)).join('\n');
  return `---\n${fm}\n---\n${PROMPTS[type]}\n`;
}

export const TEMPLATES = Object.fromEntries(TYPES.map(t => [t, template(t)]));
