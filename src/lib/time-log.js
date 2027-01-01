const TIME = /^(?:[01]\d|2[0-3]):(?:00|15|30|45)$/;
const SPAN = /(?:^|\s)([01]\d|2[0-3]):([0-5]\d)\s*[-–]\s*([01]\d|2[0-3]|24):([0-5]\d)(?=$|\s|[,;])/g;

// Ranges inside a ticket line's parentheses. Unlike SPAN this ignores what separates them, so a typo such
// as "14:15-16:00. 16:30-17:30" still counts both.
const LOOSE_RANGE = /([01]\d|2[0-3]):([0-5]\d)\s*[-–]\s*([01]\d|2[0-3]|24):([0-5]\d)/g;

export function isQuarterHourTime(value) { return TIME.test(value); }
export function parseWorkSpans(value) {
  const spans = [];
  for (const match of value.matchAll(SPAN)) {
    const start = `${match[1]}:${match[2]}`;
    const end = `${match[3]}:${match[4]}`;
    if (!isQuarterHourTime(start) || !(isQuarterHourTime(end) || end === '24:00')) continue;
    const minutes = (toMinutes(end) - toMinutes(start) + 1440) % 1440;
    if (minutes > 0) spans.push({ start, end, minutes });
  }
  return spans;
}
// A bullet that starts with a Jira key: "- IMAN-8121 (08:30-09:30): ...". Group 1 is the key, group 2 the rest.
export const TICKET_LINE = /^\s*[-*]\s*([A-Za-z][A-Za-z0-9]*-\d+)\b(.*)$/;

// A note's lines, whether the file uses LF or CRLF and whether or not it starts with a byte-order mark.
export function noteLines(content = '') { return content.replace(/^\uFEFF/, '').split(/\r?\n/); }
const byTicket = (a, b) => {
  const [aKey, aNumber] = a.ticket.split('-');
  const [bKey, bNumber] = b.ticket.split('-');
  return aKey.localeCompare(bKey) || Number(aNumber) - Number(bNumber);
};

function parseLooseRanges(text) {
  const spans = [];
  for (const match of text.matchAll(LOOSE_RANGE)) {
    const start = `${match[1]}:${match[2]}`;
    const end = `${match[3]}:${match[4]}`;
    if (!isQuarterHourTime(start) || !(isQuarterHourTime(end) || end === '24:00')) continue;
    // An end before the start runs past midnight: 22:45-00:00 is 75 minutes.
    const minutes = (toMinutes(end) - toMinutes(start) + 1440) % 1440;
    if (minutes > 0) spans.push({ start, end, minutes });
  }
  return spans;
}

// A span as [from, to] minutes of the day; `to` passes 1440 when the span runs past midnight.
const spanRange = ({ start, minutes }) => [toMinutes(start), toMinutes(start) + minutes];

function ticketLines(content = '') {
  const lines = [];
  for (const line of noteLines(content)) {
    const match = TICKET_LINE.exec(line);
    if (!match) continue;
    const ranges = /\(([^)]*)\)/.exec(match[2])?.[1] ?? '';
    const spans = parseLooseRanges(ranges);
    if (spans.length) lines.push({ ticket: match[1].toUpperCase(), spans });
  }
  return lines;
}

// Totals the time ranges on a note's ticket lines ("- IMAN-8121 (08:30-09:30, 10:00-11:00): ...") per
// ticket (overlapping or repeated time counts once), ordered by project then number. Lines with no time
// range, like the PR list, are skipped.
export function ticketHours(content = '') {
  const rangesByTicket = new Map();
  for (const { ticket, spans } of ticketLines(content)) {
    rangesByTicket.set(ticket, [...(rangesByTicket.get(ticket) || []), ...spans.map(spanRange)]);
  }
  return [...rangesByTicket].map(([ticket, ranges]) => ({ ticket, minutes: unionMinutes(ranges) })).sort(byTicket);
}

// Minutes covered by a set of [start, end] ranges, counting overlapping or repeated time once.
function unionMinutes(ranges) {
  let total = 0;
  let coveredTo = -1;
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (to <= coveredTo) continue;
    total += to - Math.max(from, coveredTo);
    coveredTo = to;
  }
  return total;
}

// Minutes of the day as HH:MM. 1440, the end of the day, reads 00:00.
const toTime = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// The parts of the worked spans that no ticket line in the note covers, in time order.
export function unaccountedSpans(workedSpans, content = '') {
  const ranges = ticketLines(content).flatMap(({ spans }) => spans)
    .map(spanRange).sort((a, b) => a[0] - b[0]);
  const gaps = [];
  for (const worked of workedSpans) {
    const end = endMinutes(worked.end);
    let cursor = toMinutes(worked.start);
    for (const [from, to] of ranges) {
      if (cursor >= end) break;
      if (to <= cursor) continue;
      if (from > cursor) gaps.push([cursor, Math.min(from, end)]);
      cursor = Math.max(cursor, to);
    }
    if (cursor < end) gaps.push([cursor, end]);
  }
  return gaps.filter(([from, to]) => to > from).map(([from, to]) => ({ start: toTime(from), end: toTime(to), minutes: to - from }));
}
export function toMinutes(value) { const [hours, minutes] = value.split(':').map(Number); return hours * 60 + minutes; }

// A worked span is kept on one day, so its end can be midnight: an end of 00:00 is the end of that day
// (minute 1440), which lets 22:45-00:00 count as 75 minutes.
export const MIDNIGHT = '00:00';
export function endMinutes(value) { return value === MIDNIGHT ? 1440 : toMinutes(value); }
export function formatDuration(totalMinutes) { return `${(totalMinutes / 60).toFixed(2)}h`; }

// The draft as separate blocks: one per day plus the weekly total. A day carries its note, the ticket
// hours found in that note, and the "worked" line built from the hours entered. createDraft joins them.
export function draftSections(notes, workDays) {
  const notesByDate = new Map(notes.map((note) => [note.date, note]));
  const days = workDays.map(({ date, spans }) => {
    const total = spans.reduce((sum, span) => sum + span.minutes, 0);
    const spanLabel = spans.map(({ start, end }) => `${start}-${end}`).join(', ');
    const note = notesByDate.get(date)?.content.trim() ?? '';
    const tickets = ticketHours(note);
    return {
      date,
      note,
      tickets,
      gaps: unaccountedSpans(spans, note),
      trackedMinutes: tickets.reduce((sum, item) => sum + item.minutes, 0),
      worked: `**${formatDuration(total)} worked${spanLabel ? ` (${spanLabel})` : ''}**`,
      workedLabel: `${formatDuration(total)} worked${spans.length ? ` (${spans.map(({ start, end }) => `${start}–${end}`).join(', ')})` : ''}`,
    };
  });
  const weekTotal = workDays.flatMap(({ spans }) => spans).reduce((sum, span) => sum + span.minutes, 0);
  return { days, total: `## Weekly total\n\n**${formatDuration(weekTotal)}**` };
}

export function createDraft(notes, workDays) {
  const { days, total } = draftSections(notes, workDays);
  const dayRows = days.map((day) => `*${day.date}*\n\n${day.note ? `${day.note}\n\n` : ''}${day.worked}`).join('\n\n---\n\n');
  return `${dayRows || '_No days in this week._'}\n\n${total}\n`;
}
