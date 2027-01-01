# Git Conventions for Time Log

This file is the source of truth for commits, branches and pull requests in this repository.
It overrides the global standard used by the `/git-commits` and `/create-pr`
skills. Those skills read a `GIT_COMMITS.md` at the repo root before applying their own rules,
and fall back to the global standard only for what this file does not cover.

Time Log is a personal tool with no Jira project of its own, so it differs from the global
standard in two ways:

1. **No ticket is required, anywhere.**
2. **Branch names only have to be lowercase kebab-case.**

## No tickets

- Commit messages, PR titles, branch names and PR descriptions do not need a Jira ticket key.
- **Do not ask for a ticket.** If none is given, carry on without one. Never invent one, and
  never hold up a commit, branch or PR waiting for one.
- Do not search the branch name or the commits for a ticket key, and do not name a branch
  after one.
- A PR description has no `## Ticket` section. Leave it out instead of writing "None".
- If the person doing the work volunteers a ticket, mention it in the commit body or the PR
  description. The title keeps the format below.

The ticket keys that appear in this repo's code, tests and docs (`IMAN-9500` and similar) are
sample data for the note parser and the Jira worklog feature. They are not tickets for work on
Time Log itself.

## Commit messages

```text
TYPE: Commit Message in Title Case
```

1. **Type**: one of the types below, in uppercase.
2. **Colon and a space** between the type and the message.
3. **Title Case** for the message, with no trailing period.
4. **Specific**: name what changed. Aim for 50 characters or fewer in the headline and put the
   detail in the body.

| Type | Use it for |
| --- | --- |
| `ADD` | Something new: a file, feature, command or capability. |
| `BRANCH` | Creating a feature, hotfix or release branch. |
| `DEPLOY` | A change made only to support a release or packaging. |
| `FIX` | A focused fix for broken or unintended behavior. |
| `MERGE` | Merging one branch or pull request into another. |
| `REFACTOR` | Restructuring code without changing what it does. |
| `REMOVE` | Deleting files, features, dependencies or dead code. |
| `REVERT` | Undoing an earlier commit. |
| `UPDATE` | Changing or improving something that already exists, including dependencies and docs. |

Examples from this repo's history:

- `ADD: Refresh Button Next to Tracked Total`
- `FIX: Ticket Hours for Mistyped and Repeated Time Ranges`
- `UPDATE: Persist Spans in SQLite Instead of JSON`

For a larger change, add a bullet list under the headline:

```text
ADD: Jira Worklog Submission from Daily Notes

- Plan one worklog per ticket per day from the Tasks section
- Add the `npm run jira` command with a dry run by default
- Preview the Jira calls in the app without sending them
```

## Pull request titles

A PR title uses the same format as a commit, with no ticket in front:

```text
TYPE: Message in Title Case
```

- `ADD: Jira Worklog Submission from Daily Notes`
- `FIX: Worked Spans That End at Midnight`

When a PR is squash-merged, its title becomes the commit on `main`, so it must pass the same
check as any other commit message.

## Branch names

The only rule is lowercase kebab-case: lowercase letters and digits, in words joined by single
hyphens.

```text
^[a-z0-9]+(-[a-z0-9]+)*$
```

| Good | Not allowed | Why |
| --- | --- | --- |
| `add-jira-submission` | `Add-Jira-Submission` | uppercase letters |
| `persist-spans-with-tests` | `persist_spans` | underscore |
| `fix-midnight-end` | `feature/midnight-end` | slash |
| `node-26-upgrade` | `fix--midnight-` | doubled or trailing hyphen |

Pick a short description of the work. `main` is the default branch.

## Where to commit

Follow the `/git-commits` skill's current preference: commit to the branch you are on, and
create a branch or open a pull request only when asked to. Commit or push only when asked.

## Checking it locally

A `commit-msg` hook that enforces the commit format (save as `.git/hooks/commit-msg` and make
it executable):

```sh
#!/bin/sh
types='ADD|BRANCH|DEPLOY|FIX|MERGE|REFACTOR|REMOVE|REVERT|UPDATE'

if ! head -n1 "$1" | grep -qE "^($types): [A-Z0-9\`]"; then
    echo "ERROR: Commit message must look like 'TYPE: Message in Title Case'"
    echo "Valid types: ADD, BRANCH, DEPLOY, FIX, MERGE, REFACTOR, REMOVE, REVERT, UPDATE"
    exit 1
fi
```

To check a branch name:

```sh
git branch --show-current | grep -qE '^[a-z0-9]+(-[a-z0-9]+)*$' || echo "Branch name must be lowercase kebab-case"
```

## What still comes from the global standard

Anything this file does not mention, including version bumps. A release tag must match the
`version` in `package.json`; bump it in the same commit as the change it belongs to.
