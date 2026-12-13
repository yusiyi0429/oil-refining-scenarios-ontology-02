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
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FractionType, ProcessUnit, Stream, UnitType } from '../contract';
import { fmt, formatValue, headlineValue, UNIT_LABEL } from '../data';
import { worst, type Issue } from '../issues';
import { useApp } from '../state';
import { ApproxMark, ORIGIN_LABEL, OriginMark, Popover, SEVERITY_LABEL, SeverityMark } from '../ui';

/** wide: the flow reads left to right; tall: top to bottom, for narrow canvases */
type Orient = 'wide' | 'tall';

interface Box {
  x: number;
  y: number;
}
// hand-placed: three cuts fan out of the CDU, diesel feeds the HDS, hydrogen joins it from the side
const LAYOUT: Record<Orient, { stream: Record<FractionType, Box>; unit: Record<UnitType, Box> }> = {
  wide: {
    stream: {
      crude: { x: 0, y: 120 },
      naphtha: { x: 328, y: -4 },
      diesel: { x: 328, y: 120 },
      atm_residue: { x: 328, y: 244 },
      hydrogen: { x: 510, y: 300 },
      treated_diesel: { x: 680, y: 56 },
      h2s: { x: 680, y: 190 },
    },
    unit: { CDU: { x: 184, y: 78 }, HDS: { x: 536, y: 78 } },
  },
  tall: {
    stream: {
      crude: { x: 126, y: 0 },
      naphtha: { x: 0, y: 160 },
      diesel: { x: 126, y: 160 },
      atm_residue: { x: 252, y: 160 },
      hydrogen: { x: 268, y: 258 },
      treated_diesel: { x: 60, y: 356 },
      h2s: { x: 190, y: 356 },
    },
    unit: { CDU: { x: 0, y: 88 }, HDS: { x: 126, y: 268 } },
  },
};
// in the tall layout a unit is a bar: the CDU spans its three cuts, the HDS sits under diesel
const TALL_UNIT_W: Record<UnitType, number> = { CDU: 368, HDS: 116 };
const IN: Record<Orient, Position> = { wide: Position.Left, tall: Position.Top };
const OUT: Record<Orient, Position> = { wide: Position.Right, tall: Position.Bottom };
// hydrogen enters the HDS from below (wide) or from the right (tall)
const SIDE_IN: Record<Orient, Position> = { wide: Position.Bottom, tall: Position.Right };
const SIDE_OUT: Record<Orient, Position> = { wide: Position.Top, tall: Position.Left };

type StreamNode = Node<{ stream: Stream; orient: Orient }, 'stream'>;
/** an outlet handle placed over its stream, so the edge drops straight down (tall CDU) */
interface Port {
  stream: string;
  left: number;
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
  const on = state.target.kind === 'stream' && state.target.id === stream.id;
  return (
    <>
      <Handle type="target" position={IN[orient]} id="in" />
      <Handle type="source" position={OUT[orient]} id="out" />
      <Handle type="source" position={SIDE_OUT[orient]} id="side" />
      <button
        type="button"
        className={`rf-stream ${orient}`}
        aria-pressed={on}
        onClick={() => dispatch({ type: 'open', id: stream.id })}
      >
        <span className="name">
          {stream.label}
          <IssueDot issues={issues.byNode.get(stream.id)} />
        </span>
        {v && v.property === 'sulfur_content' ? (
          <span className="line">
            <span className="muted">S</span>
            <OriginMark origin={v.origin} size={8} />
            <b className="num">{formatValue(v)}</b>
          </span>
        ) : null}
        <span className="line muted num">{fmt(stream.basis_mass_kg)} kg</span>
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
        <Handle key={p.stream} type="source" position={OUT[orient]} id={`out-${p.stream}`} style={{ left: p.left }} />
      ))}
      <button
        type="button"
        className={`rf-unit ${orient}`}
        style={orient === 'tall' ? { width: TALL_UNIT_W[unit.unit_type] } : undefined}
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
const FIT = { padding: 32, maxZoom: 1.15 };
// extent of each layout in flow units, node boxes included
const SPAN: Record<Orient, { w: number; h: number }> = { wide: { w: 828, h: 360 }, tall: { w: 384, h: 411 } };
const TALL_STREAM_W = 116;

function portsOf(unit: ProcessUnit, fraction: Map<string, FractionType>, orient: Orient): Port[] {
  if (orient !== 'tall') return [];
  const at = LAYOUT.tall;
  const x0 = at.unit[unit.unit_type].x;
  const width = TALL_UNIT_W[unit.unit_type];
  return unit.outlets.flatMap((s) => {
    const f = fraction.get(s);
    const left = f ? at.stream[f].x + TALL_STREAM_W / 2 - x0 : -1;
    return left > 0 && left < width ? [{ stream: s, left }] : [];
  });
}

/** left to right reads best; go top to bottom only when that keeps the nodes clearly larger */
function orientFor(w: number, h: number): Orient {
  const zoom = (o: Orient) => Math.min(FIT.maxZoom, (w - 2 * FIT.padding) / SPAN[o].w, (h - 2 * FIT.padding) / SPAN[o].h);
  return zoom('wide') >= 0.8 * zoom('tall') ? 'wide' : 'tall';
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

export function FlowCanvas() {
  const { ix, state } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const [orient, setOrient] = useState<Orient>('wide');
  const [flow, setFlow] = useState<ReactFlowInstance<FlowNode> | null>(null);
  const graph = useMemo(() => buildGraph(ix.scenario.units, ix.scenario.streams, orient), [ix, orient]);
  const focus = state.target.kind === 'none' ? undefined : state.target.id;
  const edges = useMemo(
    () => graph.edges.map((e) => (e.source === focus || e.target === focus ? { ...e, className: 'on' } : e)),
    [graph.edges, focus],
  );

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry?.contentRect ?? { width: 0, height: 0 };
      if (width > 0 && height > 0) setOrient(orientFor(width, height));
      void flow?.fitView(FIT);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [flow]);
  useEffect(() => {
    void flow?.fitView(FIT);
  }, [flow, graph]);

  return (
    <div className={`canvas ${orient}`} ref={box}>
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
        panOnDrag={false}
        zoomOnScroll={false}
        zoomOnPinch={false}
        zoomOnDoubleClick={false}
        preventScrolling={false}
        minZoom={0.3}
        aria-label="工艺流程"
      />
      <div className="canvas-tools">
        <Popover label="图例" className="btn secondary" align="start">
          <Legend />
        </Popover>
      </div>
    </div>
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
        <dd>近似：集总的物性取自代表分子</dd>
      </div>
    </dl>
  );
}
