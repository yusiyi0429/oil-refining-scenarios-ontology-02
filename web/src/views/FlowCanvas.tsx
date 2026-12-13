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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
}
// hand-placed: the CDU is a column with a side draw per cut, diesel feeds the HDS, hydrogen joins it from below,
// H2S leaves it upwards. Wide fits a 1440 screen's top band at 1:1, so node text never drops under 12px there.
const LAYOUT: Record<Orient, { stream: Record<FractionType, Box>; unit: Record<UnitType, Box> }> = {
  wide: {
    stream: {
      crude: { x: 0, y: 150 },
      naphtha: { x: 336, y: 0 },
      diesel: { x: 336, y: 150 },
      atm_residue: { x: 336, y: 300 },
      hydrogen: { x: 528, y: 300 },
      treated_diesel: { x: 720, y: 150 },
      h2s: { x: 720, y: 0 },
    },
    unit: { CDU: { x: 212, y: 0 }, HDS: { x: 572, y: 120 } },
  },
  tall: {
    stream: {
      crude: { x: 126, y: 0 },
      naphtha: { x: 0, y: 184 },
      diesel: { x: 126, y: 184 },
      atm_residue: { x: 252, y: 184 },
      hydrogen: { x: 268, y: 286 },
      treated_diesel: { x: 60, y: 388 },
      h2s: { x: 192, y: 388 },
    },
    unit: { CDU: { x: 0, y: 104 }, HDS: { x: 126, y: 304 } },
  },
};
// node boxes in flow units; streams are fixed-size so a side draw meets its stream dead centre
const STREAM: Record<Orient, { w: number; h: number }> = { wide: { w: 176, h: 88 }, tall: { w: 116, h: 76 } };
const UNIT: Record<Orient, Record<UnitType, { w: number; h: number }>> = {
  wide: { CDU: { w: 88, h: 388 }, HDS: { w: 88, h: 148 } },
  tall: { CDU: { w: 368, h: 40 }, HDS: { w: 116, h: 40 } },
};
const IN: Record<Orient, Position> = { wide: Position.Left, tall: Position.Top };
const OUT: Record<Orient, Position> = { wide: Position.Right, tall: Position.Bottom };
// hydrogen enters the HDS from below (wide) or from the right (tall)
const SIDE_IN: Record<Orient, Position> = { wide: Position.Bottom, tall: Position.Right };
const SIDE_OUT: Record<Orient, Position> = { wide: Position.Top, tall: Position.Left };

type StreamNode = Node<{ stream: Stream; orient: Orient }, 'stream'>;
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
  const { stream, orient } = data;
  const v = headlineValue(ix, stream.id);
  const over = SHOWN.some((p) => compare(ix, stream.id, p)?.calculated?.over);
  // the cut range needs the wide box; tall boxes keep name, sulfur and mass
  const cut = orient === 'wide' ? cutOf(ix, stream) : undefined;
  const on = state.target.kind === 'stream' && state.target.id === stream.id;
  return (
    <>
      <Handle type="target" position={IN[orient]} id="in" />
      <Handle type="source" position={OUT[orient]} id="out" />
      <Handle type="source" position={SIDE_OUT[orient]} id="side" />
      <button
        type="button"
        className={`rf-stream ${orient}${over ? ' over' : ''}`}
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
      <Handle type="target" position={IN[orient]} id="in" />
      <Handle type="target" position={SIDE_IN[orient]} id="side" />
      <Handle type="source" position={OUT[orient]} id="out" />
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
// extent of each layout in flow units, node boxes included
const SPAN: Record<Orient, { w: number; h: number }> = { wide: { w: 896, h: 388 }, tall: { w: 384, h: 464 } };

function portsOf(unit: ProcessUnit, fraction: Map<string, FractionType>, orient: Orient): Port[] {
  const at = LAYOUT[orient];
  const box = UNIT[orient][unit.unit_type];
  const origin = at.unit[unit.unit_type];
  return unit.outlets.flatMap((s) => {
    const f = fraction.get(s);
    if (!f) return [];
    const offset = orient === 'tall' ? at.stream[f].x + STREAM.tall.w / 2 - origin.x : at.stream[f].y + STREAM.wide.h / 2 - origin.y;
    return offset > 0 && offset < (orient === 'tall' ? box.w : box.h) ? [{ stream: s, offset }] : [];
  });
}

/** left to right reads best; go top to bottom only when left to right would shrink the nodes and top to bottom does not */
function orientFor(w: number, h: number): Orient {
  const zoom = (o: Orient) => Math.min(FIT.maxZoom, (w * 0.96) / SPAN[o].w, (h * 0.88) / SPAN[o].h);
  return zoom('wide') >= 0.85 || zoom('wide') >= zoom('tall') ? 'wide' : 'tall';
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
    ...streams.map((stream): StreamNode => ({ id: stream.id, type: 'stream', position: at.stream[stream.fraction_type], data: { stream, orient }, ariaLabel: stream.label })),
  ];
  const marker = { type: MarkerType.ArrowClosed, width: 14, height: 14 };
  const edges: Edge[] = units.flatMap((unit) => [
    ...unit.inlets.map((s): Edge => {
      const side = fraction.get(s) === 'hydrogen';
      return { id: `${s}>${unit.id}`, source: s, target: unit.id, sourceHandle: side ? 'side' : 'out', targetHandle: side ? 'side' : 'in', type: 'smoothstep', markerEnd: marker };
    }),
    ...unit.outlets.map((s): Edge => {
      const port = ports.get(unit.id)?.some((p) => p.stream === s);
      return { id: `${unit.id}>${s}`, source: unit.id, target: s, sourceHandle: port ? `out-${s}` : 'out', targetHandle: 'in', type: 'smoothstep', markerEnd: marker };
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
