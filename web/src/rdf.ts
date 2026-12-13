// The in-browser RDF store: oxigraph (WebAssembly) loaded from store.trig. Loaded on demand
// (dynamic import) so the workspace never waits for it.
import init, { Store, type Term } from 'oxigraph/web.js';
import wasmUrl from 'oxigraph/web_bg.wasm?url';
import { fetchText } from './data';

export interface RdfStore {
  store: Store;
  namespace: string;
  quads: number;
}

export async function openStore(namespace: string): Promise<RdfStore> {
  const [trig] = await Promise.all([fetchText('store.trig'), init({ module_or_path: wasmUrl })]);
  const store = new Store();
  store.load(trig, { format: 'application/trig' });
  return { store, namespace, quads: store.size };
}

export type Cell =
  | { kind: 'id'; id: string }
  | { kind: 'iri'; iri: string; short: string }
  | { kind: 'literal'; text: string; numeric: boolean }
  | { kind: 'blank'; text: string };

export type QueryResult =
  | { kind: 'select'; vars: string[]; rows: Cell[][] }
  | { kind: 'ask'; value: boolean }
  | { kind: 'graph'; rows: Cell[][] };

const PREFIXES: [string, string][] = [
  ['http://www.w3.org/ns/prov#', 'prov:'],
  ['http://www.w3.org/ns/sosa/', 'sosa:'],
  ['http://qudt.org/vocab/unit/', 'unit:'],
  ['http://qudt.org/schema/qudt/', 'qudt:'],
  ['http://www.w3.org/2004/02/skos/core#', 'skos:'],
  ['http://www.w3.org/2001/XMLSchema#', 'xsd:'],
  ['http://www.w3.org/2000/01/rdf-schema#', 'rdfs:'],
  ['http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'rdf:'],
  ['http://www.w3.org/2002/07/owl#', 'owl:'],
];
const NUMERIC = /#(double|decimal|float|integer|int|long)$/;

function cell(t: Term | undefined, ns: string): Cell {
  if (!t) return { kind: 'literal', text: '', numeric: false };
  switch (t.termType) {
    case 'NamedNode': {
      if (t.value.startsWith(ns)) {
        const rest = t.value.slice(ns.length);
        if (!rest.includes('/')) return { kind: 'id', id: rest };
      }
      const hit = [...PREFIXES, [ns, 'rfd:'] as const].find(([prefix]) => t.value.startsWith(prefix));
      return { kind: 'iri', iri: t.value, short: hit ? hit[1] + t.value.slice(hit[0].length) : t.value };
    }
    case 'Literal': {
      const numeric = NUMERIC.test(t.datatype.value);
      if (numeric) {
        const n = Number(t.value);
        return { kind: 'literal', text: Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(6))), numeric };
      }
      return { kind: 'literal', text: t.value, numeric };
    }
    case 'BlankNode':
      return { kind: 'blank', text: `_:${t.value}` };
    default:
      return { kind: 'literal', text: String(t.value), numeric: false };
  }
}

/**
 * Runs a query as written. The shipped queries name their graph with FROM (contract §3); a query
 * without a dataset clause reads the union of every named graph instead of the empty default graph.
 */
export function runQuery(rdf: RdfStore, sparql: string): QueryResult {
  const ns = rdf.namespace;
  const res = rdf.store.query(sparql, /\bFROM\s+(?:NAMED\s+)?</i.test(stripComments(sparql)) ? {} : { use_default_graph_as_union: true });
  if (typeof res === 'boolean') return { kind: 'ask', value: res };
  if (typeof res === 'string') return { kind: 'select', vars: ['result'], rows: [[{ kind: 'literal', text: res, numeric: false }]] };
  const first = res[0];
  if (first === undefined) return { kind: 'select', vars: selectVars(sparql), rows: [] };
  if (first instanceof Map) {
    const maps = res as Map<string, Term>[];
    const vars = selectVars(sparql);
    const seen = vars.length > 0 ? vars : [...new Set(maps.flatMap((m) => [...m.keys()]))];
    return { kind: 'select', vars: seen, rows: maps.map((m) => seen.map((v) => cell(m.get(v), ns))) };
  }
  return {
    kind: 'graph',
    rows: (res as { subject: Term; predicate: Term; object: Term }[]).map((q) => [cell(q.subject, ns), cell(q.predicate, ns), cell(q.object, ns)]),
  };
}

/** Projected variable names in order, read from the query text; SELECT * falls back to the bindings. */
function selectVars(sparql: string): string[] {
  const head = /SELECT\s+(?:DISTINCT\s+|REDUCED\s+)?([\s\S]*?)\s*(?:FROM|WHERE|\{)/i.exec(stripComments(sparql));
  if (!head?.[1] || head[1].trim() === '*') return [];
  const vars: string[] = [];
  for (const m of head[1].matchAll(/\(\s*[\s\S]*?\s+AS\s+[?$](\w+)\s*\)|[?$](\w+)/gi)) vars.push(m[1] ?? m[2] ?? '');
  return vars.filter(Boolean);
}

function stripComments(s: string): string {
  return s.replace(/#[^\n<>"]*$/gm, '');
}
