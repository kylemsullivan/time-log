# Data storage

Time Log keeps three things of its own: the hours you entered, the path to your notes folder
and, if you set Jira up in the app, your Jira site and email. All are local files. Nothing is
uploaded except the worklogs you choose to add to Jira, and your Obsidian notes are never
written to.

## Where it lives

Electron's user data folder for the app:

| Platform | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/Time Log/` |
| Windows | `%APPDATA%\Time Log\` |
| Linux | `~/.config/Time Log/` |

| File | Holds |
| --- | --- |
| `spans.db` | Worked spans, as a SQLite database |
| `notes-directory.json` | The path to the notes folder: `{"directory": "/path/to/notes"}` |
| `jira-settings.json` | The Jira site, email and time zones from **Jira Settings**. Never the API token. Only present once you save them. |
| `spans.db.corrupt-<timestamp>` | A database the app could not open, set aside. Only present after a failure. |
| `spans.json.migrated` | The pre-SQLite data file, kept as a backup after the one-time import. Only present on installs that had one. |

The same folder also holds Electron's own browser files (cookies, preferences, caches). The app
does not keep your data in them, apart from one display preference described below.

Set `TIME_LOG_USER_DATA` to a folder before launching to keep all of this somewhere else. The
end-to-end tests use that to stay away from your real data.

## Worked spans

`spans.db` has one table, with one row per span:

```sql
CREATE TABLE spans (
  date TEXT NOT NULL,          -- 2026-10-19
  position INTEGER NOT NULL,   -- order within the day, from 0
  id TEXT NOT NULL,            -- internal id for the span
  start_time TEXT NOT NULL,    -- 09:00 (blank for a cleared span)
  end_time TEXT NOT NULL,      -- 17:30 (00:00 is midnight at the end of the day)
  PRIMARY KEY (date, position)
) WITHOUT ROWID;
```

The schema version is kept in SQLite's `user_version`, currently `1`. The database is read and
written with Node's built-in `node:sqlite`, so there is no server and no native module to
build.

### What is and is not stored

- **Only times.** No totals, ticket keys, descriptions or note text. Hours are worked out from
  the times each time they are shown.
- **Only days you changed.** A weekday still showing the `08:30 – 17:30` placeholder is left
  out, so reloading never mistakes a placeholder for real data. The same goes for a weekday you
  set to exactly those times.
- **Cleared days are stored.** A day whose span you deleted is kept as one row with blank
  times, which is how a holiday stays at 0.00h.
- **An end of `00:00` means midnight at the end of that day.** A span is never stored across
  two dates; work past midnight is a second span on the next date starting at `00:00`.

### When and how it saves

- About 300 ms after your last edit, and again when the window is hidden or closed.
- Each save replaces the table's contents in one transaction, so a crash cannot leave a
  half-written week.
- Saving is switched off until the database has loaded successfully, so a failed read can never
  overwrite existing data.
- Opening a week only adds placeholders, which are not saved, so browsing does not write.
- Malformed days or spans (a bad date, a time that is not `HH:MM`) are dropped on save instead
  of failing the whole save.

### When something is wrong with the file

- A file that is not a usable database, or one written by a newer version of the app, is
  renamed to `spans.db.corrupt-<timestamp>` and the app starts with an empty database. Nothing
  is deleted.
- On the first launch with no database, an existing `spans.json` from an older version is
  imported and renamed to `spans.json.migrated`. It is never imported twice. An unreadable
  `spans.json` is set aside the same way as a corrupt database.

## Everything else

| Data | Where | Kept between launches |
| --- | --- | --- |
| Notes folder path | `notes-directory.json` | Yes |
| Whether the Changes panel is open | The window's `localStorage`, key `time-log.historyOpen` | Yes |
| Undo and redo history | Memory | No |
| Note contents | Read from your notes folder when a week is opened | Not copied anywhere |
| Jira site, email and time zones | `jira-settings.json` when set in the app; the shell or the repo's `.env` for `npm run jira` | Yes |
| Jira API token | The macOS keychain item `time-log-jira`, in your login keychain, not in the app's data folder | Yes, until you remove it |
| Jira responses | Memory, for the length of a run | No |
| Exports | Wherever you choose in the save dialog | Yours to manage |

## Backing up, moving and inspecting

- **Back up:** quit the app, then copy `spans.db`. Or use **Export** for a text copy (CSV,
  Markdown or JSON) you can import again.
- **Restore:** quit the app, put the copy back as `spans.db`, and reopen.
- **Move to another machine:** copy `spans.db` into the same folder there, or export on one
  machine and import on the other. The notes folder has to be chosen again if its path differs.
- **Look inside:**

  ```sh
  sqlite3 -readonly ~/Library/Application\ Support/Time\ Log/spans.db \
    "select date, start_time, end_time from spans order by date, position;"
  ```

- **Change it by hand:** quit the app first. While it is running, the app holds every day in
  memory and its next save replaces the whole table, which would undo a change made behind its
  back.

## Keeping personal data out of git

`.gitignore` excludes database files, `spans.json`, `notes-directory.json`,
`jira-settings.json`, the default export names (`time-log.csv`, `time-log.md`,
`time-log.json`) and `.env` files, apart from the committed `.env.example`, which holds no
values. The data folder is outside the repository anyway; the rules are there in case
`TIME_LOG_USER_DATA` or an export is pointed at the repo by mistake.

The Jira API token is not in any of these files. See
[Jira worklogs](jira-worklogs.md#2-store-the-token) for where it is kept and how to remove it.
