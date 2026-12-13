import type { Composition, Cut, ProcessUnit } from '../contract';
import { cutRange, fmt, labelOf, sulfurOf } from '../data';
import { useApp } from '../state';
import { IssueCallouts } from './IssueCallouts';

const CLOSURE_LIMIT = 0.001; // R3: |in − out| / in ≤ 0.1 %

/** °C each cut shares with its neighbours (R4: cuts of one scheme must not overlap); open ends never overlap */
function overlaps(cuts: Cut[]): Map<Cut, number> {
  const low = (c: Cut) => c.cut_start ?? -Infinity;
  const sorted = [...cuts].sort((a, b) => low(a) - low(b));
  const out = new Map<Cut, number>();
  sorted.forEach((c, i) => {
    const prev = sorted[i - 1];
    if (!prev || prev.cut_end === null || c.cut_start === null || c.cut_start >= prev.cut_end) return;
    const shared = prev.cut_end - c.cut_start;
    out.set(prev, Math.max(out.get(prev) ?? 0, shared));
    out.set(c, Math.max(out.get(c) ?? 0, shared));
  });
  return out;
}

function StreamRows({ ids }: { ids: string[] }) {
  const { ix, dispatch } = useApp();
  return (
    <ul className="rows">
      {ids.map((id) => (
        <li key={id}>
          <button type="button" onClick={() => dispatch({ type: 'open', id })}>
            <span>{labelOf(ix, id)}</span>
            <span className="num">{fmt(ix.streams.get(id)?.basis_mass_kg ?? 0, 4)}&nbsp;kg</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function UnitPanel({ unit }: { unit: ProcessUnit }) {
  const { ix, dispatch } = useApp();
  const mass = (ids: string[]) => ids.reduce((a, id) => a + (ix.streams.get(id)?.basis_mass_kg ?? 0), 0);
  const inKg = mass(unit.inlets);
  const outKg = mass(unit.outlets);
  const closure = inKg > 0 ? Math.abs(inKg - outKg) / inKg : 0;
  // the run behind the outlets' current masses (contract §2: a stream's generated_by is its current run)
  const runId = unit.outlets.map((s) => ix.streams.get(s)?.generated_by).find((r) => r !== undefined);
  const run = runId ? ix.runs.get(runId) : undefined;
  const schemes = ix.scenario.cut_schemes.filter((c) => run?.used.includes(c.id));
  const rules = ix.scenario.reaction_rules.filter((r) => run?.used.includes(r.id));
  const removed = ix.scenario.properties
    .filter((v) => v.property === 'sulfur_removed' && v.origin === 'calculated' && v.run === runId)
    .sort((a, b) => b.value - a.value);
  const top = Math.max(...removed.map((v) => v.value), 1e-12);
  // a blend: the compositions it mixed, then the one it made; sulfur adds by mass, so the product's sits between
  const comps = (ids: string[]) => ids.map((id) => ix.compositions.get(id)).filter((c): c is Composition => c !== undefined);
  const blended = run?.kind === 'blend' ? [...comps(run.used), ...comps(run.generated)] : [];
  const related = [unit.id, ...schemes.map((s) => s.id), ...rules.map((r) => r.id)];

  return (
    <div className="tab-body">
      <IssueCallouts ids={related} />
      <section className="prop">
        <header>
          <h3>物料平衡</h3>
          <span className={`num ${closure <= CLOSURE_LIMIT ? 'muted' : 'missing'}`} title="R3：进出相对误差 ≤ 0.1%">
            闭合差 {closure < 1e-6 ? '< 0.0001' : fmt(closure * 100, 3)}%{closure <= CLOSURE_LIMIT ? '' : ' 超限'}
          </span>
        </header>
        <div className="balance">
          <div>
            <h4>
              进料 <span className="num">{fmt(inKg, 4)}&nbsp;kg</span>
            </h4>
            <StreamRows ids={unit.inlets} />
          </div>
          <div>
            <h4>
              出料 <span className="num">{fmt(outKg, 4)}&nbsp;kg</span>
            </h4>
            <StreamRows ids={unit.outlets} />
          </div>
        </div>
        {run ? (
          <p className="muted small">
            {labelOf(ix, run.id)} · <span className="num">{run.started_at.replace('T', ' ').slice(0, 16)}</span>
          </p>
        ) : null}
      </section>
      {schemes.map((s) => {
        const shared = overlaps(s.cuts);
        return (
        <section className="prop" key={s.id}>
          <header>
            <h3>切割方案 v{s.version}</h3>
            {s.illustrative ? (
              <span className="tag" title="切割点是示意参数">
                示意
              </span>
            ) : null}
          </header>
          <ul className="rows static">
            {s.cuts.map((c) => {
              const stream = ix.scenario.streams.find((x) => x.fraction_type === c.fraction_type);
              const over = shared.get(c);
              return (
                <li key={c.fraction_type}>
                  <span>{stream?.label ?? c.fraction_type}</span>
                  {over !== undefined ? <span className="missing num">重叠&nbsp;{over}&nbsp;°C</span> : null}
                  <span className="num">{cutRange(c)}</span>
                </li>
              );
            })}
          </ul>
        </section>
        );
      })}
      {rules.length > 0 ? (
        <section className="prop">
          <header>
            <h3>反应规则</h3>
            <span className="tag" title="转化率是示意参数，不含反应动力学">
              示意
            </span>
          </header>
          <ul className="rows static">
            {rules.map((r) => (
              <li key={r.id}>
                <span>
                  {labelOf(ix, r.reactant)} + {r.h2_nu} H₂ → {r.products.map((p) => `${p.nu === 1 ? '' : `${p.nu} `}${labelOf(ix, p.species)}`).join(' + ')}
                </span>
                <span className="num">{Math.round(r.conversion * 100)}%</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {blended.length > 0 ? (
        <section className="prop">
          <header>
            <h3>硫</h3>
            <span className="muted">按质量加和</span>
          </header>
          <ul className="rows static">
            {blended.map((c) => (
              <li key={c.id}>
                <span>{labelOf(ix, c.stream)}</span>
                <span className="num">{fmt(sulfurOf(ix, c))}&nbsp;wt%</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {removed.length > 0 ? (
        <section className="prop">
          <header>
            <h3>脱除的硫</h3>
            <span className="muted">占进料硫</span>
          </header>
          <ol className="bars">
            {removed.map((v) => (
              <li key={v.id}>
                <button type="button" onClick={() => dispatch({ type: 'open', id: v.subject })}>
                  <span>{labelOf(ix, v.subject)}</span>
                  <span className="num muted">{fmt(v.value, 3)}%</span>
                  <span className="bar">
                    <i style={{ width: `${(v.value / top) * 100}%` }} />
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
