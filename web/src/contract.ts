// The export contract (docs/contract.md §2, §4) as TypeScript types, and the parsers that
// turn fetched JSON into them. Everything past parseScenario / parseValidation / parseQueries
// trusts these types.

export const NAMESPACE = 'https://example.org/refinery-demo/';

export const ORIGINS = ['measured', 'calculated', 'reference', 'estimated'] as const;
export const PROPERTY_KINDS = ['sulfur_content', 'yield', 'normal_boiling_point'] as const;
export const UNITS = ['PERCENT', 'DEG_C'] as const;
export const FRACTION_TYPES = ['crude', 'naphtha', 'diesel', 'atm_residue', 'treated_diesel', 'hydrogen', 'h2s'] as const;
export const SPECIES_KINDS = ['molecule', 'lump'] as const;
export const RUN_KINDS = ['cut', 'hds', 'blend'] as const;
export const UNIT_TYPES = ['CDU', 'HDS'] as const;
export const EDITION_STATUSES = ['current', 'superseded', 'withdrawn'] as const;
export const SEVERITIES = ['violation', 'warning', 'info'] as const;

export type Origin = (typeof ORIGINS)[number];
export type PropertyKind = (typeof PROPERTY_KINDS)[number];
export type Unit = (typeof UNITS)[number];
export type FractionType = (typeof FRACTION_TYPES)[number];
export type RunKind = (typeof RUN_KINDS)[number];
export type UnitType = (typeof UNIT_TYPES)[number];
export type Severity = (typeof SEVERITIES)[number];

export interface Species {
  id: string;
  kind: (typeof SPECIES_KINDS)[number];
  label: string;
  formula: string;
  molar_mass: number;
  sulfur_mass_fraction: number;
  smiles: string;
  inchikey?: string;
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
// measured needs its method edition, calculated its run, reference/estimated their data source
export type PropertyValue = ValueBase &
  (
    | { origin: 'measured'; procedure: string; lab?: string; date?: string }
    | { origin: 'calculated'; run: string }
    | { origin: 'reference' | 'estimated'; procedure: string }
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

// predicate keeps its local name only ("prov:used", "used" and the full IRI all become "used")
export interface LineageEdge {
  from: string;
  predicate: string;
  to: string;
}

export interface Meta {
  synthetic: boolean;
  seed: string;
  code_version: string;
  generated_at: string;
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
  lineage: LineageEdge[];
}

export interface ValidationRule {
  id: string;
  title: string;
  severity: Severity;
}

export interface ValidationResult {
  rule: string;
  severity: Severity;
  focus: string;
  message: string;
}

export interface ValidationDataset {
  id: string;
  label: string;
  results: ValidationResult[];
}

export interface Validation {
  rules: ValidationRule[];
  datasets: ValidationDataset[];
  matrix: Record<string, string[]>;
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

function nullableNum(o: Raw, key: string, path: string): number | null {
  return o[key] === null || o[key] === undefined ? null : num(o, key, path);
}

// optional fields are left out of the object when absent (exactOptionalPropertyTypes)
function opt<K extends string, T>(o: Raw, key: K, read: (o: Raw, key: string) => T): { [P in K]?: T } {
  return o[key] === undefined || o[key] === null ? {} : ({ [key]: read(o, key) } as { [P in K]?: T });
}

export function localName(iriOrCurie: string): string {
  return iriOrCurie.replace(/^.*[#/:]/, '');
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
  };
}

function composition(v: unknown, p: string): Composition {
  const o = record(v, p);
  return {
    id: str(o, 'id', p),
    stream: str(o, 'stream', p),
    version: num(o, 'version', p),
    is_current: bool(o, 'is_current', p),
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
        cut_start: nullableNum(r, 'cut_start', cp),
        cut_end: nullableNum(r, 'cut_end', cp),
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

function lineageEdge(v: unknown, p: string): LineageEdge {
  const o = record(v, p);
  return { from: str(o, 'from', p), predicate: localName(str(o, 'predicate', p)), to: str(o, 'to', p) };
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
    lineage: list(o['lineage'], `${p}.lineage`, lineageEdge),
  };
}

// "Violation", "sh:Violation" and the full SHACL IRI all read as 'violation'
function severity(o: Raw, key: string, path: string): Severity {
  const name = localName(str(o, key, path)).toLowerCase();
  if (!(SEVERITIES as readonly string[]).includes(name)) fail(`${path}.${key}`, 'Violation/Warning/Info', o[key]);
  return name as Severity;
}

export function parseValidation(v: unknown): Validation {
  const p = 'validation.json';
  const o = record(v, p);
  const matrixRaw = record(o['matrix'], `${p}.matrix`);
  return {
    rules: list(o['rules'], `${p}.rules`, (x, xp) => {
      const r = record(x, xp);
      return { id: str(r, 'id', xp), title: str(r, 'title', xp), severity: severity(r, 'severity', xp) };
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
      };
    }),
    matrix: Object.fromEntries(Object.keys(matrixRaw).map((k) => [k, strings(matrixRaw, k, `${p}.matrix`)])),
  };
}

export function parseQueries(v: unknown): Query[] {
  return list(v, 'queries.json', (x, p) => {
    const o = record(x, p);
    return { id: str(o, 'id', p), title: str(o, 'title', p), question: str(o, 'question', p), sparql: str(o, 'sparql', p) };
  });
}
