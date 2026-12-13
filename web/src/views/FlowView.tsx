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
import type { FractionType, ProcessUnit, Severity, Stream, UnitType, Validation } from '../contract';
import { fmt, formatValue, headlineValue, UNIT_LABEL, type Index } from '../data';
import { useApp } from '../state';
import { OriginMark, SeverityMark } from '../ui';
import { PropertyCard } from './PropertyCard';

// hand-placed coordinates: three cuts fan out of the CDU, diesel feeds the HDS, hydrogen comes up from below
const STREAM_AT: Record<FractionType, { x: number; y: number }> = {
  crude: { x: 0, y: 124 },
  naphtha: { x: 312, y: 0 },
  diesel: { x: 312, y: 124 },
  atm_residue: { x: 312, y: 248 },
  hydrogen: { x: 490, y: 318 },
  treated_diesel: { x: 652, y: 60 },
  h2s: { x: 652, y: 188 },
};
const UNIT_AT: Record<UnitType, { x: number; y: number }> = { CDU: { x: 176, y: 80 }, HDS: { x: 512, y: 80 } };

type StreamNode = Node<{ stream: Stream }, 'stream'>;
type UnitNode = Node<{ unit: ProcessUnit }, 'unit'>;
type FlowNode = StreamNode | UnitNode;

export interface Flag {
  rule: string;
  severity: Severity;
}

/** Validation results of the shown dataset, pinned to the stream or unit they concern. */
export function flagsByNode(ix: Index, validation: Validation, dataset: string): Map<string, Flag[]> {
  const out = new Map<string, Flag[]>();
  const results = validation.datasets.find((d) => d.id === dataset)?.results ?? [];
  for (const r of results) {
    const e = ix.entities.get(r.focus);
    const node =
      e?.kind === 'value' ? e.value.subject : e?.kind === 'composition' ? e.composition.stream : e?.kind === 'stream' || e?.kind === 'unit' ? r.focus : undefined;
    if (node === undefined) continue;
    out.set(node, [...(out.get(node) ?? []), { rule: r.rule, severity: r.severity }]);
  }
  return out;
}

function Flags({ flags }: { flags: Flag[] | undefined }) {
  if (!flags?.length) return null;
  return (
    <span style={{ display: 'inline-flex', gap: 6 }}>
      {flags.map((f) => (
        <span key={f.rule} className={`rf-flag sev-${f.severity}`}>
          <SeverityMark severity={f.severity} />
          {f.rule}
        </span>
      ))}
    </span>
  );
}

function StreamBox({ data }: NodeProps<StreamNode>) {
  const { ix, validation, state } = useApp();
  const { stream } = data;
  const v = headlineValue(ix, stream.id);
  const flags = useMemo(() => flagsByNode(ix, validation, state.dataset), [ix, validation, state.dataset]);
  const on = state.selection.kind !== 'unit' && state.stream === stream.id;
  return (
    <div className={`rf-stream${on ? ' on' : ''}`}>
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="source" position={Position.Right} id="out" />
      <Handle type="source" position={Position.Top} id="up" />
      <span className="name">
        {stream.label}
        <Flags flags={flags.get(stream.id)} />
      </span>
      <span className="line">
        <b className="num">{fmt(stream.basis_mass_kg, 3)}</b> kg
      </span>
      {v && v.property === 'sulfur_content' ? (
        <span className="line">
          S <OriginMark origin={v.origin} size={8} />
          <b className="num">{formatValue(v)}</b>
        </span>
      ) : (
        <span className="line">&nbsp;</span>
      )}
    </div>
  );
}

function UnitBox({ data }: NodeProps<UnitNode>) {
  const { ix, validation, state } = useApp();
  const { unit } = data;
  const flags = useMemo(() => flagsByNode(ix, validation, state.dataset), [ix, validation, state.dataset]);
  const on = state.selection.kind === 'unit' && state.selection.id === unit.id;
  return (
    <div className={`rf-unit${on ? ' on' : ''}`}>
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="target" position={Position.Bottom} id="below" />
      <Handle type="source" position={Position.Right} id="out" />
      <span className="type">{unit.unit_type}</span>
      <span className="name">{UNIT_LABEL[unit.unit_type]}</span>
      <Flags flags={flags.get(unit.id)} />
    </div>
  );
}

const nodeTypes = { stream: StreamBox, unit: UnitBox };
const FIT = { padding: 0.06, maxZoom: 1.1 };

function buildGraph(ix: Index): { nodes: FlowNode[]; edges: Edge[] } {
  const nodes: FlowNode[] = [];
  const edges: Edge[] = [];
  const placed = new Set<string>();
  let spare = 0;
  for (const unit of ix.scenario.units) {
    nodes.push({ id: unit.id, type: 'unit', position: UNIT_AT[unit.unit_type], data: { unit }, ariaLabel: `${UNIT_LABEL[unit.unit_type]} ${unit.id}` });
  }
  for (const stream of ix.scenario.streams) {
    // a fraction type placed twice goes to a spare row underneath
    const at = placed.has(stream.fraction_type) ? { x: 150 * spare++, y: 430 } : STREAM_AT[stream.fraction_type];
    placed.add(stream.fraction_type);
    nodes.push({ id: stream.id, type: 'stream', position: { x: at.x, y: at.y }, data: { stream }, ariaLabel: stream.label });
  }
  const marker = { type: MarkerType.ArrowClosed, width: 14, height: 14 };
  for (const unit of ix.scenario.units) {
    for (const s of unit.inlets) {
      const below = ix.streams.get(s)?.fraction_type === 'hydrogen';
      edges.push({ id: `${s}>${unit.id}`, source: s, target: unit.id, sourceHandle: below ? 'up' : 'out', targetHandle: below ? 'below' : 'in', type: 'smoothstep', markerEnd: marker });
    }
    for (const s of unit.outlets) {
      edges.push({ id: `${unit.id}>${s}`, source: unit.id, target: s, sourceHandle: 'out', targetHandle: 'in', type: 'smoothstep', markerEnd: marker });
    }
  }
  return { nodes, edges };
}

export function FlowView() {
  const { ix, state, dispatch } = useApp();
  const graph = useMemo(() => buildGraph(ix), [ix]);
  const focus = state.selection.kind === 'unit' ? state.selection.id : state.stream;
  const edges = useMemo(
    () => graph.edges.map((e) => (e.source === focus || e.target === focus ? { ...e, className: 'on' } : e)),
    [graph.edges, focus],
  );
  const box = useRef<HTMLDivElement>(null);
  const [flow, setFlow] = useState<ReactFlowInstance<FlowNode> | null>(null);
  useEffect(() => {
    if (!flow || !box.current) return;
    const ro = new ResizeObserver(() => void flow.fitView(FIT));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [flow]);

  return (
    <section className="panel wide" aria-labelledby="flow-title">
      <header className="panel-head">
        <span className="label">01</span>
        <h2 id="flow-title">流程图</h2>
        <span className="hint">点物流看性质，点装置看物料平衡</span>
      </header>
      <div className="panel-body flow">
        <div className="flow-canvas">
          <div className="flow-inner" ref={box}>
          <ReactFlow<FlowNode>
            nodes={graph.nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onInit={setFlow}
            onNodeClick={(_, node) => dispatch({ type: 'select', id: node.id })}
            fitView
            fitViewOptions={FIT}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            panOnDrag={false}
            zoomOnScroll={false}
            zoomOnPinch={false}
            zoomOnDoubleClick={false}
            preventScrolling={false}
            minZoom={0.3}
          />
          </div>
        </div>
        <PropertyCard />
      </div>
    </section>
  );
}
