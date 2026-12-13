import { useApp } from '../state';
import { SeverityMark } from '../ui';

/** The shown dataset's issues on these objects: which rule, and why. The clicked one carries the accent. */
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
            <b title={i.rule?.title}>{i.rule?.title ?? i.result.rule}</b>
            <span className="msg">{i.message}</span>
          </span>
          <code className="rule-id">{i.result.rule}</code>
        </li>
      ))}
    </ul>
  );
}
