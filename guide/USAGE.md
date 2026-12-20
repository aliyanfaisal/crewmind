# Usage guide

This guide covers the commands available today. Crewmind is pre-release: notes are stored **unencrypted** until milestone M6, so only use it on a private, throwaway test repository.

- [Concepts](#concepts)
- [Commands](#commands)
- [How sharing works](#how-sharing-works)
- [Testing with two machines on one computer](#testing-with-two-machines-on-one-computer)
- [Troubleshooting](#troubleshooting)
- [Coming later](#coming-later)

## Concepts

**Note (record).** A short, structured piece of team knowledge: a decision and why it was made, a constraint, a known issue, a change, or a handoff. Notes are immutable. To change one, write a new note that supersedes it.

| Type         | Use it for                                                 |
| ------------ | ---------------------------------------------------------- |
| `decision`   | A choice the team should follow, with the reason for it    |
| `constraint` | A rule imposed from outside: a client requirement, a limit |
| `issue`      | A known problem or trap that others should be aware of     |
| `change`     | Something that changed and that others may not expect      |
| `handoff`    | Where you left off, for whoever continues the work         |
| `note`       | Anything else worth sharing (the default)                  |

Limits: the title is at most 200 characters, the body is 40 to 4,000 characters, a note has up to 10 lowercase tags and up to 30 repo-relative file or folder paths.

**Team memory.** All notes for a repository, stored in the hidden ref `refs/crewmind/memory` on the repository's remote. See [Architecture](ARCHITECTURE.md).

**Draft.** A note you have written but not approved. It never leaves your machine.

**Outbox.** Approved notes that are not yet shared. They live in your local index until they are sent.

## Commands

Run any command with `--help` for its options. Every command must be run inside a Git repository.

### `crewmind init`

Sets up Crewmind in the current repository. The first person to run it creates the team memory on the remote; everyone after that joins it.

| Option            | Default  | Description                           |
| ----------------- | -------- | ------------------------------------- |
| `--remote <name>` | `origin` | Git remote that holds the team memory |

`init` writes `.crewmind/config.json` in your repository and adds `.crewmind/` to `.git/info/exclude`, so nothing is ever committed. It does not touch your branches, working tree or `.gitignore`. Running it again is safe.

### `crewmind note <text...>`

Writes a draft. Nothing is shared until you approve it with `crewmind review`.

| Option                   | Description                                                   |
| ------------------------ | ------------------------------------------------------------- |
| `-t, --type <type>`      | One of the [note types](#concepts). Default: `note`           |
| `--title <title>`        | Short title. Default: the first line of the text              |
| `-f, --files <paths...>` | Files or folders the note is about, relative to the repo root |
| `--tags <tags...>`       | Lowercase tags (`a-z`, `0-9`, `.`, `_`, `-`)                  |
| `--supersedes <id>`      | Id of the note this one replaces                              |
| `--now`                  | Review it right away, then share without waiting for a push   |

```sh
crewmind note --type decision --files src/jobs/ --tags queue postgres \
  "Use advisory locks for the job queue because the table is tiny and SKIP LOCKED adds noise."
```

**Excluded paths.** `--files` entries matching `.env*`, `**/*.pem`, `**/*.key` or `secrets/**` are left out of the note, and you are told which. To exclude more, add `"exclude": ["*.tfvars"]` to `.crewmind/config.json`. This applies to `--files` only, not to the note's text.

**Guardrails.** A `decision` must say why ("because …", "so that …"). The check looks for English phrases. If a note reads much like an existing one, you are told its id, so you can supersede it instead. Agent sessions are limited to 5 drafts each.

### `crewmind review`

Shows each draft exactly as it would be shared, then asks what to do: approve, edit, discard, skip or quit. `--now` sends what you approve without waiting for your code push. It needs an interactive terminal.

If the scanner finds something that looks like a secret or personal data, plain approval is not offered. You can redact it, edit it, or confirm that you want to share it anyway. An override is recorded in `~/.crewmind/logs/overrides.log` with the rule names, never the secret. Editing opens `$VISUAL` or `$EDITOR`: the first line is the title.

The scanner catches common key formats, private keys, tokens, passwords in URLs, emails and phone numbers. It can miss things, so read the draft before you approve it.

### `crewmind supersede <id> <text...>`

Drafts a note that replaces another one. It keeps the old note's type, files and tags unless you pass `-t`, `-f` or `--tags`, and takes `--title` and `--now` like `note`. The old note stays active until you approve the new one and it is shared.

### `crewmind history <id>`

Lists the note together with everything it replaced and everything that replaced it, oldest first, marked `current`, `replaced`, `retracted`, `queued` or `draft`.

### `crewmind log --sent`

Lists everything this machine has published, with its full text, including notes retracted since. It reads a local log and works offline.

### `crewmind retract <id>`

Takes back one of your own notes. A draft or queued note is simply discarded. A shared note gets a retraction, which the next `sync` sends without waiting for a code push; `--now` sends it immediately, and `--reason` says why. A retracted note is hidden from everyone, but **not erased**: its text stays in the memory ref's history. If a secret got out, rotate it.

### `crewmind sync`

Sends the notes the publish gate has released, then fetches and indexes new notes from your team.

| Option  | Description                                            |
| ------- | ------------------------------------------------------ |
| `--now` | Also send notes that are still waiting for a code push |

If the remote can't be reached, your notes stay in the outbox and are sent on the next successful sync. Notes from the remote that fail validation are skipped and reported, never stored.

### `crewmind status`

Shows the project id, the remote, how many notes are indexed, the drafts waiting for review, and every note in your outbox, split into:

- **Ready to send:** released by the publish gate; the next `sync` sends them.
- **Waiting for your push:** the commit they describe isn't on the remote yet.

### `crewmind decisions`

Lists your team's active decisions, newest first, with id, date and title. Decisions replaced by a newer note are hidden.

| Option  | Description                                              |
| ------- | -------------------------------------------------------- |
| `--all` | List every note of every type, including superseded ones |

`decisions` reads the local index and works offline. Run `crewmind sync` first to fetch your team's latest notes.

### `crewmind show <id>`

Shows one note in full: type, title, author, date, scope, commit, files, tags, what it replaces and what replaces it, then the body. You can give the full id or its first few characters (at least 4). Notes still in your outbox are found too and marked as not shared yet.

### `crewmind reindex`

Rebuilds the local index from the team memory, reading and validating every note again. Notes in your outbox are kept. Use it if the index seems out of date or damaged. It fetches first when the remote is reachable, and otherwise rebuilds from the local copy with a warning.

## How sharing works

Notes about code that only exists on your machine are noise for your team, and may describe work you later throw away. So a note is held until the code it describes reaches the remote:

1. When you approve a note, Crewmind records your current branch and commit.
2. The note waits in your outbox. `crewmind status` lists it under "Waiting for your push".
3. Once the remote branch contains a commit made after the note, the note is released. The check is read-only and runs whenever Crewmind runs.
4. The next `crewmind sync` pushes it to the team memory.

To skip the wait, use `crewmind note --now` or `crewmind review --now`, or `crewmind sync --now` for everything in the outbox.

## Testing with two machines on one computer

Set `CREWMIND_HOME` so each clone gets its own Crewmind data folder and acts as a separate developer:

```sh
git clone <test-repo-url> pc1 && git clone <test-repo-url> pc2

(cd pc1 && CREWMIND_HOME=/tmp/cm-pc1 crewmind init)
(cd pc1 && CREWMIND_HOME=/tmp/cm-pc1 crewmind note --now --type decision "…at least 40 characters, with the reason…")

(cd pc2 && CREWMIND_HOME=/tmp/cm-pc2 crewmind init)
(cd pc2 && CREWMIND_HOME=/tmp/cm-pc2 crewmind decisions)   # shows the decision from pc1
```

## Troubleshooting

| Message                                        | What to do                                                                                    |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `Crewmind isn't set up in this repository yet` | Run `crewmind init`.                                                                          |
| `This repository has no "origin" remote`       | Add a remote, or pass `--remote <name>` to `init`.                                            |
| Can't reach the remote                         | Check your network and Git credentials (`git fetch` should work). Notes stay queued.          |
| `No active decisions. N other notes`           | Your notes use another type. Run `crewmind decisions --all`, or write with `--type decision`. |
| `Ignored N notes that failed validation`       | A note on the remote is malformed. It is skipped and never shown.                             |

Add `--debug` to any command to print a stack trace with the error.

## Coming later

These commands are planned and may change before release.

- `context`: the most relevant notes for a task (M4)
- `setup`, `mcp`, `hook`: integration with Claude Code, Cursor and Windsurf (M5)
- `join`, `approve`, `remove`, `members`, `recover`: encrypted team membership (M6)
- `activity`: teammates' in-flight work (M7)
- `memory delete-remote`: remove all Crewmind data from the remote
