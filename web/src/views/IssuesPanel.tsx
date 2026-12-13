import { useEffect, useRef } from 'react';
import { labelOf } from '../data';
import { useApp } from '../state';
import { CloseButton, SEVERITY_LABEL, SeverityMark } from '../ui';
import { IssueDetail } from './IssueCallouts';

export function IssuesPanel({ onPicked }: { onPicked: () => void }) {
  const { ix, validation, state, dispatch, issues } = useApp();
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => head.current?.focus(), []);
  const fired = new Map<string, number>();
  for (const i of issues.list) fired.set(i.result.rule, (fired.get(i.result.rule) ?? 0) + 1);
  const count = (s: 'violation' | 'warning') => issues.list.filter((i) => i.result.severity === s).length;

  return (
    <aside className="issues" aria-labelledby="issues-title">
      <header className="issues-head">
        <h2 id="issues-title" tabIndex={-1} ref={head}>
          问题
        </h2>
        <span className="muted num">
          {SEVERITY_LABEL.violation} {count('violation')} · {SEVERITY_LABEL.warning} {count('warning')}
        </span>
        <CloseButton onClick={() => dispatch({ type: 'issues', open: false })} />
      </header>
      {issues.list.length === 0 ? (
        <p className="empty">没有问题</p>
      ) : (
        <ul className="issue-list">
          {issues.list.map((i) => (
            <li key={i.index}>
              <button
                type="button"
                aria-current={i.index === state.activeIssue}
                disabled={i.node === undefined}
                onClick={() => {
                  onPicked();
                  dispatch({ type: 'issue', index: i.index, focus: i.result.focus });
                }}
              >
                <span className="line1">
                  <SeverityMark severity={i.result.severity} />
                  <span className="title">{i.rule?.title ?? i.result.rule}</span>
                  {i.baseline ? (
                    <span className="tag" title="好数据中也有这一条">
                      基线
                    </span>
                  ) : null}
                </span>
                <IssueDetail issue={i} />
                <span className="where">
                  {i.object ? labelOf(ix, i.object) : <code title="场景数据里没有这个对象">{i.result.focus}</code>}
                  <code className="rule-id">{i.result.rule}</code>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <details className="rules">
        <summary>
          规则 <span className="muted num">{validation.rules.length}</span>
        </summary>
        <ul>
          {validation.rules.map((r) => (
            <li key={r.id}>
              <SeverityMark severity={r.severity} />
              <code className="rule-id">{r.id}</code>
              <span>{r.title}</span>
              <span className="num muted">{fired.get(r.id) ?? '—'}</span>
            </li>
          ))}
        </ul>
      </details>
    </aside>
  );
}
