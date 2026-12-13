import { useEffect, useMemo, useReducer, useState } from 'react';
import { ContractError } from './contract';
import { buildIndex, loadData, type Data, type Index } from './data';
import { openStore } from './rdf';
import { Ctx, initialState, reduce, type Page, type State, type StoreStatus } from './state';
import { Legend } from './ui';
import { FlowView } from './views/FlowView';
import { MatrixView } from './views/MatrixView';
import { ProvenanceView } from './views/ProvenanceView';
import { QueryView } from './views/QueryView';
import { ValidationView } from './views/ValidationView';

const DISCLAIMER = ['合成数据', '示意参数', '不含反应动力学', '理想切割'];

const pageFromHash = (): Page => (location.hash === '#query' ? 'query' : 'views');

type Boot = { status: 'loading' } | { status: 'ready'; data: Data; ix: Index } | { status: 'error'; message: string; contract: boolean };

export function App() {
  const [boot, setBoot] = useState<Boot>({ status: 'loading' });
  useEffect(() => {
    loadData().then(
      (data) => setBoot({ status: 'ready', data, ix: buildIndex(data.scenario) }),
      (e: unknown) => setBoot({ status: 'error', message: e instanceof Error ? e.message : String(e), contract: e instanceof ContractError }),
    );
  }, []);

  if (boot.status === 'loading') {
    return (
      <div className="boot">
        <p className="hint">正在载入 data/…</p>
      </div>
    );
  }
  if (boot.status === 'error') {
    return (
      <div className="boot">
        <h1>{boot.contract ? '数据不符合契约（docs/contract.md）' : '数据载入失败'}</h1>
        <pre className="err">{boot.message}</pre>
        <p className="hint">开发时先运行 pnpm fixtures，把示例数据拷进 public/data/。</p>
      </div>
    );
  }
  return <Loaded data={boot.data} ix={boot.ix} />;
}

function Loaded({ data, ix }: { data: Data; ix: Index }) {
  const [state, dispatch] = useReducer(
    (s: State, a: Parameters<typeof reduce>[2]) => reduce(ix, s, a),
    undefined,
    () => initialState(ix, data.validation.datasets.map((d) => d.id), pageFromHash()),
  );

  const [store, setStore] = useState<StoreStatus>({ status: 'loading' });
  useEffect(() => {
    const t0 = performance.now();
    openStore(data.trig).then(
      (rdf) => setStore({ status: 'ready', rdf, ms: performance.now() - t0 }),
      (e: unknown) => setStore({ status: 'error', message: e instanceof Error ? e.message : String(e) }),
    );
  }, [data.trig]);

  useEffect(() => {
    const onHash = () => dispatch({ type: 'page', page: pageFromHash() });
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    const want = state.page === 'query' ? '#query' : '';
    if (location.hash !== want) history.replaceState(null, '', want || location.pathname + location.search);
    if (state.page === 'views') window.scrollTo({ top: 0 });
  }, [state.page]);

  const ctx = useMemo(
    () => ({ ix, validation: data.validation, queries: data.queries, store, state, dispatch }),
    [ix, data.validation, data.queries, store, state],
  );
  const { meta } = ix.scenario;

  return (
    <Ctx.Provider value={ctx}>
      <div className="app">
        <header className="header">
          <div className="brand">
            <h1>炼油场景本体</h1>
            <p>点一个值，看它从哪来</p>
          </div>
          <ul className="disclaimer" aria-label="声明">
            {DISCLAIMER.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
          <nav className="tabs" role="tablist" aria-label="页面">
            <button type="button" role="tab" aria-selected={state.page === 'views'} onClick={() => dispatch({ type: 'page', page: 'views' })}>
              视图
            </button>
            <button type="button" role="tab" aria-selected={state.page === 'query'} onClick={() => dispatch({ type: 'page', page: 'query' })}>
              查询
            </button>
          </nav>
        </header>
        <Legend />
        {state.page === 'views' ? (
          <main className="views">
            <FlowView />
            <ProvenanceView />
            <MatrixView />
            <ValidationView />
          </main>
        ) : (
          <main>
            <QueryView />
          </main>
        )}
        <footer className="footer">
          <span>
            种子 <span className="mono">{meta.seed}</span> · 代码版本 <span className="mono">{meta.code_version}</span> · 生成于{' '}
            <span className="mono">{meta.generated_at}</span>
          </span>
          <ul>
            {meta.disclaimers.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </footer>
      </div>
    </Ctx.Provider>
  );
}
