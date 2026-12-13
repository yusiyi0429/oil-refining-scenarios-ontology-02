// A dataset's diff against good data (contract §4) applied to the good scenario, so every view
// shows that dataset's own data. One table says, per predicate, which record the subject is, which
// field the triple sets and how to read its object. A triple the table cannot place is reported as
// a problem, never skipped.
import {
  UNITS,
  type Composition,
  type CompositionEntry,
  type Cut,
  type Diff,
  type LineagePredicate,
  type ProcessUnit,
  type PropertyValue,
  type Scenario,
  type Term,
  type Triple,
} from './contract';

/** Records a triple's subject can name: top-level objects by id, parts by the id the RDF gives them. */
interface Records {
  value: PropertyValue;
  unit: ProcessUnit;
  composition: Composition;
  /** `<composition>-e<n>`, 1-based */
  entry: CompositionEntry;
  /** `<cut scheme>-<fraction type>` */
  cut: Cut;
}
type Kind = keyof Records;
type Part = { [K in Kind]: { kind: K; rec: Records[K] } }[Kind];
type KeysOf<T> = T extends unknown ? keyof T & string : never;

/** How a changed value reads in an issue: an id to label, a unit code, a number in some unit, a new entry. */
export type Shows = 'ref' | 'unit' | 'result' | 'celsius' | 'fraction' | 'entry';

export type Slot = {
  [K in Kind]: {
    on: K;
    field: KeysOf<Records[K]>;
    /** the field is a list; a triple adds or removes one member */
    list?: true;
    /** a single field the diff may remove: `absent` drops the key, `null` writes null (open cut ends). Unset: required */
    empty?: 'absent' | 'null';
    /** the RDF object as the field's value; undefined when it cannot be one */
    read: (o: Term, parts: Map<string, Part>) => unknown;
    /** the lineage edge the triple mirrors (export.py LINEAGE_PREDICATES) */
    lineage?: LineagePredicate;
    label: string;
    shows: Shows;
  };
}[Kind];

const id = (o: Term) => (typeof o === 'string' && !o.includes(':') ? o : undefined);
const num = (o: Term) => (typeof o === 'number' ? o : undefined);
const unit = (o: Term) => {
  const code = typeof o === 'string' && o.startsWith('unit:') ? o.slice(5) : '';
  return (UNITS as readonly string[]).includes(code) ? code : undefined;
};
const entry = (o: Term, parts: Map<string, Part>) => {
  const part = typeof o === 'string' ? parts.get(o) : undefined;
  return part?.kind === 'entry' ? part.rec : undefined;
};

export const SLOTS: Record<string, Slot> = {
  'qudt:unit': { on: 'value', field: 'unit', read: unit, label: '单位', shows: 'unit' },
  'sosa:hasSimpleResult': { on: 'value', field: 'value', read: num, label: '', shows: 'result' },
  'sosa:usedProcedure': { on: 'value', field: 'procedure', empty: 'absent', read: id, lineage: 'usedProcedure', label: '方法', shows: 'ref' },
  'prov:wasInformedBy': { on: 'value', field: 'run', empty: 'absent', read: id, lineage: 'wasInformedBy', label: '运行', shows: 'ref' },
  'rfd:outlet': { on: 'unit', field: 'outlets', list: true, read: id, label: '出口', shows: 'ref' },
  'rfd:cut_start': { on: 'cut', field: 'cut_start', empty: 'null', read: num, label: '起点', shows: 'celsius' },
  'rfd:entry': { on: 'composition', field: 'entries', list: true, read: entry, label: '条目', shows: 'entry' },
  'rfd:species': { on: 'entry', field: 'species', read: id, label: '组分', shows: 'ref' },
  'rfd:mass_fraction': { on: 'entry', field: 'mass_fraction', read: num, label: '质量分数', shows: 'fraction' },
};

/** `rdf:type` objects the diff may introduce as new parts; the diff's own triples fill in the fields */
const CLASSES: Record<string, () => Part> = {
  CompositionEntry: () => ({ kind: 'entry', rec: {} as CompositionEntry }),
};
export const TYPE = 'rdf:type';

export interface Problem {
  triple: Triple;
  change: 'removed' | 'added';
  reason: string;
}

export interface Overlay {
  scenario: Scenario;
  problems: Problem[];
}

function partsOf(sc: Scenario): Map<string, Part> {
  const parts = new Map<string, Part>();
  for (const rec of sc.properties) parts.set(rec.id, { kind: 'value', rec });
  for (const rec of sc.units) parts.set(rec.id, { kind: 'unit', rec });
  for (const c of sc.compositions) {
    parts.set(c.id, { kind: 'composition', rec: c });
    c.entries.forEach((rec, i) => parts.set(`${c.id}-e${i + 1}`, { kind: 'entry', rec }));
  }
  for (const s of sc.cut_schemes) for (const rec of s.cuts) parts.set(`${s.id}-${rec.fraction_type}`, { kind: 'cut', rec });
  return parts;
}

/** literals went through the same 10-digit rounding on both sides; allow for float noise anyway */
function same(a: unknown, b: unknown): boolean {
  return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) : a === b;
}

/** The good scenario with the diff applied. Pure: `base` is not touched. */
export function applyDiff(base: Scenario, diff: Diff): Overlay {
  const sc = structuredClone(base);
  const parts = partsOf(sc);
  const problems: Problem[] = [];
  /** required single fields a removal emptied; an addition on the same subject and predicate fills them again */
  const emptied = new Map<string, Triple>();

  const patch = (t: Triple, change: Problem['change']): void => {
    const fail = (reason: string) => void problems.push({ triple: t, change, reason });
    const [s, p, o] = t;
    const slot = SLOTS[p];
    if (!slot) return fail('没有登记的谓词');
    const part = parts.get(s);
    if (!part) return fail('找不到主语');
    if (part.kind !== slot.on) return fail('主语类型不对');
    const value = slot.read(o, parts);
    if (value === undefined) return fail('读不出宾语');
    const rec = part.rec as unknown as Record<string, unknown>;
    const key = `${s} ${p}`;
    if (slot.list) {
      const members = rec[slot.field] as unknown[];
      const at = members.findIndex((m) => same(m, value));
      if (change === 'added') members.push(value);
      else if (at < 0) return fail('好数据里没有这一条');
      else members.splice(at, 1);
    } else if (change === 'removed') {
      if (!same(rec[slot.field], value)) return fail('和好数据的值对不上');
      if (slot.empty === 'absent') delete rec[slot.field];
      else if (slot.empty === 'null') rec[slot.field] = null;
      else emptied.set(key, t);
    } else {
      const refill = emptied.delete(key);
      if (!refill && rec[slot.field] != null) return fail('字段已有值');
      rec[slot.field] = value;
    }
    if (slot.lineage) {
      const edge = { from: s, predicate: slot.lineage, to: String(o) };
      const at = sc.lineage.findIndex((e) => e.from === edge.from && e.predicate === edge.predicate && e.to === edge.to);
      if (change === 'added') sc.lineage.push(edge);
      else if (at >= 0) sc.lineage.splice(at, 1);
    }
  };

  // rdf:type only creates or drops parts; the parent's list predicate (rfd:entry) attaches or detaches them
  const classOf = (t: Triple, change: Problem['change']) => {
    const make = typeof t[2] === 'string' ? CLASSES[t[2]] : undefined;
    if (!make) problems.push({ triple: t, change, reason: '没有登记的类' });
    return make;
  };
  const dropped = new Set<string>();
  for (const t of diff.removed) if (t[1] === TYPE && classOf(t, 'removed')) dropped.add(t[0]);
  for (const t of diff.added) {
    const make = t[1] === TYPE ? classOf(t, 'added') : undefined;
    if (make && !parts.has(t[0])) parts.set(t[0], make());
  }
  for (const t of diff.removed) if (t[1] !== TYPE && !dropped.has(t[0])) patch(t, 'removed');
  for (const t of diff.added) if (t[1] !== TYPE) patch(t, 'added');
  for (const t of emptied.values()) problems.push({ triple: t, change: 'removed', reason: '删掉了必填字段' });
  return { scenario: sc, problems };
}
