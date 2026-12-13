// Fetches the four export files, parses them at the boundary, and indexes the scenario.
// The helpers below are pure lookups over the index; views call them, never the raw arrays.
import {
  parseQueries,
  parseScenario,
  parseValidation,
  type CalculationRun,
  type Composition,
  type CutScheme,
  type LineageEdge,
  type MethodEdition,
  type ProcessUnit,
  type PropertyKind,
  type PropertyValue,
  type Query,
  type ReactionRule,
  type Scenario,
  type Species,
  type Stream,
  type Validation,
} from './contract';

export interface Data {
  scenario: Scenario;
  validation: Validation;
  queries: Query[];
  trig: string;
}

async function fetchText(name: string): Promise<string> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${name}`);
  if (!res.ok) throw new Error(`data/${name}: HTTP ${res.status}`);
  return res.text();
}

async function fetchJson(name: string): Promise<unknown> {
  const text = await fetchText(name);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`data/${name}: not JSON (${(e as Error).message})`);
  }
}

export async function loadData(): Promise<Data> {
  const [scenario, validation, queries, trig] = await Promise.all([
    fetchJson('scenario.json').then(parseScenario),
    fetchJson('validation.json').then(parseValidation),
    fetchJson('queries.json').then(parseQueries),
    fetchText('store.trig'),
  ]);
  return { scenario, validation, queries, trig };
}

// ---------------------------------------------------------------- index

export type Entity =
  | { kind: 'species'; species: Species }
  | { kind: 'stream'; stream: Stream }
  | { kind: 'composition'; composition: Composition }
  | { kind: 'value'; value: PropertyValue }
  | { kind: 'run'; run: CalculationRun }
  | { kind: 'unit'; unit: ProcessUnit }
  | { kind: 'cut_scheme'; scheme: CutScheme }
  | { kind: 'rule'; rule: ReactionRule }
  | { kind: 'edition'; edition: MethodEdition }
  | { kind: 'sample'; id: string };

export interface Index {
  scenario: Scenario;
  entities: Map<string, Entity>;
  species: Map<string, Species>;
  streams: Map<string, Stream>;
  values: Map<string, PropertyValue>;
  runs: Map<string, CalculationRun>;
  compositions: Map<string, Composition>;
  /** compositions per stream, oldest version first */
  compositionsByStream: Map<string, Composition[]>;
  valuesBySubject: Map<string, PropertyValue[]>;
  lineageFrom: Map<string, LineageEdge[]>;
}

function group<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const t of items) {
    const k = key(t);
    const bucket = m.get(k);
    if (bucket) bucket.push(t);
    else m.set(k, [t]);
  }
  return m;
}

export function buildIndex(scenario: Scenario): Index {
  const entities = new Map<string, Entity>();
  const put = (id: string, e: Entity) => entities.set(id, e);
  for (const e of scenario.lineage) if (e.predicate === 'from_sample') put(e.to, { kind: 'sample', id: e.to });
  for (const x of scenario.method_editions) put(x.id, { kind: 'edition', edition: x });
  for (const x of scenario.reaction_rules) put(x.id, { kind: 'rule', rule: x });
  for (const x of scenario.cut_schemes) put(x.id, { kind: 'cut_scheme', scheme: x });
  for (const x of scenario.units) put(x.id, { kind: 'unit', unit: x });
  for (const x of scenario.runs) put(x.id, { kind: 'run', run: x });
  for (const x of scenario.properties) put(x.id, { kind: 'value', value: x });
  for (const x of scenario.compositions) put(x.id, { kind: 'composition', composition: x });
  for (const x of scenario.streams) put(x.id, { kind: 'stream', stream: x });
  for (const x of scenario.species) put(x.id, { kind: 'species', species: x });

  const compositionsByStream = group(scenario.compositions, (c) => c.stream);
  for (const list of compositionsByStream.values()) list.sort((a, b) => a.version - b.version);

  return {
    scenario,
    entities,
    species: new Map(scenario.species.map((s) => [s.id, s])),
    streams: new Map(scenario.streams.map((s) => [s.id, s])),
    values: new Map(scenario.properties.map((v) => [v.id, v])),
    runs: new Map(scenario.runs.map((r) => [r.id, r])),
    compositions: new Map(scenario.compositions.map((c) => [c.id, c])),
    compositionsByStream,
    valuesBySubject: group(scenario.properties, (v) => v.subject),
    lineageFrom: group(scenario.lineage, (e) => e.from),
  };
}

// ---------------------------------------------------------------- lookups

export function currentComposition(ix: Index, stream: string): Composition | undefined {
  const list = ix.compositionsByStream.get(stream) ?? [];
  return list.find((c) => c.is_current) ?? list.at(-1);
}

/** The composition a calculated value was computed alongside: same stream, same run. */
export function compositionOfValue(ix: Index, v: PropertyValue): Composition | undefined {
  if (v.origin !== 'calculated') return undefined;
  return ix.compositionsByStream.get(v.subject)?.find((c) => c.generated_by === v.run) ?? usedComposition(ix, v.run);
}

/** The composition a run read as input (the composition version it was computed from). */
export function usedComposition(ix: Index, runId: string): Composition | undefined {
  const run = ix.runs.get(runId);
  return run?.used.map((id) => ix.compositions.get(id)).find((c) => c !== undefined);
}

/** A calculated value is current when the composition version its run read is current. */
export function isCurrentValue(ix: Index, v: PropertyValue): boolean {
  if (v.origin !== 'calculated') return true;
  return usedComposition(ix, v.run)?.is_current ?? true;
}

export function valuesOf(ix: Index, subject: string, property: PropertyKind): PropertyValue[] {
  return (ix.valuesBySubject.get(subject) ?? []).filter((v) => v.property === property);
}

/** The value that stands for a stream: its current calculated sulfur, else measured sulfur, else any value. */
export function headlineValue(ix: Index, stream: string): PropertyValue | undefined {
  const sulfur = valuesOf(ix, stream, 'sulfur_content');
  return (
    sulfur.find((v) => v.origin === 'calculated' && isCurrentValue(ix, v)) ??
    sulfur.find((v) => v.origin === 'measured' && editionStatus(ix, v) === 'current') ??
    sulfur[0] ??
    ix.valuesBySubject.get(stream)?.[0]
  );
}

export function editionStatus(ix: Index, v: PropertyValue): MethodEdition['status'] | undefined {
  if (v.origin !== 'measured') return undefined;
  const e = ix.entities.get(v.procedure);
  return e?.kind === 'edition' ? e.edition.status : undefined;
}

export function labelOf(ix: Index, id: string): string {
  const e = ix.entities.get(id);
  switch (e?.kind) {
    case 'species':
      return e.species.label;
    case 'stream':
      return e.stream.label;
    case 'composition':
      return `${ix.streams.get(e.composition.stream)?.label ?? e.composition.stream} 组成 v${e.composition.version}`;
    case 'value':
      return `${labelOf(ix, e.value.subject)} ${PROPERTY_LABEL[e.value.property]}`;
    case 'run':
      return `${RUN_LABEL[e.run.kind]}运行`;
    case 'unit':
      return UNIT_LABEL[e.unit.unit_type];
    case 'cut_scheme':
      return `切割方案 v${e.scheme.version}`;
    case 'rule':
      return `转化规则 ${e.rule.id}`;
    case 'edition':
      return e.edition.label;
    case 'sample':
      return `样品 ${e.id}`;
    case undefined:
      return id;
  }
}

export const PROPERTY_LABEL: Record<PropertyKind, string> = {
  sulfur_content: '硫含量',
  yield: '收率',
  normal_boiling_point: '正常沸点',
};

export const RUN_LABEL: Record<CalculationRun['kind'], string> = { cut: '切割', hds: '加氢', blend: '混合' };
export const UNIT_LABEL: Record<ProcessUnit['unit_type'], string> = { CDU: '常压蒸馏', HDS: '加氢脱硫' };
export const UNIT_SYMBOL: Record<PropertyValue['unit'], string> = { PERCENT: '%', DEG_C: '°C' };

// ---------------------------------------------------------------- provenance

/** Everything reachable from `root` along lineage edges (each edge points from the derived thing to its source). */
export function lineageFrom(ix: Index, root: string): { nodes: string[]; edges: LineageEdge[] } {
  const seen = new Set([root]);
  const edges: LineageEdge[] = [];
  const queue = [root];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    for (const e of ix.lineageFrom.get(id) ?? []) {
      edges.push(e);
      if (!seen.has(e.to)) {
        seen.add(e.to);
        queue.push(e.to);
      }
    }
  }
  return { nodes: [...seen], edges };
}

// ---------------------------------------------------------------- formatting

export function fmt(x: number, digits = 3): string {
  if (x === 0) return '0';
  const abs = Math.abs(x);
  if (abs >= 100) return x.toFixed(1);
  if (abs >= 1) return x.toFixed(Math.max(0, digits - 1));
  return x.toPrecision(digits);
}

export function formatValue(v: PropertyValue): string {
  return `${fmt(v.value)} ${UNIT_SYMBOL[v.unit]}`;
}
