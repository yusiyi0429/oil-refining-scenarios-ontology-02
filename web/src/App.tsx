import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useState, useSyncExternalStore } from 'react';
import { ContractError } from './contract';
import { datasetViews, deviations, loadData, versionsOf, type Data, type Views } from './data';
import { issueMaps, issuesOf, worst } from './issues';
import { Ctx, initialState, reduce, useApp, type Action, type State } from './state';
import { setScheme, useScheme } from './theme';
import { Popover, SeverityMark, Spinner } from './ui';
import { ValidationPage } from './views/ValidationPage';
import { Workspace } from './views/Workspace';

const QueryPage = lazy(() => import('./views/QueryPage').then((m) => ({ default: m.QueryPage })));
const MappingsPage = lazy(() => import('./views/MappingsPage').then((m) => ({ default: m.MappingsPage })));

type Page = 'workspace' | 'validation' | 'query' | 'mappings';
const PAGES: Record<string, Page> = { '#validation': 'validation', '#query': 'query', '#mappings': 'mappings' };
const pageOf = (): Page => PAGES[location.hash] ?? 'workspace';
function subscribeHash(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

type Boot =
  | { status: 'loading' }
  | { status: 'ready'; data: Data; views: Views; versions: number[] }
  | { status: 'error'; message: string; contract: boolean };

export function App() {
  const [boot, setBoot] = useState<Boot>({ status: 'loading' });
  const load = useCallback(() => {
    setBoot({ status: 'loading' });
    loadData().then(
      (data) => setBoot({ status: 'ready', data, views: datasetViews(data), versions: versionsOf(data.scenario) }),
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
  return <Workbench data={boot.data} views={boot.views} versions={boot.versions} />;
}

/** v1 · v2: the composition version every workspace panel is computed from; a version whose calculations miss carries the mark. */
function VersionSwitch() {
  const { views, versions, state, dispatch } = useApp();
  if (versions.length < 2) return null;
  return (
    <div className="seg version" role="group" aria-label="原油组成版本">
      {versions.map((v) => {
        const misses = deviations(views(state.dataset, v).ix).length;
        return (
          <button
            key={v}
            type="button"
            aria-pressed={v === state.version}
            title={`原油组成 v${v}${misses > 0 ? `：${misses} 项计算值超出容差` : ''}`}
            onClick={() => dispatch({ type: 'version', version: v })}
          >
            {misses > 0 ? <SeverityMark severity="warning" title="超出容差" /> : null}v{v}
          </button>
        );
      })}
    </div>
  );
}

/** Light or dark; the choice is kept for the next visit. The icon shows where a click goes. */
function ThemeToggle() {
  const dark = useScheme() === 'dark';
  const label = dark ? '切换到浅色' : '切换到深色';
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} onClick={() => setScheme(dark ? 'light' : 'dark')}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        {dark ? (
          <g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
            <circle cx="8" cy="8" r="3" />
            <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" />
          </g>
        ) : (
          <path d="M13.5 9.6A5.6 5.6 0 016.4 2.5a5.6 5.6 0 107.1 7.1z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        )}
      </svg>
    </button>
  );
}

function DatasetSelect() {
  const { validation, state, dispatch } = useApp();
  const shown = validation.datasets.find((d) => d.id === state.dataset);
  return (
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
        {validation.datasets.map((d) => (
          <option key={d.id} value={d.id}>
            {d.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Workbench({ data, views, versions }: { data: Data; views: Views; versions: number[] }) {
  const [state, dispatch] = useReducer(
    (s: State, a: Action) => reduce(views, s, a),
    undefined,
    () => initialState(views, data.validation, versions),
  );
  const { ix, problems } = views(state.dataset, state.version);
  const page = useSyncExternalStore(subscribeHash, pageOf);
  const issues = useMemo(() => {
    const list = issuesOf(ix, data.validation, state.dataset);
    return { list, ...issueMaps(list) };
  }, [ix, data.validation, state.dataset]);
  const ctx = useMemo(
    () => ({ ix, views, versions, validation: data.validation, queries: data.queries, state, dispatch, issues }),
    [ix, views, versions, data.validation, data.queries, state, issues],
  );

  const sev = worst(issues.list);
  const { meta } = ix.scenario;
  const nav: [Page, string, string][] = [
    ['workspace', '#', '工作区'],
    ['validation', '#validation', '校验'],
    ['query', '#query', '查询'],
    ['mappings', '#mappings', '映射'],
  ];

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
            {nav.map(([p, href, label]) => (
              <a key={p} href={href} aria-current={page === p ? 'page' : undefined}>
                {label}
                {p === 'validation' ? (
                  <span className="count" aria-label={`${issues.list.length} 个问题`}>
                    {sev ? <SeverityMark severity={sev} /> : null}
                    <span className="num">{issues.list.length}</span>
                  </span>
                ) : null}
              </a>
            ))}
          </nav>
          <span className="spacer" />
          {page === 'workspace' ? (
            <>
              <DatasetSelect />
              <VersionSwitch />
            </>
          ) : null}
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
          <ThemeToggle />
        </header>
        {page === 'workspace' ? <Workspace problems={problems} /> : null}
        {page === 'validation' ? <ValidationPage /> : null}
        {page === 'query' || page === 'mappings' ? (
          <Suspense fallback={<Spinner />}>
            {page === 'query' ? (
              <main className="query">
                <QueryPage />
              </main>
            ) : (
              <MappingsPage />
            )}
          </Suspense>
        ) : null}
      </div>
    </Ctx.Provider>
  );
}
