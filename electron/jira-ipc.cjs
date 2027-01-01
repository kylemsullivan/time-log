const path = require('node:path');
const fs = require('node:fs/promises');

// Jira in the app: the settings, the check against Jira and the add. All of it runs here, in the main
// process. The page sends only the week it is showing; this code reads the notes from the saved folder,
// builds the plan and makes the calls, so the page never holds the API token and never chooses a URL or a
// request body. The token is read from the keychain when a call is about to be made and is never returned.
//
// Everything that reaches outside is passed in (`exec` for the keychain, `fetch` for Jira), so tests use
// stand-ins. With no `exec` there is no keychain, and so no token.

const WEEK_START = /^\d{4}-\d{2}-\d{2}$/;
const problem = (status, message, extra = {}) => ({ status, message, ...extra });

function weekRange(weekStart) {
  if (typeof weekStart !== 'string' || !WEEK_START.test(weekStart)) return null;
  const start = new Date(`${weekStart}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== weekStart) return null;
  return { from: weekStart, to: new Date(start.getTime() + 6 * 86_400_000).toISOString().slice(0, 10) };
}

function registerJiraIpc({ ipcMain, userData, exec, fetch, sleep, now = Date.now, platform = process.platform, loadJira = () => import('../src/jira/index.js') }) {
  let busy = false;
  // The last check the page was shown. An add is refused unless it names this check and nothing has changed.
  let lastCheck = null;

  const settingsFile = () => path.join(userData(), 'jira-settings.json');
  const keychainFor = (jira) => jira.createKeychain({ exec, platform });

  async function notesDirectory() {
    try { return JSON.parse(await fs.readFile(path.join(userData(), 'notes-directory.json'), 'utf8')).directory || null; } catch { return null; }
  }

  // What the page may know: the settings, and whether a token is saved. Never the token.
  async function describe(jira) {
    const saved = await jira.readAppSettings(settingsFile());
    const keychain = keychainFor(jira);
    let hasToken = false;
    let tokenError = '';
    try { hasToken = await keychain.has(); } catch (error) { tokenError = error.message; }
    return {
      ...saved,
      hasToken,
      tokenError,
      canStoreToken: keychain.available,
      keychainItem: keychain.service,
      defaults: { noteZone: jira.DEFAULT_NOTE_ZONE, jiraZone: jira.DEFAULT_JIRA_ZONE },
      ready: Boolean(saved.baseUrl && saved.email && hasToken),
    };
  }

  // The client for the saved site, with the app's two sources in order: its settings, then the keychain.
  async function connect(jira) {
    const saved = await jira.readAppSettings(settingsFile());
    const { values, missing } = await jira.resolveFields(['baseUrl', 'email', 'token'], [{ name: 'the app settings', read: () => saved }, jira.keychainSource(keychainFor(jira))]);
    if (missing.length) return { problem: problem('not-ready', 'Add your Jira site, email and API token in Jira Settings first.') };
    const noteZone = saved.noteZone || jira.DEFAULT_NOTE_ZONE;
    const jiraZone = saved.jiraZone || jira.DEFAULT_JIRA_ZONE;
    const client = jira.createJiraClient({ baseUrl: values.baseUrl, email: values.email, token: values.token, noteZone, fetch, sleep, now });
    return { client, site: { baseUrl: values.baseUrl, email: values.email }, noteZone, jiraZone };
  }

  // The plan for the week, read from disk now. `stop` is set when there is nothing that could be sent.
  async function planWeek(jira, weekStart, { noteZone, jiraZone }) {
    const range = weekRange(weekStart);
    if (!range) return { stop: problem('error', 'That is not a week.') };
    const directory = await notesDirectory();
    if (!directory) return { stop: problem('error', 'Choose your notes folder first.') };
    let plan;
    try { ({ plan } = await jira.readPlan({ directory, ...range, noteZone, jiraZone })); } catch (error) {
      return { stop: problem('error', `Could not read the notes folder ${directory}: ${error.message}`) };
    }
    if (plan.errors.length) return { stop: problem('note-errors', 'Fix the notes first. Nothing was sent to Jira.', { errors: plan.errors.map(jira.formatError) }) };
    if (!plan.worklogs.length) return { stop: problem('empty', "No ticket lines with time in this week's notes.") };
    return { plan };
  }

  // The plan as the page shows it: each day's worklogs with what the run found or did, and what was left out.
  function report(jira, plan, items) {
    const byWorklog = new Map(items.map((item) => [item.worklog, item]));
    const days = plan.days.filter((day) => day.worklogs.length || day.skipped.length).map((day) => ({
      date: day.date,
      minutes: day.minutes,
      skipped: day.skipped,
      worklogs: day.worklogs.map((worklog) => {
        const { status, existingSeconds = 0, detail = '' } = byWorklog.get(worklog);
        return { ticket: worklog.ticket, minutes: worklog.minutes, startedTime: worklog.startedTime, comment: worklog.comment, status, existingSeconds, detail };
      }),
    }));
    const counts = Object.fromEntries(['add', 'added', 'skip', 'conflict', 'failed'].map((status) => [status, jira.countStatus(items, status)]));
    return { days, counts, addMinutes: items.filter((item) => item.status === 'add').reduce((sum, item) => sum + item.worklog.minutes, 0) };
  }

  // One Jira run at a time. A failure, such as Jira refusing the sign-in, reaches the page as a message.
  const exclusive = (run) => async (event, input) => {
    if (busy) return problem('busy', 'A Jira run is already in progress.');
    busy = true;
    try { return await run(await loadJira(), input ?? {}, event); } catch (error) {
      return problem('error', error?.message || 'Something went wrong talking to Jira.');
    } finally { busy = false; }
  };

  ipcMain.handle('jira:get-settings', async () => describe(await loadJira()));

  ipcMain.handle('jira:save-settings', async (_event, input = {}) => {
    const jira = await loadJira();
    const { values, errors } = jira.validateSettings(input);
    const token = typeof input.token === 'string' ? input.token.trim() : '';
    const keychain = keychainFor(jira);
    if (token && !keychain.available) errors.token = 'This app can only save a token in the macOS keychain.';
    if (Object.keys(errors).length) return { ok: false, errors };
    if (token) { try { await keychain.save(token); } catch (error) { return { ok: false, errors: { token: error.message } }; } }
    await jira.writeAppSettings(settingsFile(), values);
    lastCheck = null;
    return { ok: true, settings: await describe(jira) };
  });

  ipcMain.handle('jira:remove-token', async () => {
    const jira = await loadJira();
    try { await keychainFor(jira).remove(); } catch (error) { return { ok: false, message: error.message }; }
    lastCheck = null;
    return { ok: true, settings: await describe(jira) };
  });

  // Signs in with the saved settings and says who Jira thinks this is. Reads one thing; changes nothing.
  ipcMain.handle('jira:test', exclusive(async (jira) => {
    const connection = await connect(jira);
    if (connection.problem) return connection.problem;
    let me;
    try { me = await connection.client.myself(); } catch (error) { return problem('error', `Could not sign in to Jira. ${error.message}`); }
    if (!me?.accountId) return problem('error', 'Jira did not say who you are (no accountId).');
    return { status: 'connected', name: me.displayName || connection.site.email, profileZone: me.timeZone || '', jiraZone: connection.jiraZone };
  }));

  // Reads what is already logged for each planned worklog. Writes nothing.
  ipcMain.handle('jira:check', exclusive(async (jira, { weekStart }) => {
    lastCheck = null;
    const connection = await connect(jira);
    if (connection.problem) return connection.problem;
    const { plan, stop } = await planWeek(jira, weekStart, connection);
    if (stop) return stop;
    const { me, items } = await jira.checkPlan(plan, { client: connection.client });
    const warnings = [...plan.warnings];
    if (me.timeZone && me.timeZone !== connection.jiraZone) warnings.push(`Your Jira profile time zone is ${me.timeZone}, not ${connection.jiraZone}. Change the Jira time zone in Jira Settings if that is right.`);
    const fingerprint = jira.planFingerprint(plan, connection.site);
    lastCheck = { weekStart, fingerprint };
    return { status: 'checked', fingerprint, site: connection.site.baseUrl, account: me.displayName || connection.site.email, warnings, ...report(jira, plan, items) };
  }));

  // Adds the worklogs that are missing. Only after a check of the same week, and only if the notes and the
  // settings are still what that check saw. Jira is read again first, so running it twice adds nothing twice.
  ipcMain.handle('jira:add', exclusive(async (jira, { weekStart, fingerprint }, event) => {
    const stale = problem('stale', 'Check against Jira again before adding.');
    if (!lastCheck || !fingerprint || lastCheck.weekStart !== weekStart || lastCheck.fingerprint !== fingerprint) return stale;
    lastCheck = null;
    const connection = await connect(jira);
    if (connection.problem) return connection.problem;
    const { plan, stop } = await planWeek(jira, weekStart, connection);
    if (stop) return stop;
    if (jira.planFingerprint(plan, connection.site) !== fingerprint) return problem('stale', 'The notes or the Jira settings changed since the check, so nothing was added. Check again.');
    const { me, items } = await jira.checkPlan(plan, { client: connection.client });
    await jira.addMissing(items, {
      client: connection.client,
      accountId: me.accountId,
      noteZone: connection.noteZone,
      sleep,
      onItem: (item) => { try { event?.sender?.send('jira:progress', { date: item.worklog.date, ticket: item.worklog.ticket, status: item.status }); } catch { /* the window was closed; the run carries on */ } },
    });
    return { status: 'done', site: connection.site.baseUrl, account: me.displayName || connection.site.email, warnings: plan.warnings, ...report(jira, plan, items) };
  }));
}

module.exports = { registerJiraIpc };
