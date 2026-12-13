import { Fragment, useMemo } from 'react';
import type { ValidationDataset, ValidationRule } from '../contract';
import { labelOf } from '../data';
import { changesOf, issuesOf } from '../issues';
import { useApp } from '../state';
import { focusOnMount, SEVERITY_LABEL, SeverityMark } from '../ui';
import { ChangeLine, IssueDetail } from './IssueCallouts';

/** "bad-R6" → "R6"; good data is the baseline every bad dataset is read against */
const columnLabel = (d: ValidationDataset) => (d.id === 'good' ? '好数据' : d.id.replace(/^bad-/, ''));
const count = (d: ValidationDataset | undefined, rule: string) => d?.results.filter((r) => r.rule === rule).length ?? 0;

const SHOWN_CONSTRAINTS = 4;

/** How a rule checks: "sh:or · sh:hasValue", "SHACL-SPARQL · 复用 CQ4"; past four parameters the rest go to the tooltip. */
function Check({ rule }: { rule: ValidationRule }) {
  const names = rule.constraints.map((c) => (c === 'sh:sparql' ? 'SHACL-SPARQL' : c));
  const parts = [...names.slice(0, SHOWN_CONSTRAINTS), ...(rule.reuses ? [`复用 ${rule.reuses.toUpperCase()}`] : [])];
  const more = names.length - SHOWN_CONSTRAINTS;
  return (
    <span className="check" title={more > 0 ? names.join(' · ') : undefined}>
      {parts.map((p, i) => (
        <Fragment key={p}>
          {/* a wrapped line ends on the separator, never starts with it */}
          {i > 0 ? '\u00a0· ' : null}
          <span className="token">{p}</span>
        </Fragment>
      ))}
      {more > 0 ? <span className="muted"> +{more}</span> : null}
    </span>
  );
}

/** What a dataset changed against good data, read from its exported diff: the object, then the field's old → new. */
function DiffCell({ dataset }: { dataset: ValidationDataset }) {
  const { views, state } = useApp();
  const ix = views(dataset.id, state.version).ix;
  const changes = useMemo(() => changesOf(ix, dataset.diff), [ix, dataset.diff]);
  if (changes.length === 0) return <span className="muted">—</span>;
  return (
    <span className="diff">
      {changes.map((c, i) => (
        <span key={i}>
          {c.object !== undefined ? <span className="obj">{labelOf(ix, c.object)}</span> : null}
          <ChangeLine change={c} />
        </span>
      ))}
    </span>
  );
}

/** Rules × datasets: what each dataset reports, and which of it is new against good data. */
function Matrix() {
  const { validation, state, dispatch } = useApp();
  const good = validation.datasets.find((d) => d.id === 'good');
  const on = (d: ValidationDataset) => (d.id === state.dataset ? 'on' : undefined);
  return (
    <div className="table-scroll">
      <table className="matrix">
        <thead>
          <tr>
            <th scope="col">规则 · 检查方式</th>
            {validation.datasets.map((d) => (
              <th key={d.id} scope="col" className={d.id === state.dataset ? 'on' : undefined}>
                <button type="button" aria-pressed={d.id === state.dataset} title={d.label} onClick={() => dispatch({ type: 'dataset', id: d.id })}>
                  {columnLabel(d)}
                </button>
              </th>
            ))}
          </tr>
          <tr className="changes">
            <th scope="row">变更</th>
            {validation.datasets.map((d) => (
              <td key={d.id} className={on(d)}>
                <DiffCell dataset={d} />
              </td>
            ))}
          </tr>
        </thead>
        <tbody>
          {validation.rules.map((r) => (
            <tr key={r.id}>
              <th scope="row">
                <span className="rule-line">
                  <SeverityMark severity={r.severity} />
                  <code className="rule-id">{r.id}</code>
                  <span className="rule-title">{r.title}</span>
                </span>
                <Check rule={r} />
              </th>
              {validation.datasets.map((d) => {
                const n = count(d, r.id);
                const fresh = d.id !== 'good' && n > count(good, r.id);
                const cls = [d.id === state.dataset ? 'on' : '', n === 0 ? 'zero' : fresh ? 'new' : 'base'].filter(Boolean).join(' ');
                return (
                  <td key={d.id} className={cls} title={fresh ? `${d.label}：新增 ${r.id}` : undefined}>
                    {n === 0 ? '·' : fresh ? (
                      <>
                        <SeverityMark severity={r.severity} />
                        <span className="num">{n}</span>
                      </>
                    ) : (
                      <span className="num">{n}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Issues({ dataset }: { dataset: ValidationDataset }) {
  const { views, validation, state, dispatch } = useApp();
  const ix = views(dataset.id, state.version).ix;
  const issues = useMemo(() => issuesOf(ix, validation, dataset.id), [ix, validation, dataset.id]);
  const n = (s: 'violation' | 'warning') => issues.filter((i) => i.result.severity === s).length;
  return (
    <section className="panel" aria-labelledby="issues-title">
      <header className="panel-head">
        <h2 id="issues-title">{dataset.label}</h2>
        <span className="muted num">
          {SEVERITY_LABEL.violation} {n('violation')} · {SEVERITY_LABEL.warning} {n('warning')}
        </span>
      </header>
      {issues.length === 0 ? (
        <p className="empty">没有问题</p>
      ) : (
        <ul className="issue-list">
          {issues.map((i) => (
            <li key={i.index}>
              <div className="issue">
                <span className="line1">
                  <SeverityMark severity={i.result.severity} />
                  <span className="title">{i.rule?.title ?? i.result.rule}</span>
                  {i.baseline ? (
                    <span className="tag" title="好数据中也有这一条">
                      基线
                    </span>
                  ) : null}
                  <code className="rule-id">{i.result.rule}</code>
                </span>
                <IssueDetail issue={i} />
                <span className="where">{i.object ? labelOf(ix, i.object) : <code title="场景数据里没有这个对象">{i.result.focus}</code>}</span>
              </div>
              <button
                type="button"
                className="btn secondary"
                disabled={i.node === undefined}
                onClick={() => {
                  dispatch({ type: 'issue', dataset: dataset.id, index: i.index, focus: i.result.focus });
                  focusOnMount('inspector-title');
                  location.hash = '';
                  window.scrollTo({ top: 0 });
                }}
              >
                定位
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ValidationPage() {
  const { validation, state } = useApp();
  const shown = validation.datasets.find((d) => d.id === state.dataset) ?? validation.datasets[0];
  return (
    <main className="page">
      <section className="panel" aria-labelledby="matrix-title">
        <header className="panel-head">
          <h2 id="matrix-title">规则覆盖</h2>
        </header>
        <Matrix />
      </section>
      {shown ? <Issues dataset={shown} /> : null}
    </main>
  );
}
