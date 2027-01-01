# Time Log

A desktop app for keeping a weekly time log beside a folder of Obsidian daily notes. You enter
the hours you worked, it reads the ticket time written in your notes, and it shows where the
two disagree. A companion command adds that ticket time to Jira as worklogs.

It is a single-user local tool built with Electron and React. Nothing leaves your machine
unless you run the Jira command, your notes are never written to, and no AI model is involved.

## Run locally

```sh
npm install
npm run dev
```

`npm run build` builds the React renderer. To package the macOS app as a ZIP in `release/`, run
`npm run rebuild`. See [Development](docs/development.md) for every command.

## Workflow

1. Choose your Obsidian daily-notes folder with **Change**. The path is saved locally. The app
   reads Markdown files with a date in their name, such as `2026-10-19.md`.
2. Pick a week with the **Week of** control. It snaps to Monday and shows Monday to Sunday.
3. Enter each day's worked spans. Weekdays start with an `08:30 – 17:30` placeholder and
   weekend days start empty.
4. Read **Review your time logs**: the hours on each ticket per day, the week's tracked total,
   and any worked time that no ticket line accounts for.
5. Optionally **Import** or **Export** hours as CSV, Markdown or JSON.
6. Optionally preview the Jira worklogs with **Submit to Jira**, then add them with
   `npm run jira`.

## What it does

- **Fast time entry.** Type `9`, `930` or `5p` and Tab through the day, or pick from a list of
  15-minute slots. An end of `00:00` means midnight at the end of that day, so
  `22:45 – 00:00` is 1.25h.
- **Ticket hours from your notes.** Lines like `- IMAN-9500 (08:30–09:00): Write Guide` are
  totalled per ticket and per day.
- **Unaccounted time.** Worked time that no ticket line covers is shown as a box per gap.
- **Holiday flags.** A past weekday with no daily note is marked **No note**, as is a weekend
  day with hours and no note.
- **Undo and redo** for every edit, from the keyboard, the menu or the Changes panel.
- **Jira worklogs.** One worklog per ticket per day, as a dry run by default. It is safe to run
  twice, and it never edits or deletes a worklog.
- **Local storage.** Hours are saved automatically to a SQLite file in the app's data folder.

## Jira worklogs in brief

```sh
npm run jira -- --offline                                    # check this week's notes; no Jira calls
npm run jira                                                 # dry run: reads Jira, writes nothing
npm run jira -- --from 2026-12-14 --to 2026-12-20 --submit   # add the missing worklogs
```

The command needs `JIRA_BASE_URL`, `JIRA_EMAIL` and `JIRA_API_TOKEN` in the environment. Keep
the token in the macOS keychain, never in a file. It stops and sends nothing if any note in the
range has a ticket line it cannot read exactly. Setup, the rules and the statuses are in
[Jira worklogs](docs/jira-worklogs.md).

## Documentation

| Page | Covers |
| --- | --- |
| [User guide](docs/user-guide.md) | Entering time, placeholders, the **No note** flag, the review panel, undo, import and export |
| [Daily note format](docs/note-format.md) | Which lines are read, and how the lenient review panel differs from the strict Jira planner |
| [Jira worklogs](docs/jira-worklogs.md) | Setup, options, statuses, time zones, safety and troubleshooting |
| [Data storage](docs/data-storage.md) | What is saved, where, the database schema, backups |
| [Architecture](docs/architecture.md) | Processes, the IPC bridge, the source layout and how data moves |
| [Development](docs/development.md) | Commands, environment variables, packaging, tests and how to make a change |
| [Git conventions](GIT_COMMITS.md) | Commit messages, branch names, pull request titles and version bumps for this repo |
| [Changelog](CHANGELOG.md) | What changed in each version |

## Data

Worked spans are saved to `spans.db`, a SQLite database in Electron's user data folder (on
macOS, `~/Library/Application Support/Time Log/`), next to `notes-directory.json`. Only days
you have edited are stored, and only their times. Set `TIME_LOG_USER_DATA` to keep the data
somewhere else. Details are in [Data storage](docs/data-storage.md).

## Testing

```sh
npm test              # unit + integration (Vitest)
npm run test:unit     # unit tests only
npm run test:e2e      # builds the renderer and drives the real Electron app (Playwright)
npm run test:all
```

No test can reach a real Jira site: the Jira code takes its `fetch` as an argument, tests pass
an in-memory Jira, and the test setup makes any real network call throw. See
[Development](docs/development.md#tests).

## Structure

| Path | Contents |
| --- | --- |
| `electron/` | Main process: window, menus, file dialogs, notes folder reading, and the SQLite span store |
| `src/ui/` | The React interface: components and hooks |
| `src/lib/` | Pure logic shared by the app, the command and the tests |
| `cli/` | The `npm run jira` command and its Jira client |
| `tests/` | Unit, integration and end-to-end tests, and the fake Jira |
| `docs/` | The documentation listed above |

A file-by-file map is in [Architecture](docs/architecture.md#source-layout).

## Contributing

Commits use `TYPE: Message in Title Case`, branch names are lowercase kebab-case, and no
ticket is needed. Every change that lands on `main` bumps the version and adds an entry to
[CHANGELOG.md](CHANGELOG.md). See [GIT_COMMITS.md](GIT_COMMITS.md).
