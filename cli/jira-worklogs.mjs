#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { DateTime } from 'luxon';
import { formatDuration } from '../src/lib/time-log.js';
import { DEFAULT_JIRA_ZONE, DEFAULT_NOTE_ZONE, formatError, isValidZone, NOTE_FILE, planNotes, reconcile } from '../src/lib/worklogs.js';
import { createJiraClient } from './jira-client.mjs';

// Submits the ticket time in Obsidian daily notes to Jira as worklogs. A dry run unless --submit is given.
// Exit codes: 0 done, 1 something failed while talking to Jira, 2 the notes or the setup need fixing.

const HELP = `Usage: npm run jira -- [folder] [options]

Plans one Jira worklog per ticket per day from the "# Tasks" section of daily notes (YYYY-MM-DD.md).
Prints the plan and sends nothing unless --submit is given.

  folder, --notes <dir>   Notes folder. Default: the folder chosen in the Time Log app.
  --from <YYYY-MM-DD>     First date. Default: Monday of this week.
  --to <YYYY-MM-DD>       Last date. Default: Sunday of this week, or today when only --from is given.
  --offline               Check the notes and print the plan without contacting Jira.
  --submit                Add the worklogs that are missing. Never edits or deletes.
  --note-zone <zone>      Time zone of the times in the notes. Default: TIME_LOG_NOTE_ZONE or ${DEFAULT_NOTE_ZONE}.
  --jira-zone <zone>      Time zone of your Jira profile. Default: TIME_LOG_JIRA_ZONE or ${DEFAULT_JIRA_ZONE}.
  -h, --help              Show this help.

Environment: JIRA_BASE_URL (https://your-site.atlassian.net), JIRA_EMAIL, JIRA_API_TOKEN.
Setup, note format and safety rules: docs/jira-worklogs.md and docs/note-format.md.`;

const OPTIONS = {
  notes: { type: 'string' },
  from: { type: 'string' },
  to: { type: 'string' },
  offline: { type: 'boolean', default: false },
  submit: { type: 'boolean', default: false },
  'note-zone': { type: 'string' },
  'jira-zone': { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
};

class UsageError extends Error {}

// Where the Electron app keeps its settings, so the CLI can default to the same notes folder.
function appDataDirectory(env) {
  if (env.TIME_LOG_USER_DATA) return env.TIME_LOG_USER_DATA;
  const home = env.HOME || os.homedir();
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Time Log');
  if (process.platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Time Log');
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Time Log');
}

async function savedNotesDirectory(env) {
  try { return JSON.parse(await fs.readFile(path.join(appDataDirectory(env), 'notes-directory.json'), 'utf8')).directory || null; } catch { return null; }
}

// Dated notes in the range, from the folder and its subfolders (dot folders skipped, as in the app).
async function findNotes(directory, from, to) {
  const found = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory() && !entry.name.startsWith('.')) found.push(...await findNotes(fullPath, from, to));
    else if (entry.isFile() && NOTE_FILE.test(entry.name)) {
      const date = entry.name.slice(0, 10);
      if (date >= from && date <= to) found.push({ date, name: entry.name, path: fullPath, content: await fs.readFile(fullPath, 'utf8') });
    }
  }
  return found;
}

function readDate(value, flag) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !DateTime.fromISO(value).isValid) throw new UsageError(`${flag} must be a date like 2026-12-15, not "${value}".`);
  return value;
}

async function readOptions(argv, env, now) {
  let parsed;
  try { parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }); } catch (error) { throw new UsageError(error.message); }
  const { values, positionals } = parsed;
  if (values.help) return { help: true };
  if (positionals.length > 1) throw new UsageError('Give one notes folder.');
  if (values.submit && values.offline) throw new UsageError('--submit and --offline cannot be used together.');
  const noteZone = values['note-zone'] || env.TIME_LOG_NOTE_ZONE || DEFAULT_NOTE_ZONE;
  const jiraZone = values['jira-zone'] || env.TIME_LOG_JIRA_ZONE || DEFAULT_JIRA_ZONE;
  for (const zone of [noteZone, jiraZone]) if (!isValidZone(zone)) throw new UsageError(`Unknown time zone "${zone}". Use a name like America/Detroit.`);
  if (values.to && !values.from) throw new UsageError('Give --from along with --to.');
  const today = DateTime.fromMillis(now(), { zone: noteZone });
  const from = values.from ? readDate(values.from, '--from') : today.startOf('week').toISODate();
  let to;
  if (values.to) to = readDate(values.to, '--to');
  else if (values.from) to = today.toISODate() > from ? today.toISODate() : from;
  else to = today.startOf('week').plus({ days: 6 }).toISODate();
  if (to < from) throw new UsageError(`--to (${to}) is before --from (${from}).`);
  const notes = values.notes || positionals[0] || await savedNotesDirectory(env);
  if (!notes) throw new UsageError('No notes folder. Pass one, or choose it in the Time Log app first.');
  return { ...values, notes: path.resolve(notes), from, to, noteZone, jiraZone };
}

const hours = (seconds) => formatDuration(seconds / 60);
const STATUS_WIDTH = 'not a ticket'.length;
const STATUS_NOTES = {
  skip: () => 'already logged',
  conflict: (item) => `Jira already has ${hours(item.existingSeconds)} from you; left alone`,
  failed: (item) => item.detail,
  added: (item) => item.detail,
};

function printPlan(plan, items, print) {
  const byWorklog = new Map(items.map((item) => [item.worklog, item]));
  for (const day of plan.days) {
    if (!day.worklogs.length && !day.skipped.length) continue;
    print('');
    print(`${day.date} ${DateTime.fromISO(day.date).toFormat('ccc')}  ${formatDuration(day.minutes)}`);
    for (const worklog of day.worklogs) {
      const item = byWorklog.get(worklog);
      const note = STATUS_NOTES[item.status]?.(item);
      print(`  ${item.status.padEnd(STATUS_WIDTH)} ${worklog.ticket.padEnd(11)} ${formatDuration(worklog.minutes).padStart(6)}  from ${worklog.startedTime}  ${worklog.comment}${note ? `  [${note}]` : ''}`);
    }
    for (const line of day.skipped) print(`  ${'not a ticket'.padEnd(STATUS_WIDTH)} ${line.text}`);
  }
  if (plan.warnings.length) {
    print('');
    print('Warnings:');
    for (const warning of plan.warnings) print(`  ${warning}`);
  }
}

// Adds one worklog. If the request fails in a way where it may still have been saved, reads the ticket's
// worklogs before deciding, so a retry can never double-log.
export async function submitWorklog(worklog, { client, accountId, noteZone, sleep, attempts = 3 }) {
  for (let attempt = 1; ; attempt += 1) {
    try { await client.addWorklog(worklog); return { status: 'added' }; } catch (error) {
      if (!error.uncertain) return { status: 'failed', detail: error.message };
      let check;
      try { check = reconcile(worklog, await client.listWorklogs(worklog), { accountId, noteZone }); } catch (readError) {
        return { status: 'failed', detail: `${error.message}. Could not confirm whether it was saved (${readError.message}). Check Jira before running again.` };
      }
      if (check.status === 'skip') return { status: 'added', detail: `saved, confirmed after: ${error.message}` };
      if (check.status === 'conflict') return { status: 'conflict', existingSeconds: check.existingSeconds };
      if (attempt >= attempts) return { status: 'failed', detail: `${error.message} (after ${attempts} attempts; nothing was saved)` };
      await sleep(1000 * 2 ** (attempt - 1));
    }
  }
}

const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export async function run({ argv = [], env = {}, print = console.log, printError = console.error, fetch = globalThis.fetch, sleep = defaultSleep, now = Date.now } = {}) {
  let options;
  try { options = await readOptions(argv, env, now); } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    printError(error.message);
    printError('Run with --help for usage.');
    return 2;
  }
  if (options.help) { print(HELP); return 0; }
  const { noteZone, jiraZone } = options;

  let notes;
  try { notes = await findNotes(options.notes, options.from, options.to); } catch (error) {
    printError(`Could not read the notes folder ${options.notes}: ${error.message}`);
    return 2;
  }
  const plan = planNotes(notes, { noteZone, jiraZone });
  print(`Notes: ${options.notes}`);
  print(`Dates: ${options.from} to ${options.to} (${notes.length} note${notes.length === 1 ? '' : 's'}). Times are ${noteZone}; Jira profile is ${jiraZone}.`);

  if (plan.errors.length) {
    printError('');
    printError(`${plan.errors.length} problem${plan.errors.length === 1 ? '' : 's'} in the notes. Nothing was sent to Jira.`);
    for (const error of plan.errors) printError(`  ${formatError(error).replace('\n', '\n  ')}`);
    return 2;
  }

  if (options.offline) {
    printPlan(plan, plan.worklogs.map((worklog) => ({ worklog, status: 'planned' })), print);
    print('');
    print(`Offline check: ${plan.worklogs.length} worklog${plan.worklogs.length === 1 ? '' : 's'} planned, ${hours(plan.worklogs.reduce((sum, worklog) => sum + worklog.timeSpentSeconds, 0))}. Jira was not contacted.`);
    return 0;
  }

  const missing = ['JIRA_BASE_URL', 'JIRA_EMAIL', 'JIRA_API_TOKEN'].filter((name) => !env[name]);
  if (missing.length) {
    printError(`Set ${missing.join(', ')} first (see docs/jira-worklogs.md), or use --offline to check the notes only.`);
    return 2;
  }
  let client;
  try { client = createJiraClient({ baseUrl: env.JIRA_BASE_URL, email: env.JIRA_EMAIL, token: env.JIRA_API_TOKEN, noteZone, fetch, sleep, now }); } catch (error) {
    printError(error.message);
    return 2;
  }

  let me;
  try { me = await client.myself(); } catch (error) {
    printError(`Could not sign in to Jira. ${error.message}`);
    return 1;
  }
  if (!me?.accountId) { printError('Jira did not say who you are (no accountId). Nothing was sent.'); return 1; }
  if (me.timeZone && me.timeZone !== jiraZone) plan.warnings.push(`Your Jira profile time zone is ${me.timeZone}, not ${jiraZone}. Pass --jira-zone ${me.timeZone} if that is right.`);

  const items = [];
  for (const worklog of plan.worklogs) {
    try { items.push({ worklog, ...reconcile(worklog, await client.listWorklogs(worklog), { accountId: me.accountId, noteZone }) }); } catch (error) {
      items.push({ worklog, status: 'failed', detail: error.message });
    }
  }
  printPlan(plan, items, print);
  const count = (status) => items.filter((item) => item.status === status).length;

  if (!options.submit) {
    print('');
    print(`Dry run: ${count('add')} to add, ${count('skip')} already logged, ${count('conflict')} conflicting, ${count('failed')} failed. Nothing was sent. Add --submit to write.`);
    return count('failed') ? 1 : 0;
  }

  print('');
  for (const item of items) {
    if (item.status !== 'add') continue;
    Object.assign(item, await submitWorklog(item.worklog, { client, accountId: me.accountId, noteZone, sleep }));
    const note = STATUS_NOTES[item.status]?.(item);
    print(`${item.status.padEnd(STATUS_WIDTH)} ${item.worklog.date} ${item.worklog.ticket} ${formatDuration(item.worklog.minutes)}${note ? `  [${note}]` : ''}`);
  }
  print('');
  print(`Done: ${count('added')} added, ${count('skip')} skipped, ${count('conflict')} conflicting, ${count('failed')} failed.`);
  return count('failed') ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run({ argv: process.argv.slice(2), env: process.env });
}
