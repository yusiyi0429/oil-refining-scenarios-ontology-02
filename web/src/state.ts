// The one shared selection state. Views dispatch `select` (or `inspect` from inside the
// provenance graph); the reducer decides what every view follows from that one id.
import { createContext, useContext, type Dispatch } from 'react';
import type { Query, Validation } from './contract';
import { compositionOfValue, currentComposition, headlineValue, type Index } from './data';
import type { RdfStore } from './rdf';

export type Selection =
  | { kind: 'stream'; id: string }
  | { kind: 'unit'; id: string }
  | { kind: 'value'; id: string }
  | { kind: 'species'; id: string }
  | { kind: 'composition'; id: string }
  /** runs, rules, cut schemes, method editions, the sample, or ids only a bad dataset knows */
  | { kind: 'other'; id: string };

export type Metric = 'mass' | 'sulfur';
export type Page = 'views' | 'query';

export interface MatrixFocus {
  stream: string;
  version: number;
  metric: Metric;
}

export interface State {
  page: Page;
  selection: Selection;
  /** stream shown in the property card and highlighted in the flow */
  stream: string;
  /** root of the provenance chain */
  trace: string;
  matrix: MatrixFocus;
  /** validation dataset on show */
  dataset: string;
}

export type Action =
  | { type: 'select'; id: string }
  | { type: 'inspect'; id: string }
  | { type: 'matrix'; patch: Partial<MatrixFocus> }
  | { type: 'dataset'; id: string }
  | { type: 'page'; page: Page };

export function selectionOf(ix: Index, id: string): Selection {
  const e = ix.entities.get(id);
  switch (e?.kind) {
    case 'stream':
      return { kind: 'stream', id };
    case 'unit':
      return { kind: 'unit', id };
    case 'value':
      return { kind: 'value', id };
    case 'species':
      return { kind: 'species', id };
    case 'composition':
      return { kind: 'composition', id };
    default:
      return { kind: 'other', id };
  }
}

function streamOf(ix: Index, s: Selection): string | undefined {
  switch (s.kind) {
    case 'stream':
      return s.id;
    case 'value': {
      const subject = ix.values.get(s.id)?.subject;
      return subject !== undefined && ix.streams.has(subject) ? subject : undefined;
    }
    case 'composition':
      return ix.compositions.get(s.id)?.stream;
    default:
      return undefined;
  }
}

function traceOf(ix: Index, s: Selection): string | undefined {
  switch (s.kind) {
    case 'stream':
      return headlineValue(ix, s.id)?.id ?? s.id;
    case 'species':
      return ix.species.get(s.id)?.boiling_point;
    case 'unit':
      return undefined;
    default:
      return s.id;
  }
}

/** Which composition the matrix should show for a selection; undefined keeps the current one. */
function matrixOf(ix: Index, s: Selection): { stream: string; version: number } | undefined {
  const pick = (c: { stream: string; version: number } | undefined) => (c ? { stream: c.stream, version: c.version } : undefined);
  switch (s.kind) {
    case 'stream':
      return pick(currentComposition(ix, s.id));
    case 'value': {
      const v = ix.values.get(s.id);
      if (!v || !ix.compositionsByStream.has(v.subject)) return undefined;
      return pick(compositionOfValue(ix, v) ?? currentComposition(ix, v.subject));
    }
    case 'composition':
      return pick(ix.compositions.get(s.id));
    case 'other':
      return pick(ix.scenario.compositions.find((c) => c.generated_by === s.id));
    default:
      return undefined;
  }
}

export function reduce(ix: Index, state: State, action: Action): State {
  switch (action.type) {
    case 'select':
    case 'inspect': {
      const selection = selectionOf(ix, action.id);
      return {
        ...state,
        selection,
        stream: streamOf(ix, selection) ?? state.stream,
        trace: action.type === 'select' ? (traceOf(ix, selection) ?? state.trace) : state.trace,
        matrix: { ...state.matrix, ...matrixOf(ix, selection) },
      };
    }
    case 'matrix': {
      const matrix = { ...state.matrix, ...action.patch };
      if (action.patch.stream !== undefined && action.patch.version === undefined) {
        matrix.version = currentComposition(ix, action.patch.stream)?.version ?? matrix.version;
      }
      return { ...state, matrix };
    }
    case 'dataset':
      return { ...state, dataset: action.id };
    case 'page':
      return { ...state, page: action.page };
  }
}

export function initialState(ix: Index, datasets: string[], page: Page): State {
  const streams = ix.scenario.streams;
  const start = streams.find((s) => s.fraction_type === 'diesel') ?? streams[0];
  const firstWithComposition = ix.scenario.compositions[0]?.stream ?? '';
  const base: State = {
    page,
    selection: { kind: 'other', id: '' },
    stream: start?.id ?? '',
    trace: '',
    matrix: { stream: firstWithComposition, version: currentComposition(ix, firstWithComposition)?.version ?? 1, metric: 'sulfur' },
    dataset: datasets.includes('good') ? 'good' : (datasets[0] ?? ''),
  };
  return start ? reduce(ix, base, { type: 'select', id: start.id }) : base;
}

// ---------------------------------------------------------------- context

export type StoreStatus = { status: 'loading' } | { status: 'ready'; rdf: RdfStore; ms: number } | { status: 'error'; message: string };

export interface AppContext {
  ix: Index;
  validation: Validation;
  queries: Query[];
  store: StoreStatus;
  state: State;
  dispatch: Dispatch<Action>;
}

export const Ctx = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp outside <Ctx.Provider>');
  return ctx;
}
