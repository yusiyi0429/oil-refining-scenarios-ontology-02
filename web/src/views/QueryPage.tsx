import { useEffect, useState } from 'react';
import { keepUnits, labelOf } from '../data';
import type { Cell, QueryResult, RdfStore } from '../rdf';
import { placeOf, useApp } from '../state';

type Outcome = { kind: 'ok'; result: QueryResult; ms: number } | { kind: 'error'; message: string };
type StoreStatus = { status: 'loading' } | { status: 'ready'; rdf: RdfStore; run: typeof import('../rdf').runQuery } | { status: 'error'; message: string };

// one store per page load: the WASM module and store.trig load the first time the query page opens
let opening: Promise<{ rdf: RdfStore; run: typeof import('../rdf').runQuery }> | undefined;
function openOnce(namespace: string) {
  opening ??= import('../rdf').then(async (m) => ({ rdf: await m.openStore(namespace), run: m.runQuery }));
  opening.catch(() => (opening = undefined));
  return opening;
}

function useStore(namespace: string): StoreStatus {
  const [s, setS] = useState<StoreStatus>({ status: 'loading' });
  useEffect(() => {
    let live = true;
    openOnce(namespace).then(
      (x) => live && setS({ status: 'ready', ...x }),
      (e: unknown) => live && setS({ status: 'error', message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [namespace]);
  return s;
}

function CellView({ cell }: { cell: Cell }) {
  const { ix, dispatch } = useApp();
  switch (cell.kind) {
    case 'id':
      return placeOf(ix, cell.id) ? (
        <button
          type="button"
          className="id-link"
          title={labelOf(ix, cell.id)}
          onClick={() => {
            dispatch({ type: 'open', id: cell.id });
            location.hash = '';
          }}
        >
          {cell.id}
        </button>
      ) : (
        <code title={ix.entities.has(cell.id) ? labelOf(ix, cell.id) : undefined}>rfd:{cell.id}</code>
      );
    case 'iri':
      return <code title={cell.iri}>{cell.short}</code>;
    case 'blank':
      return <code>{cell.text}</code>;
    case 'literal':
      return <span>{cell.text}</span>;
  }
}

function Results({ outcome }: { outcome: Outcome | undefined }) {
  if (!outcome) return null;
  if (outcome.kind === 'error') return <pre className="err">{outcome.message}</pre>;
  const { result } = outcome;
  if (result.kind === 'ask') return <p className="ask">{result.value ? 'true' : 'false'}</p>;
  const vars = result.kind === 'select' ? result.vars : ['subject', 'predicate', 'object'];
  return (
    <div className="results">
      <table>
        <thead>
          <tr>
            {vars.map((v) => (
              <th key={v} scope="col">
                {result.kind === 'select' ? `?${v}` : v}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, i) => (
            <tr key={i}>
              {row.map((c, j) => (
                <td key={j} className={c.kind === 'literal' && c.numeric ? 'n' : undefined}>
                  <CellView cell={c} />
                </td>
              ))}
            </tr>
          ))}
          {result.rows.length === 0 ? (
            <tr>
              <td colSpan={vars.length} className="empty">
                无结果
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export function QueryPage() {
  const { ix, queries } = useApp();
  const store = useStore(ix.scenario.meta.namespace);
  const [active, setActive] = useState(queries[0]?.id ?? '');
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries(queries.map((q) => [q.id, q.sparql])));
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const query = queries.find((q) => q.id === active);
  const text = texts[active] ?? '';
  const outcome = outcomes[active];

  const run = () => {
    if (store.status !== 'ready') return;
    const t0 = performance.now();
    let next: Outcome;
    try {
      next = { kind: 'ok', result: store.run(store.rdf, text), ms: performance.now() - t0 };
    } catch (e) {
      next = { kind: 'error', message: e instanceof Error ? e.message : String(e) };
    }
    setOutcomes((o) => ({ ...o, [active]: next }));
  };
  // a shipped query runs as soon as it is shown and the store is ready
  useEffect(() => {
    if (store.status === 'ready' && !outcome && text === query?.sparql) run();
  });
  const rows = outcome?.kind === 'ok' ? (outcome.result.kind === 'ask' ? 1 : outcome.result.rows.length) : undefined;

  if (queries.length === 0) return <p className="empty page-empty">没有查询</p>;
  return (
    <div className="query-page">
      <nav className="qlist" aria-label="能力问题">
        <ol>
          {queries.map((q) => (
            <li key={q.id}>
              <button type="button" aria-current={q.id === active} onClick={() => setActive(q.id)}>
                <span className="t">{q.title}</span>
                <span className="q">{keepUnits(q.question)}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <section className="qmain" aria-labelledby="q-title">
        <header className="qhead">
          <h2 id="q-title">{query?.title}</h2>
          <div className="qactions">
            <button
              type="button"
              className="btn secondary"
              disabled={text === query?.sparql}
              onClick={() => query && setTexts((t) => ({ ...t, [active]: query.sparql }))}
            >
              还原查询
            </button>
            <button type="button" className="btn" onClick={run} disabled={store.status !== 'ready'} title="⌘/Ctrl + Enter">
              运行查询
            </button>
          </div>
        </header>
        <textarea
          className="editor"
          spellCheck={false}
          aria-label="SPARQL"
          value={text}
          onChange={(e) => setTexts((t) => ({ ...t, [active]: e.target.value }))}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              run();
            }
          }}
          rows={Math.min(24, Math.max(8, text.split('\n').length + 1))}
        />
        <div className="qstatus" aria-live="polite">
          {store.status === 'loading' ? <span className="muted">正在载入查询引擎…</span> : null}
          {store.status === 'error' ? <span className="error-text">查询引擎载入失败：{store.message}</span> : null}
          {store.status === 'ready' && outcome?.kind === 'ok' ? (
            <span className="muted num" title={`${store.rdf.quads} 条三元组`}>
              {rows} 行 · {outcome.ms.toFixed(1)} ms
            </span>
          ) : null}
        </div>
        <Results outcome={outcome} />
      </section>
    </div>
  );
}
