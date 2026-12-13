import type { ProcessUnit, PropertyKind, PropertyValue, Stream } from '../contract';
import {
  editionStatus,
  fmt,
  formatValue,
  isCurrentValue,
  labelOf,
  PROPERTY_LABEL,
  UNIT_LABEL,
  UNIT_SYMBOL,
  usedComposition,
  valuesOf,
  type Index,
} from '../data';
import { useApp } from '../state';
import { IdChip, ORIGIN_LABEL, OriginMark, SeverityMark } from '../ui';
import { flagsByNode } from './FlowView';

const CARD_PROPERTIES: PropertyKind[] = ['sulfur_content', 'yield'];

interface Row {
  value: PropertyValue;
  /** relative deviation from the current measured value; undefined when there is none to compare with */
  dev?: number;
  over: boolean;
}

interface PropertyRows {
  property: PropertyKind;
  measured?: PropertyValue;
  calculated?: Row;
  history: Row[];
  tolerance?: number;
}

function rowsFor(ix: Index, stream: string, property: PropertyKind, tolerance: number | undefined): PropertyRows | undefined {
  const all = valuesOf(ix, stream, property);
  if (all.length === 0) return undefined;
  const measured = all.find((v) => v.origin === 'measured' && editionStatus(ix, v) === 'current') ?? all.find((v) => v.origin === 'measured');
  const row = (value: PropertyValue): Row => {
    if (!measured || value.origin !== 'calculated' || measured.value === 0) return { value, over: false };
    const dev = (value.value - measured.value) / measured.value;
    return { value, dev, over: tolerance !== undefined && Math.abs(dev) > tolerance };
  };
  const current = all.find((v) => v.origin === 'calculated' && isCurrentValue(ix, v));
  return {
    property,
    ...(measured ? { measured } : {}),
    ...(current ? { calculated: row(current) } : {}),
    history: all.filter((v) => v !== measured && v !== current).map(row),
    ...(tolerance !== undefined ? { tolerance } : {}),
  };
}

function sourceOf(ix: Index, v: PropertyValue): string {
  switch (v.origin) {
    case 'measured':
      return [labelOf(ix, v.procedure), v.lab, v.date].filter(Boolean).join(' · ');
    case 'calculated': {
      const comp = usedComposition(ix, v.run);
      return [v.run, comp ? `算自${labelOf(ix, comp.id)}` : undefined].filter(Boolean).join(' · ');
    }
    default:
      return v.procedure;
  }
}

/** A short name for an older record: the composition a calculation read, or the method a measurement used. */
function historyLabel(ix: Index, v: PropertyValue): string {
  if (v.origin !== 'calculated') return sourceOf(ix, v);
  const comp = usedComposition(ix, v.run);
  return comp ? `算自${labelOf(ix, comp.id)}` : v.run;
}

function pct(dev: number): string {
  return `${dev > 0 ? '+' : dev < 0 ? '−' : ''}${fmt(Math.abs(dev) * 100, 2)}%`;
}

function Reading({ value, label }: { value: PropertyValue | undefined; label: string }) {
  const { ix, state, dispatch } = useApp();
  if (!value) {
    return (
      <div className="reading empty">
        <span className="head">{label}</span>
        <span className="big">—</span>
        <span className="src">没有记录</span>
      </div>
    );
  }
  return (
    <button
      type="button"
      className="reading"
      aria-current={state.selection.id === value.id}
      onClick={() => dispatch({ type: 'select', id: value.id })}
      title="看这个值从哪来"
    >
      <span className="head">
        <OriginMark origin={value.origin} />
        {ORIGIN_LABEL[value.origin]}
      </span>
      <span className="big num">{formatValue(value)}</span>
      <span className="src">{sourceOf(ix, value)}</span>
    </button>
  );
}

function StreamCard({ stream, accent }: { stream: Stream; accent: string | undefined }) {
  const { ix, store, state, dispatch } = useApp();
  const tolerances = store.status === 'ready' ? store.rdf.tolerances : undefined;
  const sample = ix.lineageFrom.get(stream.id)?.find((e) => e.predicate === 'from_sample')?.to;
  const props = CARD_PROPERTIES.map((p) => rowsFor(ix, stream.id, p, tolerances?.get(p))).filter((x) => x !== undefined);
  return (
    <>
      <h3>{stream.label}</h3>
      <p className="sub">
        <IdChip id={stream.id} /> {fmt(stream.basis_mass_kg, 4)} kg / 100 kg 原油
        {stream.generated_by ? (
          <>
            {' · 生成自 '}
            <IdChip id={stream.generated_by} />
          </>
        ) : null}
        {sample ? (
          <>
            {' · 样品 '}
            <IdChip id={sample} />
          </>
        ) : null}
      </p>
      {props.length === 0 ? <p className="hint">这股物流没有性质记录。</p> : null}
      {props.map((r) => (
        <section key={r.property}>
          <div className="prop-name">
            <strong>
              {PROPERTY_LABEL[r.property]} <span className="muted">{UNIT_SYMBOL[(r.measured ?? r.calculated?.value)?.unit ?? 'PERCENT']}</span>
            </strong>
            {r.tolerance !== undefined ? <span className="muted">阈值 ±{fmt(r.tolerance * 100, 2)}%</span> : null}
          </div>
          <div className="pair">
            <Reading value={r.measured} label="实测" />
            <Reading value={r.calculated?.value} label="计算" />
          </div>
          {r.calculated?.dev !== undefined ? (
            <div className="dev">
              <span>
                当前偏差{' '}
                <span className={accent === r.calculated.value.id ? 'over num' : 'num'}>{pct(r.calculated.dev)}</span>
              </span>
              <span>{r.calculated.over ? '超过阈值' : '在阈值内'}</span>
            </div>
          ) : null}
          {r.history.length > 0 ? (
            <ul className="history" aria-label="其他记录">
              {r.history.map((h) => {
                const superseded = editionStatus(ix, h.value);
                return (
                  <li key={h.value.id}>
                    <button type="button" aria-current={state.selection.id === h.value.id} onClick={() => dispatch({ type: 'select', id: h.value.id })}>
                      <OriginMark origin={h.value.origin} />
                      <span>
                        {historyLabel(ix, h.value)}
                        {superseded && superseded !== 'current' ? '（方法已被代替）' : ''}
                        {h.dev !== undefined ? (
                          <>
                            {' · 偏差 '}
                            <span className={accent === h.value.id ? 'over' : undefined}>{pct(h.dev)}</span>
                            {h.over ? ' 超阈值，已由新版组成校正' : ''}
                          </>
                        ) : null}
                      </span>
                      <span className="num">{formatValue(h.value)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </section>
      ))}
    </>
  );
}

/** The one deviation that gets the accent: the largest over-tolerance deviation in the card. */
function accentFor(ix: Index, stream: string, tolerances: Map<string, number> | undefined): string | undefined {
  let best: { id: string; score: number } | undefined;
  for (const p of CARD_PROPERTIES) {
    const r = rowsFor(ix, stream, p, tolerances?.get(p));
    if (!r?.tolerance) continue;
    for (const row of [r.calculated, ...r.history]) {
      if (!row?.over || row.dev === undefined) continue;
      const score = Math.abs(row.dev) / r.tolerance;
      if (!best || score > best.score) best = { id: row.value.id, score };
    }
  }
  return best?.id;
}

function UnitCard({ unit }: { unit: ProcessUnit }) {
  const { ix, validation, state } = useApp();
  const mass = (ids: string[]) => ids.reduce((a, id) => a + (ix.streams.get(id)?.basis_mass_kg ?? 0), 0);
  const inKg = mass(unit.inlets);
  const outKg = mass(unit.outlets);
  const flags = flagsByNode(ix, validation, state.dataset).get(unit.id) ?? [];
  const datasetLabel = validation.datasets.find((d) => d.id === state.dataset)?.label ?? state.dataset;
  const side = (ids: string[]) =>
    ids.map((id) => (
      <div key={id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '3px 0' }}>
        <IdChip id={id} />
        <span className="num">{fmt(ix.streams.get(id)?.basis_mass_kg ?? 0, 4)} kg</span>
      </div>
    ));
  return (
    <>
      <h3>
        {UNIT_LABEL[unit.unit_type]} <span className="muted mono">{unit.unit_type}</span>
      </h3>
      <p className="sub">
        <IdChip id={unit.id} /> 基准 100 kg 原油
      </p>
      <section>
        <div className="prop-name">
          <strong>进料</strong>
          <span className="num">{fmt(inKg, 4)} kg</span>
        </div>
        {side(unit.inlets)}
      </section>
      <section>
        <div className="prop-name">
          <strong>出料</strong>
          <span className="num">{fmt(outKg, 4)} kg</span>
        </div>
        {side(unit.outlets)}
      </section>
      <section>
        <dl className="kv">
          <dt>相对误差</dt>
          <dd className="num">{inKg > 0 ? `${fmt((Math.abs(inKg - outKg) / inKg) * 100, 2)}%` : '—'}（R3 要求 ≤ 0.1%）</dd>
        </dl>
        {flags.map((f) => (
          <p key={f.rule} className={`sev-${f.severity}`} style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '8px 0 0' }}>
            <SeverityMark severity={f.severity} /> {datasetLabel}：{f.rule} 报到这个装置
          </p>
        ))}
      </section>
    </>
  );
}

export function PropertyCard() {
  const { ix, state, store } = useApp();
  const tolerances = store.status === 'ready' ? store.rdf.tolerances : undefined;
  const unit = state.selection.kind === 'unit' ? ix.scenario.units.find((u) => u.id === state.selection.id) : undefined;
  const stream = ix.streams.get(state.stream);
  return (
    <aside className="card" aria-label="性质卡">
      {unit ? <UnitCard unit={unit} /> : stream ? <StreamCard stream={stream} accent={accentFor(ix, stream.id, tolerances)} /> : <p className="hint">点一股物流。</p>}
    </aside>
  );
}
