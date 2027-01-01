# Changelog

What changed in each version of Time Log. Versions follow semantic versioning: major for a
breaking change, minor for a new feature, patch for anything else. How a version is chosen is
in [GIT_COMMITS.md](GIT_COMMITS.md#version-and-changelog).

## 0.2.0 - 2026-12-31

### Added

- **Jira worklogs.** `npm run jira` plans one worklog per ticket per day from the Tasks section
  of your daily notes. It is a dry run by default, `--offline` checks the notes without
  contacting Jira, and `--submit` adds the worklogs that are missing. It never edits or deletes
  a worklog, and running it twice adds nothing.
- **Submit to Jira in the app.** A button beside the tracked total opens the visible week's
  worklogs with the exact Jira requests, ready to copy. With Jira set up, **Check Against
  Jira** shows what is already logged, and **Add** adds the missing worklogs after a
  confirmation. An add is refused if a note or a setting changed since the check.
- **Jira Settings in the app**, under the gear in that window: your site, email, API token and
  time zones, with **Test Connection**. The command uses the site, email and zones saved there
  when the shell and `.env` do not set them.
- **The API token in the macOS keychain.** The app and `npm run jira` share one keychain item,
  `time-log-jira`. Save it in Jira Settings or with the `security` command in
  [Jira worklogs](docs/jira-worklogs.md#2-store-the-token). The command reads it when
  `JIRA_API_TOKEN` is not set, so the token no longer has to be exported in your shell.
- **`.env` for the command.** Copy `.env.example` to `.env` for your Jira site and email. The
  shell still wins over it.
- **Spans that end at midnight.** An end of `00:00` now means midnight at the end of that day,
  so `22:45 – 00:00` is 1.25h. Pick it from the end list or type `0`, `00:00` or `24:00`.
- **No note flag.** A past weekday with no daily note is marked in its day row, as is a weekend
  day with hours and no note. It is usually a holiday.
- **Documentation.** A `docs/` folder with a user guide and pages on the note format, Jira
  worklogs, data storage, architecture and development.
- **Git conventions for this repo** in `GIT_COMMITS.md`: no ticket required, lowercase
  kebab-case branch names, and a version bump with a changelog entry for every change.
- This changelog.

### Changed

- Import and export read and write spans that end at midnight with their real length.
- The README is now an overview that links to the pages under `docs/`.
- `package.json` sets `"type": "module"`, and `luxon` is a new dependency for time zones.
- The Jira client and the check-and-add steps moved from `cli/` to `src/jira/`, which the
  command and the app's main process share and which is now part of the packaged app.

### Fixed

- Ticket ranges that run past midnight, such as `22:45–00:00`, are now counted in the review
  panel. They were ignored before.
- Notes with CRLF line endings or a byte-order mark are now read correctly.
- Two end-to-end tests that matched both the worked and the tracked total now pass.

### Upgrade notes

- Rebuild and reinstall the packaged app before using it on the same data. A copy from 0.1.0
  reads a span that ends at `00:00` as zero length.

## 0.1.0 - 2026-12-03

The first version, built up between October and December 2026.

### Added

- Weekly timesheet with one or more worked spans per day, Monday to Sunday.
- Obsidian daily notes read from a chosen folder, with a sidebar of years, months, weeks and
  days.
- Typed time entry (`9`, `930`, `5p`) and a list of 15-minute slots.
- Undo and redo for every edit, with a Changes panel that can be collapsed.
- Import and export of hours as CSV, Markdown or JSON.
- Review panel with hours per ticket per day, a tracked total, and boxes for worked time that
  no ticket line accounts for.
- Worked hours saved automatically to a local SQLite database, with a one-time import of the
  earlier `spans.json`.
- macOS packaging with `npm run rebuild`.
