// Validation results of one dataset, resolved against the scenario: where each one points
// in the workspace, whether good data reports it too, and which data change caused it.
import type { Diff, Severity, Term, Validation, ValidationResult, ValidationRule } from './contract';
import { fmt, labelOf, resolve, unbroken, UNIT_SYMBOL, type Index } from './data';
import { SLOTS, TYPE, type Shows } from './overlay';
import { placeOf } from './state';
import { ORIGIN_LABEL } from './ui';

/** One changed field against good data, as a data steward reads it: "实测 1.769 → 1.919 wt%". */
export interface Change {
  /** the part and field: "实测", "实测 方法", "直馏柴油 起点", "出口" */
  what: string;
  /** a single field's old and new value; undefined reads as "无" */
  before?: string;
  after?: string;
  /** a list's added (+) or removed (−) member, in `after` or `before` */
  member?: '+' | '−';
  unit?: string;
  object: string | undefined;
  node: string | undefined;
}

export interface Issue {
  /** position in the dataset's results; the reducer's activeIssue */
  index: number;
  result: ValidationResult;
  /** the message with labels in place of IRIs */
  message: string;
  rule: ValidationRule | undefined;
  /** the scenario object the focus resolves to */
  object: string | undefined;
  /** the canvas node (stream or unit) it is pinned to */
  node: string | undefined;
  /** good data reports the same rule on the same focus */
  baseline: boolean;
  /** the data changes behind a new issue; empty for baseline issues and good data */
  changes: Change[];
}

const RANK: Record<Severity, number> = { violation: 0, warning: 1 };

/** a part without an entity of its own (a cut, an entry) is named after its parent: "切割方案 v1 · 石脑油" */
function nameOf(ix: Index, id: string): string {
  const parent = resolve(ix, id);
  if (parent === undefined || parent === id) return labelOf(ix, id);
  const rest = id.slice(parent.length + 1);
  return `${labelOf(ix, parent)} · ${ix.entities.has(rest) ? labelOf(ix, rest) : rest}`;
}

/** A SHACL message as people read it: object ids, bare or as IRIs, become labels; long floats get four significant digits. */
function readable(ix: Index, message: string): string {
  const ns = ix.scenario.meta.namespace.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ids = new RegExp(`<?${ns}([\\w.-]+)>?|\\b[A-Za-z][\\w.]*(?:-[\\w.]+)+`, 'g');
  return unbroken(
    message
      .replace(ids, (whole, iri: string | undefined) => {
        const id = iri ?? whole;
        return iri !== undefined || resolve(ix, id) !== undefined ? nameOf(ix, id) : whole;
      })
      .replace(/-?\d+\.\d{5,}(?:e-?\d+)?/g, (x) => fmt(Number(x))),
  );
}

/** Where an id sits: the object it resolves to and the canvas node it is pinned to. */
function locate(ix: Index, id: string): { object: string | undefined; node: string | undefined } {
  const place = placeOf(ix, id);
  return { object: resolve(ix, id), node: place && place.target.kind !== 'none' ? place.target.id : undefined };
}

/** "cutscheme-v1-diesel" → "直馏柴油"; a value → its origin; a whole object needs no name in front of its field */
function partName(ix: Index, id: string): string {
  const e = ix.entities.get(id);
  if (e?.kind === 'value') return ORIGIN_LABEL[e.value.origin];
  const parent = resolve(ix, id);
  if (parent === undefined || parent === id) return '';
  const rest = id.slice(parent.length + 1);
  return ix.scenario.streams.find((x) => x.fraction_type === rest)?.label ?? rest;
}

function text(ix: Index, shows: Shows, o: Term, diff: Diff): string {
  switch (shows) {
    case 'ref':
      return labelOf(ix, String(o));
    case 'unit':
      return UNIT_SYMBOL[String(o).replace(/^unit:/, '') as keyof typeof UNIT_SYMBOL] ?? String(o);
    case 'result':
    case 'celsius':
      return typeof o === 'number' ? fmt(o) : String(o);
    case 'fraction':
      return typeof o === 'number' ? fmt(o * 100, 3) : String(o);
    case 'entry': {
      const field = (p: string) => diff.added.find((t) => t[0] === o && t[1] === p)?.[2];
      const fraction = field('rfd:mass_fraction');
      return `${labelOf(ix, String(field('rfd:species')))} ${typeof fraction === 'number' ? fmt(fraction * 100, 3) : '?'}%`;
    }
  }
}

/** The diff as changes per subject and field. Triples of a part the diff creates read through its parent's entry. */
export function changesOf(ix: Index, diff: Diff): Change[] {
  const created = new Set(diff.added.filter((t) => t[1] === TYPE).map((t) => t[0]));
  const groups = new Map<string, { s: string; p: string; removed: Term[]; added: Term[] }>();
  for (const side of ['removed', 'added'] as const) {
    for (const [s, p, o] of diff[side]) {
      if (p === TYPE || created.has(s)) continue;
      const g = groups.get(`${s} ${p}`) ?? { s, p, removed: [], added: [] };
      g[side].push(o);
      groups.set(`${s} ${p}`, g);
    }
  }
  return [...groups.values()].flatMap(({ s, p, removed, added }) => {
    const slot = SLOTS[p];
    const show = (o: Term) => (slot ? text(ix, slot.shows, o, diff) : String(o));
    const what = [partName(ix, s), slot ? slot.label : p].filter(Boolean).join(' ');
    const v = ix.values.get(s);
    const unit = slot?.shows === 'result' && v ? UNIT_SYMBOL[v.unit] : slot?.shows === 'celsius' ? '°C' : slot?.shows === 'fraction' ? '%' : undefined;
    const at = { ...locate(ix, s), ...(unit ? { unit } : {}) };
    if (slot?.list) {
      return [
        ...removed.map((o): Change => ({ what, member: '−', before: show(o), ...at })),
        ...added.map((o): Change => ({ what, member: '+', after: show(o), ...at })),
      ];
    }
    const [before, after] = [removed[0], added[0]];
    return [{ what, ...(before !== undefined ? { before: show(before) } : {}), ...(after !== undefined ? { after: show(after) } : {}), ...at }];
  });
}

export function issuesOf(ix: Index, validation: Validation, dataset: string): Issue[] {
  const good = new Set((validation.datasets.find((d) => d.id === 'good')?.results ?? []).map((r) => `${r.rule}|${r.focus}`));
  const rules = new Map(validation.rules.map((r) => [r.id, r]));
  const shown = validation.datasets.find((d) => d.id === dataset);
  const changes = shown ? changesOf(ix, shown.diff) : [];
  return (shown?.results ?? [])
    .map((result, index) => {
      const at = locate(ix, result.focus);
      const baseline = dataset !== 'good' && good.has(`${result.rule}|${result.focus}`);
      // the changes on the issue's object or canvas node; a bad dataset carries one defect, so fall back to all of them
      const near = changes.filter((c) => c.object === at.object || c.node === at.node);
      return {
        index,
        result,
        message: readable(ix, result.message),
        rule: rules.get(result.rule),
        ...at,
        baseline,
        changes: baseline ? [] : near.length > 0 ? near : changes,
      };
    })
    .sort((a, b) => Number(a.baseline) - Number(b.baseline) || RANK[a.result.severity] - RANK[b.result.severity] || a.index - b.index);
}

/** Issues grouped by the object they resolve to and by canvas node. */
export function issueMaps(issues: Issue[]): { byObject: Map<string, Issue[]>; byNode: Map<string, Issue[]> } {
  const byObject = new Map<string, Issue[]>();
  const byNode = new Map<string, Issue[]>();
  const add = (m: Map<string, Issue[]>, k: string | undefined, i: Issue) => k !== undefined && m.set(k, [...(m.get(k) ?? []), i]);
  for (const i of issues) {
    add(byObject, i.object, i);
    add(byNode, i.node, i);
  }
  return { byObject, byNode };
}

/** violation beats warning */
export function worst(issues: Issue[] | undefined): Severity | undefined {
  if (!issues?.length) return undefined;
  return issues.some((i) => i.result.severity === 'violation') ? 'violation' : 'warning';
}
