import {
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FractionType, ProcessUnit, Stream, UnitType } from '../contract';
import { compare, cutOf, cutRange, fmt, formatValue, headlineValue, UNIT_LABEL } from '../data';
import { worst, type Issue } from '../issues';
import { useApp } from '../state';
import { ApproxMark, ORIGIN_LABEL, OriginMark, Popover, SEVERITY_LABEL, SeverityMark } from '../ui';

/** wide: the flow reads left to right; tall: top to bottom, for narrow canvases */
type Orient = 'wide' | 'tall';
/** a node is flagged when either compared property misses its measurement */
const SHOWN = ['sulfur_content', 'yield'] as const;

interface Box {
  x: number;
  y: number;
  /** a stream wider than its orientation's default */
  w?: number;
}
// hand-placed: the CDU is a column with a side draw per cut; diesel runs through the HDS and the blender, each fed
// from the side (hydrogen from below, the blendstock from above). Wide fits a 1440 screen's top band at 1:1, so node
// text never drops under 12px there: only the cuts are wide enough for their cut range, and the blended diesel
// leaves the blender downwards. Tall runs the main line straight down with the side streams beside their units.
const LAYOUT: Record<Orient, { stream: Record<FractionType, Box>; unit: Record<UnitType, Box> }> = {
  wide: {
    stream: {
      crude: { x: 0, y: 150 },
      naphtha: { x: 296, y: 0, w: 176 },
      diesel: { x: 296, y: 150, w: 176 },
      atm_residue: { x: 296, y: 300, w: 176 },
      h2s: { x: 488, y: 0 },
      hydrogen: { x: 488, y: 300 },
      treated_diesel: { x: 636, y: 150 },
      blendstock: { x: 784, y: 0 },
      blended_diesel: { x: 784, y: 300 },
    },
    unit: { CDU: { x: 172, y: 0 }, HDS: { x: 512, y: 120 }, BLENDER: { x: 808, y: 120 } },
  },
  tall: {
    stream: {
      crude: { x: 134, y: 0 },
      naphtha: { x: 0, y: 184 },
      diesel: { x: 134, y: 184 },
      atm_residue: { x: 268, y: 184 },
      h2s: { x: 0, y: 278 },
      hydrogen: { x: 268, y: 278 },
      treated_diesel: { x: 134, y: 364 },
      blendstock: { x: 268, y: 450 },
      blended_diesel: { x: 134, y: 536 },
    },
    unit: { CDU: { x: 0, y: 104 }, HDS: { x: 134, y: 296 }, BLENDER: { x: 134, y: 468 } },
  },
};
// node boxes in flow units; a stream is as tall as its row, so a side draw meets it dead centre
const STREAM: Record<Orient, { w: number; h: number }> = { wide: { w: 136, h: 88 }, tall: { w: 116, h: 76 } };
const UNIT: Record<Orient, Record<UnitType, { w: number; h: number }>> = {
  wide: { CDU: { w: 88, h: 388 }, HDS: { w: 88, h: 148 }, BLENDER: { w: 88, h: 148 } },
  tall: { CDU: { w: 384, h: 40 }, HDS: { w: 116, h: 40 }, BLENDER: { w: 116, h: 40 } },
};
const IN: Record<Orient, Position> = { wide: Position.Left, tall: Position.Top };
const OUT: Record<Orient, Position> = { wide: Position.Right, tall: Position.Bottom };
/** the side of its unit a stream meets when that is not the unit's main inlet or outlet side */
const ATTACH: Record<Orient, Partial<Record<FractionType, Position>>> = {
  wide: { hydrogen: Position.Bottom, h2s: Position.Top, blendstock: Position.Top, blended_diesel: Position.Bottom },
  tall: { hydrogen: Position.Right, h2s: Position.Left, blendstock: Position.Right },
};
const SIDES = [Position.Top, Position.Right, Position.Bottom, Position.Left] as const;
const FACING: Record<Position, Position> = {
  [Position.Top]: Position.Bottom,
  [Position.Bottom]: Position.Top,
  [Position.Left]: Position.Right,
  [Position.Right]: Position.Left,
};

/** a target and a source handle on every side; the edges pick theirs by side */
function SideHandles() {
  return SIDES.map((side) => (
    <Fragment key={side}>
      <Handle type="target" position={side} id={`in-${side}`} />
      <Handle type="source" position={side} id={`out-${side}`} />
    </Fragment>
  ));
}

type StreamNode = Node<{ stream: Stream; orient: Orient; width: number }, 'stream'>;
/** an outlet handle placed level with its stream, so the edge runs straight (the CDU's side draws) */
interface Port {
  stream: string;
  /** along the unit's outlet side, in flow units */
  offset: number;
}
type UnitNode = Node<{ unit: ProcessUnit; orient: Orient; ports: Port[] }, 'unit'>;
type FlowNode = StreamNode | UnitNode;

function IssueDot({ issues }: { issues: Issue[] | undefined }) {
  const sev = worst(issues);
  if (!sev || !issues) return null;
  const title = issues.map((i) => `${i.result.rule} ${i.rule?.title ?? ''}`).join('\n');
  return (
    <span className="node-issue">
      <SeverityMark severity={sev} title={title} />
      {issues.length > 1 ? <span className="num">{issues.length}</span> : null}
    </span>
  );
}

function StreamBox({ data }: NodeProps<StreamNode>) {
  const { ix, state, dispatch, issues } = useApp();
  const { stream, orient, width } = data;
  const v = headlineValue(ix, stream.id);
  const over = SHOWN.some((p) => compare(ix, stream.id, p)?.calculated?.over);
  // the cut range needs the wide box; tall boxes keep name, sulfur and mass
  const cut = orient === 'wide' ? cutOf(ix, stream) : undefined;
  const on = state.target.kind === 'stream' && state.target.id === stream.id;
  return (
    <>
      <SideHandles />
      <button
        type="button"
        className={`rf-stream ${orient}${over ? ' over' : ''}`}
        style={{ width }}
        aria-pressed={on}
        onClick={() => dispatch({ type: 'open', id: stream.id })}
      >
        <span className="name">
          <span>{stream.label}</span>
          <span className="marks">
            {over ? <span className="dev-badge" title="计算值与实测值之差超出容差">超容差</span> : null}
            <IssueDot issues={issues.byNode.get(stream.id)} />
          </span>
        </span>
        {v && v.property === 'sulfur_content' ? (
          <span className="line">
            <span className="muted">S</span>
            <OriginMark origin={v.origin} size={8} />
            <b className="num">{formatValue(v)}</b>
          </span>
        ) : null}
        <span className="line muted">
          <span className="num">{fmt(stream.basis_mass_kg)}&nbsp;kg</span>
          {cut ? <span className="num">· {cutRange(cut)}</span> : null}
        </span>
      </button>
    </>
  );
}

function UnitBox({ data }: NodeProps<UnitNode>) {
  const { state, dispatch, issues } = useApp();
  const { unit, orient, ports } = data;
  const on = state.target.kind === 'unit' && state.target.id === unit.id;
  return (
    <>
      <SideHandles />
      {ports.map((p) => (
        <Handle key={p.stream} type="source" position={OUT[orient]} id={`out-${p.stream}`} style={orient === 'tall' ? { left: p.offset } : { top: p.offset }} />
      ))}
      <button
        type="button"
        className={`rf-unit ${orient}`}
        style={{ width: UNIT[orient][unit.unit_type].w, height: UNIT[orient][unit.unit_type].h }}
        aria-pressed={on}
        onClick={() => dispatch({ type: 'open', id: unit.id })}
      >
        <span className="type">{unit.unit_type}</span>
        <span className="name">{UNIT_LABEL[unit.unit_type]}</span>
        <IssueDot issues={issues.byNode.get(unit.id)} />
      </button>
    </>
  );
}

const nodeTypes = { stream: StreamBox, unit: UnitBox };
const FIT = { padding: { x: '2%', y: '6%' }, maxZoom: 1.25 } as const;

const streamWidth = (orient: Orient, f: FractionType) => LAYOUT[orient].stream[f].w ?? STREAM[orient].w;

/** extent of a layout in flow units, node boxes included */
function spanOf(orient: Orient): { w: number; h: number } {
  const at = LAYOUT[orient];
  const boxes = [
    ...Object.entries(at.stream).map(([f, b]) => ({ ...b, w: streamWidth(orient, f as FractionType), h: STREAM[orient].h })),
    ...Object.entries(at.unit).map(([u, b]) => ({ ...b, ...UNIT[orient][u as UnitType] })),
  ];
  return { w: Math.max(...boxes.map((b) => b.x + b.w)), h: Math.max(...boxes.map((b) => b.y + b.h)) };
}
const SPAN: Record<Orient, { w: number; h: number }> = { wide: spanOf('wide'), tall: spanOf('tall') };

function portsOf(unit: ProcessUnit, fraction: Map<string, FractionType>, orient: Orient): Port[] {
  const at = LAYOUT[orient];
  const box = UNIT[orient][unit.unit_type];
  const origin = at.unit[unit.unit_type];
  return unit.outlets.flatMap((s) => {
    const f = fraction.get(s);
    if (!f || ATTACH[orient][f]) return [];
    const offset = orient === 'tall' ? at.stream[f].x + streamWidth(orient, f) / 2 - origin.x : at.stream[f].y + STREAM.wide.h / 2 - origin.y;
    return offset > 0 && offset < (orient === 'tall' ? box.w : box.h) ? [{ stream: s, offset }] : [];
  });
}

/** left to right reads best; go top to bottom only when left to right would shrink the nodes and top to bottom does not */
function orientFor(w: number, h: number): Orient {
  const zoom = (o: Orient) => Math.min(FIT.maxZoom, (w * 0.96) / SPAN[o].w, (h * 0.88) / SPAN[o].h);
  return zoom('wide') >= 0.85 || zoom('wide') >= zoom('tall') ? 'wide' : 'tall';
}

/**
 * Node ids in the order the material flows, which is the order Tab takes: each unit after the units
 * that feed it, between its inlets and its outlets; streams no unit touches come last.
 */
function flowOrder(units: ProcessUnit[], streams: Stream[]): string[] {
  const made = new Set(units.flatMap((u) => u.outlets));
  const order = new Set<string>();
  for (let left = units; left.length > 0; ) {
    const next = left.find((u) => u.inlets.every((s) => !made.has(s) || order.has(s))) ?? left[0];
    if (!next) break;
    for (const id of [...next.inlets, next.id, ...next.outlets]) order.add(id);
    left = left.filter((u) => u !== next);
  }
  for (const s of streams) order.add(s.id);
  return [...order];
}

function buildGraph(units: ProcessUnit[], streams: Stream[], orient: Orient): { nodes: FlowNode[]; edges: Edge[] } {
  const at = LAYOUT[orient];
  const fraction = new Map(streams.map((s) => [s.id, s.fraction_type]));
  const ports = new Map(units.map((u) => [u.id, portsOf(u, fraction, orient)]));
  const nodes: FlowNode[] = [
    ...units.map((unit): UnitNode => ({
      id: unit.id,
      type: 'unit',
      position: at.unit[unit.unit_type],
      data: { unit, orient, ports: ports.get(unit.id) ?? [] },
      ariaLabel: UNIT_LABEL[unit.unit_type],
    })),
    ...streams.map((stream): StreamNode => ({
      id: stream.id,
      type: 'stream',
      position: at.stream[stream.fraction_type],
      data: { stream, orient, width: streamWidth(orient, stream.fraction_type) },
      ariaLabel: stream.label,
    })),
  ];
  const rank = new Map(flowOrder(units, streams).map((id, i) => [id, i]));
  nodes.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  const marker = { type: MarkerType.ArrowClosed, width: 14, height: 14 };
  // the unit's side each stream meets; the stream's handle faces it
  const sideOf = (s: string, main: Position) => {
    const f = fraction.get(s);
    return (f && ATTACH[orient][f]) ?? main;
  };
  const edges: Edge[] = units.flatMap((unit) => [
    ...unit.inlets.map((s): Edge => {
      const side = sideOf(s, IN[orient]);
      return { id: `${s}>${unit.id}`, source: s, target: unit.id, sourceHandle: `out-${FACING[side]}`, targetHandle: `in-${side}`, type: 'smoothstep', markerEnd: marker };
    }),
    ...unit.outlets.map((s): Edge => {
      const side = sideOf(s, OUT[orient]);
      const port = ports.get(unit.id)?.some((p) => p.stream === s);
      return { id: `${unit.id}>${s}`, source: unit.id, target: s, sourceHandle: port ? `out-${s}` : `out-${side}`, targetHandle: `in-${FACING[side]}`, type: 'smoothstep', markerEnd: marker };
    }),
  ]);
  return { nodes, edges };
}

const ZOOM_PATH = {
  in: 'M8 3.5v9M3.5 8h9',
  out: 'M3.5 8h9',
  fit: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
} as const;

/** Zoom in, zoom out, fit. Panning turns on once the view leaves the fit, so the page still scrolls over a fitted canvas. */
function ZoomControls({ flow, onZoom, onFit }: { flow: ReactFlowInstance<FlowNode> | null; onZoom: () => void; onFit: () => void }) {
  const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150;
  const buttons: [keyof typeof ZOOM_PATH, string, () => void][] = [
    ['in', '放大', () => void flow?.zoomIn({ duration }).then(onZoom)],
    ['out', '缩小', () => void flow?.zoomOut({ duration }).then(onZoom)],
    ['fit', '适配', onFit],
  ];
  return (
    <div className="zoom" role="group" aria-label="缩放">
      {buttons.map(([k, label, act]) => (
        <button key={k} type="button" className="icon-btn" aria-label={label} title={label} disabled={!flow} onClick={act}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d={ZOOM_PATH[k]} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      ))}
    </div>
  );
}

export function FlowCanvas() {
  const { ix, state } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const [orient, setOrient] = useState<Orient>('wide');
  const [flow, setFlow] = useState<ReactFlowInstance<FlowNode> | null>(null);
  // the user zoomed away from the fit: drag pans until the next fit
  const [zoomed, setZoomed] = useState(false);
  const graph = useMemo(() => buildGraph(ix.scenario.units, ix.scenario.streams, orient), [ix, orient]);
  const focus = state.target.kind === 'none' ? undefined : state.target.id;
  const edges = useMemo(
    () => graph.edges.map((e) => (e.source === focus || e.target === focus ? { ...e, className: 'on' } : e)),
    [graph.edges, focus],
  );
  const fit = useCallback(() => {
    setZoomed(false);
    void flow?.fitView(FIT);
  }, [flow]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry?.contentRect ?? { width: 0, height: 0 };
      if (width > 0 && height > 0) setOrient(orientFor(width, height));
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);
  // the layout only moves when the orientation does; a version switch keeps the user's zoom
  useEffect(fit, [fit, orient]);

  return (
    <div className={`canvas ${orient}`} ref={box}>
      <ZoomControls flow={flow} onZoom={() => setZoomed(true)} onFit={fit} />
      <ReactFlow<FlowNode>
        nodes={graph.nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onInit={setFlow}
        fitView
        fitViewOptions={FIT}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        panOnDrag={zoomed}
        zoomOnScroll={false}
        zoomOnPinch={false}
        zoomOnDoubleClick={false}
        preventScrolling={false}
        minZoom={0.3}
        aria-label="工艺流程"
      />
    </div>
  );
}

/** The marks the nodes and panels use; it sits in the flow's header so it never covers a node. */
export function FlowLegend() {
  return (
    <Popover label="图例" className="btn secondary" align="start">
      <Legend />
    </Popover>
  );
}

function Legend() {
  return (
    <dl className="legend">
      {(['measured', 'calculated', 'reference', 'estimated'] as const).map((o) => (
        <div key={o}>
          <dt>
            <OriginMark origin={o} />
          </dt>
          <dd>{ORIGIN_LABEL[o]}</dd>
        </div>
      ))}
      {(['violation', 'warning'] as const).map((s) => (
        <div key={s}>
          <dt>
            <SeverityMark severity={s} />
          </dt>
          <dd>{SEVERITY_LABEL[s]}</dd>
        </div>
      ))}
      <div>
        <dt>
          <ApproxMark />
        </dt>
        <dd title="集总的物性取自代表分子">近似</dd>
      </div>
    </dl>
  );
}
