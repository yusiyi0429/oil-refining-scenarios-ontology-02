import { cutOf, cutRange, currentComposition, fmt, UNIT_LABEL } from '../data';
import { useApp } from '../state';
import { IdRow, useFocusOnMount } from '../ui';
import { Properties } from './Properties';
import { UnitPanel } from './UnitPanel';

/** The selected stream's or unit's own facts; its composition and provenance have their own panels. */
export function Inspector() {
  const { ix, state } = useApp();
  // 定位 on the 校验 page lands here
  useFocusOnMount('inspector-title');
  const t = state.target;
  const stream = t.kind === 'stream' ? ix.streams.get(t.id) : undefined;
  const unit = t.kind === 'unit' ? ix.scenario.units.find((u) => u.id === t.id) : undefined;
  if (t.kind === 'none' || (!stream && !unit)) return <aside className="panel inspector" aria-label="检查器" />;
  const cut = stream ? cutOf(ix, stream) : undefined;
  const comp = stream ? currentComposition(ix, stream.id) : undefined;
  return (
    <aside className="panel inspector" aria-labelledby="inspector-title">
      <header className="inspector-head">
        <h2 id="inspector-title" tabIndex={-1}>
          {stream?.label ?? (unit ? UNIT_LABEL[unit.unit_type] : '')}
        </h2>
        <p className="muted">
          {/* the crude is the 100 kg basis; a composition is named only when it is not the version in view */}
          {stream && stream.fraction_type !== 'crude' ? <span className="num">{fmt(stream.basis_mass_kg, 4)}&nbsp;kg / 100&nbsp;kg 原油</span> : null}
          {cut ? <span className="num">{cutRange(cut)}</span> : null}
          {comp && comp.version !== state.version ? <span className="num">组成 v{comp.version}</span> : null}
          <IdRow id={t.id} />
        </p>
      </header>
      <div className="inspector-body">
        {stream ? <Properties stream={stream} /> : null}
        {unit ? <UnitPanel unit={unit} /> : null}
      </div>
    </aside>
  );
}
