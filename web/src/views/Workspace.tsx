import { lazy, Suspense } from 'react';
import { deviations, PROPERTY_LABEL } from '../data';
import type { Problem } from '../overlay';
import { useApp } from '../state';
import { SeverityMark, Spinner } from '../ui';
import { FlowCanvas, FlowLegend } from './FlowCanvas';
import { Inspector } from './Inspector';

// the heatmap (echarts) and the lineage graph (cytoscape) load after the flow has painted
const CompositionPanel = lazy(() => import('./Composition').then((m) => ({ default: m.CompositionPanel })));
const ProvenancePanel = lazy(() => import('./Provenance').then((m) => ({ default: m.ProvenancePanel })));

/**
 * The calibration in one line: which calculation misses its measurement in the shown version and the
 * way to the version that corrects it, or that every calculation is within tolerance.
 */
function Story() {
  const { ix, views, versions, state, dispatch } = useApp();
  const misses = deviations(ix);
  const worst = misses[0];
  const latest = versions.at(-1);
  if (!worst) {
    return (
      <span className="story">
        <span className="ok-mark" aria-hidden="true" />v{state.version} · 计算值均在容差内
      </span>
    );
  }
  const what = `${worst.stream.label}${PROPERTY_LABEL[worst.comparison.property]}${misses.length > 1 ? ` 等 ${misses.length} 项` : ''}超出容差`;
  if (latest !== undefined && latest > state.version) {
    // "校正" only when the later version does bring every calculation within tolerance
    const fixes = deviations(views(state.dataset, latest).ix).length === 0;
    return (
      <button
        type="button"
        className="btn story-go"
        onClick={() => {
          dispatch({ type: 'open', id: worst.stream.id });
          dispatch({ type: 'version', version: latest });
        }}
      >
        {what} · 切换到 v{latest}
        {fixes ? ' 校正' : ''}
      </button>
    );
  }
  return (
    <span className="story over">
      <SeverityMark severity="warning" />
      {what}
    </span>
  );
}

function PanelFallback({ id, title }: { id: string; title: string }) {
  return (
    <>
      <header className="panel-head">
        <h2 id={id}>{title}</h2>
      </header>
      <Spinner />
    </>
  );
}

export function Workspace({ problems }: { problems: Problem[] }) {
  return (
    <main className="workspace">
      {problems.length > 0 ? (
        <p className="overlay-alert" role="alert">
          <SeverityMark severity="violation" />
          这份数据有 {problems.length} 处变更无法显示：
          <code>{[...new Set(problems.map((p) => p.triple[1]))].join('、')}</code>
        </p>
      ) : null}
      <section className="panel flow" aria-labelledby="flow-title">
        <header className="panel-head">
          <h2 id="flow-title">工艺流程</h2>
          <FlowLegend />
          <Story />
        </header>
        <FlowCanvas />
      </section>
      <Inspector />
      <section className="panel comp" id="comp" aria-labelledby="comp-title">
        <Suspense fallback={<PanelFallback id="comp-title" title="分子组成" />}>
          <CompositionPanel />
        </Suspense>
      </section>
      <section className="panel prov" id="prov" aria-labelledby="prov-title">
        <Suspense fallback={<PanelFallback id="prov-title" title="数据出处" />}>
          <ProvenancePanel />
        </Suspense>
      </section>
    </main>
  );
}
