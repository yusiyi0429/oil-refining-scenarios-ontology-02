// Validation results of one dataset, resolved against the scenario: where each one points
// in the workspace and whether good data reports it too.
import type { Severity, Validation, ValidationResult, ValidationRule } from './contract';
import { fmt, labelOf, resolve, type Index } from './data';
import { placeOf } from './state';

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
  return message
    .replace(ids, (whole, iri: string | undefined) => {
      const id = iri ?? whole;
      return iri !== undefined || resolve(ix, id) !== undefined ? nameOf(ix, id) : whole;
    })
    .replace(/-?\d+\.\d{5,}(?:e-?\d+)?/g, (x) => fmt(Number(x)));
}

export function issuesOf(ix: Index, validation: Validation, dataset: string): Issue[] {
  const good = new Set((validation.datasets.find((d) => d.id === 'good')?.results ?? []).map((r) => `${r.rule}|${r.focus}`));
  const rules = new Map(validation.rules.map((r) => [r.id, r]));
  const results = validation.datasets.find((d) => d.id === dataset)?.results ?? [];
  return results
    .map((result, index) => {
      const place = placeOf(ix, result.focus);
      return {
        index,
        result,
        message: readable(ix, result.message),
        rule: rules.get(result.rule),
        object: resolve(ix, result.focus),
        node: place && place.target.kind !== 'none' ? place.target.id : undefined,
        baseline: dataset !== 'good' && good.has(`${result.rule}|${result.focus}`),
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
