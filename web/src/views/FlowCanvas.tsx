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
// hand-placed: the CDU is a column with a side draw per cut, diesel feeds the HDS, hydrogen joins it from below
const LAYOUT: Record<Orient, { stream: Record<FractionType, Box>; unit: Record<UnitType, Box> }> = {
  wide: {
    stream: {
      crude: { x: 0, y: 230 },
      naphtha: { x: 356, y: 0 },
      diesel: { x: 356, y: 230 },
      atm_residue: { x: 356, y: 460 },
      hydrogen: { x: 542, y: 450 },
      treated_diesel: { x: 720, y: 150 },
      h2s: { x: 720, y: 310 },
    },
    unit: { CDU: { x: 208, y: 12 }, HDS: { x: 572, y: 162 } },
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
const STREAM: Record<Orient, { w: number; h: number }> = { wide: { w: 160, h: 84 }, tall: { w: 116, h: 76 } };
const UNIT: Record<Orient, Record<UnitType, { w: number; h: number }>> = {
  wide: { CDU: { w: 100, h: 520 }, HDS: { w: 100, h: 220 } },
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
const FIT = { padding: { x: '4%', y: '6%' }, maxZoom: 1.25 } as const;
// extent of each layout in flow units, node boxes included
const SPAN: Record<Orient, { w: number; h: number }> = { wide: { w: 880, h: 544 }, tall: { w: 384, h: 464 } };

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
  const zoom = (o: Orient) => Math.min(FIT.maxZoom, (w * 0.92) / SPAN[o].w, (h * 0.88) / SPAN[o].h);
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
        <dd title="集总的物性取自代表分子">近似</dd>
      </div>
    </dl>
  );
}
