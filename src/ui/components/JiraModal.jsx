import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { fullDate, shiftDate } from '../../lib/dates.js';
import { formatDuration } from '../../lib/time-log.js';
import { formatError, formatRequest, plannedCalls, planNotes } from '../../lib/worklogs.js';

const COPIED_MS = 1400;

// Shows the Jira requests that `npm run jira -- --submit` would make for the visible week. It only builds
// and displays them: nothing in the app can send a request to Jira.
function JiraModal({ notes, weekStart, onClose }) {
  const plan = useMemo(() => planNotes(notes), [notes]);
  const calls = useMemo(() => (plan.errors.length || !plan.worklogs.length ? [] : plannedCalls(plan).map((call) => ({ ...call, text: formatRequest(call.request) }))), [plan]);
  const days = plan.days.filter((day) => day.worklogs.length || day.skipped.length);
  const [copied, setCopied] = useState(null);
  const timer = useRef(null);
  const closeButton = useRef(null);

  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); clearTimeout(timer.current); };
  }, [onClose]);

  const copy = (key, text) => {
    navigator.clipboard.writeText(text);
    setCopied(key);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), COPIED_MS);
  };
  const copyIcon = (key) => (copied === key ? <Check size={14} /> : <Copy size={14} />);
  const command = `npm run jira -- --from ${weekStart} --to ${shiftDate(weekStart, 6)}`;

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="jira-modal-title">
      <div className="modal-heading">
        <h2 id="jira-modal-title">Jira calls for the week of {fullDate(weekStart)}</h2>
        <button ref={closeButton} type="button" className="week-arrow" title="Close" aria-label="Close" onClick={onClose}><X size={15} /></button>
      </div>
      <div className="modal-body">
        <p className="modal-note"><strong>Preview only. Nothing is sent to Jira from this window.</strong> To check these against Jira, run <code>{command}</code> in the project folder; add <code>--submit</code> to write. Setup is in <code>docs/jira-worklogs.md</code>.</p>

        {plan.errors.length > 0 && <div className="directory-error modal-errors" role="alert">
          <strong>{plan.errors.length === 1 ? 'Fix this line first.' : `Fix these ${plan.errors.length} lines first.`} No calls are made while a note has a problem.</strong>
          <ul>{plan.errors.map((error) => <li key={`${error.file}:${error.line}:${error.message}`}><pre>{formatError(error)}</pre></li>)}</ul>
        </div>}

        {!plan.errors.length && !plan.worklogs.length && <p className="modal-empty">No ticket lines with time in this week's notes.</p>}

        {!plan.errors.length && days.map((day) => <section className="summary-box jira-day" key={day.date} aria-label={`Worklogs for ${day.date}`}>
          <h3><span>{fullDate(day.date)}</span><strong>{formatDuration(day.minutes)}</strong></h3>
          <ul>
            {day.worklogs.map((worklog) => <li key={worklog.ticket}><span className="jira-ticket">{worklog.ticket}</span><strong>{formatDuration(worklog.minutes)}</strong><span>from {worklog.startedTime}</span><span className="jira-comment">{worklog.comment}</span></li>)}
            {day.skipped.map((line) => <li className="jira-skipped" key={line.line}><span className="jira-ticket">Not a ticket</span><span className="jira-comment">{line.text}</span></li>)}
          </ul>
        </section>)}

        {!plan.errors.length && plan.warnings.length > 0 && <div className="notice modal-warnings" role="status"><ul>{plan.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></div>}

        {calls.length > 0 && <>
          <div className="jira-calls-heading"><h3>{calls.length} calls</h3><button type="button" className="button secondary" onClick={() => copy('all', calls.map((call) => `# ${call.title}\n${call.text}`).join('\n\n'))}>{copyIcon('all')}<span>Copy All</span></button></div>
          {calls.map((call) => <section className="summary-box jira-call" key={call.key} aria-label={call.title}>
            <h4>{call.title}</h4>
            <p>{call.note}</p>
            <pre>{call.text}</pre>
            <button type="button" className="box-copy" title={`Copy ${call.title}`} aria-label={`Copy ${call.title}`} onClick={() => copy(call.key, call.text)}>{copyIcon(call.key)}</button>
          </section>)}
        </>}
      </div>
    </div>
  </div>;
}

export default memo(JiraModal);
