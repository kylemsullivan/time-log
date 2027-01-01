# Architecture

Time Log is an Electron app with a React renderer, plus a small Node command for Jira. The
logic lives in plain modules under `src/lib` that have no dependency on Electron or React, so
the app, the command and the tests all use the same code.

## The pieces

```text
┌────────────────────────── Electron ──────────────────────────┐
│                                                              │
│  Main process (electron/*.cjs)          Renderer (src/)      │
│  ┌─────────────────────────┐   IPC    ┌───────────────────┐  │
│  │ window, menus, dialogs  │◄────────►│ React UI (src/ui) │  │
│  │ reads the notes folder  │ preload  │ pure logic        │  │
│  │ spans-store ── spans.db │  bridge  │ (src/lib)         │  │
│  └─────────────────────────┘          └───────────────────┘  │
└──────────────────────────────────────────────────────────────┘

┌──────── npm run jira (cli/*.mjs) ────────┐
│ reads the notes folder                   │
│ src/lib/worklogs.js  (same as the app)   │──► Jira Cloud REST API
│ jira-client.mjs                          │
└──────────────────────────────────────────┘
```

| Part | Runs in | Can touch |
| --- | --- | --- |
| `electron/main.cjs` | Electron main process (Node) | The file system, native dialogs, the database |
| `electron/preload.cjs` | An isolated bridge | Only the IPC channels it names |
| `src/ui`, `src/lib` | The renderer (a sandboxed browser page) | Nothing outside the page except through the bridge |
| `cli/` | Plain Node, no Electron | The notes folder (read only), the network |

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

The main process decides which files are read: the renderer passes a folder it was given by the
picker and a date range, never an arbitrary file path to open.

## Source layout

| Path | Contents |
| --- | --- |
| `electron/main.cjs` | Window, application menu, IPC handlers, notes folder reading, import and export dialogs |
| `electron/preload.cjs` | The `window.timeLog` bridge |
| `electron/spans-store.cjs` | SQLite persistence for worked spans, including the one-time `spans.json` import |
| `src/main.jsx` | Renderer entry point |
| `src/ui/App.jsx` | Top-level state: the visible week, notes, spans, notices, the Jira preview |
| `src/ui/components/Sidebar.jsx` | Years, months, weeks and days with totals |
| `src/ui/components/DayRow.jsx` | One day's spans and the **No note** flag |
| `src/ui/components/TimeInput.jsx` | The typed time box with its 15-minute list |
| `src/ui/components/PreviewPanel.jsx` | The review panel: ticket hours, unaccounted time, the note |
| `src/ui/components/JiraModal.jsx` | The preview of the Jira calls. Sends nothing. |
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
| `cli/jira-worklogs.mjs` | The `npm run jira` command: options, plan output, submit loop |
| `cli/jira-client.mjs` | The Jira REST client: auth, timeouts, rate limits, pagination |
| `tests/` | Unit, integration and end-to-end tests, and the fake Jira |

`package.json` sets `"type": "module"`, so `.js` and `.mjs` files are ES modules and Node can
import `src/lib` directly from the command. The Electron files are CommonJS and use the `.cjs`
extension.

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

One module builds the requests, and two front ends use it.

1. `parseTasks` reads a note's Tasks section into ticket entries, skipped lines and errors.
2. `planNotes` turns a set of notes into a plan: one worklog per ticket per day, with its
   length, start time and comment, plus every error and warning.
3. `plannedCalls`, `listWorklogsRequest` and `addWorklogRequest` produce the exact requests.
   They are plain objects: method, path, query, headers and body.
4. **In the app**, `JiraModal` formats those requests as text and shows them.
5. **In the command**, `jira-client.mjs` sends them, `reconcile` compares the plan with what
   Jira already has, and `submitWorklog` adds what is missing.

Because the app and the command share steps 1 to 3, the preview shows the same requests the
command would send, apart from the site URL and any time zone options given to the command.

## Design decisions worth knowing

- **Two note readers on purpose.** The review panel's reader is lenient so that a typo does not
  hide your hours. The Jira planner's reader is strict so that a typo is never sent to Jira.
  See [Daily note format](note-format.md).
- **Placeholders are never saved.** Weekdays show `08:30 – 17:30` until edited, and the store
  keeps only days that differ from that. Reloading cannot turn a placeholder into a record.
- **A span belongs to one day.** Midnight is stored as an end time of `00:00`, so the time
  format in the database did not have to change. A copy of the app from before that rule reads
  such a span as zero length.
- **The app cannot write to Jira.** Writing is only in the command, behind `--submit`, so a
  stray click cannot create worklogs.
- **The Jira client takes its `fetch` as an argument.** Tests pass an in-memory Jira, and no
  test can reach a real site.
- **No model calls.** Neither the app nor the command calls an AI model.
