import cytoscape from 'cytoscape';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { Origin, Stream } from '../contract';
import {
  compare,
  EDITION_STATUS,
  fmt,
  formatValue,
  labelOf,
  lineageFrom,
  PROPERTY_LABEL,
  shortDate,
  type Index,
} from '../data';
import { placeOf, useApp } from '../state';
import { IdRow, ORIGIN_LABEL, ORIGIN_PATH, useTheme, type Theme } from '../ui';

const PREDICATE_LABEL: Record<string, string> = {
  wasInformedBy: '由运行得出',
  usedProcedure: '所用方法',
  hasFeatureOfInterest: '测的是',
  used: '输入',
  wasGeneratedBy: '生成自',
  wasRevisionOf: '修订自',
  of_stream: '属于物流',
  from_sample: '来自样品',
};

/** Two-line node label; activities (PROV runs) are drawn square, entities rounded. */
function describe(ix: Index, id: string): { label: string; activity: boolean; origin?: Origin } {
  const e = ix.entities.get(id);
  switch (e?.kind) {
    case 'value': {
      const v = e.value;
      return { label: `${labelOf(ix, v.subject)} ${PROPERTY_LABEL[v.property]}\n${ORIGIN_LABEL[v.origin]} ${formatValue(v)}`, activity: false, origin: v.origin };
    }
    case 'run':
      return { label: `${labelOf(ix, id)}\n${e.run.started_at.slice(5, 16).replace('T', ' ')}`, activity: true };
    case 'composition':
      return { label: `${labelOf(ix, id)}${e.composition.is_current ? '\n当前' : ''}`, activity: false };
    case 'stream':
      return { label: `${e.stream.label}\n物流`, activity: false };
    case 'edition':
      return { label: `${e.edition.label}\n${EDITION_STATUS[e.edition.status]}`, activity: false };
    case 'sample':
      return { label: `${labelOf(ix, id)}\n${e.sample.lab}`, activity: false };
    case 'source':
      return { label: `${e.source.label}\n数据源`, activity: false };
    case undefined:
      return { label: id, activity: false };
    default:
      return { label: labelOf(ix, id), activity: false };
  }
}

const NODE_W = 124;

/** Node height for a label: two lines fit 40 px; a line too wide for the node wraps. */
function nodeHeight(label: string, marked: boolean): number {
  const room = NODE_W - 12 - (marked ? 16 : 0);
  const lines = label.split('\n').reduce((n, line) => {
    const width = [...line].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 11 : 6.5), 0);
    return n + Math.max(1, Math.ceil(width / room));
  }, 0);
  return 12 + lines * 15;
}

/** BFS depth of the chain below the root and its widest level. */
function shape(edges: { from: string; to: string }[], root: string): { levels: number; breadth: number } {
  const depth = new Map([[root, 0]]);
  const queue = [root];
  for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
    for (const e of edges) {
      if (e.from === id && !depth.has(e.to)) {
        depth.set(e.to, (depth.get(id) ?? 0) + 1);
        queue.push(e.to);
      }
    }
  }
  const counts = new Map<number, number>();
  for (const d of depth.values()) counts.set(d, (counts.get(d) ?? 0) + 1);
  return { levels: counts.size, breadth: Math.max(1, ...counts.values()) };
}

function markerUri(origin: Origin, color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><path fill="${color}" d="${ORIGIN_PATH[origin]}"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function styleFor(theme: Theme): cytoscape.StylesheetJson {
  return [
    {
      selector: 'node',
      style: {
        shape: 'round-rectangle',
        'corner-radius': '8',
        width: NODE_W,
        height: 'data(h)',
        'background-color': theme.surface100,
        'border-width': 1,
        'border-color': theme.line,
        label: 'data(label)',
        'text-wrap': 'wrap',
        'text-max-width': `${NODE_W - 12}px`,
        'text-valign': 'center',
        'text-halign': 'center',
        'font-family': theme.text,
        'font-size': 11,
        'line-height': 1.35,
        color: theme.ink,
      },
    },
    { selector: 'node.activity', style: { shape: 'rectangle', 'background-color': theme.surface200, 'border-color': theme.muted } },
    {
      selector: 'node[marker]',
      style: {
        'background-image': 'data(marker)',
        'background-width': 10,
        'background-height': 10,
        'background-position-x': 8,
        'background-position-y': '50%',
        'background-fit': 'none',
        'background-clip': 'none',
        'text-margin-x': 6,
      },
    },
    { selector: 'node.root', style: { 'border-width': 2, 'border-color': theme.ink } },
    { selector: 'node.picked', style: { 'border-width': 4, 'border-color': theme.ink, 'border-style': 'double' } },
    {
      selector: 'edge',
      style: {
        width: 1,
        'line-color': theme.line,
        'target-arrow-color': theme.muted,
        'target-arrow-shape': 'triangle',
        'arrow-scale': 0.7,
        'curve-style': 'straight',
        'font-family': theme.text,
        'font-size': 10,
        color: theme.muted,
        'text-background-color': theme.surface100,
        'text-background-opacity': 1,
        'text-background-padding': '2px',
      },
    },
    { selector: 'edge.hover', style: { label: 'data(label)', 'line-color': theme.muted, width: 1.5 } },
  ];
}

function Graph({ root, picked, onPick }: { root: string; picked: string | undefined; onPick: (id: string) => void }) {
  const { ix } = useApp();
  const theme = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const cy = useRef<cytoscape.Core | null>(null);
  const chain = useMemo(() => lineageFrom(ix, root), [ix, root]);
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    if (!box.current) return;
    const core = cytoscape({
      container: box.current,
      userZoomingEnabled: false,
      userPanningEnabled: false,
      boxSelectionEnabled: false,
      autoungrabify: true,
      autounselectify: true,
      maxZoom: 1,
      minZoom: 0.3,
    });
    core.on('tap', 'node', (evt) => pick.current(evt.target.id()));
    core.on('mouseover', 'node', () => box.current && (box.current.style.cursor = 'pointer'));
    core.on('mouseout', 'node', () => box.current && (box.current.style.cursor = ''));
    core.on('mouseover', 'edge', (evt) => evt.target.addClass('hover'));
    core.on('mouseout', 'edge', (evt) => evt.target.removeClass('hover'));
    const ro = new ResizeObserver(() => {
      core.resize();
      core.fit(undefined, 12);
    });
    ro.observe(box.current);
    cy.current = core;
    return () => {
      ro.disconnect();
      core.destroy();
      cy.current = null;
    };
  }, []);

  useEffect(() => {
    const core = cy.current;
    if (!core) return;
    core.style(styleFor(theme));
    core.elements().remove();
    core.add([
      ...chain.nodes.map((id) => {
        const d = describe(ix, id);
        return {
          group: 'nodes' as const,
          data: { id, label: d.label, h: nodeHeight(d.label, d.origin !== undefined), ...(d.origin ? { marker: markerUri(d.origin, theme.ink) } : {}) },
          classes: [d.activity ? 'activity' : '', id === root ? 'root' : ''].filter(Boolean).join(' '),
        };
      }),
      ...chain.edges.map((e, i) => ({ group: 'edges' as const, data: { id: `e${i}`, source: e.from, target: e.to, label: PREDICATE_LABEL[e.predicate] ?? e.predicate } })),
    ]);
    const { levels, breadth } = shape(chain.edges, root);
    core
      .layout({
        name: 'breadthfirst',
        directed: true,
        roots: [root],
        direction: 'downward',
        boundingBox: { x1: 0, y1: 0, w: (breadth + 0.5) * (NODE_W + 14), h: levels * 78 },
        spacingFactor: 1,
        avoidOverlap: false,
        animate: false,
      } as cytoscape.LayoutOptions)
      .run();
    core.fit(undefined, 12);
  }, [ix, chain, root, theme]);

  useEffect(() => {
    const core = cy.current;
    if (!core) return;
    core.nodes().removeClass('picked');
    if (picked && picked !== root) core.getElementById(picked).addClass('picked');
  }, [picked, root, chain, theme]);

  const levels = shape(chain.edges, root).levels;
  return (
    <div
      className="prov-graph"
      ref={box}
      style={{ height: Math.min(560, Math.max(240, levels * 74 + 24)) }}
      role="img"
      aria-label={`出处：${chain.nodes.map((n) => labelOf(ix, n)).join('，')}`}
    />
  );
}

function facts(ix: Index, id: string): [string, ReactNode][] {
  const e = ix.entities.get(id);
  switch (e?.kind) {
    case 'value': {
      const v = e.value;
      const out: [string, ReactNode][] = [['值', <span className="num">{formatValue(v)}</span>], ['来源', ORIGIN_LABEL[v.origin]]];
      if (v.origin === 'calculated') out.push(['运行', labelOf(ix, v.run)]);
      else out.push([v.origin === 'measured' ? '方法' : '数据源', labelOf(ix, v.procedure)]);
      if (v.origin === 'measured') {
        if (v.lab) out.push(['实验室', v.lab]);
        if (v.date) out.push(['日期', <span className="num">{v.date}</span>]);
      }
      return out;
    }
    case 'run':
      return [
        ['开始', <span className="num">{e.run.started_at.replace('T', ' ')}</span>],
        ['执行', e.run.agent],
        ['代码版本', <code>{e.run.code_version}</code>],
        ['输入', e.run.used.map((u) => labelOf(ix, u)).join('、')],
      ];
    case 'composition':
      return [
        ['版本', `v${e.composition.version}${e.composition.is_current ? '（当前）' : ''}`],
        ['组分', <span className="num">{e.composition.entries.length}</span>],
      ];
    case 'edition':
      return [
        ['状态', EDITION_STATUS[e.edition.status]],
        ...(e.edition.supersedes ? ([['代替', labelOf(ix, e.edition.supersedes)]] as [string, ReactNode][]) : []),
        ['查证', e.edition.source],
      ];
    case 'sample':
      return [
        ['名称', e.sample.label],
        ['实验室', e.sample.lab],
        ['分析员', e.sample.analyst],
        ['收样', <span className="num">{shortDate(e.sample.received_on)}</span>],
      ];
    case 'cut_scheme':
      return [['切割点', e.scheme.cuts.map((c) => `${c.cut_start ?? ''}–${c.cut_end ?? ''}`).join(' / ') + ' °C']];
    case 'rule':
      return [['转化率', `${Math.round(e.rule.conversion * 100)}%`], ['耗氢', `${e.rule.h2_nu} H₂`]];
    case 'stream':
      return [['质量', <span className="num">{fmt(e.stream.basis_mass_kg)} kg</span>]];
    default:
      return [];
  }
}

function NodeFacts({ id }: { id: string }) {
  const { ix, state, dispatch } = useApp();
  const place = placeOf(ix, id, state.target);
  const rows = facts(ix, id);
  return (
    <section className="node-facts">
      <header>
        <h3>{labelOf(ix, id)}</h3>
        {place && place.target.kind !== 'none' ? (
          <button type="button" className="link" onClick={() => dispatch({ type: 'open', id })}>
            转到{labelOf(ix, place.target.id)}
          </button>
        ) : null}
      </header>
      {rows.length > 0 ? (
        <dl className="kv">
          {rows.map(([k, v]) => (
            <div key={k} className="kv-row">
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <IdRow id={id} />
    </section>
  );
}

export function ProvenanceTab({ stream }: { stream: Stream }) {
  const { ix, state, dispatch } = useApp();
  const options = useMemo(() => {
    const values = (['sulfur_content', 'yield'] as const).flatMap((p) => {
      const c = compare(ix, stream.id, p);
      return c ? [c.calculated, c.measured, ...c.history].flatMap((r) => (r ? [r.value.id] : [])) : [];
    });
    const comps = [...(ix.compositionsByStream.get(stream.id) ?? [])].reverse().map((c) => c.id);
    const ids = [...values, ...comps];
    return state.trace && !ids.includes(state.trace) ? [state.trace, ...ids] : ids;
  }, [ix, stream.id, state.trace]);
  const root = state.trace ?? options[0];
  if (!root) return <p className="empty">暂无出处记录</p>;
  const optionLabel = (id: string) => {
    const e = ix.entities.get(id);
    if (e?.kind === 'value') {
      const v = e.value;
      const subject = v.subject === stream.id ? '' : `${labelOf(ix, v.subject)} `;
      return `${subject}${PROPERTY_LABEL[v.property]} · ${ORIGIN_LABEL[v.origin]} ${formatValue(v)}`;
    }
    return labelOf(ix, id);
  };
  return (
    <div className="tab-body">
      <div className="toolbar">
        <label className="select">
          <span className="muted">起点</span>
          <select value={root} onChange={(e) => dispatch({ type: 'trace', id: e.target.value })}>
            {options.map((id) => (
              <option key={id} value={id}>
                {optionLabel(id)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Graph root={root} picked={state.traceNode} onPick={(id) => dispatch({ type: 'pick', id })} />
      <NodeFacts id={state.traceNode ?? root} />
    </div>
  );
}
