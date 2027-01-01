import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Settings, X } from 'lucide-react';
import { fullDate, shiftDate } from '../../lib/dates.js';
import { formatDuration } from '../../lib/time-log.js';
import { formatError, formatRequest, isValidZone, plannedCalls, planNotes } from '../../lib/worklogs.js';
import JiraSettings from './JiraSettings.jsx';

const COPIED_MS = 1400;
const IDLE = { phase: 'idle', result: null, problem: null };
const failed = (error) => ({ status: 'error', message: error?.message || 'Time Log could not reach its Jira code. Restart the app and try again.' });
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const STATUS_TEXT = {
  add: () => 'To add',
  adding: () => 'Adding…',
  added: (worklog) => (worklog.detail ? `Added (${worklog.detail})` : 'Added'),
  skip: () => 'Already logged',
  conflict: (worklog) => `Jira has ${formatDuration(worklog.existingSeconds / 60)} from you; left alone`,
  failed: (worklog) => worklog.detail || 'Failed',
};
const withStatuses = (result, change) => ({ ...result, days: result.days.map((day) => ({ ...day, worklogs: day.worklogs.map((worklog) => change(day, worklog)) })) });

// The week's Jira worklogs. It opens as a preview built in the page, which sends nothing. With Jira set up
// (the gear), Check Against Jira asks the main process what is already logged, and Add, after a confirmation,
// asks it to add what is missing. The page never holds the API token and never makes a request itself.
function JiraModal({ notes, weekStart, onClose }) {
  const bridge = window.timeLog;
  const canConnect = Boolean(bridge?.getJiraSettings);
  const [settings, setSettings] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [run, setRun] = useState(IDLE);
  const [copied, setCopied] = useState(null);
  const timer = useRef(null);
  const closeButton = useRef(null);
  const adding = run.phase === 'adding';
  const addingRef = useRef(adding);
  addingRef.current = adding;

  const zones = useMemo(() => ({
    ...(isValidZone(settings?.noteZone) ? { noteZone: settings.noteZone } : {}),
    ...(isValidZone(settings?.jiraZone) ? { jiraZone: settings.jiraZone } : {}),
  }), [settings?.noteZone, settings?.jiraZone]);
  const plan = useMemo(() => planNotes(notes, zones), [notes, zones]);
  const calls = useMemo(() => (plan.errors.length || !plan.worklogs.length ? [] : plannedCalls(plan).map((call) => ({ ...call, text: formatRequest(call.request, settings?.baseUrl || undefined) }))), [plan, settings?.baseUrl]);
  // After a check the days come from the main process, which read the notes itself, so what is listed is
  // exactly what that check saw and what an add would send.
  const days = run.result ? run.result.days : plan.days.filter((day) => day.worklogs.length || day.skipped.length);
  const warnings = run.result ? run.result.warnings : plan.warnings;
  const ready = Boolean(settings?.ready);

  useEffect(() => {
    closeButton.current?.focus();
    // An add in flight is not interrupted by closing the window, so the window stays until it has finished.
    const onKey = (event) => { if (event.key === 'Escape' && !addingRef.current) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); clearTimeout(timer.current); };
  }, [onClose]);

  useEffect(() => {
    if (!canConnect) return undefined;
    let live = true;
    bridge.getJiraSettings().then((value) => { if (live) setSettings(value); }).catch(() => {});
    const stop = bridge.onJiraProgress?.((item) => setRun((current) => (current.phase !== 'adding' ? current
      : { ...current, result: withStatuses(current.result, (day, worklog) => (day.date === item.date && worklog.ticket === item.ticket ? { ...worklog, status: item.status } : worklog)) })));
    return () => { live = false; stop?.(); };
  }, [bridge, canConnect]);

  // A check belongs to the notes and the week it was made for.
  useEffect(() => { setRun(IDLE); }, [notes, weekStart]);

  const copy = (key, text) => {
    navigator.clipboard.writeText(text);
    setCopied(key);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), COPIED_MS);
  };
  const copyIcon = (key) => (copied === key ? <Check size={14} /> : <Copy size={14} />);
  const command = `npm run jira -- --from ${weekStart} --to ${shiftDate(weekStart, 6)}`;

  const check = async () => {
    setRun({ ...IDLE, phase: 'checking' });
    const result = await bridge.checkJira({ weekStart }).catch(failed);
    setRun(result.status === 'checked' ? { phase: 'checked', result, problem: null } : { ...IDLE, problem: result });
  };
  const add = async () => {
    const checked = run.result;
    setRun({ phase: 'adding', problem: null, total: checked.counts.add, result: withStatuses(checked, (_day, worklog) => (worklog.status === 'add' ? { ...worklog, status: 'adding' } : worklog)) });
    const result = await bridge.addJiraWorklogs({ weekStart, fingerprint: checked.fingerprint }).catch(failed);
    setRun(result.status === 'done' ? { phase: 'done', result, problem: null } : { ...IDLE, problem: result });
  };
  const saved = (value) => { setSettings(value); setRun(IDLE); };
  const close = () => { if (!adding) onClose(); };

  const counts = run.result?.counts;
  const toAdd = counts?.add ?? 0;
  const summary = run.phase === 'done' ? `Done: ${counts.added} added, ${counts.skip} already logged, ${counts.conflict} conflicting, ${counts.failed} failed.`
    : run.phase === 'checked' ? `${counts.add} to add, ${counts.skip} already logged, ${counts.conflict} conflicting, ${counts.failed} failed.` : '';
  // How many of this run's worklogs have had their answer from Jira so far.
  const landed = adding ? run.total - run.result.days.flatMap((day) => day.worklogs).filter((worklog) => worklog.status === 'adding').length : 0;

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="jira-modal-title">
      <div className="modal-heading">
        <h2 id="jira-modal-title">{showSettings ? 'Jira settings' : `Jira worklogs for the week of ${fullDate(weekStart)}`}</h2>
        <div className="modal-tools">
          {canConnect && settings && <button type="button" className={`week-arrow ${showSettings ? 'is-on' : ''}`} title="Jira Settings" aria-label="Jira Settings" aria-pressed={showSettings} disabled={adding} onClick={() => setShowSettings((shown) => !shown)}><Settings size={15} /></button>}
          <button ref={closeButton} type="button" className="week-arrow" title="Close" aria-label="Close" disabled={adding} onClick={close}><X size={15} /></button>
        </div>
      </div>
      {showSettings ? <div className="modal-body"><JiraSettings settings={settings} onSaved={saved} onDone={() => setShowSettings(false)} /></div> : <div className="modal-body">
        {!canConnect && <p className="modal-note"><strong>Preview only. Nothing is sent to Jira from this window.</strong> To check these against Jira, run <code>{command}</code> in the project folder; add <code>--submit</code> to write. Setup is in <code>docs/jira-worklogs.md</code>.</p>}
        {canConnect && settings && !ready && <p className="modal-note"><strong>Preview: nothing is sent.</strong> This is what a run would add. To check it against Jira and add from here, open <button type="button" className="link-button" onClick={() => setShowSettings(true)}>Jira Settings</button> and enter your site, email and API token. From a terminal, run <code>{command}</code> in the project folder; add <code>--submit</code> to write.</p>}
        {ready && <p className="modal-note"><strong>Check Against Jira</strong> reads what you have already logged and changes nothing. Worklogs are added only when you choose Add and confirm. Existing worklogs are never edited or deleted.</p>}

        {ready && <div className="summary-box jira-run" aria-label="Jira run">
          {run.phase === 'confirming' ? <>
            <p className="jira-run-text" role="alert"><strong>Add {plural(toAdd, 'worklog')} ({formatDuration(run.result.addMinutes)}) to {run.result.site} as {run.result.account}?</strong> They cannot be removed from here.</p>
            <div className="jira-actions">
              <button type="button" className="button primary" onClick={add}>Yes, Add {plural(toAdd, 'Worklog')}</button>
              <button type="button" className="button secondary" onClick={() => setRun((current) => ({ ...current, phase: 'checked' }))}>Cancel</button>
            </div>
          </> : <>
            {summary && <p className="jira-run-text" role="status"><strong>{summary}</strong> Signed in as {run.result.account} on {run.result.site}.</p>}
            {adding && <p className="jira-run-text" role="status"><strong>Adding worklogs: {landed} of {run.total} done.</strong> This window stays open until they are all in.</p>}
            {!adding && <div className="jira-actions">
              {run.phase === 'checked' && toAdd > 0 && <button type="button" className="button primary" onClick={() => setRun((current) => ({ ...current, phase: 'confirming' }))}>Add {plural(toAdd, 'Worklog')}</button>}
              <button type="button" className={`button ${run.phase === 'checked' && toAdd > 0 ? 'secondary' : 'primary'}`} disabled={run.phase === 'checking' || plan.errors.length > 0 || (!run.result && !plan.worklogs.length)} onClick={check}>{run.phase === 'checking' ? 'Checking…' : run.result ? 'Check Again' : 'Check Against Jira'}</button>
            </div>}
          </>}
        </div>}

        {run.problem && <div className="directory-error modal-errors" role="alert">
          <strong>{run.problem.message}</strong>
          {run.problem.errors?.length > 0 && <ul>{run.problem.errors.map((error) => <li key={error}><pre>{error}</pre></li>)}</ul>}
        </div>}

        {!run.result && plan.errors.length > 0 && <div className="directory-error modal-errors" role="alert">
          <strong>{plan.errors.length === 1 ? 'Fix this line first.' : `Fix these ${plan.errors.length} lines first.`} No calls are made while a note has a problem.</strong>
          <ul>{plan.errors.map((error) => <li key={`${error.file}:${error.line}:${error.message}`}><pre>{formatError(error)}</pre></li>)}</ul>
        </div>}

        {!run.result && !plan.errors.length && !plan.worklogs.length && <p className="modal-empty">No ticket lines with time in this week's notes.</p>}

        {(run.result || !plan.errors.length) && days.map((day) => <section className="summary-box jira-day" key={day.date} aria-label={`Worklogs for ${day.date}`}>
          <h3><span>{fullDate(day.date)}</span><strong>{formatDuration(day.minutes)}</strong></h3>
          <ul>
            {day.worklogs.map((worklog) => <li key={worklog.ticket} className={worklog.status ? 'has-status' : undefined}>
              <span className="jira-ticket">{worklog.ticket}</span><strong>{formatDuration(worklog.minutes)}</strong><span>from {worklog.startedTime}</span><span className="jira-comment">{worklog.comment}</span>
              {worklog.status && <span className={`jira-status is-${worklog.status}`}>{STATUS_TEXT[worklog.status]?.(worklog) ?? worklog.status}</span>}
            </li>)}
            {day.skipped.map((line) => <li className="jira-skipped" key={line.line}><span className="jira-ticket">Not a ticket</span><span className="jira-comment">{line.text}</span></li>)}
          </ul>
        </section>)}

        {(run.result || !plan.errors.length) && warnings.length > 0 && <div className="notice modal-warnings" role="status"><ul>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></div>}

        {!run.result && calls.length > 0 && <>
          <div className="jira-calls-heading"><h3>{calls.length} calls</h3><button type="button" className="button secondary" onClick={() => copy('all', calls.map((call) => `# ${call.title}\n${call.text}`).join('\n\n'))}>{copyIcon('all')}<span>Copy All</span></button></div>
          {calls.map((call) => <section className="summary-box jira-call" key={call.key} aria-label={call.title}>
            <h4>{call.title}</h4>
            <p>{call.note}</p>
            <pre>{call.text}</pre>
            <button type="button" className="box-copy" title={`Copy ${call.title}`} aria-label={`Copy ${call.title}`} onClick={() => copy(call.key, call.text)}>{copyIcon(call.key)}</button>
          </section>)}
        </>}
      </div>}
    </div>
  </div>;
}

export default memo(JiraModal);
