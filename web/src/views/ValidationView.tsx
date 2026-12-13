import type { Severity, ValidationResult } from '../contract';
import { useApp } from '../state';
import { IdChip, SEVERITY_LABEL, SeverityMark } from '../ui';

const GROUPS: Severity[] = ['violation', 'warning', 'info'];

function shortLabel(id: string): string {
  return id === 'good' ? '好数据' : id.replace(/^bad-/, '');
}

export function ValidationView() {
  const { ix, validation, state, dispatch } = useApp();
  const dataset = validation.datasets.find((d) => d.id === state.dataset) ?? validation.datasets[0];
  const severityOf = new Map(validation.rules.map((r) => [r.id, r.severity]));
  const titleOf = new Map(validation.rules.map((r) => [r.id, r.title]));
  const results = dataset?.results ?? [];
  const baseline = validation.matrix['good'] ?? [];
  const groups = GROUPS.map((g) => ({ severity: g, items: results.filter((r) => r.severity === g) })).filter(
    (g) => g.items.length > 0 || g.severity !== 'info',
  );

  return (
    <section className="panel wide" aria-labelledby="val-title">
      <header className="panel-head">
        <span className="label">04</span>
        <h2 id="val-title">校验报告</h2>
        <span className="hint">构建时由 pySHACL 算好</span>
      </header>
      <div className="panel-head" style={{ borderBottom: 0, paddingBottom: 0 }}>
        <div className="seg" role="group" aria-label="数据集">
          {validation.datasets.map((d) => (
            <button key={d.id} type="button" aria-pressed={d.id === dataset?.id} onClick={() => dispatch({ type: 'dataset', id: d.id })} title={d.label}>
              {shortLabel(d.id)}
            </button>
          ))}
        </div>
      </div>
      <div className="panel-body val">
        <div className="val-groups">
          {groups.map((g) => (
            <div key={g.severity}>
              <h3 className={`sev-${g.severity}`}>
                <SeverityMark severity={g.severity} />
                {SEVERITY_LABEL[g.severity]} <span className="num">{g.items.length}</span>
              </h3>
              {g.items.length === 0 ? <p className="none">没有{SEVERITY_LABEL[g.severity]}。</p> : null}
              <ul>
                {g.items.map((r, i) => (
                  <ResultRow key={`${r.rule}-${r.focus}-${i}`} r={r} title={titleOf.get(r.rule)} known={ix.entities.has(r.focus)} />
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="rx">
          <span className="label">规则 × 数据集</span>
          <table>
            <thead>
              <tr>
                <th scope="col" />
                {validation.rules.map((r) => (
                  <th key={r.id} scope="col" title={r.title}>
                    {r.id}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {validation.datasets.map((d) => {
                const hits = new Set(validation.matrix[d.id] ?? d.results.map((r) => r.rule));
                return (
                  <tr key={d.id} className={d.id === dataset?.id ? 'on' : undefined} onClick={() => dispatch({ type: 'dataset', id: d.id })}>
                    <th scope="row">{shortLabel(d.id)}</th>
                    {validation.rules.map((r) => {
                      const expect = d.id === `bad-${r.id}`;
                      const hit = hits.has(r.id);
                      const cls = hit ? `hit-${severityOf.get(r.id) ?? 'violation'}${expect ? ' expect' : ''}` : expect ? 'miss expect' : 'miss';
                      return (
                        <td key={r.id} title={`${d.label} · ${r.id} ${r.title}：${hit ? '触发' : '未触发'}`}>
                          <span className={cls} />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint" style={{ margin: '8px 0 0' }}>
            方框标出每份坏数据应该触发的规则。
            {baseline.length > 0 ? `好数据的基线是 ${baseline.join('、')}，每份坏数据都带着它。` : '好数据没有任何报告。'}
          </p>
        </div>
      </div>
    </section>
  );
}

function ResultRow({ r, title, known }: { r: ValidationResult; title: string | undefined; known: boolean }) {
  return (
    <li>
      <span className={`rule sev-${r.severity}`} title={title}>
        {r.rule}
      </span>
      <span className="msg">{r.message}</span>
      <span className="where">
        <IdChip id={r.focus} />
        {known ? null : <span>只在这份坏数据里</span>}
      </span>
    </li>
  );
}
