<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/crewmind-logo-dark.svg">
    <img src="assets/crewmind-logo-light.svg" alt="Crewmind" width="360">
  </picture>
</p>

<h3 align="center">Shared team memory for AI coding assistants</h3>

<p align="center">
  GitHub syncs your code. Crewmind syncs the <em>why</em> behind it.
</p>

<p align="center">
  <a href="https://github.com/aliyanfaisal/crewmind/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/aliyanfaisal/crewmind/actions/workflows/ci.yml/badge.svg"></a>
  <a href="packages/cli/LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-0D9488"></a>
  <img alt="Node.js 22.13 or later" src="https://img.shields.io/badge/node-%E2%89%A522.13-0B1220?logo=nodedotjs&logoColor=white">
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-0B1220?logo=typescript&logoColor=white">
  <img alt="Linux, macOS and Windows" src="https://img.shields.io/badge/platform-linux%20%7C%20macos%20%7C%20windows-0B1220">
  <img alt="No server" src="https://img.shields.io/badge/server-none-0D9488">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#features">Features</a> ·
  <a href="guide/USAGE.md">Usage guide</a> ·
  <a href="guide/ARCHITECTURE.md">Architecture</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

Your AI assistant knows your code but not your team's decisions. It doesn't know that you chose advisory locks over `SKIP LOCKED`, that the payments module must stay synchronous, or that a teammate is halfway through replacing the auth layer on another branch. So it suggests code that contradicts them.

Crewmind records those decisions, constraints and in-flight work as short notes. It stores them inside your project's own Git repository and gives them to each teammate's AI assistant when they start a related task.

- **No server, no account.** Notes live in a hidden Git ref in your repository and sync with the Git credentials you already use.
- **Invisible to your workflow.** The ref isn't a branch. Clones, pulls and CI never see it, and Crewmind never touches your working tree, branches or `.gitignore`.
- **Notes travel with code.** A note is shared only after the commit it describes reaches the remote, so nobody reads about work they can't see yet.
- **Private by design.** Only short notes that you approve leave your machine. Diffs, file contents, prompts and transcripts never do.

## Quick start

Requires **Node.js 22.13+** and **Git**. Build from source:

```sh
git clone https://github.com/aliyanfaisal/crewmind.git
cd crewmind && corepack enable pnpm && pnpm install && pnpm build
alias crewmind="node $PWD/packages/cli/dist/index.js"
```

Then, inside any repository that has a remote:

```sh
crewmind init
crewmind note --type decision \
  "Use advisory locks for the job queue because the table is tiny and SKIP LOCKED adds noise."
crewmind review     # check the draft and approve it
git push            # the note is released with your next push
crewmind sync       # send your notes, receive your team's
crewmind decisions  # what the team has decided
```

<details>
<summary><b>Example output</b></summary>

```text
$ crewmind note --type decision "Use advisory locks for the job queue because the table is tiny and SKIP LOCKED adds noise."
✓ Drafted decision 01M92XQAHZWJFA8E6BEV9SSBZW
  Use advisory locks for the job queue because the table is tiny and SKIP LOCKED…
  Nothing is shared until you approve it: crewmind review

$ crewmind review        # shows the draft, then you choose Approve
✓ Approved 1. Shared after your next code push.

$ crewmind status
Crewmind is set up.
  Project: p_01M92XQA393GFG0GNXVKZZXD98
  Remote:  origin
  Notes:   0 indexed

Waiting for your push (1):
  01M92XQAHZWJFA8E6BEV9SSBZW  Use advisory locks for the job queue because the table is tiny and SKIP LOCKED…  [main]

$ git push && crewmind sync
✓ Sent 1 note, received 0 notes.

$ crewmind decisions
01M92XQAHZWJFA8E6BEV9SSBZW  2026-12-05  Use advisory locks for the job queue because the table is tiny and SKIP LOCKED…
```

</details>

## How it works

```mermaid
flowchart LR
    A["You + your AI assistant"] -- "crewmind note" --> B[("Local outbox")]
    B -- "after your next git push" --> C["refs/crewmind/memory<br/>in your own repo"]
    C -- "crewmind sync" --> D[("Teammate's local index")]
    D --> E["Teammate's AI assistant"]
```

<details>
<summary><b>Where are the notes stored?</b></summary>

<br>

Each note is a small JSON record committed to `refs/crewmind/memory`, a ref outside `refs/heads` and `refs/tags`. Git hosts store it like any other ref, but `git clone`, `git pull` and CI checkouts don't fetch it.

All of Crewmind's Git work runs in a separate bare cache at `~/.crewmind/repos/<project-id>.git` that points at the same remote. Your working repository is only read, never written. The one exception is a single line in `.git/info/exclude` for the local `.crewmind/` config folder.

</details>

<details>
<summary><b>What is the publish gate?</b></summary>

<br>

A note describes work in your branch. If it were shared right away, teammates would read about code that isn't on the remote yet. So Crewmind holds each note until a commit made after it has been pushed to its branch. `crewmind status` shows what is waiting, and `crewmind sync --now` skips the wait.

</details>

<details>
<summary><b>What happens when two people sync at the same time?</b></summary>

<br>

Each push is a fast-forward of the hidden ref. If someone else pushed first, Crewmind fetches their notes, rebuilds its commit on top and retries. Notes are never lost or overwritten. The test suite runs concurrent pushes from several machines against a real Git remote on Linux, macOS and Windows.

</details>

<details>
<summary><b>Does it work offline, in worktrees and inside Git hooks?</b></summary>

<br>

Yes. Offline, notes stay queued and go out on the next successful sync. Linked worktrees share the main checkout's project. Inside Git hooks, Crewmind ignores the `GIT_DIR` and `GIT_INDEX_FILE` that Git exports, and it never waits for a credential prompt.

</details>

## Features

| Feature                                                                                | Status |
| -------------------------------------------------------------------------------------- | :----: |
| Notes for decisions, constraints and in-flight work                                    |   ✅   |
| Sync through a hidden ref in your own repository                                       |   ✅   |
| Publish gate: notes released with your code                                            |   ✅   |
| Offline queue and conflict-free concurrent sync                                        |   ✅   |
| Local SQLite index with `decisions`, `show`, `status` and `reindex`                    |   ✅   |
| Secret and PII scanner with review before anything is shared                           |   ✅   |
| Relevance ranking for the task at hand                                                 |   🛠️   |
| MCP server and hooks for Claude Code, Cursor and Windsurf                              |   🛠️   |
| End-to-end encryption and signed notes for your team                                   |   🛠️   |
| **Decision Conflict Radar:** warns your AI before it contradicts a teammate's decision |   🛠️   |

✅ available · 🛠️ in development

> [!IMPORTANT]
> Until encryption is available, notes are stored in plain text. Try Crewmind on a private test repository, not on a real project.

## Commands

| Command                          | What it does                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------- |
| `crewmind init`                  | Create or join the team memory for this repository                              |
| `crewmind note <text>`           | Draft a note: `decision`, `constraint`, `issue`, `change`, `handoff` or `note`  |
| `crewmind review`                | Approve, edit, redact or discard drafts before they can be shared               |
| `crewmind sync`                  | Send your released notes and fetch your team's (`--now` skips the publish gate) |
| `crewmind status`                | Show what is queued, waiting for a push, or synced                              |
| `crewmind decisions`             | List active decisions (`--all` for every type)                                  |
| `crewmind show <id>`             | Show one note in full (an id prefix works)                                      |
| `crewmind supersede <id> <text>` | Draft a replacement for a note                                                  |
| `crewmind retract <id>`          | Take back one of your notes                                                     |
| `crewmind history <id>`          | Show what a note replaced and what replaced it                                  |
| `crewmind log --sent`            | List everything this machine has published                                      |
| `crewmind reindex`               | Rebuild the local index from the hidden ref                                     |

The [usage guide](guide/USAGE.md) covers every option and the full sharing workflow.

## Roadmap

Planned in order: local retrieval and ranking, delivery to AI assistants through MCP and hooks, encryption and team membership, and then the Decision Conflict Radar. See [Features](#features) for what is available today.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks and conventions, and open an issue before you start on a larger change.

```sh
pnpm install
pnpm check   # lint, typecheck, tests and build
```

| Package                          | Contents                                                 |
| -------------------------------- | -------------------------------------------------------- |
| [`packages/core`](packages/core) | `@crewmind/core`: record schemas, canonical JSON and IDs |
| [`packages/cli`](packages/cli)   | `crewmind`: the command-line tool                        |

## License

[MIT](packages/cli/LICENSE)
