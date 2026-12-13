import cytoscape from 'cytoscape';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { FractionType, LineageEdge, Origin, PropertyValue } from '../contract';
import {
  clip,
  compare,
  EDITION_STATUS,
  editionOf,
  fmt,
  formatValue,
  labelOf,
  lineageFrom,
  PROPERTY_LABEL,
  shortDate,
  shortName,
  titleOf,
  type Index,
} from '../data';
import { placeOf, useApp, type Target } from '../state';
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
      const label = packLines([labelOf(ix, v.subject), PROPERTY_LABEL[v.property], ORIGIN_LABEL[v.origin], formatValue(v)], textWidth(true));
      return { label, activity: false, origin: v.origin };
    }
    case 'run':
      return { label: `${labelOf(ix, id)}\n${e.run.started_at.slice(5, 16).replace('T', ' ')}`, activity: true };
    case 'composition': {
      // a long stream name keeps "组成 vN" whole on the next line
      const c = e.composition;
      const name = packLines([labelOf(ix, c.stream), `组成 v${c.version}`], textWidth(false));
      return { label: `${name}${c.is_current ? '\n当前' : ''}`, activity: false };
    }
    case 'stream':
      return { label: `${e.stream.label}\n物流`, activity: false };
    case 'edition':
      return { label: `${labelOf(ix, id)}\n${EDITION_STATUS[e.edition.status]}`, activity: false };
    case 'sample':
      return { label: `${labelOf(ix, id)}\n${e.sample.lab}`, activity: false };
    case 'source':
      return { label: `${labelOf(ix, id)}\n数据源`, activity: false };
    case 'rule':
      return { label: `${shortName(labelOf(ix, e.rule.reactant))} 加氢\n转化 ${Math.round(e.rule.conversion * 100)}%`, activity: false };
    case undefined:
      return { label: id, activity: false };
    default:
      return { label: labelOf(ix, id), activity: false };
  }
}

const NODE_W = 132;
const GAP_X = 12;
const ROW_H = 84;
const FONT = 13.5;
/** the graph never zooms its labels below this; a chain too wide for the panel scrolls sideways instead */
const MIN_LABEL_PX = 12;

/** Text width inside a node; an origin marker takes the left edge. */
const textWidth = (marked: boolean) => NODE_W - 16 - (marked ? 14 : 0);

/**
 * Cytoscape wraps a label only at whitespace or a zero-width space, so a long Chinese name would run
 * past its node: let it break after any CJK character, and keep Latin and number runs whole.
 */
const breakable = (label: string) => label.replace(/([\u2e80-\u9fff\uff00-\uffef])(?=[^\n])/g, '$1\u200b');

/** Rendered width of one line of label text, estimated: CJK at full width, the rest at 0.6 em. */
const textPx = (line: string) => [...line].reduce((w, ch) => w + (ch.charCodeAt(0) > 0x2e80 ? FONT : FONT * 0.6), 0);

/**
 * Lines of whole phrases, as many to a line as fit. Cytoscape wraps at any space, the no-break kind
 * included, and inside CJK runs, so left to itself it parts a number from its unit or strands one character.
 */
function packLines(phrases: string[], room: number): string {
  const lines: string[] = [];
  for (const p of phrases) {
    const last = lines.at(-1);
    if (last !== undefined && textPx(`${last} ${p}`) <= room) lines[lines.length - 1] = `${last} ${p}`;
    else lines.push(p);
  }
  return lines.join('\n');
}

/** Node height for a label: each line is one row of text, and a line too wide for the node wraps. */
function nodeHeight(label: string, marked: boolean): number {
  const room = textWidth(marked);
  const lines = label.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(textPx(line) / room)), 0);
  return 14 + lines * Math.round(FONT * 1.35);
}

/**
 * Layered layout: a node's row is its BFS depth below the root; within a row, nodes sit at the mean
 * position of their neighbours in the rows above and below (a few sweeps), which untangles most crossings.
 */
function layered(nodes: string[], edges: LineageEdge[], root: string): { position: Map<string, { x: number; y: number }>; depth: Map<string, number>; rows: number; breadth: number } {
  const depth = new Map([[root, 0]]);
  const rows: string[][] = [[root]];
  for (let i = 0; i < rows.length; i++) {
    for (const id of rows[i] ?? []) {
      for (const e of edges) {
        if (e.from !== id || depth.has(e.to)) continue;
        depth.set(e.to, i + 1);
        (rows[i + 1] ??= []).push(e.to);
      }
    }
  }
  for (const id of nodes) if (!depth.has(id)) (rows[rows.length] ??= []).push(id);
  const at = (id: string) => {
    const row = rows[depth.get(id) ?? 0] ?? [];
    return row.indexOf(id) - (row.length - 1) / 2;
  };
  const neighbours = (id: string, step: 1 | -1) =>
    edges.flatMap((e) => {
      const other = e.from === id ? e.to : e.to === id ? e.from : undefined;
      return other !== undefined && depth.get(other) === (depth.get(id) ?? 0) + step ? [at(other)] : [];
    });
  const sweep = (row: string[], step: 1 | -1) => {
    const key = new Map(row.map((id) => {
      const xs = neighbours(id, step);
      return [id, xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : at(id)] as const;
    }));
    row.sort((a, b) => (key.get(a) ?? 0) - (key.get(b) ?? 0));
  };
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i < rows.length; i++) sweep(rows[i] ?? [], -1);
    for (let i = rows.length - 2; i >= 0; i--) sweep(rows[i] ?? [], 1);
  }
  const position = new Map<string, { x: number; y: number }>();
  rows.forEach((row, i) => row.forEach((id) => position.set(id, { x: at(id) * (NODE_W + GAP_X), y: i * ROW_H })));
  return { position, depth, rows: rows.length, breadth: Math.max(...rows.map((r) => r.length)) };
}

/** Rows spread sideways into the room the panel has (up to 1.8×), then the whole chain is fitted, never above 1:1. */
function arrange(core: cytoscape.Core, layout: ReturnType<typeof layered>): void {
  const room = core.width() - 32;
  const spread = Math.min(1.8, Math.max(1, room / (layout.breadth * (NODE_W + GAP_X))));
  core.nodes().positions((n) => {
    const p = layout.position.get(n.id()) ?? { x: 0, y: 0 };
    return { x: p.x * spread, y: p.y };
  });
  core.fit(undefined, 16);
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
        'text-max-width': 'data(tw)',
        'text-valign': 'center',
        'text-halign': 'center',
        'font-family': theme.text,
        'font-size': FONT,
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
        'text-margin-x': 7,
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
        'font-size': 12,
        color: theme.muted,
        'text-background-color': theme.surface100,
        'text-background-opacity': 1,
        'text-background-padding': '2px',
      },
    },
    // a cycle closing back up the chain (the correction run read a measurement made downstream)
    { selector: 'edge.back', style: { 'line-style': 'dashed', 'line-dash-pattern': [3, 3], 'curve-style': 'unbundled-bezier', 'control-point-distances': [48], 'control-point-weights': [0.5] } },
    { selector: 'edge.hover', style: { label: 'data(label)', 'line-color': theme.muted, width: 1.5 } },
  ];
}

function Graph({ root, picked, onPick }: { root: string; picked: string | undefined; onPick: (id: string) => void }) {
  const { ix } = useApp();
  const theme = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const cy = useRef<cytoscape.Core | null>(null);
  const chain = useMemo(() => lineageFrom(ix, root), [ix, root]);
  const layout = useMemo(() => layered(chain.nodes, chain.edges, root), [chain, root]);
  const placed = useRef(layout);
  placed.current = layout;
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
      arrange(core, placed.current);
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
          data: {
            id,
            label: breakable(d.label),
            h: nodeHeight(d.label, d.origin !== undefined),
            tw: `${textWidth(d.origin !== undefined)}px`,
            ...(d.origin ? { marker: markerUri(d.origin, theme.ink) } : {}),
          },
          classes: [d.activity ? 'activity' : '', id === root ? 'root' : ''].filter(Boolean).join(' '),
        };
      }),
      ...chain.edges.map((e, i) => ({
        group: 'edges' as const,
        data: { id: `e${i}`, source: e.from, target: e.to, label: PREDICATE_LABEL[e.predicate] ?? e.predicate },
        classes: (layout.depth.get(e.to) ?? 0) <= (layout.depth.get(e.from) ?? 0) ? 'back' : '',
      })),
    ]);
    arrange(core, layout);
  }, [ix, chain, layout, root, theme]);

  useEffect(() => {
    const core = cy.current;
    if (!core) return;
    core.nodes().removeClass('picked');
    if (picked && picked !== root) core.getElementById(picked).addClass('picked');
  }, [picked, root, chain, theme]);

  return (
    <div className="prov-scroll">
      <div
        className="prov-graph"
        ref={box}
        style={{ height: layout.rows * ROW_H + 24, minWidth: (layout.breadth * (NODE_W + GAP_X) * MIN_LABEL_PX) / FONT + 32 }}
        role="img"
        aria-label={`出处：${chain.nodes.map((n) => labelOf(ix, n)).join('，')}`}
      />
    </div>
  );
}

function facts(ix: Index, id: string): [string, ReactNode][] {
  const missing = <span className="missing">未记录</span>;
  const e = ix.entities.get(id);
  switch (e?.kind) {
    case 'value': {
      const v = e.value;
      const out: [string, ReactNode][] = [['值', <span className="num">{formatValue(v)}</span>], ['来源', ORIGIN_LABEL[v.origin]]];
      if (v.origin === 'calculated') out.push(['运行', v.run !== undefined ? labelOf(ix, v.run) : missing]);
      else out.push([v.origin === 'measured' ? '方法' : '数据源', v.procedure !== undefined ? labelOf(ix, v.procedure) : missing]);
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
        ['查证', <span title={e.edition.source}>{clip(e.edition.source)}</span>],
      ];
    case 'sample':
      return [
        ['名称', e.sample.label],
        ['实验室', e.sample.lab],
        ['分析员', e.sample.analyst],
        ['收样', <span className="num">{shortDate(e.sample.received_on)}</span>],
      ];
    case 'cut_scheme':
      return [['切割点', <span className="num">{e.scheme.cuts.map((c) => `${c.cut_start ?? ''}–${c.cut_end ?? ''}`).join(' / ')}&nbsp;°C</span>]];
    case 'rule':
      return [['转化率', `${Math.round(e.rule.conversion * 100)}%`], ['耗氢', `${e.rule.h2_nu} H₂`]];
    case 'stream':
      return [['质量', <span className="num">{fmt(e.stream.basis_mass_kg)}&nbsp;kg</span>]];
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
        <h3 title={titleOf(ix, id)}>{labelOf(ix, id)}</h3>
        {place && place.target.kind !== 'none' ? (
          <button type="button" className="link" onClick={() => dispatch({ type: 'open', id })}>
            转到{labelOf(ix, place.target.id)}
          </button>
        ) : null}
      </header>
      <dl className="kv">
        {rows.map(([k, v]) => (
          <div key={k} className="kv-row">
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
        <dt>标识</dt>
        <dd>
          <IdRow id={id} />
        </dd>
      </dl>
    </section>
  );
}

/** Where the provenance graph can start for the selection: a stream's values and compositions; for a unit, its run. */
function startsFor(ix: Index, target: Target): string[] {
  if (target.kind !== 'stream') return [];
  const values = (['sulfur_content', 'yield'] as const).flatMap((p) => {
    const c = compare(ix, target.id, p);
    return c ? [c.calculated, c.measured, ...c.history].flatMap((r) => (r ? [r.value.id] : [])) : [];
  });
  return [...values, ...[...(ix.compositionsByStream.get(target.id) ?? [])].reverse().map((c) => c.id)];
}

/**
 * The chains people ask about first, found in the data rather than by id: a preset whose value the
 * dataset lacks is left out. The calculation follows the version in view.
 */
const PRESETS: { label: string; find: (ix: Index) => PropertyValue | undefined }[] = [
  { label: '柴油硫 · 计算', find: (ix) => sulfur(ix, 'diesel')?.calculated?.value },
  { label: '柴油硫 · 实测', find: (ix) => sulfur(ix, 'diesel')?.measured?.value },
  { label: '精制柴油硫', find: (ix) => sulfur(ix, 'treated_diesel')?.calculated?.value },
  { label: '调和柴油硫', find: (ix) => sulfur(ix, 'blended_diesel')?.calculated?.value },
  { label: '旧方法记录', find: (ix) => [...ix.values.values()].find((v) => v.origin === 'measured' && editionOf(ix, v)?.status === 'superseded') },
];

function sulfur(ix: Index, type: FractionType) {
  const stream = ix.scenario.streams.find((s) => s.fraction_type === type);
  return stream ? compare(ix, stream.id, 'sulfur_content') : undefined;
}

function Presets({ root }: { root: string }) {
  const { ix, dispatch } = useApp();
  const found = PRESETS.flatMap((p) => {
    const v = p.find(ix);
    return v ? [{ label: p.label, id: v.id }] : [];
  });
  return (
    <div className="seg streams presets" role="group" aria-label="常用链路">
      {found.map((p) => (
        <button key={p.label} type="button" aria-pressed={p.id === root} onClick={() => dispatch({ type: 'trace', id: p.id })}>
          {p.label}
        </button>
      ))}
    </div>
  );
}

export function ProvenancePanel() {
  const { ix, state, dispatch } = useApp();
  const options = useMemo(() => {
    const ids = startsFor(ix, state.target);
    return state.trace && !ids.includes(state.trace) ? [state.trace, ...ids] : ids;
  }, [ix, state.target, state.trace]);
  const root = state.trace ?? options[0];
  const own = state.target.kind === 'stream' ? state.target.id : undefined;
  const optionLabel = (id: string) => {
    const e = ix.entities.get(id);
    if (e?.kind === 'value') {
      const v = e.value;
      const subject = v.subject === own ? '' : `${labelOf(ix, v.subject)} `;
      return `${subject}${PROPERTY_LABEL[v.property]} · ${ORIGIN_LABEL[v.origin]} ${formatValue(v)}`;
    }
    return labelOf(ix, id);
  };
  return (
    <>
      <header className="panel-head">
        <h2 id="prov-title">数据出处</h2>
        {root ? (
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
        ) : null}
      </header>
      {root ? (
        <div className="panel-body">
          <Presets root={root} />
          <Graph root={root} picked={state.traceNode} onPick={(id) => dispatch({ type: 'pick', id })} />
          <NodeFacts id={state.traceNode ?? root} />
        </div>
      ) : (
        <p className="empty">暂无出处记录</p>
      )}
    </>
  );
}
