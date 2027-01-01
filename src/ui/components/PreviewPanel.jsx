import { memo, useEffect, useRef, useState } from 'react';
import { Check, Copy, RefreshCw, Send } from 'lucide-react';
import { fullDate } from '../../lib/dates.js';
import { formatDuration } from '../../lib/time-log.js';

const COPIED_MS = 1400;

function PreviewPanel({ sections, onRefresh, onSubmit }) {
  const trackedMinutes = sections.days.reduce((sum, day) => sum + day.trackedMinutes, 0);
  const [copied, setCopied] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = (key, text) => {
    navigator.clipboard.writeText(text);
    setCopied(key);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), COPIED_MS);
  };
  const box = (key, label, text, children, className = '') => <div className={`summary-box ${className}`} key={key}>
    {children}
    <button type="button" className="box-copy" title={`Copy ${label}`} aria-label={`Copy ${label}`} onClick={() => copy(key, text)}>{copied === key ? <Check size={14} /> : <Copy size={14} />}</button>
  </div>;
  const ticketBox = (day) => <div className="summary-stack" key={`${day.date}-tickets`}>
    <div className="summary-box ticket-box">
      <ul className="ticket-hours">{day.tickets.map(({ ticket, minutes }) => <li key={ticket}><span>{ticket}</span><strong>{formatDuration(minutes)}</strong></li>)}</ul>
      <div className="ticket-tracked"><strong>{formatDuration(day.trackedMinutes)}</strong></div>
      <p className="ticket-worked">{day.workedLabel}</p>
    </div>
    {day.gaps.map((gap) => <div className="summary-box gap-box" title="Time not accounted for" key={`${gap.start}-${gap.end}`}>
      <span>{gap.start}–{gap.end}</span><strong>{formatDuration(gap.minutes)}</strong>
    </div>)}
  </div>;

  return <section className="panel preview-panel">
    <div className="panel-heading preview-heading"><div className="panel-title"><div className="step">2</div><div><h2>Review your time logs</h2></div></div><div className="heading-stat"><div className="week-stat"><span>TRACKED</span><strong>{formatDuration(trackedMinutes)}</strong></div><button type="button" className="week-arrow refresh-button" title="Refresh" aria-label="Refresh" onClick={onRefresh}><RefreshCw size={15} /></button><button type="button" className="button primary" title="Review This Week's Jira Worklogs (Nothing Is Sent Until You Confirm)" onClick={onSubmit}><Send size={14} /><span>Submit to Jira</span></button></div></div>
    <div className="summary-preview">
      {sections.days.filter((day) => day.tickets.length).map((day) => <section className="summary-day" key={day.date}>
        <h3 className="summary-date">{fullDate(day.date)}</h3>
        <div className="summary-pair">
          {ticketBox(day)}
          {box(day.date, day.date, day.note, <pre>{day.note}</pre>)}
        </div>
      </section>)}
    </div>
  </section>;
}

export default memo(PreviewPanel);
