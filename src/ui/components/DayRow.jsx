import { memo } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { endMinutes, formatDuration, toMinutes } from '../../lib/time-log.js';
import { shortDate } from '../../lib/dates.js';
import { spanMinutes, totalFor } from '../../lib/spans.js';
import { isDefaultDay } from '../../lib/persistence.js';
import TimeInput from './TimeInput.jsx';

const minutesOrNull = (time) => (time ? toMinutes(time) : null);
const endOrNull = (time) => (time ? endMinutes(time) : null);
const plus = (minutes, amount) => (minutes === null ? null : minutes + amount);

export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// What the "No note" flag says on hover: a day with no daily note is usually a holiday, and the placeholder
// hours on one are probably wrong.
function flagText(day, date, rows) {
  if (totalFor(rows) === 0) return `No daily note for ${day}. A holiday?`;
  if (isDefaultDay(date, rows)) return `No daily note for ${day}, and these are the placeholder hours. A holiday? Delete the span if you did not work.`;
  return `No daily note for ${day}.`;
}

function DayRow({ date, index, rows, highlighted, noNote = false, onUpdate, onAdd, onRemove }) {
  const day = DAYS[index];
  const flagTitle = noNote ? flagText(day, date, rows) : '';
  return <div id={`hours-${date}`} className={`week-day-row ${index > 4 ? 'weekend' : ''} ${highlighted ? 'highlighted' : ''} ${noNote ? 'no-note' : ''}`}>
    <div className="weekday-name"><strong>{day}</strong><span className="date-label">{shortDate(date)}</span>
      {noNote && <span className="no-note-flag" role="note" title={flagTitle} aria-label={flagTitle}>No note</span>}</div>
    <div className="span-editor">{rows.map((span, spanIndex) => {
      const label = `${day} Span ${spanIndex + 1}`;
      const start = minutesOrNull(span.start);
      const end = endOrNull(span.end);
      const previousEnd = endOrNull(rows[spanIndex - 1]?.end);
      const nextStart = minutesOrNull(rows[spanIndex + 1]?.start);
      return <div className="span-controls" key={span.id}>
        <TimeInput value={span.start} label={`${label} Start Time`} min={previousEnd} max={plus(end, -1)} onCommit={(next) => onUpdate(date, span, 'start', next)} />
        <span className="range-dash">–</span>
        <TimeInput value={span.end} label={`${label} End Time`} min={plus(start, 1)} max={nextStart} from={start} endOfDay onCommit={(next) => onUpdate(date, span, 'end', next)} />
        <span className="entry-duration">{formatDuration(spanMinutes(span))}</span>
        <button className="span-action" title={`Delete ${label}`} aria-label={`Delete ${label}`} onClick={() => onRemove(date, span)}><Trash2 size={14} /></button>
      </div>;
    })}<button className="add-span" title={`Add ${day} Span`} aria-label={`Add ${day} Span`} onClick={() => onAdd(date)}><Plus size={15} /></button></div>
    <span className="day-total"><strong>{formatDuration(totalFor(rows))}</strong></span>
  </div>;
}

export default memo(DayRow);
