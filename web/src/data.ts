// Fetches the export files, parses them at the boundary, and indexes the scenario.
// The helpers below are pure lookups over the index; views call them, never the raw arrays.
import {
  parseQueries,
  parseScenario,
  parseValidation,
  type CalculationRun,
  type Composition,
  type CrudeSample,
  type Cut,
  type CutScheme,
  type DataSource,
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
import { applyDiff, type Problem } from './overlay';

export interface Data {
  scenario: Scenario;
  validation: Validation;
  queries: Query[];
}

export async function fetchText(name: string): Promise<string> {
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
  const [scenario, validation, queries] = await Promise.all([
    fetchJson('scenario.json').then(parseScenario),
    fetchJson('validation.json').then(parseValidation),
    fetchJson('queries.json').then(parseQueries),
  ]);
  return forDisplay({ scenario, validation, queries });
}

/**
 * Display text with every token held whole: a number to its unit ("100 kg"), a standard's code to its
 * number ("GB/T 17040-2019") and a name across its hyphens ("4,6-DMDBT", "C-01", "lab-A"). Lines still
 * break between CJK characters and at other spaces. The joins are a no-break space and a word joiner;
 * text already unbroken comes back unchanged.
 */
export function unbroken(text: string): string {
  return text
    .replace(/(\d) (kg|wt%|°C|g\/mol)/g, '$1\u00a0$2')
    .replace(/\b([A-Z][A-Za-z/]*) (?=[A-Z]?\d[\d.]*-)/g, '$1\u00a0')
    .replace(/(\S)-(?=[^\s\u2060])/g, '$1-\u2060');
}

/** The fetched data with its display text unbroken, so every view shows it whole; ids, IRIs and messages stay as fetched. */
function forDisplay({ scenario: sc, validation: v, queries }: Data): Data {
  const named = <T extends { label: string }>(x: T): T => ({ ...x, label: unbroken(x.label) });
  return {
    scenario: {
      ...sc,
      meta: { ...sc.meta, disclaimers: sc.meta.disclaimers.map(unbroken) },
      species: sc.species.map(named),
      streams: sc.streams.map(named),
      samples: sc.samples.map((x) => ({ ...named(x), lab: unbroken(x.lab), analyst: unbroken(x.analyst) })),
      method_editions: sc.method_editions.map(named),
      data_sources: sc.data_sources.map(named),
      observable_properties: sc.observable_properties.map(named),
      properties: sc.properties.map((p) => (p.origin === 'measured' && p.lab !== undefined ? { ...p, lab: unbroken(p.lab) } : p)),
      runs: sc.runs.map((r) => ({ ...r, agent: unbroken(r.agent) })),
    },
    validation: { ...v, rules: v.rules.map((r) => ({ ...r, title: unbroken(r.title) })), datasets: v.datasets.map(named) },
    queries: queries.map((q) => ({ ...q, title: unbroken(q.title), question: unbroken(q.question) })),
  };
}

/** One dataset at one composition version, as the workspace shows it. */
export interface DatasetView {
  ix: Index;
  /** diff triples the overlay could not apply; the workspace says so */
  problems: Problem[];
}

export type Views = (dataset: string, version: number) => DatasetView;

/** Every dataset's overlay on good data, seen as of any composition version; each view is built once, on first use. */
export function datasetViews(data: Data): Views {
  const overlays = new Map(
    data.validation.datasets.map((d) => {
      const overlay = applyDiff(data.scenario, d.diff);
      if (overlay.problems.length > 0) console.error(`${d.id}: ${overlay.problems.length} 处数据变更无法显示`, overlay.problems);
      return [d.id, overlay];
    }),
  );
  const built = new Map<string, DatasetView>();
  return (dataset, version) => {
    const key = `${dataset}@${version}`;
    const cached = built.get(key);
    if (cached) return cached;
    const { scenario, problems } = overlays.get(dataset) ?? overlays.get('good') ?? { scenario: data.scenario, problems: [] };
    const view = { ix: buildIndex(asOf(scenario, version)), problems };
    built.set(key, view);
    return view;
  };
}

/** The composition versions in a scenario, oldest first. */
export function versionsOf(sc: Scenario): number[] {
  return [...new Set(sc.compositions.map((c) => c.version))].sort((a, b) => a - b);
}

/**
 * The scenario as computed from composition version `version`: that version's compositions are the
 * current ones, and each stream carries that version's mass and the run that made it. A stream with
 * no composition of that version keeps its own. Pure: `sc` is not touched.
 */
export function asOf(sc: Scenario, version: number): Scenario {
  const at = new Map(sc.compositions.filter((c) => c.version === version).map((c) => [c.stream, c]));
  const streams = sc.streams.map((s): Stream => {
    const c = at.get(s.id);
    if (!c) return s;
    const madeBy = s.generated_by !== undefined && c.generated_by !== undefined ? { generated_by: c.generated_by } : {};
    return { ...s, basis_mass_kg: c.basis_mass_kg, ...madeBy };
  });
  const madeBy = new Map(streams.flatMap((s) => (s.generated_by === undefined ? [] : [[s.id, s.generated_by] as const])));
  return {
    ...sc,
    streams,
    compositions: sc.compositions.map((c) => (at.has(c.stream) ? { ...c, is_current: c.version === version } : c)),
    lineage: sc.lineage.map((e) => (e.predicate === 'wasGeneratedBy' && madeBy.has(e.from) ? { ...e, to: madeBy.get(e.from) ?? e.to } : e)),
  };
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
  | { kind: 'sample'; sample: CrudeSample }
  | { kind: 'source'; source: DataSource };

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
  tolerance: Map<PropertyKind, number>;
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
  for (const x of scenario.data_sources) put(x.id, { kind: 'source', source: x });
  for (const x of scenario.samples) put(x.id, { kind: 'sample', sample: x });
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

  const tolerance = new Map<PropertyKind, number>();
  for (const p of scenario.observable_properties) if (p.comparison_tolerance !== undefined) tolerance.set(p.id, p.comparison_tolerance);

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
    tolerance,
  };
}

/**
 * The scenario object an id stands for. Ids the contract derives from a parent
 * (composition entries `<comp>-e<n>`, cuts, rule products, bad-data additions) resolve to that parent.
 */
export function resolve(ix: Index, id: string): string | undefined {
  for (let probe = id; ; probe = probe.slice(0, probe.lastIndexOf('-'))) {
    if (ix.entities.has(probe)) return probe;
    if (!probe.includes('-')) return undefined;
  }
}

// ---------------------------------------------------------------- lookups

export function currentComposition(ix: Index, stream: string): Composition | undefined {
  const list = ix.compositionsByStream.get(stream) ?? [];
  return list.find((c) => c.is_current) ?? list.at(-1);
}

/** A composition's total sulfur in wt%: species mass fractions times their sulfur mass fractions. */
export function sulfurOf(ix: Index, c: Composition): number {
  return 100 * c.entries.reduce((a, e) => a + e.mass_fraction * (ix.species.get(e.species)?.sulfur_mass_fraction ?? 0), 0);
}

/** The composition a run read as input (the version a calculated value was computed from). */
export function usedComposition(ix: Index, runId: string | undefined): Composition | undefined {
  if (runId === undefined) return undefined;
  return ix.runs.get(runId)?.used.map((id) => ix.compositions.get(id)).find((c) => c !== undefined);
}

/** A calculated value is current when no composition its run read is an old version (as R6 reads it); without a run, nothing says it is not. */
export function isCurrentValue(ix: Index, v: PropertyValue): boolean {
  if (v.origin !== 'calculated' || v.run === undefined) return true;
  return (ix.runs.get(v.run)?.used ?? []).every((id) => ix.compositions.get(id)?.is_current ?? true);
}

export function valuesOf(ix: Index, subject: string, property: PropertyKind): PropertyValue[] {
  return (ix.valuesBySubject.get(subject) ?? []).filter((v) => v.property === property);
}

export function editionOf(ix: Index, v: PropertyValue): MethodEdition | undefined {
  if (v.origin !== 'measured' || v.procedure === undefined) return undefined;
  const e = ix.entities.get(v.procedure);
  return e?.kind === 'edition' ? e.edition : undefined;
}

export interface Reading {
  value: PropertyValue;
  /** calculated − measured, in the property's unit; only for calculated values with a measurement in the same unit */
  deviation?: number;
  over: boolean;
  /** the measurement it would be compared with is in another unit */
  unitMismatch?: true;
}

/** Calculated vs measured for one property of one stream (R6 / CQ4 semantics). */
export interface Comparison {
  property: PropertyKind;
  calculated?: Reading;
  measured?: Reading;
  /** superseded calculations and measurements by superseded methods */
  history: Reading[];
  tolerance?: number;
}

export function compare(ix: Index, stream: string, property: PropertyKind): Comparison | undefined {
  const all = valuesOf(ix, stream, property);
  if (all.length === 0) return undefined;
  const tolerance = ix.tolerance.get(property);
  const measured = all.find((v) => v.origin === 'measured' && editionOf(ix, v)?.status === 'current') ?? all.find((v) => v.origin === 'measured');
  const calculated = all.find((v) => v.origin === 'calculated' && isCurrentValue(ix, v));
  const reading = (value: PropertyValue): Reading => {
    if (!measured || value.origin !== 'calculated') return { value, over: false };
    if (value.unit !== measured.unit) return { value, over: false, unitMismatch: true };
    const deviation = value.value - measured.value;
    return { value, deviation, over: tolerance !== undefined && Math.abs(deviation) > tolerance };
  };
  return {
    property,
    ...(calculated ? { calculated: reading(calculated) } : {}),
    ...(measured ? { measured: reading(measured) } : {}),
    history: all.filter((v) => v !== measured && v !== calculated).map(reading),
    ...(tolerance !== undefined ? { tolerance } : {}),
  };
}

/** The value that answers "what is this stream's sulfur": current calculated, else current measured, else any. */
export function headlineValue(ix: Index, stream: string): PropertyValue | undefined {
  const c = compare(ix, stream, 'sulfur_content') ?? compare(ix, stream, 'yield');
  return c?.calculated?.value ?? c?.measured?.value ?? ix.valuesBySubject.get(stream)?.[0];
}

/** A current calculation that misses its measurement by more than the tolerance (R6 / CQ4). */
export interface Deviation {
  stream: Stream;
  comparison: Comparison;
  /** |deviation| / tolerance */
  score: number;
}

/** The shown version's calculations that miss their measurements, worst first. */
export function deviations(ix: Index): Deviation[] {
  return ix.scenario.streams
    .flatMap((stream) =>
      (['sulfur_content', 'yield'] as const).flatMap((property) => {
        const c = compare(ix, stream.id, property);
        const d = c?.calculated?.over ? c.calculated.deviation : undefined;
        return c && d !== undefined && c.tolerance ? [{ stream, comparison: c, score: Math.abs(d) / c.tolerance }] : [];
      }),
    )
    .sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------- 脱硫归因 (CQ3)

/** Below this conversion more than half a species' sulfur rides through into the product: refractory. */
export const REFRACTORY = 0.5;

/** Where one sulfur species of the HDS feed went, in kg of sulfur per 100 kg of crude. */
export interface Fate {
  species: Species;
  /** the exported sulfur_removed share (CQ3's answer) of the feed's sulfur */
  removed: number;
  /** its entry in the product's composition */
  left: number;
  /** share of its feed sulfur the unit took out */
  conversion: number;
  /** under REFRACTORY: most of its sulfur rides through into the product */
  refractory: boolean;
  /** the sulfur_removed value behind `removed` */
  value: string | undefined;
}

export interface HdsFates {
  unit: string;
  run: CalculationRun;
  feed: Composition;
  product: Composition;
  /** sulfur in the feed, kg per 100 kg crude */
  fed: number;
  /** most sulfur left in the product first */
  fates: Fate[];
}

/** The HDS run behind the shown version's treated diesel: each feed sulfur species, split into removed and left. */
export function hdsFates(ix: Index): HdsFates | undefined {
  const unit = ix.scenario.units.find((u) => u.unit_type === 'HDS');
  const stream = unit?.outlets.map((id) => ix.streams.get(id)).find((s) => s?.fraction_type === 'treated_diesel');
  const run = stream?.generated_by === undefined ? undefined : ix.runs.get(stream.generated_by);
  const feed = usedComposition(ix, run?.id);
  const product = stream ? currentComposition(ix, stream.id) : undefined;
  if (!unit || !run || !feed || !product) return undefined;
  const sulfurKg = (c: Composition) =>
    new Map(c.entries.map((e) => [e.species, e.mass_fraction * (ix.species.get(e.species)?.sulfur_mass_fraction ?? 0) * c.basis_mass_kg]));
  const inFeed = sulfurKg(feed);
  const inProduct = sulfurKg(product);
  const fed = [...inFeed.values()].reduce((a, b) => a + b, 0);
  const removed = new Map(ix.scenario.properties.filter((v) => v.property === 'sulfur_removed' && v.origin === 'calculated' && v.run === run.id).map((v) => [v.subject, v]));
  const fates = [...inFeed].flatMap(([id, kg]): Fate[] => {
    const species = ix.species.get(id);
    if (!species || kg <= 0) return [];
    const r = removed.get(id);
    const out = ((r?.value ?? 0) / 100) * fed;
    const left = inProduct.get(id) ?? 0;
    const conversion = out + left > 0 ? out / (out + left) : 0;
    return [{ species, removed: out, left, conversion, refractory: conversion < REFRACTORY, value: r?.id }];
  });
  fates.sort((a, b) => b.left - a.left || b.removed - a.removed);
  return { unit: unit.id, run, feed, product, fed, fates };
}

/** The cut a stream was drawn with: the fraction's cut in the scheme its run used. */
export function cutOf(ix: Index, stream: Stream): Cut | undefined {
  const run = stream.generated_by === undefined ? undefined : ix.runs.get(stream.generated_by);
  return ix.scenario.cut_schemes
    .filter((s) => run?.used.includes(s.id))
    .flatMap((s) => s.cuts)
    .find((c) => c.fraction_type === stream.fraction_type);
}

/** "180–350 °C", "< 180 °C", "≥ 350 °C"; the number and its unit never part */
export function cutRange(c: Cut): string {
  if (c.cut_start === null) return `< ${c.cut_end}\u00a0°C`;
  if (c.cut_end === null) return `≥ ${c.cut_start}\u00a0°C`;
  return `${c.cut_start}–${c.cut_end}\u00a0°C`;
}

export function sampleOf(ix: Index, id: string): CrudeSample | undefined {
  const e = ix.entities.get(id);
  return e?.kind === 'sample' ? e.sample : undefined;
}

/** "二苯并噻吩（DBT）" → "DBT": a molecule with a known abbreviation goes by it where room is short. */
export const shortName = (label: string): string => /（([^）]+)）$/.exec(label)?.[1] ?? label;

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
      return `${labelOf(ix, e.value.subject)} · ${PROPERTY_LABEL[e.value.property]}`;
    case 'run':
      return `${RUN_LABEL[e.run.kind]} v${runVersion(e.run) ?? '?'}`;
    case 'unit':
      return UNIT_LABEL[e.unit.unit_type];
    case 'cut_scheme':
      return `切割方案 v${e.scheme.version}`;
    case 'rule':
      return `${shortName(labelOf(ix, e.rule.reactant))} 加氢规则`;
    case 'edition':
      return editionCode(e.edition.label);
    case 'sample':
      return unbroken(`样品 ${e.sample.id}`);
    case 'source':
      return SOURCE_SHORT[e.source.id] ?? clip(e.source.label);
    case undefined:
      return id;
  }
}

/** The full name behind a short label, for a tooltip; undefined when the label already says it all. */
export function titleOf(ix: Index, id: string): string | undefined {
  const e = ix.entities.get(id);
  const full = e?.kind === 'source' ? e.source.label : e?.kind === 'edition' ? e.edition.label : undefined;
  return full !== labelOf(ix, id) ? full : undefined;
}

// the boiling-point data sources by the names people know them by (chemicals library source codes)
const SOURCE_SHORT: Record<string, string> = {
  JOBACK: 'Joback',
  'chemicals-COMMON_CHEMISTRY': 'CAS Common Chemistry',
  'chemicals-CRC_ORG': 'CRC 手册',
  'chemicals-HEOS': 'CoolProp HEOS',
  'chemicals-WEBBOOK': 'NIST WebBook',
  'chemicals-YAWS': 'Yaws 手册',
  hds_feed_carryover: '沿用原料',
  series_interpolation: '系列插值',
};

/** "全国标准信息公共服务平台（经 LinkML 练习核对…）" → "全国标准信息公共服务平台": a note's lead, before its first aside */
export function clip(text: string): string {
  return text.split(/[（(；;]/)[0]?.trim() || text;
}

/** "GB/T 17280-2017 原油蒸馏…" → "GB/T 17280-2017" (as `unbroken` holds it together); labels without a standard code stay whole */
export function editionCode(label: string): string {
  return /^[A-Z][A-Za-z/]*\s+[A-Z]?[\d.]+-\u2060?\d+/.exec(label)?.[0] ?? label;
}

/** run ids end in -v<n> (contract §1) */
export function runVersion(run: CalculationRun): number | undefined {
  const n = /-v(\d+)$/.exec(run.id)?.[1];
  return n === undefined ? undefined : Number(n);
}

export const PROPERTY_LABEL: Record<PropertyKind, string> = {
  sulfur_content: '硫含量',
  yield: '收率',
  normal_boiling_point: '正常沸点',
  sulfur_removed: '加氢脱除硫',
};

export const RUN_LABEL: Record<CalculationRun['kind'], string> = { cut: '切割计算', hds: '加氢计算', blend: '调和计算', correction: '组成校正' };
export const UNIT_LABEL: Record<ProcessUnit['unit_type'], string> = { CDU: '常压蒸馏', HDS: '加氢脱硫', BLENDER: '调和' };
export const UNIT_SYMBOL: Record<PropertyValue['unit'], string> = { PERCENT: 'wt%', DEG_C: '°C' };
export const EDITION_STATUS: Record<MethodEdition['status'], string> = { current: '现行', superseded: '已被代替', withdrawn: '已废止' };

// ---------------------------------------------------------------- provenance

/** Everything reachable from `root` along lineage edges (derived → source). Edges can cycle. */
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

/** significant digits, but never fewer than one decimal at 100 and above */
export function fmt(x: number, digits = 4): string {
  if (x === 0) return '0';
  const abs = Math.abs(x);
  if (abs >= 100) return x.toFixed(1);
  if (abs >= 1) return x.toFixed(Math.max(0, digits - 1 - Math.floor(Math.log10(abs))));
  return x.toPrecision(digits);
}

/** number and unit joined by a no-break space, so the pair never wraps */
export function formatValue(v: PropertyValue): string {
  return `${fmt(v.value)}\u00a0${UNIT_SYMBOL[v.unit]}`;
}

/** signed difference with a real minus sign */
export function signed(x: number, digits = 3): string {
  return `${x > 0 ? '+' : x < 0 ? '−' : '±'}${fmt(Math.abs(x), digits)}`;
}

export function shortDate(iso: string): string {
  return iso.slice(0, 10);
}
