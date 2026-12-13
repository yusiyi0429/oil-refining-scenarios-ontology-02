// Workspace state: what the inspector shows and how any id (a canvas node, an issue's focus,
// a query result, a provenance node) maps to a place in the workspace.
import { createContext, useContext, type Dispatch } from 'react';
import type { Query, Validation } from './contract';
import { headlineValue, resolve, type Index } from './data';
import type { Issue } from './issues';

export type Tab = 'properties' | 'composition' | 'provenance';
export type Metric = 'mass' | 'sulfur';

export type Target = { kind: 'none' } | { kind: 'stream'; id: string; tab: Tab } | { kind: 'unit'; id: string };

export interface CompositionView {
  /** undefined shows the current version */
  version: number | undefined;
  metric: Metric;
  species: string | undefined;
}

export interface State {
  target: Target;
  /** root of the provenance graph: a value or composition of the target stream */
  trace: string | undefined;
  /** node picked inside the provenance graph */
  traceNode: string | undefined;
  comp: CompositionView;
  /** the object an issue or a query result pointed at; the inspector rings it */
  mark: string | undefined;
  dataset: string;
  issuesOpen: boolean;
  /** index of the clicked issue in the shown dataset */
  activeIssue: number | undefined;
}

export type Action =
  | { type: 'open'; id: string }
  | { type: 'issue'; index: number; focus: string }
  | { type: 'tab'; tab: Tab }
  | { type: 'trace'; id: string }
  | { type: 'pick'; id: string | undefined }
  | { type: 'comp'; patch: Partial<CompositionView> }
  | { type: 'dataset'; id: string }
  | { type: 'issues'; open: boolean }
  | { type: 'deselect' }
  | { type: 'escape' };

interface Place {
  target: Target;
  trace?: string;
  version?: number;
  species?: string;
}

function unitOfType(ix: Index, type: 'CDU' | 'HDS'): Place | undefined {
  const u = ix.scenario.units.find((x) => x.unit_type === type);
  return u ? { target: { kind: 'unit', id: u.id } } : undefined;
}

/** The stream that shows a species: the open one if its current composition holds it, else the first that does. */
function speciesPlace(ix: Index, species: string, open: Target): Place | undefined {
  const holds = (c: { entries: { species: string }[] }) => c.entries.some((e) => e.species === species);
  const comps = ix.scenario.compositions.filter(holds);
  const pick =
    comps.find((c) => open.kind === 'stream' && c.stream === open.id && c.is_current) ??
    comps.find((c) => c.is_current) ??
    comps[0];
  return pick ? { target: { kind: 'stream', id: pick.stream, tab: 'composition' }, version: pick.version, species } : undefined;
}

/** Where an id lives in the workspace; undefined for ids with no place (data sources, method editions). */
export function placeOf(ix: Index, rawId: string, open: Target = { kind: 'none' }): Place | undefined {
  const id = resolve(ix, rawId);
  const e = id === undefined ? undefined : ix.entities.get(id);
  switch (e?.kind) {
    case 'stream':
      return { target: { kind: 'stream', id: e.stream.id, tab: 'properties' } };
    case 'unit':
      return { target: { kind: 'unit', id: e.unit.id } };
    case 'value': {
      const v = e.value;
      if (ix.streams.has(v.subject)) return { target: { kind: 'stream', id: v.subject, tab: 'properties' }, trace: v.id };
      const p = speciesPlace(ix, v.subject, open);
      return p ? { ...p, trace: v.id } : undefined;
    }
    case 'species':
      return speciesPlace(ix, e.species.id, open);
    case 'composition':
      return { target: { kind: 'stream', id: e.composition.stream, tab: 'composition' }, version: e.composition.version, trace: e.composition.id };
    case 'run': {
      if (e.run.kind === 'cut') return unitOfType(ix, 'CDU');
      if (e.run.kind === 'hds') return unitOfType(ix, 'HDS');
      const made = e.run.generated.map((g) => ix.compositions.get(g)).find((c) => c !== undefined);
      return made ? { target: { kind: 'stream', id: made.stream, tab: 'provenance' }, trace: made.id } : undefined;
    }
    case 'cut_scheme':
      return unitOfType(ix, 'CDU');
    case 'rule':
      return unitOfType(ix, 'HDS');
    case 'sample': {
      const s = ix.scenario.streams.find((x) => x.from_sample === e.sample.id);
      return s ? { target: { kind: 'stream', id: s.id, tab: 'properties' } } : undefined;
    }
    case 'edition':
    case 'source':
    case undefined:
      return undefined;
  }
}

function go(ix: Index, state: State, place: Place, mark: string | undefined): State {
  const t = place.target;
  const sameStream = t.kind === 'stream' && state.target.kind === 'stream' && state.target.id === t.id;
  return {
    ...state,
    target: t,
    trace: place.trace ?? (sameStream ? state.trace : t.kind === 'stream' ? headlineValue(ix, t.id)?.id : undefined),
    traceNode: undefined,
    comp: { metric: state.comp.metric, version: place.version ?? (sameStream ? state.comp.version : undefined), species: place.species },
    mark,
  };
}

export function reduce(ix: Index, state: State, action: Action): State {
  switch (action.type) {
    case 'open': {
      const place = placeOf(ix, action.id, state.target);
      if (!place) return state;
      const mark = resolve(ix, action.id);
      return { ...go(ix, state, place, mark), activeIssue: undefined };
    }
    case 'issue': {
      const place = placeOf(ix, action.focus, state.target);
      const next = place ? go(ix, state, place, resolve(ix, action.focus)) : state;
      return { ...next, activeIssue: action.index, issuesOpen: false };
    }
    case 'tab':
      return state.target.kind === 'stream' ? { ...state, target: { ...state.target, tab: action.tab } } : state;
    case 'trace':
      return state.target.kind === 'stream'
        ? { ...state, target: { ...state.target, tab: 'provenance' }, trace: action.id, traceNode: undefined }
        : state;
    case 'pick':
      return { ...state, traceNode: action.id };
    case 'comp':
      return { ...state, comp: { ...state.comp, ...action.patch } };
    case 'dataset':
      return { ...state, dataset: action.id, activeIssue: undefined, mark: undefined };
    case 'issues':
      return { ...state, issuesOpen: action.open };
    case 'deselect':
      return { ...state, target: { kind: 'none' }, mark: undefined, activeIssue: undefined };
    case 'escape':
      if (state.issuesOpen) return { ...state, issuesOpen: false };
      return state.target.kind === 'none' ? state : reduce(ix, state, { type: 'deselect' });
  }
}

export function initialState(ix: Index, validation: Validation): State {
  const diesel = ix.scenario.streams.find((s) => s.fraction_type === 'diesel') ?? ix.scenario.streams[0];
  const datasets = validation.datasets.map((d) => d.id);
  const base: State = {
    target: { kind: 'none' },
    trace: undefined,
    traceNode: undefined,
    comp: { version: undefined, metric: 'sulfur', species: undefined },
    mark: undefined,
    dataset: datasets.includes('good') ? 'good' : (datasets[0] ?? ''),
    issuesOpen: false,
    activeIssue: undefined,
  };
  return diesel ? reduce(ix, base, { type: 'open', id: diesel.id }) : base;
}

// ---------------------------------------------------------------- context

export interface IssueIndex {
  /** the shown dataset's issues, new ones first */
  list: Issue[];
  byObject: Map<string, Issue[]>;
  byNode: Map<string, Issue[]>;
}

export interface AppContext {
  ix: Index;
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
