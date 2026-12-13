import type { Change, Issue } from '../issues';
import { useApp } from '../state';
import { SeverityMark } from '../ui';

/** "实测 1.769 → 1.919 wt%", "出口 − 硫化氢": the old value muted, the new one in ink. */
export function ChangeLine({ change: c }: { change: Change }) {
  return (
    <span className="change">
      {c.what ? <span className="what">{c.what}</span> : null}
      {c.member ? (
        <span className="num">
          {c.member} {c.member === '+' ? c.after : c.before}
        </span>
      ) : (
        <span className="num">
          <span className="was">{c.before ?? '无'}</span>
          <span className="arrow" aria-label="改为">→</span>
          {/* the new value keeps its unit on its line */}
          <span>
            <span className="now">{c.after ?? '无'}</span>
            {c.unit ? <span className="was">{`\u00a0${c.unit}`}</span> : null}
          </span>
        </span>
      )}
    </span>
  );
}

/** What a data steward needs under the rule: the change that broke it, else the validator's message. */
export function IssueDetail({ issue }: { issue: Issue }) {
  return issue.changes.length > 0 ? (
    <span className="msg" title={issue.message}>
      {issue.changes.map((c, i) => (
        <ChangeLine key={i} change={c} />
      ))}
    </span>
  ) : (
    <span className="msg">{issue.message}</span>
  );
}

/** The shown dataset's issues on these objects. The clicked one carries the accent. */
export function IssueCallouts({ ids }: { ids: string[] }) {
  const { issues, state } = useApp();
  const shown = ids.flatMap((id) => issues.byObject.get(id) ?? []);
  if (shown.length === 0) return null;
  return (
    <ul className="callouts">
      {shown.map((i) => (
        <li key={i.index} className={i.index === state.activeIssue ? 'active' : undefined}>
          <SeverityMark severity={i.result.severity} />
          <span>
            <b>{i.rule?.title ?? i.result.rule}</b>
            <IssueDetail issue={i} />
          </span>
          <code className="rule-id">{i.result.rule}</code>
        </li>
      ))}
    </ul>
  );
}
