# Architecture

Time Log is an Electron app with a React renderer, plus a small Node command for Jira. The
logic lives in plain modules under `src/lib` that have no dependency on Electron or React, so
the app, the command and the tests all use the same code. The code that talks to Jira lives in
`src/jira`, which the app's main process and the command both run.

## The pieces

```text
┌────────────────────────── Electron ──────────────────────────┐
│                                                              │
│  Main process (electron/*.cjs)          Renderer (src/)      │
│  ┌─────────────────────────┐   IPC    ┌───────────────────┐  │
│  │ window, menus, dialogs  │◄────────►│ React UI (src/ui) │  │
│  │ reads the notes folder  │ preload  │ pure logic        │  │
│  │ spans-store ── spans.db │  bridge  │ (src/lib)         │  │
│  │ jira-ipc ───────────────┼──┐       └───────────────────┘  │
│  └─────────────────────────┘  │                              │
└───────────────────────────────┼──────────────────────────────┘
                                ▼
┌──────── npm run jira ────────┐    ┌──────── src/jira ────────┐
│ cli/jira-worklogs.mjs        │───►│ settings and keychain    │──► Jira Cloud REST API
│ options and printing         │    │ plan, check, add, client │
└──────────────────────────────┘    └──────────────────────────┘
```

| Part | Runs in | Can touch |
| --- | --- | --- |
| `electron/main.cjs`, `electron/jira-ipc.cjs` | Electron main process (Node) | The file system, native dialogs, the database, the keychain, Jira |
| `electron/preload.cjs` | An isolated bridge | Only the IPC channels it names |
| `src/ui`, `src/lib` | The renderer (a sandboxed browser page) | Nothing outside the page except through the bridge |
| `src/jira` | The main process or the command, never the renderer | The notes folder (read only), the keychain, Jira |
| `cli/` | Plain Node, no Electron | Whatever `src/jira` can, plus `.env` |

The renderer runs with `contextIsolation` on, `nodeIntegration` off and `sandbox` on. It cannot
read files or reach Node. Everything it needs from the machine goes through `window.timeLog`,
which the preload script defines.

## The bridge

| `window.timeLog` method | IPC channel | What the main process does |
| --- | --- | --- |
| `chooseNotesDirectory()` | `notes:directory` | Shows the folder picker and saves the choice to `notes-directory.json` |
| `getNotesDirectory()` | `notes:get-directory` | Returns the saved folder, or `null` |
| `listNoteDates(directory)` | `notes:list-dates` | Returns every date that has a Markdown note under the folder |
| `readWeekNotes({ directory, startDate, endDate })` | `notes:read-week` | Returns `{ name, path, date, content }` for notes in the range |
| `loadSpans()` | `spans:load` | Returns `{ date: [{ id, start, end }] }` from `spans.db` |
| `saveSpans(days)` | `spans:save` | Replaces the stored spans in one transaction |
| `exportFile({ defaultName, extension, content })` | `files:export` | Shows a save dialog and writes the file |
| `importFile()` | `files:import` | Shows an open dialog and returns `{ name, content }` (5 MB limit) |
| `onHistoryAction(callback)` | `history:action` (main to renderer) | Delivers Edit > Undo and Redo to the page |
| `getJiraSettings()` | `jira:get-settings` | Returns the site, email and zones, and whether a token is saved. Never the token. |
| `saveJiraSettings({ baseUrl, email, noteZone, jiraZone, token })` | `jira:save-settings` | Checks and saves the settings to `jira-settings.json`; a token, if given, goes to the keychain |
| `removeJiraToken()` | `jira:remove-token` | Deletes the keychain item |
| `testJira()` | `jira:test` | Signs in with the saved settings and returns the account name and profile time zone |
| `checkJira({ weekStart })` | `jira:check` | Reads the week's notes, plans, and asks Jira what is already logged. Writes nothing. |
| `addJiraWorklogs({ weekStart, fingerprint })` | `jira:add` | Adds the missing worklogs, if the plan still matches the check named by `fingerprint` |
| `onJiraProgress(callback)` | `jira:progress` (main to renderer) | Delivers each worklog's result as an add lands |

The main process decides which files are read: the renderer passes a folder it was given by the
picker and a date range, never an arbitrary file path to open. The same holds for Jira: the
renderer passes a week, never a URL, a request or a credential.

## Source layout

| Path | Contents |
| --- | --- |
| `electron/main.cjs` | Window, application menu, IPC handlers, notes folder reading, import and export dialogs |
| `electron/preload.cjs` | The `window.timeLog` bridge |
| `electron/spans-store.cjs` | SQLite persistence for worked spans, including the one-time `spans.json` import |
| `electron/jira-ipc.cjs` | The Jira IPC handlers: settings, test, check and add, with one run at a time |
| `src/main.jsx` | Renderer entry point |
| `src/ui/App.jsx` | Top-level state: the visible week, notes, spans, notices, the Jira window |
| `src/ui/components/Sidebar.jsx` | Years, months, weeks and days with totals |
| `src/ui/components/DayRow.jsx` | One day's spans and the **No note** flag |
| `src/ui/components/TimeInput.jsx` | The typed time box with its 15-minute list |
| `src/ui/components/PreviewPanel.jsx` | The review panel: ticket hours, unaccounted time, the note |
| `src/ui/components/JiraModal.jsx` | The Jira window: the preview, then the check and the add through the bridge |
| `src/ui/components/JiraSettings.jsx` | The Jira settings form inside that window |
| `src/ui/components/HistorySidebar.jsx` | The Changes panel |
| `src/ui/components/DataMenu.jsx` | Import, export format and Export |
| `src/ui/hooks/useNotes.js` | Notes folder, dates that have notes, and the visible week's notes |
| `src/ui/hooks/useSpanHistory.js` | Spans by date, plus the undo and redo log |
| `src/ui/hooks/useSpanStorage.js` | Load on start, debounced save |
| `src/ui/hooks/useHistoryShortcuts.js` | Keyboard and menu undo and redo |
| `src/lib/time-log.js` | Minutes and durations, the lenient ticket-hours reader, unaccounted time, the draft text |
| `src/lib/spans.js` | Span length, edit validation, history transitions, which days lack a note |
| `src/lib/time-entry.js` | Typed-time shorthand (`9`, `930`, `5p`) |
| `src/lib/exchange.js` | CSV, Markdown and JSON import and export |
| `src/lib/persistence.js` | Which days are worth saving (not placeholders) |
| `src/lib/dates.js` | Date arithmetic and labels |
| `src/lib/grouping.js` | Grouping dates into years, months and weeks for the sidebar |
| `src/lib/worklogs.js` | The strict Tasks parser, the worklog plan, and the exact Jira requests |
| `src/jira/engine.js` | The steps of a run: read the notes into a plan, check it against Jira, add what is missing |
| `src/jira/client.js` | The Jira REST client: auth, timeouts, rate limits, pagination |
| `src/jira/credentials.js` | Reading `.env`, and taking each setting from the first source that has it |
| `src/jira/keychain.js` | The API token in the macOS keychain, through the `security` tool |
| `src/jira/settings.js` | The app's `jira-settings.json`: where it is, reading, checking and writing it |
| `src/jira/notes.js` | Finding the dated notes in a folder for a date range |
| `src/jira/index.js` | One module that re-exports the above, for the main process to `import()` |
| `cli/jira-worklogs.mjs` | The `npm run jira` command: options, where its settings come from, and printing |
| `tests/` | Unit, integration and end-to-end tests, and the fake Jira and keychain |

`package.json` sets `"type": "module"`, so `.js` and `.mjs` files are ES modules and Node can
import `src/lib` and `src/jira` directly from the command. The Electron files are CommonJS and
use the `.cjs` extension; the main process loads `src/jira` with `import()`. Both folders are
included in the packaged app.

## How data moves

### Worked hours

1. On start, `useSpanStorage` calls `loadSpans()` and hands the result to `useSpanHistory`.
2. When a week is opened, `ensureDates` gives each of its days a row: what was loaded, or the
   placeholder for a weekday, or nothing for a weekend day.
3. Every edit is an action (`field`, `insert`, `remove`, `replace` or `rows`) applied by
   `applyToRows` and recorded in the change log. Undo applies the same action backwards.
4. After each change, `useSpanStorage` keeps only the days that are not placeholders
   (`editedDays`) and saves them about 300 ms later, skipping the write when nothing differs.

### Notes and the review panel

1. `useNotes` asks the main process for the dates that have notes (for the sidebar and the
   **No note** flag) and for the visible week's notes.
2. `draftSections` combines each day's note with its worked spans: `ticketHours` totals the
   ticket ranges per ticket, and `unaccountedSpans` finds worked time no ticket covers.
3. `PreviewPanel` renders the result. **Refresh** re-reads the folder.

### Jira

One module builds the requests, one folder runs them, and two front ends use both.

1. `parseTasks` reads a note's Tasks section into ticket entries, skipped lines and errors.
2. `planNotes` turns a set of notes into a plan: one worklog per ticket per day, with its
   length, start time and comment, plus every error and warning.
3. `plannedCalls`, `listWorklogsRequest` and `addWorklogRequest` produce the exact requests.
   They are plain objects: method, path, query, headers and body.
4. **The preview** in `JiraModal` formats those requests as text and shows them. That happens
   in the renderer and contacts nothing.
5. **A run** is three functions in `src/jira/engine.js`. `readPlan` finds the notes and plans
   them. `checkPlan` asks Jira who is signed in and uses `reconcile` to compare each planned
   worklog with what is already there. `addMissing` adds what is missing through
   `submitWorklog`, which re-reads a ticket before retrying a request that may have gone
   through.
6. **The command** calls those in order and prints the result. Its settings come from the
   shell, `.env`, the app's settings and the keychain, in that order.
7. **The app** calls them from `electron/jira-ipc.cjs`. `jira:check` runs `readPlan` and
   `checkPlan` and remembers a fingerprint of the plan, the site and the email. `jira:add` runs
   all three again, and refuses unless the fingerprint it is given matches both that check and
   the plan it has just read. Its settings come from `jira-settings.json` and the keychain.

Both front ends take each setting from an ordered list of sources (`resolveFields` in
`src/jira/credentials.js`). A source is not read once every wanted value is found, which is why
the keychain is left alone when the token is already in the environment.

Because the app and the command share all of this, the preview shows the same requests a run
would send.

## Design decisions worth knowing

- **Two note readers on purpose.** The review panel's reader is lenient so that a typo does not
  hide your hours. The Jira planner's reader is strict so that a typo is never sent to Jira.
  See [Daily note format](note-format.md).
- **Placeholders are never saved.** Weekdays show `08:30 – 17:30` until edited, and the store
  keeps only days that differ from that. Reloading cannot turn a placeholder into a record.
- **A span belongs to one day.** Midnight is stored as an end time of `00:00`, so the time
  format in the database did not have to change. A copy of the app from before that rule reads
  such a span as zero length.
- **The renderer cannot reach Jira or the token.** Requests are made in the main process, which
  builds them from notes it reads itself. The renderer only names a week.
- **Adding takes two deliberate steps.** The app adds only after a check, **Add** and a
  confirmation, and refuses if anything changed since the check. The command adds only with
  `--submit`. A stray click cannot create worklogs.
- **The token lives in one keychain item**, read through macOS's `security` tool. The app and
  the command share it, and rebuilding the ad-hoc signed app does not bring up a password
  prompt, which Electron's `safeStorage` would. The cost is that any program running as you can
  read the item.
- **Everything that reaches outside is passed in.** The Jira client takes its `fetch`, and the
  keychain takes the function that runs `security`. Neither has a default, so tests pass an
  in-memory Jira and a stand-in keychain, and no test can reach a real site or a real token.
- **No model calls.** Neither the app nor the command calls an AI model.
