// plugin/lib/record.mjs — one record: parse, validate, serialize. Knows nothing about directories.
export const TYPES = ['defect', 'ruling', 'precedent', 'gotcha', 'prediction'];
export const STATUSES = ['proposed', 'active', 'superseded', 'retired'];
export const PROJECTS = ['shared'];
export const DECIDERS = ['owner', 'cd', 'agent'];
export const FIELD_ORDER = ['id', 'type', 'project', 'class', 'status', 'supersedes', 'enforcement', 'enforced_since', 'caught_by',
  'paths', 'evidence', 'decided_by', 'quote', 'source', 'recurred', 'date'];
const ENFORCEMENT = /^(none|hook:[^\s]+|test:[^\s#]+#[^\s]+|rule:[^\s]+|gate:[^\s]+)$/;
export const ID_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*$/;
const ID = ID_RE;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE = DATE_RE;

// Every problem validateRecord can report, each with a stable id and the field its message is
// prefixed with. test/record.test.mjs asserts that each id here is covered by a must-fail fixture
// whose EXPECT names that field, or is listed in UNFIXTURED below with a reason. Counting fixture
// files is not enumeration: seven files can all exercise the same three rules and the count says
// nothing about the other twenty. The mapping is rule -> field, so one fixture may cover several
// rules that share a field; what it guarantees is that no field of the judgement goes unfixtured.
export const RULES = [
  { id: 'R01', expect: 'id', what: 'id is required' },
  { id: 'R02', expect: 'id', what: 'id must read YYYY-MM-DD-slug' },
  { id: 'R03', expect: 'id', what: 'id must equal the filename' },
  { id: 'R04', expect: 'type', what: 'type is required' },
  { id: 'R05', expect: 'type', what: 'type must be one of TYPES' },
  { id: 'R06', expect: 'type', what: 'type must equal the directory it sits in' },
  { id: 'R07', expect: 'project', what: 'project is required' },
  { id: 'R08', expect: 'project', what: 'project must be a lowercase slug' },
  { id: 'R09', expect: 'status', what: 'status is required' },
  { id: 'R10', expect: 'status', what: 'status must be one of STATUSES' },
  { id: 'R11', expect: 'evidence', what: 'evidence is required' },
  { id: 'R12', expect: 'date', what: 'date is required' },
  { id: 'R13', expect: 'date', what: 'date must read YYYY-MM-DD' },
  { id: 'R14', expect: 'class', what: 'a defect must carry a class' },
  { id: 'R15', expect: 'class', what: "a defect's class must be listed in classes.md" },
  { id: 'R16', expect: 'class', what: 'only a defect carries a class' },
  { id: 'R17', expect: 'enforcement', what: 'a defect must carry an enforcement' },
  { id: 'R18', expect: 'enforcement', what: 'enforcement must match one of the known forms' },
  { id: 'R19', expect: 'enforced_since', what: 'enforced_since is required once enforcement is set' },
  { id: 'R20', expect: 'enforced_since', what: 'enforced_since must read YYYY-MM-DD' },
  { id: 'R21', expect: 'decided_by', what: 'decided_by must be one of DECIDERS' },
  { id: 'R22', expect: 'quote', what: 'a ruling or precedent decided by the owner must carry a quote' },
  { id: 'R23', expect: 'paths', what: 'paths must be a list' },
  { id: 'R24', expect: 'recurred', what: 'recurred must be a list' },
  { id: 'R25', expect: 'recurred', what: 'every recurred entry must read YYYY-MM-DD' },
  // The offending key IS the field here, so there is no fixed name to expect. The fixture uses the
  // real typo this rule exists to catch — `enforcment` for `enforcement` — and EXPECTs that key.
  { id: 'R26', expect: 'enforcment', what: 'a frontmatter key outside FIELD_ORDER is an unknown field' },
  { id: 'R27', expect: 'caught_by', what: 'caught_by must be a non-empty string when present' },
];

// Rules with no fixture that isolates them, and why. A must-fail fixture must produce that field's
// problems and no others, so a rule that cannot be provoked alone belongs here in writing rather
// than being quietly untested. Empty is the goal, not an excuse for leaving it empty.
export const UNFIXTURED = [];

export class RecordError extends Error {
  constructor(field, message) { super(`${field}: ${message}`); this.field = field; }
}

function parseScalar(raw, field) {
  const s = raw.trim();
  if (s === 'null' || s === '') return null;
  if (s.startsWith('[')) {
    if (!s.endsWith(']')) throw new RecordError(field, 'list must close on the same line');
    const inner = s.slice(1, -1).trim();
    return inner === '' ? [] : inner.split(',').map(x => x.trim());
  }
  if (s.startsWith('{') || s.startsWith('|') || s.startsWith('>')) throw new RecordError(field, 'only scalars, null and single-line lists are supported');
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
  return s;
}

export function parseRecord(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') throw new RecordError('frontmatter', 'file must start with ---');
  const end = lines.indexOf('---', 1);
  if (end < 0) throw new RecordError('frontmatter', 'no closing ---');
  const fm = {};
  for (const line of lines.slice(1, end)) {
    if (!line.trim()) continue;
    const i = line.indexOf(':');
    if (i < 0) throw new RecordError('frontmatter', `no colon in "${line}"`);
    const key = line.slice(0, i).trim();
    fm[key] = parseScalar(line.slice(i + 1), key);
  }
  return { fm, body: lines.slice(end + 1).join('\n') };
}

export function validateRecord({ fm }, { classes, idFromPath, typeFromPath }) {
  const p = [];
  const req = (k) => { if (fm[k] === null || fm[k] === undefined || fm[k] === '') p.push(`${k}: required`); };
  // R26. serializeRecord writes only FIELD_ORDER keys, so a key outside it is silently dropped on
  // the next write — `enforcment: hook:x` looks set, validates clean, and disappears. Name it here
  // rather than let a typo cost a whole field.
  for (const k of Object.keys(fm)) if (!FIELD_ORDER.includes(k)) p.push(`${k}: unknown field`);
  req('id'); req('type'); req('project'); req('status'); req('evidence'); req('date');
  if (fm.id && !ID.test(fm.id)) p.push('id: must be YYYY-MM-DD-slug');
  if (fm.id && fm.id !== idFromPath) p.push(`id: ${fm.id} does not equal filename ${idFromPath}`);
  if (fm.type && !TYPES.includes(fm.type)) p.push(`type: unknown ${fm.type}`);
  if (fm.type && fm.type !== typeFromPath) p.push(`type: ${fm.type} does not equal directory ${typeFromPath}`);
  if (fm.project && !/^[a-z0-9][a-z0-9-]*$/.test(fm.project)) p.push(`project: unknown ${fm.project}`);
  if (fm.status && !STATUSES.includes(fm.status)) p.push(`status: unknown ${fm.status}`);
  if (fm.date && !DATE.test(fm.date)) p.push('date: must be YYYY-MM-DD');
  if (fm.type === 'defect') {
    if (!fm.class) p.push('class: required on defects');
    else if (!classes.includes(fm.class)) p.push(`class: ${fm.class} is not in classes.md`);
    if (!fm.enforcement) p.push('enforcement: required on defects');
    else if (!ENFORCEMENT.test(fm.enforcement)) p.push(`enforcement: bad form ${fm.enforcement}`);
    if (fm.enforcement && fm.enforcement !== 'none' && !fm.enforced_since) p.push('enforced_since: required when enforcement is set');
  } else if (fm.class) p.push('class: only defects carry a class');
  if (['ruling', 'precedent'].includes(fm.type)) {
    if (fm.decided_by && !DECIDERS.includes(fm.decided_by)) p.push(`decided_by: unknown ${fm.decided_by}`);
    if (fm.decided_by === 'owner' && !fm.quote) p.push('quote: required when decided_by is owner');
  }
  // R20/R25. `enforced_since` is what `report` compares every recurrence against, and `recurred`
  // is the recurrence list itself: a `08-15-2026` in either sorts wrong under the string compare
  // report.mjs uses, so the primary metric quietly drops or invents recurrences.
  if (fm.enforced_since && !DATE.test(fm.enforced_since)) p.push('enforced_since: must be YYYY-MM-DD');
  // R27. caught_by is the check that would have caught the mistake; a bare `caught_by:` parses to null.
  if ('caught_by' in fm && (typeof fm.caught_by !== 'string' || !fm.caught_by.trim())) p.push('caught_by: must be a non-empty string when present');
  if (fm.paths !== undefined && fm.paths !== null && !Array.isArray(fm.paths)) p.push('paths: must be a list');
  if (fm.recurred !== undefined && fm.recurred !== null && !Array.isArray(fm.recurred)) p.push('recurred: must be a list');
  else if (Array.isArray(fm.recurred)) for (const d of fm.recurred) if (!DATE.test(d)) p.push(`recurred: entry ${d} must be YYYY-MM-DD`);
  return p;
}

function fmtScalar(v) {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.join(', ')}]`;
  return String(v);
}

export function serializeRecord(fm, body) {
  const head = FIELD_ORDER.filter(k => k in fm).map(k => `${k}: ${fmtScalar(fm[k])}`);
  return ['---', ...head, '---', body.replace(/^\n+/, '')].join('\n');
}
