import { memo, useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { fullDate } from '../../lib/dates.js';
import { formatDuration } from '../../lib/time-log.js';

const COPIED_MS = 1400;

function PreviewPanel({ sections }) {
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
  const ticketBox = (day) => <div className="summary-box ticket-box" key={`${day.date}-tickets`}>
    {day.tickets.length
      ? <ul className="ticket-hours">{day.tickets.map(({ ticket, minutes }) => <li key={ticket}><span>{ticket}</span><strong>{formatDuration(minutes)}</strong></li>)}</ul>
      : <p className="ticket-empty">No ticket hours</p>}
    <div className="ticket-tracked"><span>Tracked</span><strong>{formatDuration(day.trackedMinutes)}</strong></div>
    <p className="ticket-worked">{day.workedLabel}</p>
  </div>;

  return <section className="panel preview-panel">
    <div className="panel-heading preview-heading"><div className="panel-title"><div className="step">2</div><div><h2>Review your time logs</h2></div></div></div>
    <div className="summary-preview">
      {sections.days.map((day) => <section className="summary-day" key={day.date}>
        <h3 className="summary-date">{fullDate(day.date)}</h3>
        <div className="summary-pair">
          {ticketBox(day)}
          {box(day.date, day.date, day.note, day.note ? <pre>{day.note}</pre> : <p className="ticket-empty note-empty">No note</p>)}
        </div>
      </section>)}
      {box('total', 'Weekly Total', sections.total, <pre>{sections.total}</pre>, 'summary-total')}
    </div>
  </section>;
}

export default memo(PreviewPanel);
