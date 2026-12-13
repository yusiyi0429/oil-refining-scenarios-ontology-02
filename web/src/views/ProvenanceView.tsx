import cytoscape from 'cytoscape';
import { useEffect, useMemo, useRef } from 'react';
import type { Origin } from '../contract';
import { formatValue, labelOf, lineageFrom, PROPERTY_LABEL, RUN_LABEL, type Entity, type Index } from '../data';
import { useApp } from '../state';
import { IdChip, ORIGIN_LABEL, ORIGIN_PATH, useTheme, type Theme } from '../ui';

const EDITION_STATUS: Record<string, string> = { current: '现行', superseded: '已被代替', withdrawn: '已废止' };

/** Two-line node label and the PROV role it plays: activities are drawn square, entities rounded. */
function describe(ix: Index, id: string): { label: string; activity: boolean; origin?: Origin } {
  const e: Entity | undefined = ix.entities.get(id);
  switch (e?.kind) {
    case 'value': {
      const v = e.value;
      return { label: `${labelOf(ix, v.subject)} ${PROPERTY_LABEL[v.property]}\n${ORIGIN_LABEL[v.origin]} ${formatValue(v)}`, activity: false, origin: v.origin };
    }
    case 'run':
      return { label: `${RUN_LABEL[e.run.kind]}运行\n${e.run.id}`, activity: true };
    case 'composition':
      return { label: `${labelOf(ix, id)}\n${id}`, activity: false };
    case 'stream':
      return { label: `物流 ${e.stream.label}\n${id}`, activity: false };
    case 'cut_scheme':
      return { label: `切割方案 v${e.scheme.version}\n${id}`, activity: false };
    case 'rule':
      return { label: `转化规则 v${e.rule.version}\n${id}`, activity: false };
    case 'edition':
      return { label: `${e.edition.label}\n${EDITION_STATUS[e.edition.status] ?? e.edition.status}`, activity: false };
    case 'sample':
      return { label: `原油样品\n${id}`, activity: false };
    default:
      return { label: id, activity: false };
  }
}

const NODE_W = 132;

/** Number of BFS levels below the root and the widest level. */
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

/** Node height for a label: 40 px holds two lines; a line too wide for the node wraps onto a third. */
function nodeHeight(label: string, marked: boolean): number {
  const room = NODE_W - 12 - (marked ? 16 : 0);
  const lines = label.split('\n').reduce((n, line) => {
    const width = [...line].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? 11 : 6.5), 0);
    return n + Math.max(1, Math.ceil(width / room));
  }, 0);
  return 12 + lines * 15;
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
        'corner-radius': '10',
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
    { selector: 'node.activity', style: { shape: 'rectangle', 'background-color': theme.surface200, 'border-color': theme.ink } },
    {
      selector: 'node[marker]',
      style: {
        'background-image': 'data(marker)',
        'background-width': 10,
        'background-height': 10,
        'background-position-x': 9,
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
        'line-color': theme.muted,
        'target-arrow-color': theme.muted,
        'target-arrow-shape': 'triangle',
        'arrow-scale': 0.7,
        'curve-style': 'straight',
        label: 'data(label)',
        'font-family': theme.mono,
        'font-size': 9,
        color: theme.muted,
        'text-background-color': theme.surface100,
        'text-background-opacity': 1,
        'text-background-padding': '2px',
      },
    },
  ];
}

export function ProvenanceView() {
  const { ix, state, dispatch } = useApp();
  const theme = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const cy = useRef<cytoscape.Core | null>(null);
  const root = state.trace;
  const chain = useMemo(() => (root ? lineageFrom(ix, root) : { nodes: [], edges: [] }), [ix, root]);
  const picked = state.selection.id;

  useEffect(() => {
    if (!box.current) return;
    const core = cytoscape({
      container: box.current,
      userZoomingEnabled: false,
      maxZoom: 1,
      minZoom: 0.3,
      userPanningEnabled: false,
      boxSelectionEnabled: false,
      autoungrabify: true,
      autounselectify: true,
    });
    core.on('tap', 'node', (evt) => dispatch({ type: 'inspect', id: evt.target.id() }));
    core.on('mouseover', 'node', () => box.current && (box.current.style.cursor = 'pointer'));
    core.on('mouseout', 'node', () => box.current && (box.current.style.cursor = ''));
    const ro = new ResizeObserver(() => {
      core.resize();
      core.fit(undefined, 16);
    });
    ro.observe(box.current);
    cy.current = core;
    return () => {
      ro.disconnect();
      core.destroy();
      cy.current = null;
    };
  }, [dispatch]);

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
      ...chain.edges.map((e, i) => ({ group: 'edges' as const, data: { id: `e${i}`, source: e.from, target: e.to, label: e.predicate } })),
    ]);
    // size the layout box from the chain's own depth and breadth, so node text keeps its size
    const { levels, breadth } = shape(chain.edges, root);
    core
      .layout({
        name: 'breadthfirst',
        directed: true,
        roots: root ? [root] : [],
        direction: 'downward',
        boundingBox: { x1: 0, y1: 0, w: (breadth + 1) * (NODE_W + 12), h: levels * 84 },
        spacingFactor: 1,
        avoidOverlap: false,
        animate: false,
      } as cytoscape.LayoutOptions)
      .run();
    core.fit(undefined, 16);
  }, [ix, chain, root, theme]);

  useEffect(() => {
    const core = cy.current;
    if (!core) return;
    core.nodes().removeClass('picked');
    if (picked && picked !== root) core.getElementById(picked).addClass('picked');
  }, [picked, root, chain, theme]);

  const focus = picked && chain.nodes.includes(picked) ? picked : root;
  return (
    <section className="panel" aria-labelledby="prov-title">
      <header className="panel-head">
        <span className="label">02</span>
        <h2 id="prov-title">出处链</h2>
        <span className="hint">{root ? `从 ${labelOf(ix, root)} 往回追` : '点一个值'}</span>
      </header>
      <div className="panel-body prov">
        <div className="prov-canvas" ref={box} role="img" aria-label={`出处链：${chain.nodes.map((n) => labelOf(ix, n)).join('，')}`} />
        <div className="prov-foot">
          {root ? (
            <>
              <span className="label">{chain.nodes.length} 个节点 · {chain.edges.length} 条边</span>
              <NodeFacts id={focus} />
            </>
          ) : (
            <span className="hint">装置没有出处链。点一股物流或一个值。</span>
          )}
        </div>
      </div>
    </section>
  );
}

function NodeFacts({ id }: { id: string }) {
  const { ix } = useApp();
  const e = ix.entities.get(id);
  const facts: [string, React.ReactNode][] = [];
  switch (e?.kind) {
    case 'value': {
      const v = e.value;
      facts.push(['值', formatValue(v)], ['来源', ORIGIN_LABEL[v.origin]]);
      if (v.origin === 'calculated') facts.push(['运行', <IdChip key="r" id={v.run} />]);
      else facts.push(['方法/数据源', <span key="p" className="mono">{v.procedure}</span>]);
      if (v.origin === 'measured') {
        if (v.lab) facts.push(['实验室', v.lab]);
        if (v.date) facts.push(['日期', v.date]);
      }
      if (v.origin !== 'calculated' && v.origin !== 'measured') facts.push(['说明', '查表和估算值不经计算运行，出处到数据源为止']);
      break;
    }
    case 'run':
      facts.push(['开始', e.run.started_at], ['执行者', e.run.agent], ['代码版本', <span key="c" className="mono">{e.run.code_version}</span>]);
      break;
    case 'composition':
      facts.push(['版本', `v${e.composition.version}${e.composition.is_current ? '（当前）' : ''}`], ['条目', String(e.composition.entries.length)]);
      break;
    case 'edition':
      facts.push(['状态', EDITION_STATUS[e.edition.status] ?? e.edition.status], ['查证来源', e.edition.source]);
      break;
    case 'rule':
      facts.push(['适用', e.rule.applies_to], ['转化率', `${Math.round(e.rule.conversion * 100)}%（示意）`], ['耗氢', `${e.rule.h2_nu} H₂`]);
      break;
    case 'cut_scheme':
      facts.push(['切割点', e.scheme.cuts.map((c) => `${c.cut_start ?? '−'}–${c.cut_end ?? '+'} °C`).join(' / ') + '（示意）']);
      break;
    default:
      break;
  }
  return (
    <>
      <IdChip id={id} />
      {facts.map(([k, v]) => (
        <span key={k}>
          <span className="muted">{k}</span> {v}
        </span>
      ))}
    </>
  );
}
