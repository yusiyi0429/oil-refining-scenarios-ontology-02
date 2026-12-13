import { lazy, Suspense, useRef, type KeyboardEvent } from 'react';
import type { Stream } from '../contract';
import { fmt, UNIT_LABEL, type Index } from '../data';
import { useApp, type Tab } from '../state';
import { CloseButton, IdRow, Spinner } from '../ui';
import { Properties } from './Properties';
import { UnitPanel } from './UnitPanel';

// the heatmap (echarts) and the lineage graph (cytoscape) load with their tab, not with the workspace
const CompositionTab = lazy(() => import('./Composition').then((m) => ({ default: m.CompositionTab })));
const ProvenanceTab = lazy(() => import('./Provenance').then((m) => ({ default: m.ProvenanceTab })));

const TAB_LABEL: Record<Tab, string> = { properties: '性质', composition: '组成', provenance: '出处' };

function Tabs({ tabs, active }: { tabs: Tab[]; active: Tab }) {
  const { dispatch } = useApp();
  const list = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(tabs.indexOf(active) + step + tabs.length) % tabs.length];
    if (!next) return;
    dispatch({ type: 'tab', tab: next });
    list.current?.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label="检查器" ref={list} onKeyDown={onKey}>
      {tabs.map((t) => (
        <button
          key={t}
          type="button"
          role="tab"
          data-tab={t}
          id={`tab-${t}`}
          aria-selected={t === active}
          aria-controls="inspector-panel"
          tabIndex={t === active ? 0 : -1}
          onClick={() => dispatch({ type: 'tab', tab: t })}
        >
          {TAB_LABEL[t]}
        </button>
      ))}
    </div>
  );
}

function tabsOf(ix: Index, stream: Stream): Tab[] {
  return ix.compositionsByStream.has(stream.id) ? ['properties', 'composition', 'provenance'] : ['properties', 'provenance'];
}

function StreamInspector({ stream, tab }: { stream: Stream; tab: Tab }) {
  const { ix } = useApp();
  const tabs = tabsOf(ix, stream);
  const active = tabs.includes(tab) ? tab : 'properties';
  return (
    <>
      <Tabs tabs={tabs} active={active} />
      <div className="inspector-body" role="tabpanel" id="inspector-panel" aria-labelledby={`tab-${active}`} key={`${stream.id}-${active}`}>
        <Suspense fallback={<Spinner />}>
          {active === 'properties' ? <Properties stream={stream} /> : null}
          {active === 'composition' ? <CompositionTab stream={stream} /> : null}
          {active === 'provenance' ? <ProvenanceTab stream={stream} /> : null}
        </Suspense>
      </div>
    </>
  );
}

/** The heatmap and the lineage graph need room; list tabs do not. The canvas yields while one of them is open. */
const WIDE: Tab[] = ['composition', 'provenance'];

export function Inspector() {
  const { ix, state, dispatch } = useApp();
  const t = state.target;
  if (t.kind === 'none') return null;
  const stream = t.kind === 'stream' ? ix.streams.get(t.id) : undefined;
  const unit = t.kind === 'unit' ? ix.scenario.units.find((u) => u.id === t.id) : undefined;
  if (!stream && !unit) return null;
  const wide = stream !== undefined && t.kind === 'stream' && WIDE.includes(t.tab) && tabsOf(ix, stream).includes(t.tab);
  return (
    <aside className={`inspector${wide ? ' wide' : ''}`} aria-label="检查器">
      <header className="inspector-head">
        <div>
          <h2 id="inspector-title" tabIndex={-1}>
            {stream?.label ?? (unit ? UNIT_LABEL[unit.unit_type] : '')}
          </h2>
          <p className="muted">
            {stream ? <span className="num">{fmt(stream.basis_mass_kg, 4)}&nbsp;kg / 100&nbsp;kg 原油</span> : null}
            <IdRow id={t.id} />
          </p>
        </div>
        <CloseButton onClick={() => dispatch({ type: 'deselect' })} />
      </header>
      {stream && t.kind === 'stream' ? <StreamInspector stream={stream} tab={t.tab} /> : null}
      {unit ? (
        <div className="inspector-body">
          <UnitPanel unit={unit} />
        </div>
      ) : null}
    </aside>
  );
}
