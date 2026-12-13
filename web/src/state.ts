// Workspace state: the selection every panel shows, the composition version they are computed from,
// and how any id (a canvas node, an issue's focus, a query result, a provenance node) maps to a place.
import { createContext, useContext, type Dispatch } from 'react';
import type { CalculationRun, ProcessUnit, Query, Validation } from './contract';
import {
  currentComposition,
  deviations,
  headlineValue,
  isCurrentValue,
  resolve,
  runVersion,
  usedComposition,
  valuesOf,
  type Index,
  type Views,
} from './data';
import type { Issue } from './issues';

/** the composition panel's view: the matrix coloured by sulfur or by mass, or where the HDS feed's sulfur went */
export type CompView = 'sulfur' | 'mass' | 'hds';

export type Target = { kind: 'none' } | { kind: 'stream'; id: string } | { kind: 'unit'; id: string };

export interface State {
  target: Target;
  /** the composition version every panel is computed from */
  version: number;
  /** root of the provenance graph */
  trace: string | undefined;
  /** node picked inside the provenance graph */
  traceNode: string | undefined;
  /** species picked in the composition; unset or absent from the shown composition, its top contributor shows */
  comp: { view: CompView; species: string | undefined };
  /** the object an issue or a query result pointed at; the inspector rings it */
  mark: string | undefined;
  dataset: string;
  /** index of the located issue in the shown dataset */
  activeIssue: number | undefined;
}

export type Action =
  | { type: 'open'; id: string }
  | { type: 'issue'; dataset: string; index: number; focus: string }
  | { type: 'version'; version: number }
  | { type: 'trace'; id: string }
  | { type: 'pick'; id: string | undefined }
  | { type: 'comp'; patch: Partial<State['comp']> }
  | { type: 'dataset'; id: string };

interface Place {
  target: Target;
  trace?: string;
  /** the composition version the object belongs to; the workspace switches to it */
  version?: number;
  species?: string;
}

/** the unit a run of each kind belongs to; the correction belongs to none and lands on the composition it made */
const RUN_UNIT: Partial<Record<CalculationRun['kind'], ProcessUnit['unit_type']>> = { cut: 'CDU', hds: 'HDS', blend: 'BLENDER' };

function unitOfType(ix: Index, type: ProcessUnit['unit_type']): Target | undefined {
  const u = ix.scenario.units.find((x) => x.unit_type === type);
  return u ? { kind: 'unit', id: u.id } : undefined;
}

/** The stream that shows a species: the open one if its current composition holds it, else the first that does. */
function speciesPlace(ix: Index, species: string, open: Target): Place | undefined {
  const holds = (c: { entries: { species: string }[] }) => c.entries.some((e) => e.species === species);
  const comps = ix.scenario.compositions.filter((c) => c.is_current && holds(c));
  const pick = comps.find((c) => open.kind === 'stream' && c.stream === open.id) ?? comps[0];
  return pick ? { target: { kind: 'stream', id: pick.stream }, species } : undefined;
}

/** Where an id lives in the workspace; undefined for ids with no place (data sources, method editions). */
export function placeOf(ix: Index, rawId: string, open: Target = { kind: 'none' }): Place | undefined {
  const id = resolve(ix, rawId);
  const e = id === undefined ? undefined : ix.entities.get(id);
  switch (e?.kind) {
    case 'stream':
      return { target: { kind: 'stream', id: e.stream.id } };
    case 'unit':
      return { target: { kind: 'unit', id: e.unit.id } };
    case 'value': {
      const v = e.value;
      const version = v.origin === 'calculated' ? usedComposition(ix, v.run)?.version : undefined;
      const at = version === undefined ? {} : { version };
      if (ix.streams.has(v.subject)) return { target: { kind: 'stream', id: v.subject }, trace: v.id, ...at };
      const p = speciesPlace(ix, v.subject, open);
      return p ? { ...p, trace: v.id, ...at } : undefined;
    }
    case 'species':
      return speciesPlace(ix, e.species.id, open);
    case 'composition':
      return { target: { kind: 'stream', id: e.composition.stream }, version: e.composition.version, trace: e.composition.id };
    case 'run': {
      const version = runVersion(e.run);
      const at = version === undefined ? {} : { version };
      const type = RUN_UNIT[e.run.kind];
      const unit = type ? unitOfType(ix, type) : undefined;
      if (unit) return { target: unit, trace: e.run.id, ...at };
      const made = e.run.generated.map((g) => ix.compositions.get(g)).find((c) => c !== undefined);
      return made ? { target: { kind: 'stream', id: made.stream }, trace: made.id, ...at } : undefined;
    }
    case 'cut_scheme': {
      const unit = unitOfType(ix, 'CDU');
      return unit ? { target: unit } : undefined;
    }
    case 'rule': {
      const unit = unitOfType(ix, 'HDS');
      return unit ? { target: unit } : undefined;
    }
    case 'sample': {
      const s = ix.scenario.streams.find((x) => x.from_sample === e.sample.id);
      return s ? { target: { kind: 'stream', id: s.id } } : undefined;
    }
    case 'edition':
    case 'source':
    case undefined:
      return undefined;
  }
}

/** What the provenance graph starts from when nothing asked for more: a stream's headline value, a unit's run. */
function defaultTrace(ix: Index, t: Target): string | undefined {
  if (t.kind === 'stream') return headlineValue(ix, t.id)?.id;
  if (t.kind === 'unit') {
    const unit = ix.scenario.units.find((u) => u.id === t.id);
    return unit?.outlets.map((s) => ix.streams.get(s)?.generated_by).find((r) => r !== undefined);
  }
  return undefined;
}

/** The same thing in another version: a calculated value or a composition maps to the one now current. */
function counterpart(ix: Index, id: string | undefined): string | undefined {
  const e = id === undefined ? undefined : ix.entities.get(id);
  if (e?.kind === 'composition') return currentComposition(ix, e.composition.stream)?.id ?? id;
  if (e?.kind === 'value' && e.value.origin === 'calculated') {
    const v = e.value;
    return valuesOf(ix, v.subject, v.property).find((x) => x.origin === 'calculated' && isCurrentValue(ix, x))?.id ?? id;
  }
  return id;
}

const sameTarget = (a: Target, b: Target) => a.kind === b.kind && (a.kind === 'none' || (b.kind !== 'none' && a.id === b.id));

function go(ix: Index, state: State, place: Place, mark: string | undefined): State {
  const t = place.target;
  return {
    ...state,
    target: t,
    trace: place.trace ?? (sameTarget(state.target, t) ? state.trace : defaultTrace(ix, t)),
    traceNode: undefined,
    comp: place.species === undefined ? state.comp : { ...state.comp, species: place.species },
    mark,
  };
}

/** `views` gives the index of any dataset at any version: placing an object can change both. */
export function reduce(views: Views, state: State, action: Action): State {
  const ixOf = (dataset: string, version: number) => views(dataset, version).ix;
  switch (action.type) {
    case 'open': {
      const place = placeOf(ixOf(state.dataset, state.version), action.id, state.target);
      if (!place) return state;
      const version = place.version ?? state.version;
      const ix = ixOf(state.dataset, version);
      return { ...go(ix, { ...state, version }, place, resolve(ix, action.id)), activeIssue: undefined };
    }
    case 'issue': {
      const located = { ...state, dataset: action.dataset, activeIssue: action.index };
      const place = placeOf(ixOf(action.dataset, state.version), action.focus, state.target);
      if (!place) return { ...located, mark: undefined };
      const version = place.version ?? state.version;
      const ix = ixOf(action.dataset, version);
      return go(ix, { ...located, version }, place, resolve(ix, action.focus));
    }
    case 'version': {
      if (action.version === state.version) return state;
      const ix = ixOf(state.dataset, action.version);
      const trace = state.target.kind === 'unit' ? defaultTrace(ix, state.target) : counterpart(ix, state.trace);
      return { ...state, version: action.version, trace, traceNode: undefined };
    }
    case 'trace':
      return { ...state, trace: action.id, traceNode: undefined };
    case 'pick':
      return { ...state, traceNode: action.id };
    case 'comp':
      return { ...state, comp: { ...state.comp, ...action.patch } };
    case 'dataset':
      return { ...state, dataset: action.id, activeIssue: undefined, mark: undefined };
  }
}

/**
 * Opens where the calibration story starts: the earliest version whose calculations miss a
 * measurement, on its worst stream. With no deviation anywhere, the latest version and the diesel.
 */
export function initialState(views: Views, validation: Validation, versions: number[]): State {
  const ids = validation.datasets.map((d) => d.id);
  const dataset = ids.includes('good') ? 'good' : (ids[0] ?? '');
  const start = versions.map((v) => ({ version: v, worst: deviations(views(dataset, v).ix)[0] })).find((x) => x.worst !== undefined);
  const version = start?.version ?? versions.at(-1) ?? 1;
  const { streams } = views(dataset, version).ix.scenario;
  const stream = start?.worst?.stream ?? streams.find((s) => s.fraction_type === 'diesel') ?? streams[0];
  const base: State = {
    target: { kind: 'none' },
    version,
    trace: undefined,
    traceNode: undefined,
    comp: { view: 'sulfur', species: undefined },
    mark: undefined,
    dataset,
    activeIssue: undefined,
  };
  return stream ? reduce(views, base, { type: 'open', id: stream.id }) : base;
}

// ---------------------------------------------------------------- context

export interface IssueIndex {
  /** the shown dataset's issues, new ones first */
  list: Issue[];
  byObject: Map<string, Issue[]>;
  byNode: Map<string, Issue[]>;
}

export interface AppContext {
  /** the shown dataset at the shown version */
  ix: Index;
  views: Views;
  /** composition versions, oldest first */
  versions: number[];
  validation: Validation;
  queries: Query[];
  state: State;
  dispatch: Dispatch<Action>;
  issues: IssueIndex;
}

export const Ctx = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp outside <Ctx.Provider>');
  return ctx;
}
