import { Fragment, type ReactNode } from 'react';
import type { PropertyKind, PropertyValue, Stream } from '../contract';
import {
  compare,
  EDITION_STATUS,
  editionOf,
  formatValue,
  labelOf,
  PROPERTY_LABEL,
  sampleOf,
  shortDate,
  signed,
  titleOf,
  UNIT_SYMBOL,
  type Comparison,
  type Index,
  type Reading,
} from '../data';
import { worst } from '../issues';
import { useApp } from '../state';
import { ORIGIN_LABEL, OriginMark, reveal, SeverityMark } from '../ui';
import { IssueCallouts } from './IssueCallouts';

const SHOWN: PropertyKind[] = ['sulfur_content', 'yield'];

/** Where a value came from, in a few words: the method, its status and the date, or the run and the composition it read. */
function sourceOf(ix: Index, v: PropertyValue): ReactNode[] {
  const missing = (what: string) => <span className="missing">未记录{what}</span>;
  switch (v.origin) {
    case 'measured': {
      const edition = editionOf(ix, v);
      return [
        v.procedure !== undefined ? labelOf(ix, v.procedure) : missing('方法'),
        edition && edition.status !== 'current' ? <span className="stale">{EDITION_STATUS[edition.status]}</span> : null,
        v.date ? shortDate(v.date) : null,
      ];
    }
    case 'calculated': {
      // every composition the run read: one for a cut or the HDS, both inlets for a blend
      const read = (v.run === undefined ? [] : (ix.runs.get(v.run)?.used ?? [])).filter((id) => ix.compositions.has(id));
      return [v.run !== undefined ? labelOf(ix, v.run) : missing('运行'), ...read.map((id) => labelOf(ix, id))];
    }
    default:
      return [v.procedure !== undefined ? labelOf(ix, v.procedure) : missing('数据源')];
  }
}

function Source({ v }: { v: PropertyValue }) {
  const { ix } = useApp();
  const parts = sourceOf(ix, v).filter((x) => x !== null);
  const procedure = v.origin !== 'calculated' ? v.procedure : undefined;
  return (
    <span title={procedure !== undefined ? titleOf(ix, procedure) : undefined}>
      {parts.map((x, i) => (
        <Fragment key={i}>
          {i > 0 ? ' · ' : null}
          {/* each part is one token; the line breaks only at a separator */}
          <span className="token">{x}</span>
        </Fragment>
      ))}
    </span>
  );
}

/** The one over-tolerance deviation that may carry the accent: the largest relative to its tolerance. */
function accentDeviation(blocks: Comparison[]): string | undefined {
  let best: { id: string; score: number } | undefined;
  for (const b of blocks) {
    const c = b.calculated;
    if (!c?.over || c.deviation === undefined || !b.tolerance) continue;
    const score = Math.abs(c.deviation) / b.tolerance;
    if (!best || score > best.score) best = { id: c.value.id, score };
  }
  return best?.id;
}

function ReadingCard({ reading, marked }: { reading: Reading; marked: boolean }) {
  const { dispatch, issues } = useApp();
  const v = reading.value;
  const sev = worst(issues.byObject.get(v.id));
  return (
    <div className={`reading${marked ? ' mark-ring' : ''}`}>
      <span className="head">
        <OriginMark origin={v.origin} />
        {ORIGIN_LABEL[v.origin]}
        {sev ? <SeverityMark severity={sev} /> : null}
      </span>
      <span className="big num">{formatValue(v)}</span>
      <button type="button" className="link src" onClick={() => {
          dispatch({ type: 'trace', id: v.id });
          reveal('prov');
        }}>
        <Source v={v} />
        <span aria-hidden="true"> ›</span>
      </button>
    </div>
  );
}

function HistoryRow({ reading, marked }: { reading: Reading; marked: boolean }) {
  const { dispatch, issues } = useApp();
  const v = reading.value;
  const sev = worst(issues.byObject.get(v.id));
  return (
    <li>
      <button type="button" className={marked ? 'mark-ring' : undefined} onClick={() => {
          dispatch({ type: 'trace', id: v.id });
          reveal('prov');
        }}>
        <OriginMark origin={v.origin} />
        <span className="what">
          <Source v={v} />
        </span>
        {sev ? <SeverityMark severity={sev} /> : null}
        <span className="num">{formatValue(v)}</span>
        <span className={`num dev${reading.over ? ' over' : ''}`} title={reading.over ? '超出容差' : undefined}>
          {reading.deviation !== undefined ? signed(reading.deviation) : ''}
        </span>
      </button>
    </li>
  );
}

function PropertyBlock({ block, accentId }: { block: Comparison; accentId: string | undefined }) {
  const { state } = useApp();
  const unit = UNIT_SYMBOL[(block.calculated ?? block.measured ?? block.history[0])?.value.unit ?? 'PERCENT'];
  const calc = block.calculated;
  const ids = [calc, block.measured, ...block.history].flatMap((r) => (r ? [r.value.id] : []));
  const accent = calc !== undefined && calc.value.id === accentId;
  // the tolerance only reads against a deviation: a calculation with a measurement to compare
  const compared = [calc, ...block.history].some((r) => r?.deviation !== undefined);
  return (
    <section className={`prop${accent ? ' accent' : ''}`}>
      <header>
        <h3>{PROPERTY_LABEL[block.property]}</h3>
        {calc?.over ? (
          <span className="dev-badge" title="计算值与实测值之差超出容差">
            超容差
          </span>
        ) : null}
        {compared && block.tolerance !== undefined ? (
          <span className="muted num" title="计算值与实测值之差的容许范围">
            容差 ±{block.tolerance}&nbsp;{unit}
          </span>
        ) : null}
      </header>
      <div className="readings">
        {calc ? <ReadingCard reading={calc} marked={state.mark === calc.value.id} /> : null}
        {block.measured ? <ReadingCard reading={block.measured} marked={state.mark === block.measured.value.id} /> : null}
      </div>
      {calc?.deviation !== undefined ? (
        <p className={`deviation${calc.over ? ' over' : ''}`}>
          <span>
            偏差 <span className="num">{signed(calc.deviation)}&nbsp;{unit}</span>
          </span>
          {calc.over ? null : <span className="muted">在容差内</span>}
        </p>
      ) : calc?.unitMismatch ? (
        <p className="deviation">
          <span className="missing">单位不一致，无法比较</span>
        </p>
      ) : null}
      <IssueCallouts ids={ids} />
      {block.history.length > 0 ? (
        <ul className="history" aria-label="历史记录">
          {block.history.map((h) => (
            <HistoryRow key={h.value.id} reading={h} marked={state.mark === h.value.id} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function Properties({ stream }: { stream: Stream }) {
  const { ix, state } = useApp();
  const blocks = SHOWN.map((p) => compare(ix, stream.id, p)).filter((b) => b !== undefined);
  const accentId = state.activeIssue === undefined ? accentDeviation(blocks) : undefined;
  const sample = stream.from_sample ? sampleOf(ix, stream.from_sample) : undefined;
  return (
    <div className="tab-body">
      <IssueCallouts ids={[stream.id]} />
      {blocks.map((b) => (
        <PropertyBlock key={`${stream.id}-${b.property}`} block={b} accentId={accentId} />
      ))}
      {sample ? (
        <section className="prop">
          <header>
            <h3>样品</h3>
          </header>
          <dl className="kv">
            <dt>名称</dt>
            <dd>{sample.label}</dd>
            <dt>实验室</dt>
            <dd>{sample.lab}</dd>
            <dt>分析员</dt>
            <dd>{sample.analyst}</dd>
            <dt>收样</dt>
            <dd className="num">{shortDate(sample.received_on)}</dd>
          </dl>
        </section>
      ) : null}
    </div>
  );
}
