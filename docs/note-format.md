# Daily note format

Time Log reads ticket time out of Obsidian daily notes. Two readers do this, and they are
deliberately different:

- **The review panel** in the app is lenient. It is there to show you what your notes add up
  to, so it counts what it can and ignores the rest.
- **The Jira planner** (the **Submit to Jira** preview and `npm run jira`) is strict. It is
  about to write to Jira, so it refuses anything it would have to guess at.

A note that looks fine in the review panel can still be rejected by the Jira planner. That is
intended.

## A note

```markdown
# Tasks

- IMAN-9500 (00:00–01:00, 08:30–09:00): Analyze & Summarize Code, `Video` Tutorials
- IMAN-21 (22:45–00:00): Write Guide
- Standup (09:30–09:45)
-

# PRs

- IMAN-6859

# Notes
```

From this note, for a file named `2026-12-14.md`:

| Line | Review panel | Jira planner |
| --- | --- | --- |
| `IMAN-9500 (00:00–01:00, 08:30–09:00): …` | 1.50h on IMAN-9500 | One 90-minute worklog |
| `IMAN-21 (22:45–00:00): Write Guide` | 1.25h on IMAN-21 | One 75-minute worklog |
| `Standup (09:30–09:45)` | Ignored | Reported as "not a ticket" |
| `-` | Ignored | Ignored |
| `- IMAN-6859` under `# PRs` | Ignored (no time) | Not read (outside `# Tasks`) |

## Which files are read

| | App | `npm run jira` and the Jira preview |
| --- | --- | --- |
| File name | Any `.md` file with a date in its name: `2026-12-14.md`, `2026-12-14 standup.md` | Exactly `YYYY-MM-DD.md` |
| Folders | The chosen folder and everything under it | The same |
| Skipped | Folders whose names start with a dot | The same |
| Two files for one date | Both are read | An error: keep one |
| Line endings | LF or CRLF | LF or CRLF |
| Byte-order mark | Allowed | Allowed |

## A ticket line

A ticket line is a bullet (`-` or `*`) that starts with a Jira key: letters, then a hyphen,
then digits, such as `IMAN-9500` or `pw-9`. Keys are read in any letter case and shown in
uppercase.

The time sits in parentheses after the key, as 24-hour ranges:

```text
- KEY (HH:MM–HH:MM, HH:MM–HH:MM): description
```

An end at or before the start runs past midnight, so `22:45–00:00` is 75 minutes and
`22:30–01:30` is three hours. An end of `24:00` is also midnight.

## How the two readers differ

| | Review panel (lenient) | Jira planner (strict) |
| --- | --- | --- |
| Part of the note read | The whole file | Only the `Tasks` section, until the next heading |
| Indented bullets | Counted | Reported as "not a ticket" and left out |
| Ticket line with no time | Ignored | **Error** |
| Dash in a range | Hyphen or en dash, spaces allowed around it | Hyphen or en dash, no spaces |
| Between ranges | Anything (`08:30–09:00. 10:00–11:00` counts both) | A comma and one space, exactly |
| Spaces inside the parentheses | Allowed | Only the one after each comma |
| Where the parentheses go | The first pair anywhere after the key | Straight after the key (`KEY (…)`, not `KEY: (…)`) |
| A time off the quarter hour | That range is ignored | **Error** |
| Same start and end | That range is ignored | **Error** |
| Open-ended range (`17:15–?`) | Ignored | **Error** |
| Description after the colon | Not needed | Required |
| Overlapping time on one ticket | Counted once | **Error** |
| Overlapping time on two tickets | Counted on both | **Error** |
| A time the clock change skips | Counted | **Error** |

A heading of any level named `Tasks` (in any letter case) starts the section the Jira planner
reads, and any other heading ends it.

## What the Jira planner does with a clean note

- **One worklog per ticket per day.** A ticket's blocks are added up. If the ticket has several
  lines, their descriptions are joined with `; `, and a repeated description appears once.
- **The description becomes the comment.** Text in backticks becomes inline code in Jira.
- **Lines that are not tickets are listed, not sent.** Standup, Daily Scrum, indented
  sub-bullets and anything else in the section are reported as "not a ticket" so you can see
  they were left out. They may overlap ticket time without causing an error.
- **A bare `-` and blank lines are ignored.**

Time zones, the worklog's start time and everything after planning are covered in
[Jira worklogs](jira-worklogs.md).

## Errors the Jira planner reports

Each error names the file and line. Any error in the date range stops the run, and nothing is
sent for any day.

| Message | Cause | Fix |
| --- | --- | --- |
| `has no usable time: put the ranges straight after the ticket…` | No parentheses straight after the key: an untimed line, or `KEY: (08:30–09:00)` | Write `KEY (08:30–09:00): what you did` |
| `has no usable time: write the ranges exactly like (08:30–09:00, 10:00–11:00)` | Extra spaces, a period between ranges, or an open end such as `17:15–?` | Use the exact form |
| `has a time that does not exist` | An hour above 23 or minutes above 59 | Correct the time |
| `has a block that is not a multiple of 15 minutes` | A start or end off the quarter hour | Round it to `:00`, `:15`, `:30` or `:45` |
| `has a block that starts and ends at the same time` | `09:00–09:00` | Give it a length or remove it |
| `is missing a description` | Nothing after the parentheses, or no `: ` before the text | Add `: what you did` |
| `A 09:00–10:00 overlaps B 09:30–10:30` | Two ticket blocks share time | Split the time between them |
| `uses 02:30, which does not exist on … in …` | The time falls in the hour skipped when clocks go forward | Use a time that exists |
| `… has 2 files (…). Keep one.` | Two notes for one date | Remove or rename one |

To list every problem in a date range without contacting Jira:

```sh
npm run jira -- --offline --from 2026-06-01 --to 2026-12-31
```

## Unaccounted time

The review panel compares the worked spans you entered with the ticket ranges in the note. Any
stretch of worked time that no ticket line covers is shown as an unaccounted box. Lines that
are not tickets do not count as covering time, so a 15-minute standup inside your worked hours
shows up as 0.25h unaccounted.
