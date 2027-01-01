# Time Log documentation

Time Log is a single-user desktop app (Electron + React) that sits beside a folder of Obsidian
daily notes. You record the hours you worked each day, it reads the ticket time written in the
notes, and it shows where the two disagree. It can add that ticket time to Jira as worklogs,
from the app or from a companion command.

| Read this | When you want to |
| --- | --- |
| [User guide](user-guide.md) | Use the app: enter hours, read the review panel, undo, import and export. |
| [Daily note format](note-format.md) | Know exactly which lines of a note are read, and how the app and the Jira command differ. |
| [Jira worklogs](jira-worklogs.md) | Set up your site and token, add worklogs from the app or with `npm run jira`, and understand what either will and will not do. |
| [Data storage](data-storage.md) | See what is saved, where, and how to back it up or move it. |
| [Architecture](architecture.md) | Find your way around the code and the boundary between the app's processes. |
| [Development](development.md) | Run, test, package and contribute. |
| [Git conventions](../GIT_COMMITS.md) | Write a commit message, name a branch, title a pull request or bump the version. |
| [Changelog](../CHANGELOG.md) | See what changed in each version. |

## The short version

- **Nothing leaves your machine** unless you ask for a Jira run: **Check Against Jira** or
  **Add** in the app, or `npm run jira` without `--offline`. Those talk to your Jira site and
  nothing else.
- **Your notes are never written to.** The app and the command only read them.
- **No AI model is involved** in the app or the Jira command. Both are plain code.
- **Worked hours live in one SQLite file** under Electron's user data folder. See
  [Data storage](data-storage.md).

## Terms used throughout

| Term | Meaning |
| --- | --- |
| Span | One stretch of worked time on one day, with a start and an end, such as `08:30 – 12:00`. |
| Worked | The total of a day's or week's spans. Comes from what you enter in the app. |
| Tracked | The total of the ticket time written in the notes. Comes from the notes. |
| Unaccounted time | Worked time that no ticket line in the note covers. |
| Placeholder | The `08:30 – 17:30` span a weekday shows before you enter anything. It is not saved. |
| Block | One time range on a ticket line in a note, such as `08:30–09:00`. |
| Worklog | One Jira time entry: a ticket, a start time, a length and a comment. |
