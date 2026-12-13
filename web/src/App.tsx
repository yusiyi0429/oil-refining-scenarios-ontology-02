import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { ContractError } from './contract';
import { datasetViews, loadData, type Data, type DatasetView } from './data';
import { issueMaps, issuesOf, worst } from './issues';
import { Ctx, initialState, reduce, type Action, type State } from './state';
import { Popover, SeverityMark, Spinner } from './ui';
import { FlowCanvas } from './views/FlowCanvas';
import { Inspector } from './views/Inspector';
import { IssuesPanel } from './views/IssuesPanel';

const QueryPage = lazy(() => import('./views/QueryPage').then((m) => ({ default: m.QueryPage })));

type Page = 'workspace' | 'query';
const pageOf = (): Page => (location.hash === '#query' ? 'query' : 'workspace');
function subscribeHash(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

type Boot =
  | { status: 'loading' }
  | { status: 'ready'; data: Data; views: Map<string, DatasetView> }
  | { status: 'error'; message: string; contract: boolean };

export function App() {
  const [boot, setBoot] = useState<Boot>({ status: 'loading' });
  const load = useCallback(() => {
    setBoot({ status: 'loading' });
    loadData().then(
      (data) => setBoot({ status: 'ready', data, views: datasetViews(data) }),
      (e: unknown) => setBoot({ status: 'error', message: e instanceof Error ? e.message : String(e), contract: e instanceof ContractError }),
    );
  }, []);
  useEffect(load, [load]);

  if (boot.status === 'loading') {
    return (
      <div className="boot" role="status">
        <span className="spinner" aria-hidden="true" />
        <span className="muted">正在载入</span>
      </div>
    );
  }
  if (boot.status === 'error') {
    return (
      <div className="boot" role="alert">
        <h1>{boot.contract ? '数据格式与约定不符' : '数据载入失败'}</h1>
        <pre className="err">{boot.message}</pre>
        <button type="button" className="btn" onClick={load}>
          重新载入
        </button>
      </div>
    );
  }
  return <Workbench data={boot.data} views={boot.views} />;
}

function Workbench({ data, views }: { data: Data; views: Map<string, DatasetView> }) {
  // every view reads the shown dataset's scenario: good data with that dataset's diff applied
  const viewOf = (dataset: string) => views.get(dataset) ?? views.get('good') ?? [...views.values()][0]!;
  const [state, dispatch] = useReducer(
    (s: State, a: Action) => reduce(viewOf(a.type === 'dataset' ? a.id : s.dataset).ix, s, a),
    undefined,
    () => initialState(viewOf('good').ix, data.validation),
  );
  const { ix, problems } = viewOf(state.dataset);
  const page = useSyncExternalStore(subscribeHash, pageOf);
  const issues = useMemo(() => {
    const list = issuesOf(ix, data.validation, state.dataset);
    return { list, ...issueMaps(list) };
  }, [ix, data.validation, state.dataset]);
  const ctx = useMemo(
    () => ({ ix, validation: data.validation, queries: data.queries, state, dispatch, issues }),
    [ix, data.validation, data.queries, state, issues],
  );

  // fetch the tab chunks once the workspace has painted, so opening a tab does not wait on the network
  useEffect(() => {
    const t = setTimeout(() => {
      void import('./views/Composition');
      void import('./views/Provenance');
    }, 1000);
    return () => clearTimeout(t);
  }, []);

  // Esc closes the issues panel, then the inspector; an open popover or a focused field keeps its own Esc
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || page !== 'workspace') return;
      if (document.querySelector(':popover-open')) return;
      if (e.target instanceof HTMLElement && e.target.matches('input, select, textarea')) return;
      dispatch({ type: 'escape' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [page]);

  // the issues list and the inspector share a column: picking an issue moves focus to the inspector,
  // closing the list returns it to the issues button
  const issuesButton = useRef<HTMLButtonElement>(null);
  const picked = useRef(false);
  const wasOpen = useRef(state.issuesOpen);
  useEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (wasOpen.current && !state.issuesOpen && lost) {
      (picked.current ? document.getElementById('inspector-title') : issuesButton.current)?.focus();
    }
    picked.current = false;
    wasOpen.current = state.issuesOpen;
  }, [state.issuesOpen]);

  const sev = worst(issues.list);
  const { meta } = ix.scenario;
  const shown = data.validation.datasets.find((d) => d.id === state.dataset);

  return (
    <Ctx.Provider value={ctx}>
      <div className={`app page-${page}`}>
        <header className="topbar">
          <a className="brand" href="#" aria-label="炼油场景本体 · 工作区">
            <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
              <rect width="16" height="16" rx="3" fill="currentColor" />
              <path d="M8 3l4 5-4 5-4-5z" fill="var(--y-surface-100)" />
            </svg>
            <span>炼油场景本体</span>
          </a>
          <nav className="nav" aria-label="页面">
            <a href="#" aria-current={page === 'workspace' ? 'page' : undefined}>
              工作区
            </a>
            <a href="#query" aria-current={page === 'query' ? 'page' : undefined}>
              查询
            </a>
          </nav>
          <span className="spacer" />
          {page === 'workspace' ? (
            <label className="dataset" title={shown?.label}>
              <span className="sr-only">数据集</span>
              {/* the closed control shows the dataset's name; its options carry the whole description */}
              <span className="dataset-name" aria-hidden="true">
                {shown?.label.split('：')[0]}
              </span>
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <select value={state.dataset} onChange={(e) => dispatch({ type: 'dataset', id: e.target.value })}>
                {data.validation.datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <button
            ref={issuesButton}
            type="button"
            className="btn secondary issues-btn"
            aria-expanded={state.issuesOpen && page === 'workspace'}
            onClick={() => {
              if (page !== 'workspace') location.hash = '';
              dispatch({ type: 'issues', open: page !== 'workspace' || !state.issuesOpen });
            }}
          >
            {sev ? <SeverityMark severity={sev} /> : <span className="ok-mark" aria-hidden="true" />}
            <span>问题</span>
            <span className="num">{issues.list.length}</span>
          </button>
          <Popover label="合成数据" className="tag" title="关于这份数据">
            <div className="about">
              <ul>
                {meta.disclaimers.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
              <dl className="kv small">
                <dt>种子</dt>
                <dd className="mono">{meta.seed}</dd>
                <dt>代码版本</dt>
                <dd className="mono">{meta.code_version}</dd>
                <dt>生成于</dt>
                <dd className="mono">{meta.generated_at}</dd>
              </dl>
            </div>
          </Popover>
        </header>
        {page === 'workspace' ? (
          <main className="workspace">
            {problems.length > 0 ? (
              <p className="overlay-alert" role="alert">
                <SeverityMark severity="violation" />
                这份数据有 {problems.length} 处变更无法显示：
                <code>{[...new Set(problems.map((p) => p.triple[1]))].join('、')}</code>
              </p>
            ) : null}
            <FlowCanvas />
            {state.issuesOpen ? <IssuesPanel onPicked={() => (picked.current = true)} /> : <Inspector />}
          </main>
        ) : (
          <main className="query">
            <Suspense fallback={<Spinner />}>
              <QueryPage />
            </Suspense>
          </main>
        )}
      </div>
    </Ctx.Provider>
  );
}

