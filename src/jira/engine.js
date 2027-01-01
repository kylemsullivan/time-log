import { createHash } from 'node:crypto';
import { planNotes, reconcile } from '../lib/worklogs.js';
import { findNotes } from './notes.js';

// The steps of a Jira run, shared by the command (cli/) and the app's main process (electron/):
// read the notes into a plan, check the plan against Jira, add what is missing. Nothing here prints, and
// nothing here knows where the credentials came from: the caller builds the client and passes it in.

const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Reads the notes in the range and plans one worklog per ticket per day. Contacts nothing.
export async function readPlan({ directory, from, to, noteZone, jiraZone }) {
  const notes = await findNotes(directory, from, to);
  return { notes, plan: planNotes(notes, { noteZone, jiraZone }) };
}

// Jira would not say who is signed in, so nothing else was asked of it.
export class SignInError extends Error {
  constructor(message) { super(message); this.name = 'SignInError'; }
}

// Asks Jira who is signed in, then reads each planned worklog's ticket and decides what a run would do:
// `items` are { worklog, status: 'add' | 'skip' | 'conflict' | 'failed', existingSeconds?, detail? }.
export async function checkPlan(plan, { client }) {
  let me;
  try { me = await client.myself(); } catch (error) { throw new SignInError(`Could not sign in to Jira. ${error.message}`); }
  if (!me?.accountId) throw new SignInError('Jira did not say who you are (no accountId). Nothing was sent.');
  const items = [];
  for (const worklog of plan.worklogs) {
    try { items.push({ worklog, ...reconcile(worklog, await client.listWorklogs(worklog), { accountId: me.accountId, noteZone: plan.noteZone }) }); } catch (error) {
      items.push({ worklog, status: 'failed', detail: error.message });
    }
  }
  return { me, items };
}

// Adds one worklog. If the request fails in a way where it may still have been saved, reads the ticket's
// worklogs before deciding, so a retry can never double-log.
export async function submitWorklog(worklog, { client, accountId, noteZone, sleep = defaultSleep, attempts = 3 }) {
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

// Adds every item whose status is `add`, one at a time, updating each item in place. Never edits or deletes.
export async function addMissing(items, { client, accountId, noteZone, sleep = defaultSleep, onItem }) {
  for (const item of items) {
    if (item.status !== 'add') continue;
    Object.assign(item, await submitWorklog(item.worklog, { client, accountId, noteZone, sleep }));
    onItem?.(item);
  }
  return items;
}

export const countStatus = (items, status) => items.filter((item) => item.status === status).length;

// Identifies exactly what a run would send and where, so an add can refuse when anything changed since the
// check the person looked at. Holds no credential.
export function planFingerprint(plan, { baseUrl, email }) {
  const worklogs = plan.worklogs.map(({ date, ticket, timeSpentSeconds, started, comment }) => [date, ticket, timeSpentSeconds, started, comment]);
  return createHash('sha256').update(JSON.stringify({ baseUrl, email, noteZone: plan.noteZone, jiraZone: plan.jiraZone, worklogs })).digest('hex');
}
