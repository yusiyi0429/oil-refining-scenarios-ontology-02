import { useEffect, useState } from 'react';
import { runQuery, type Cell, type QueryResult } from '../rdf';
import { useApp } from '../state';
import { IdChip } from '../ui';

type Outcome = { kind: 'ok'; result: QueryResult; ms: number } | { kind: 'error'; message: string };

function CellView({ cell }: { cell: Cell }) {
  const { ix, dispatch } = useApp();
  switch (cell.kind) {
    case 'id':
      // ids the scenario knows jump back into the views; vocabulary terms (rfd:sulfur_content) stay text
      return ix.entities.has(cell.id) ? (
        <IdChip id={cell.id} onPick={() => dispatch({ type: 'page', page: 'views' })} />
      ) : (
        <span className="iri">rfd:{cell.id}</span>
      );
    case 'iri':
      return (
        <span className="iri" title={cell.iri}>
          {cell.short}
        </span>
      );
    case 'blank':
      return <span className="iri">{cell.text}</span>;
    case 'literal':
      return <span>{cell.text}</span>;
  }
}

function Results({ outcome }: { outcome: Outcome | undefined }) {
  if (!outcome) return <p className="hint" style={{ padding: '12px 16px', margin: 0 }}>点“运行”在浏览器里查询。</p>;
  if (outcome.kind === 'error') return <pre className="err">{outcome.message}</pre>;
  const { result } = outcome;
  if (result.kind === 'ask') return <p style={{ padding: '12px 16px', margin: 0 }}>{result.value ? 'true' : 'false'}</p>;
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
              <td colSpan={vars.length} className="hint">
                没有结果。
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export function QueryView() {
  const { queries, store } = useApp();
  const [active, setActive] = useState(queries[0]?.id ?? '');
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries(queries.map((q) => [q.id, q.sparql])));
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const query = queries.find((q) => q.id === active);
  const text = texts[active] ?? '';
  const ready = store.status === 'ready';

  const run = () => {
    if (store.status !== 'ready') return;
    const t0 = performance.now();
    let outcome: Outcome;
    try {
      const result = runQuery(store.rdf, text);
      outcome = { kind: 'ok', result, ms: performance.now() - t0 };
    } catch (e) {
      outcome = { kind: 'error', message: e instanceof Error ? e.message : String(e) };
    }
    setOutcomes((o) => ({ ...o, [active]: outcome }));
  };
  const outcome = outcomes[active];
  // a preloaded query runs once as soon as the store is ready and the query is first shown
  useEffect(() => {
    if (ready && !outcome && text === query?.sparql) run();
  });
  const rows = outcome?.kind === 'ok' ? (outcome.result.kind === 'ask' ? 1 : outcome.result.rows.length) : undefined;

  return (
    <div className="qp">
      <ol className="qlist" aria-label="能力问题">
        {queries.map((q) => (
          <li key={q.id}>
            <button type="button" aria-current={q.id === active} onClick={() => setActive(q.id)}>
              <span className="t">{q.title}</span>
              <span className="q">{q.question}</span>
            </button>
          </li>
        ))}
      </ol>
      <section className="panel" aria-labelledby="q-title">
        <header className="panel-head">
          <span className="label">{query?.id ?? ''}</span>
          <h2 id="q-title">{query?.title ?? '查询'}</h2>
          <span className="hint">{query?.question}</span>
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
          rows={Math.min(22, Math.max(10, text.split('\n').length + 1))}
        />
        <div className="runbar">
          <button type="button" className="btn" onClick={run} disabled={!ready}>
            运行
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={text === query?.sparql}
            onClick={() => query && setTexts((t) => ({ ...t, [active]: query.sparql }))}
          >
            还原
          </button>
          <span className="hint">
            {store.status === 'loading' && '正在载入 store.trig…'}
            {store.status === 'error' && `store.trig 载入失败：${store.message}`}
            {store.status === 'ready' &&
              `oxigraph WASM · ${store.rdf.quads} 条三元组 · 默认图为所有命名图的并集${outcome?.kind === 'ok' ? ` · ${rows} 行，${outcome.ms.toFixed(1)} ms` : ''}`}
          </span>
          <span className="hint" style={{ marginLeft: 'auto' }}>
            ⌘/Ctrl + Enter 运行
          </span>
        </div>
        <Results outcome={outcome} />
      </section>
    </div>
  );
}
