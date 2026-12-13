// The export contract (docs/contract.md §2, §4) as TypeScript types, and the parsers that
// turn fetched JSON into them. Everything past parseScenario / parseValidation / parseQueries
// trusts these types.

export const ORIGINS = ['measured', 'calculated', 'reference', 'estimated'] as const;
export const PROPERTY_KINDS = ['sulfur_content', 'yield', 'normal_boiling_point', 'sulfur_removed'] as const;
export const UNITS = ['PERCENT', 'DEG_C'] as const;
export const FRACTION_TYPES = ['crude', 'naphtha', 'diesel', 'atm_residue', 'treated_diesel', 'hydrogen', 'h2s', 'blendstock', 'blended_diesel'] as const;
export const SPECIES_KINDS = ['molecule', 'lump'] as const;
export const RUN_KINDS = ['cut', 'hds', 'blend', 'correction'] as const;
export const UNIT_TYPES = ['CDU', 'HDS', 'BLENDER'] as const;
export const EDITION_STATUSES = ['current', 'superseded', 'withdrawn'] as const;
export const LINEAGE_PREDICATES = [
  'wasInformedBy',
  'usedProcedure',
  'hasFeatureOfInterest',
  'used',
  'wasGeneratedBy',
  'wasRevisionOf',
  'of_stream',
  'from_sample',
] as const;
const SEVERITY_NAMES = ['Violation', 'Warning'] as const;

export type Origin = (typeof ORIGINS)[number];
export type PropertyKind = (typeof PROPERTY_KINDS)[number];
export type Unit = (typeof UNITS)[number];
export type FractionType = (typeof FRACTION_TYPES)[number];
export type RunKind = (typeof RUN_KINDS)[number];
export type UnitType = (typeof UNIT_TYPES)[number];
export type LineagePredicate = (typeof LINEAGE_PREDICATES)[number];
export type Severity = 'violation' | 'warning';

export interface Species {
  id: string;
  kind: (typeof SPECIES_KINDS)[number];
  label: string;
  formula: string;
  molar_mass: number;
  sulfur_mass_fraction: number;
  smiles: string;
  inchikey?: string;
  cas?: string;
  /** ChEBI CURIE ("CHEBI:30856"); absent when ChEBI has no entry with the same InChIKey */
  chebi_xref?: string;
  series?: string;
  carbon_number?: number;
  representative_smiles?: string;
  approximate: boolean;
  boiling_point: string;
}

export interface Stream {
  id: string;
  label: string;
  fraction_type: FractionType;
  basis_mass_kg: number;
  generated_by?: string;
  from_sample?: string;
}

export interface CompositionEntry {
  species: string;
  mass_fraction: number;
}

export interface Composition {
  id: string;
  stream: string;
  version: number;
  is_current: boolean;
  /** the stream's mass in this version, 100 kg crude basis; the current one equals Stream.basis_mass_kg */
  basis_mass_kg: number;
  was_revision_of?: string;
  generated_by?: string;
  entries: CompositionEntry[];
}

interface ValueBase {
  id: string;
  subject: string;
  property: PropertyKind;
  value: number;
  unit: Unit;
}
// scenario.json always carries the method edition (measured), the run (calculated) or the data
// source (reference/estimated); a bad dataset's diff can remove them (R7, R8), so the type cannot promise them
export type PropertyValue = ValueBase &
  (
    | { origin: 'measured'; procedure?: string; lab?: string; date?: string }
    | { origin: 'calculated'; run?: string }
    | { origin: 'reference' | 'estimated'; procedure?: string }
  );

export interface CalculationRun {
  id: string;
  kind: RunKind;
  used: string[];
  generated: string[];
  started_at: string;
  agent: string;
  code_version: string;
}

export interface ProcessUnit {
  id: string;
  unit_type: UnitType;
  inlets: string[];
  outlets: string[];
}

export interface Cut {
  fraction_type: FractionType;
  cut_start: number | null;
  cut_end: number | null;
}

export interface CutScheme {
  id: string;
  version: number;
  illustrative: boolean;
  cuts: Cut[];
}

export interface ReactionRule {
  id: string;
  version: number;
  applies_to: string;
  reactant: string;
  products: { species: string; nu: number }[];
  h2_nu: number;
  conversion: number;
  illustrative: boolean;
}

export interface MethodEdition {
  id: string;
  label: string;
  status: (typeof EDITION_STATUSES)[number];
  supersedes?: string;
  source: string;
}

export interface CrudeSample {
  id: string;
  label: string;
  received_on: string;
  lab: string;
  analyst: string;
}

/** comparison_tolerance is absolute, in the property's own unit (R6: |calculated − measured| > tolerance) */
export interface ObservableProperty {
  id: PropertyKind;
  label: string;
  unit: Unit;
  comparison_tolerance?: number;
}

export interface DataSource {
  id: string;
  label: string;
}

/** `from` is the derived thing, `to` the thing it came from. */
export interface LineageEdge {
  from: string;
  predicate: LineagePredicate;
  to: string;
}

export interface Meta {
  synthetic: boolean;
  seed: string;
  code_version: string;
  generated_at: string;
  namespace: string;
  disclaimers: string[];
}

export interface Scenario {
  meta: Meta;
  species: Species[];
  streams: Stream[];
  compositions: Composition[];
  properties: PropertyValue[];
  runs: CalculationRun[];
  units: ProcessUnit[];
  cut_schemes: CutScheme[];
  reaction_rules: ReactionRule[];
  method_editions: MethodEdition[];
  samples: CrudeSample[];
  observable_properties: ObservableProperty[];
  data_sources: DataSource[];
  lineage: LineageEdge[];
}

export interface ValidationRule {
  id: string;
  title: string;
  severity: Severity;
  /** the SHACL constraint parameters its shapes use, outermost first: `sh:hasValue`, `sh:sparql`… */
  constraints: string[];
  /** the CQ whose query the rule's SPARQL constraint splices in */
  reuses?: string;
}

export interface ValidationResult {
  rule: string;
  severity: Severity;
  focus: string;
  message: string;
}

/** An RDF object as the diff writes it: a short id, a CURIE outside rfd:, or a literal. The predicate says which. */
export type Term = string | number | boolean;
export type Triple = readonly [subject: string, predicate: string, object: Term];

/** The dataset's instance graph against good data's (contract §4); empty for good data. */
export interface Diff {
  removed: Triple[];
  added: Triple[];
}

export interface ValidationDataset {
  id: string;
  label: string;
  results: ValidationResult[];
  diff: Diff;
}

// matrix is not read: the 校验 page counts results per rule and the issue lists diff each dataset
// against good by (rule, focus), which stays exact where a per-rule delta cannot (bad-R5 adds a second R5 result)
export interface Validation {
  rules: ValidationRule[];
  datasets: ValidationDataset[];
}

/** One SSSOM row (mappings.json, contract §4). object_id starting with UNVERIFIED is a placeholder, not a CURIE. */
export interface Mapping {
  subject_id: string;
  subject_label: string;
  predicate_id: string;
  object_id: string;
  object_label: string;
  mapping_justification: string;
  object_source?: string;
  object_source_version?: string;
  mapping_date?: string;
  comment?: string;
}
export const UNVERIFIED = 'TODO-verify:';

export interface Mappings {
  curie_map: Record<string, string>;
  mappings: Mapping[];
}

export interface Query {
  id: string;
  title: string;
  question: string;
  sparql: string;
}

// ---------------------------------------------------------------- parsing

export class ContractError extends Error {
  override name = 'ContractError';
}

type Raw = Record<string, unknown>;

function fail(path: string, expected: string, got: unknown): never {
  const shown = got === undefined ? 'nothing' : JSON.stringify(got)?.slice(0, 60);
  throw new ContractError(`${path}: expected ${expected}, got ${shown}`);
}

function record(v: unknown, path: string): Raw {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(path, 'an object', v);
  return v as Raw;
}

function list<T>(v: unknown, path: string, item: (x: unknown, p: string) => T): T[] {
  if (!Array.isArray(v)) fail(path, 'an array', v);
  return v.map((x, i) => item(x, `${path}[${i}]`));
}

function str(o: Raw, key: string, path: string): string {
  const v = o[key];
  if (typeof v !== 'string') fail(`${path}.${key}`, 'a string', v);
  return v;
}

function num(o: Raw, key: string, path: string): number {
  const v = o[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${path}.${key}`, 'a number', v);
  return v;
}

function bool(o: Raw, key: string, path: string): boolean {
  const v = o[key];
  if (typeof v !== 'boolean') fail(`${path}.${key}`, 'a boolean', v);
  return v;
}

function oneOf<T extends string>(o: Raw, key: string, path: string, values: readonly T[]): T {
  const v = o[key];
  if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) fail(`${path}.${key}`, `one of ${values.join('/')}`, v);
  return v as T;
}

function strings(o: Raw, key: string, path: string): string[] {
  return list(o[key], `${path}.${key}`, (x, p) => (typeof x === 'string' ? x : fail(p, 'a string', x)));
}

/** cut_start / cut_end: always present, null at an open end */
function numOrNull(o: Raw, key: string, path: string): number | null {
  if (!(key in o)) fail(`${path}.${key}`, 'a number or null', undefined);
  return o[key] === null ? null : num(o, key, path);
}

// optional fields are absent when they have no value (contract §2: never null)
function opt<K extends string, T>(o: Raw, key: K, read: (o: Raw, key: string) => T): { [P in K]?: T } {
  return o[key] === undefined ? {} : ({ [key]: read(o, key) } as { [P in K]?: T });
}

function species(v: unknown, p: string): Species {
  const o = record(v, p);
  return {
    id: str(o, 'id', p),
    kind: oneOf(o, 'kind', p, SPECIES_KINDS),
    label: str(o, 'label', p),
    formula: str(o, 'formula', p),
    molar_mass: num(o, 'molar_mass', p),
    sulfur_mass_fraction: num(o, 'sulfur_mass_fraction', p),
    smiles: str(o, 'smiles', p),
    ...opt(o, 'inchikey', (x, k) => str(x, k, p)),
    ...opt(o, 'cas', (x, k) => str(x, k, p)),
    ...opt(o, 'chebi_xref', (x, k) => str(x, k, p)),
    ...opt(o, 'series', (x, k) => str(x, k, p)),
    ...opt(o, 'carbon_number', (x, k) => num(x, k, p)),
    ...opt(o, 'representative_smiles', (x, k) => str(x, k, p)),
    approximate: bool(o, 'approximate', p),
    boiling_point: str(o, 'boiling_point', p),
  };
}

function stream(v: unknown, p: string): Stream {
  const o = record(v, p);
  return {
    id: str(o, 'id', p),
    label: str(o, 'label', p),
    fraction_type: oneOf(o, 'fraction_type', p, FRACTION_TYPES),
    basis_mass_kg: num(o, 'basis_mass_kg', p),
    ...opt(o, 'generated_by', (x, k) => str(x, k, p)),
    ...opt(o, 'from_sample', (x, k) => str(x, k, p)),
  };
}

function composition(v: unknown, p: string): Composition {
  const o = record(v, p);
  return {
    id: str(o, 'id', p),
    stream: str(o, 'stream', p),
    version: num(o, 'version', p),
    is_current: bool(o, 'is_current', p),
    basis_mass_kg: num(o, 'basis_mass_kg', p),
    ...opt(o, 'was_revision_of', (x, k) => str(x, k, p)),
    ...opt(o, 'generated_by', (x, k) => str(x, k, p)),
    entries: list(o['entries'], `${p}.entries`, (e, ep) => {
      const r = record(e, ep);
      return { species: str(r, 'species', ep), mass_fraction: num(r, 'mass_fraction', ep) };
    }),
  };
}

function propertyValue(v: unknown, p: string): PropertyValue {
  const o = record(v, p);
  const base: ValueBase = {
    id: str(o, 'id', p),
    subject: str(o, 'subject', p),
    property: oneOf(o, 'property', p, PROPERTY_KINDS),
    value: num(o, 'value', p),
    unit: oneOf(o, 'unit', p, UNITS),
  };
  const origin = oneOf(o, 'origin', p, ORIGINS);
  switch (origin) {
    case 'measured':
      return {
        ...base,
        origin,
        procedure: str(o, 'procedure', p),
        ...opt(o, 'lab', (x, k) => str(x, k, p)),
        ...opt(o, 'date', (x, k) => str(x, k, p)),
      };
    case 'calculated':
      return { ...base, origin, run: str(o, 'run', p) };
    case 'reference':
    case 'estimated':
      return { ...base, origin, procedure: str(o, 'procedure', p) };
  }
}

function run(v: unknown, p: string): CalculationRun {
  const o = record(v, p);
  return {
    id: str(o, 'id', p),
    kind: oneOf(o, 'kind', p, RUN_KINDS),
    used: strings(o, 'used', p),
    generated: strings(o, 'generated', p),
    started_at: str(o, 'started_at', p),
    agent: str(o, 'agent', p),
    code_version: str(o, 'code_version', p),
  };
}

function processUnit(v: unknown, p: string): ProcessUnit {
  const o = record(v, p);
  return {
    id: str(o, 'id', p),
    unit_type: oneOf(o, 'unit_type', p, UNIT_TYPES),
    inlets: strings(o, 'inlets', p),
    outlets: strings(o, 'outlets', p),
  };
}

function cutScheme(v: unknown, p: string): CutScheme {
  const o = record(v, p);
  return {
    id: str(o, 'id', p),
    version: num(o, 'version', p),
    illustrative: bool(o, 'illustrative', p),
    cuts: list(o['cuts'], `${p}.cuts`, (c, cp) => {
      const r = record(c, cp);
      return {
        fraction_type: oneOf(r, 'fraction_type', cp, FRACTION_TYPES),
        cut_start: numOrNull(r, 'cut_start', cp),
        cut_end: numOrNull(r, 'cut_end', cp),
      };
    }),
  };
}

function reactionRule(v: unknown, p: string): ReactionRule {
  const o = record(v, p);
  return {
    id: str(o, 'id', p),
    version: num(o, 'version', p),
    applies_to: str(o, 'applies_to', p),
    reactant: str(o, 'reactant', p),
    products: list(o['products'], `${p}.products`, (x, xp) => {
      const r = record(x, xp);
      return { species: str(r, 'species', xp), nu: num(r, 'nu', xp) };
    }),
    h2_nu: num(o, 'h2_nu', p),
    conversion: num(o, 'conversion', p),
    illustrative: bool(o, 'illustrative', p),
  };
}

function methodEdition(v: unknown, p: string): MethodEdition {
  const o = record(v, p);
  return {
    id: str(o, 'id', p),
    label: str(o, 'label', p),
    status: oneOf(o, 'status', p, EDITION_STATUSES),
    ...opt(o, 'supersedes', (x, k) => str(x, k, p)),
    source: str(o, 'source', p),
  };
}

function sample(v: unknown, p: string): CrudeSample {
  const o = record(v, p);
  return {
    id: str(o, 'id', p),
    label: str(o, 'label', p),
    received_on: str(o, 'received_on', p),
    lab: str(o, 'lab', p),
    analyst: str(o, 'analyst', p),
  };
}

function observableProperty(v: unknown, p: string): ObservableProperty {
  const o = record(v, p);
  return {
    id: oneOf(o, 'id', p, PROPERTY_KINDS),
    label: str(o, 'label', p),
    unit: oneOf(o, 'unit', p, UNITS),
    ...opt(o, 'comparison_tolerance', (x, k) => num(x, k, p)),
  };
}

function dataSource(v: unknown, p: string): DataSource {
  const o = record(v, p);
  return { id: str(o, 'id', p), label: str(o, 'label', p) };
}

function lineageEdge(v: unknown, p: string): LineageEdge {
  const o = record(v, p);
  return { from: str(o, 'from', p), predicate: oneOf(o, 'predicate', p, LINEAGE_PREDICATES), to: str(o, 'to', p) };
}

export function parseScenario(v: unknown): Scenario {
  const p = 'scenario.json';
  const o = record(v, p);
  const m = record(o['meta'], `${p}.meta`);
  const seed = m['seed'];
  if (typeof seed !== 'string' && typeof seed !== 'number') fail(`${p}.meta.seed`, 'a string or number', seed);
  return {
    meta: {
      synthetic: bool(m, 'synthetic', `${p}.meta`),
      seed: String(seed),
      code_version: str(m, 'code_version', `${p}.meta`),
      generated_at: str(m, 'generated_at', `${p}.meta`),
      namespace: str(m, 'namespace', `${p}.meta`),
      disclaimers: strings(m, 'disclaimers', `${p}.meta`),
    },
    species: list(o['species'], `${p}.species`, species),
    streams: list(o['streams'], `${p}.streams`, stream),
    compositions: list(o['compositions'], `${p}.compositions`, composition),
    properties: list(o['properties'], `${p}.properties`, propertyValue),
    runs: list(o['runs'], `${p}.runs`, run),
    units: list(o['units'], `${p}.units`, processUnit),
    cut_schemes: list(o['cut_schemes'], `${p}.cut_schemes`, cutScheme),
    reaction_rules: list(o['reaction_rules'], `${p}.reaction_rules`, reactionRule),
    method_editions: list(o['method_editions'], `${p}.method_editions`, methodEdition),
    samples: list(o['samples'], `${p}.samples`, sample),
    observable_properties: list(o['observable_properties'], `${p}.observable_properties`, observableProperty),
    data_sources: list(o['data_sources'], `${p}.data_sources`, dataSource),
    lineage: list(o['lineage'], `${p}.lineage`, lineageEdge),
  };
}

function severity(o: Raw, key: string, path: string): Severity {
  return oneOf(o, key, path, SEVERITY_NAMES).toLowerCase() as Severity;
}

function triple(v: unknown, p: string): Triple {
  if (!Array.isArray(v) || v.length !== 3) fail(p, 'a [subject, predicate, object] triple', v);
  const [s, pred, o] = v as unknown[];
  if (typeof s !== 'string') fail(`${p}[0]`, 'a short id', s);
  if (typeof pred !== 'string' || !/^[a-z]+:\S+$/.test(pred)) fail(`${p}[1]`, 'a CURIE', pred);
  if (typeof o !== 'string' && typeof o !== 'number' && typeof o !== 'boolean') fail(`${p}[2]`, 'an id, CURIE or literal', o);
  return [s, pred, o];
}

function diff(v: unknown, p: string): Diff {
  const o = record(v, p);
  return { removed: list(o['removed'], `${p}.removed`, triple), added: list(o['added'], `${p}.added`, triple) };
}

export function parseValidation(v: unknown): Validation {
  const p = 'validation.json';
  const o = record(v, p);
  return {
    rules: list(o['rules'], `${p}.rules`, (x, xp) => {
      const r = record(x, xp);
      return {
        id: str(r, 'id', xp),
        title: str(r, 'title', xp),
        severity: severity(r, 'severity', xp),
        constraints: strings(r, 'constraints', xp),
        ...opt(r, 'reuses', (y, key) => str(y, key, xp)),
      };
    }),
    datasets: list(o['datasets'], `${p}.datasets`, (x, xp) => {
      const d = record(x, xp);
      return {
        id: str(d, 'id', xp),
        label: str(d, 'label', xp),
        results: list(d['results'], `${xp}.results`, (y, yp) => {
          const r = record(y, yp);
          return { rule: str(r, 'rule', yp), severity: severity(r, 'severity', yp), focus: str(r, 'focus', yp), message: str(r, 'message', yp) };
        }),
        diff: diff(d['diff'], `${xp}.diff`),
      };
    }),
  };
}

export function parseQueries(v: unknown): Query[] {
  return list(v, 'queries.json', (x, p) => {
    const o = record(x, p);
    return { id: str(o, 'id', p), title: str(o, 'title', p), question: str(o, 'question', p), sparql: str(o, 'sparql', p) };
  });
}

export function parseMappings(v: unknown): Mappings {
  const p = 'mappings.json';
  const o = record(v, p);
  const curies = record(o['curie_map'], `${p}.curie_map`);
  return {
    curie_map: Object.fromEntries(Object.keys(curies).map((k) => [k, str(curies, k, `${p}.curie_map`)])),
    mappings: list(o['mappings'], `${p}.mappings`, (x, xp) => {
      const r = record(x, xp);
      const optional = (k: string) => opt(r, k, (y, key) => str(y, key, xp));
      return {
        subject_id: str(r, 'subject_id', xp),
        subject_label: str(r, 'subject_label', xp),
        predicate_id: str(r, 'predicate_id', xp),
        object_id: str(r, 'object_id', xp),
        object_label: str(r, 'object_label', xp),
        mapping_justification: str(r, 'mapping_justification', xp),
        ...optional('object_source'),
        ...optional('object_source_version'),
        ...optional('mapping_date'),
        ...optional('comment'),
      };
    }),
  };
}
