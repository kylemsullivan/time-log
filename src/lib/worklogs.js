import { DateTime, IANAZone } from 'luxon';
import { noteLines, TICKET_LINE, toMinutes } from './time-log.js';

// Turns daily notes into Jira worklogs and the exact requests that would create them. Everything here is
// pure: src/jira sends the requests (for the command and the app's main process), and the app's window
// shows them. Unlike the review panel's lenient ticketHours, this parser refuses anything it would have to
// guess at.

export const DEFAULT_NOTE_ZONE = 'America/Detroit';
export const DEFAULT_JIRA_ZONE = 'America/Chicago';
export const NOTE_FILE = /^\d{4}-\d{2}-\d{2}\.md$/;
export const isValidZone = (zone) => typeof zone === 'string' && IANAZone.isValidZone(zone);

const HEADING = /^#{1,6}\s/;
const TASKS_HEADING = /^#{1,6}\s+Tasks\s*$/i;
const BLANK_BULLET = /^\s*[-*]?\s*$/;
const RANGE = /^(\d\d):(\d\d)[–-](\d\d):(\d\d)$/;
const RANGE_FORM = '(08:30–09:00, 10:00–11:00)';
const DAY = 1440;

// The blocks inside a ticket line's parentheses. The only accepted form is RANGE_FORM: ranges joined by a
// comma and one space, no other spaces. An end before the start runs past midnight.
function parseBlocks(group) {
  const blocks = [];
  for (const part of group.split(', ')) {
    const match = RANGE.exec(part);
    if (!match) return { error: `has no usable time: write the ranges exactly like ${RANGE_FORM}` };
    const [startHour, startMinute, endHour, endMinute] = match.slice(1).map(Number);
    const start = `${match[1]}:${match[2]}`;
    const end = `${match[3]}:${match[4]}`;
    if (startHour > 23 || startMinute > 59 || endMinute > 59 || (endHour > 23 && end !== '24:00')) return { error: `has a time that does not exist (${part})` };
    if (startMinute % 15 || endMinute % 15) return { error: `has a block that is not a multiple of 15 minutes (${part})` };
    const from = toMinutes(start);
    const minutes = (toMinutes(end) - from + DAY) % DAY;
    if (!minutes) return { error: `has a block that starts and ends at the same time (${part})` };
    blocks.push({ start, end, minutes, from, to: from + minutes });
  }
  return { blocks };
}

// Reads a note's "# Tasks" section. Top-level bullets that start with a ticket key become entries; every
// other line is reported as skipped, except blank lines and bare "-" bullets. Problems are collected, not thrown.
export function parseTasks(content = '') {
  const entries = [];
  const skipped = [];
  const errors = [];
  let inTasks = false;
  noteLines(content).forEach((text, index) => {
    const line = index + 1;
    if (HEADING.test(text)) { inTasks = TASKS_HEADING.test(text); return; }
    if (!inTasks || BLANK_BULLET.test(text)) return;
    const ticket = /^[-*]/.test(text) ? TICKET_LINE.exec(text) : null;
    if (!ticket) { skipped.push({ line, text: text.trim().replace(/^[-*]\s*/, '') }); return; }
    const fail = (message) => errors.push({ line, text: text.trim(), message: `${ticket[1].toUpperCase()} ${message}` });
    const rest = /^\s*\(([^)]*)\)(.*)$/.exec(ticket[2]);
    if (!rest) { fail(`has no usable time: put the ranges straight after the ticket, like "${ticket[1].toUpperCase()} ${RANGE_FORM}: what you did"`); return; }
    const { blocks, error } = parseBlocks(rest[1]);
    if (error) { fail(error); return; }
    const description = /^:\s+(\S.*)$/.exec(rest[2])?.[1].trim();
    if (!description) { fail('is missing a description: add ": what you did" after the time ranges'); return; }
    entries.push({ line, ticket: ticket[1].toUpperCase(), blocks, description });
  });
  return { entries, skipped, errors };
}

const blockLabel = ({ start, end }) => `${start}–${end}`;

// Any two ticket blocks on the same day that share time, whether or not they are on the same ticket.
function overlapErrors(entries) {
  const blocks = entries.flatMap((entry) => entry.blocks.map((block) => ({ ...block, entry }))).sort((a, b) => a.from - b.from || a.to - b.to);
  const errors = [];
  let latest = null;
  for (const block of blocks) {
    if (latest && block.from < latest.to) {
      errors.push({ line: block.entry.line, text: '', message: `${block.entry.ticket} ${blockLabel(block)} overlaps ${latest.entry.ticket} ${blockLabel(latest)}` });
    }
    if (!latest || block.to > latest.to) latest = block;
  }
  return errors;
}

const atNoteTime = (date, time, zone) => DateTime.fromISO(`${date}T${time}`, { zone });
// Jira's timestamp form, for example 2026-12-15T08:30:00.000-0500.
const jiraTimestamp = (dateTime) => dateTime.toFormat("yyyy-MM-dd'T'HH:mm:ss.SSSZZZ");

// One worklog per ticket: its blocks summed, its distinct descriptions joined, and `started` set to the first
// block that is still on the note's date in the Jira profile zone.
function buildWorklog(date, ticket, entries, { noteZone, jiraZone }) {
  const blocks = entries.flatMap((entry) => entry.blocks).sort((a, b) => a.from - b.from);
  const minutes = blocks.reduce((sum, block) => sum + block.minutes, 0);
  const starts = blocks.map((block) => ({ block, at: atNoteTime(date, block.start, noteZone) }));
  const onDate = starts.find(({ at }) => at.setZone(jiraZone).toISODate() === date);
  const first = onDate ?? starts[0];
  const warnings = onDate ? [] : [`${date} ${ticket}: no block falls on ${date} in ${jiraZone}. Using ${first.block.start}, which Jira will show on ${first.at.setZone(jiraZone).toISODate()}.`];
  return {
    date,
    ticket,
    minutes,
    timeSpentSeconds: minutes * 60,
    blocks: blocks.map(({ start, end, minutes: length }) => ({ start, end, minutes: length })),
    comment: [...new Set(entries.map((entry) => entry.description))].join('; '),
    started: jiraTimestamp(first.at),
    startedTime: first.block.start,
    warnings,
  };
}

// A time the note zone skips on that date (the hour lost when clocks go forward) cannot be logged.
function missingTimeErrors(date, entries, noteZone) {
  const errors = [];
  for (const entry of entries) {
    for (const block of entry.blocks) {
      const times = block.to <= DAY && block.end !== '24:00' ? [block.start, block.end] : [block.start];
      const missing = times.find((time) => atNoteTime(date, time, noteZone).toFormat('HH:mm') !== time);
      if (missing) errors.push({ line: entry.line, text: '', message: `${entry.ticket} uses ${missing}, which does not exist on ${date} in ${noteZone}` });
    }
  }
  return errors;
}

function planDay(note, zones) {
  const { date } = note;
  const { entries, skipped, errors } = parseTasks(note.content);
  if (!DateTime.fromISO(date, { zone: zones.noteZone }).isValid) errors.push({ line: 0, text: '', message: `${date} is not a real date` });
  if (!errors.length) errors.push(...overlapErrors(entries), ...missingTimeErrors(date, entries, zones.noteZone));
  const file = note.path ?? note.name ?? `${date}.md`;
  const located = errors.map((error) => ({ ...error, date, file }));
  if (located.length) return { date, file, skipped, worklogs: [], minutes: 0, errors: located };
  const byTicket = new Map();
  for (const entry of entries) byTicket.set(entry.ticket, [...(byTicket.get(entry.ticket) ?? []), entry]);
  const worklogs = [...byTicket].map(([ticket, ticketEntries]) => buildWorklog(date, ticket, ticketEntries, zones));
  return { date, file, skipped, worklogs, minutes: worklogs.reduce((sum, worklog) => sum + worklog.minutes, 0), errors: [] };
}

// Plans every note given: { days, worklogs, warnings, errors }. `notes` are { date, content, name?, path? }.
// A non-empty `errors` means nothing may be submitted (rule: stop, and submit nothing).
export function planNotes(notes, { noteZone = DEFAULT_NOTE_ZONE, jiraZone = DEFAULT_JIRA_ZONE } = {}) {
  if (!isValidZone(noteZone)) throw new Error(`Unknown time zone "${noteZone}".`);
  if (!isValidZone(jiraZone)) throw new Error(`Unknown time zone "${jiraZone}".`);
  const byDate = new Map();
  for (const note of notes) {
    if (note.name && !NOTE_FILE.test(note.name)) continue;
    byDate.set(note.date, [...(byDate.get(note.date) ?? []), note]);
  }
  const days = [];
  const errors = [];
  for (const [date, sameDate] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
    if (sameDate.length > 1) {
      const files = sameDate.map((note) => note.path ?? note.name);
      errors.push({ date, file: files[0], line: 0, text: '', message: `${date} has ${sameDate.length} files (${files.join(', ')}). Keep one.` });
      continue;
    }
    const day = planDay(sameDate[0], { noteZone, jiraZone });
    errors.push(...day.errors);
    days.push(day);
  }
  const worklogs = days.flatMap((day) => day.worklogs);
  return { days, worklogs, warnings: worklogs.flatMap((worklog) => worklog.warnings), errors, noteZone, jiraZone };
}

export function formatError({ file, line, message, text }) {
  return `${file}${line ? `:${line}` : ''}: ${message}${text ? `\n    ${text}` : ''}`;
}

// A worklog comment as Atlassian Document Format: one paragraph, with `backtick spans` as inline code.
export function commentToAdf(comment) {
  const content = [];
  let last = 0;
  for (const match of comment.matchAll(/`([^`]+)`/g)) {
    if (match.index > last) content.push({ type: 'text', text: comment.slice(last, match.index) });
    content.push({ type: 'text', text: match[1], marks: [{ type: 'code' }] });
    last = match.index + match[0].length;
  }
  if (last < comment.length) content.push({ type: 'text', text: comment.slice(last) });
  return { version: 1, type: 'doc', content: [{ type: 'paragraph', content }] };
}

const API = '/rest/api/3';
const ACCEPT = { Accept: 'application/json' };

export function myselfRequest() { return { method: 'GET', path: `${API}/myself`, headers: ACCEPT }; }

// Reads one page of a ticket's worklogs around the note's date. The window is a millisecond wider than the
// day at its start because the docs don't say whether the bounds are inclusive; matchingSeconds decides.
export function listWorklogsRequest({ ticket, date }, { noteZone = DEFAULT_NOTE_ZONE, startAt = 0 } = {}) {
  const dayStart = DateTime.fromISO(date, { zone: noteZone }).startOf('day');
  const query = { startAt, startedAfter: dayStart.toMillis() - 1, startedBefore: dayStart.plus({ days: 1 }).startOf('day').toMillis() };
  return { method: 'GET', path: `${API}/issue/${ticket}/worklog`, query, headers: ACCEPT };
}

// Adds the worklog. No adjustEstimate parameter, so Jira applies its default ("auto").
export function addWorklogRequest({ ticket, timeSpentSeconds, started, comment }) {
  return {
    method: 'POST',
    path: `${API}/issue/${ticket}/worklog`,
    headers: { ...ACCEPT, 'Content-Type': 'application/json' },
    body: { timeSpentSeconds, started, comment: commentToAdf(comment) },
  };
}

export function requestUrl({ path, query }, baseUrl) {
  const search = query ? `?${new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]))}` : '';
  return `${baseUrl.replace(/\/+$/, '')}${path}${search}`;
}

// A request as text for reading and copying. The credential is never part of it.
export function formatRequest(request, baseUrl = '{JIRA_BASE_URL}') {
  const headers = Object.entries({ Authorization: 'Basic <redacted>', ...request.headers }).map(([name, value]) => `${name}: ${value}`);
  const body = request.body ? `\n\n${JSON.stringify(request.body, null, 2)}` : '';
  return `${request.method} ${requestUrl(request, baseUrl)}\n${headers.join('\n')}${body}`;
}

// The calls a run would make for a plan, in the order a reader can follow: who am I, then for each worklog
// the read of what is already logged and the add that follows only when nothing is.
export function plannedCalls(plan) {
  const calls = [{ key: 'myself', title: 'Find my account', note: 'Once per run. Its accountId picks out my worklogs.', request: myselfRequest() }];
  for (const worklog of plan.worklogs) {
    const label = `${worklog.date} ${worklog.ticket}`;
    calls.push({ key: `${label} read`, title: `${label}: read existing worklogs`, note: 'Repeated with a higher startAt if Jira returns more than one page.', request: listWorklogsRequest(worklog, plan) });
    calls.push({ key: `${label} add`, title: `${label}: add worklog`, note: 'Sent only if I have no worklog on this ticket for this date.', request: addWorklogRequest(worklog) });
  }
  return calls;
}

// Seconds I have already logged on a ticket for a date: my accountId, started on that date in the note zone.
export function matchingSeconds(existing, { accountId, date, noteZone = DEFAULT_NOTE_ZONE }) {
  const mine = existing.filter((worklog) => worklog.author?.accountId === accountId
    && DateTime.fromISO(worklog.started, { setZone: true }).setZone(noteZone).toISODate() === date);
  return { count: mine.length, seconds: mine.reduce((sum, worklog) => sum + (worklog.timeSpentSeconds || 0), 0) };
}

// add: nothing logged yet. skip: the same total is already there. conflict: a different total is.
export function reconcile(worklog, existing, options) {
  const { count, seconds } = matchingSeconds(existing, { ...options, date: worklog.date });
  const status = !count ? 'add' : seconds === worklog.timeSpentSeconds ? 'skip' : 'conflict';
  return { status, existingSeconds: seconds };
}
