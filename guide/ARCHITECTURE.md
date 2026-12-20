# Architecture

An overview of how Crewmind stores and syncs team memory, as built today. Parts planned for later milestones are marked.

## Principles

- **No server.** Memory lives in the project's own Git repository and syncs with the user's existing Git credentials. Crewmind never handles tokens.
- **The user's repository is never modified.** No commits, branches, hooks or `.gitignore` changes. All Crewmind Git work happens in a separate bare cache.
- **Only approved, structured notes leave the machine.** Never diffs, file contents, prompts or transcripts.
- **Everything read from the remote is untrusted.** It is validated before use and dropped if invalid. From M6 it is also decrypted and its signature verified.
- **No daemon.** Work happens only while a command, MCP session or hook runs.

## Components

```mermaid
flowchart LR
  subgraph PC["Developer machine"]
    WR["Working repository<br/>(read-only to Crewmind)"]
    CLI[crewmind CLI]
    DB[("SQLite index<br/>records · drafts · outbox · sync state")]
    BC[("Bare cache<br/>~/.crewmind/repos/&lt;id&gt;.git")]
    CLI -- reads branch, HEAD --> WR
    CLI --- DB
    CLI --- BC
  end
  subgraph Host["Git host"]
    R["Project repository<br/>refs/heads/* : code<br/>refs/crewmind/memory : notes"]
  end
  BC <-- "git fetch / push<br/>(user's credentials)" --> R
```

| Component         | Location                             | Role                                                            |
| ----------------- | ------------------------------------ | --------------------------------------------------------------- |
| Repository config | `<repo>/.crewmind/config.json`       | Project id and remote name. Excluded via `.git/info/exclude`    |
| Bare cache        | `~/.crewmind/repos/<project-id>.git` | Fetches and pushes the hidden refs. Same remote URL as the repo |
| Local index       | `~/.crewmind/db/<project-id>.sqlite` | Indexed notes (with full-text search), drafts, outbox, sync     |
| Member id         | `~/.crewmind/config.json`            | This machine's author id (replaced by real identity keys in M6) |

`CREWMIND_HOME` overrides `~/.crewmind`.

## Storage in the hidden ref

`refs/crewmind/memory` is an ordinary commit history that is not a branch. GitHub accepts pushes to it, plain clones and pulls don't fetch it, and pushes to it don't trigger Actions (verified on GitHub during development).

```
refs/crewmind/memory
├── crewmind.json        # format version and project id
└── records/
    └── <ulid>.json      # one note per file, never edited
```

- **One file per note, never edited.** Two people can never conflict on the same file, so concurrent pushes always merge cleanly.
- **Retract with a tombstone.** `tombstones/<ulid>.json` hides a note; it counts only if its author matches the note's.
- **Supersede instead of edit.** A replacement is a new note with `supersedes: <id>`. Whether a note is active is computed when reading.
- Commits are built with Git plumbing (`hash-object`, a temporary index, `write-tree`, `commit-tree`), so no checkout is ever needed.
- From M6, record files become encrypted `.age` files signed by their author, and member keys and activity refs are added.

## Sync

**Fetch.** `git fetch origin +refs/crewmind/*:refs/crewmind/*` into the bare cache.

**Index.** The local index remembers the last commit it indexed. On the next run it reads only the files changed since then. If history was rewritten, or the index is new, it reads everything. Each file is parsed and validated; invalid files are reported and skipped, never stored.

**Push.**

1. Build a commit with the new note files on top of the cached memory head.
2. Push it as a normal fast-forward. Pushes are never forced.
3. If the push is rejected because a teammate pushed first, fetch, rebuild the same files on the new head and retry with backoff. Files never collide, so the rebuild always succeeds.
4. If the remote is unreachable, notes stay in the outbox and go out on the next successful sync.

Git runs non-interactively (`GIT_TERMINAL_PROMPT=0`) through `execFile`, never a shell. The user's global Git hooks are disabled for cache operations.

## Review

`note` writes a draft to the local index. `review` scans it for secrets and personal data, shows it in full, and only an explicit answer moves it to the outbox.

## Publish gate

A note waits in the outbox until the code it describes reaches the remote:

1. When a note is approved, its branch and the local HEAD are recorded.
2. On each run, Crewmind checks the remote branch read-only: `git ls-remote` from the cache, then `git merge-base --is-ancestor` in the working repository, which changes nothing.
3. When the remote branch contains a commit made after the note, the note is released and the next sync sends it.

`--now` skips the gate. `crewmind status` always lists held notes, so nothing waits silently.

## Browsing

`decisions` and `show` never use the network. They index whatever the cache already holds (from `init` or the last `sync`) and read the local index. Text from notes is treated as untrusted and stripped of control characters and terminal escape sequences before it is printed.

## Packages

| Package          | Depends on                                      | Contents                                                                          |
| ---------------- | ----------------------------------------------- | --------------------------------------------------------------------------------- |
| `@crewmind/core` | `zod`, `ulid`                                   | Record schemas, canonical JSON, IDs, scanner. No CLI or IO-framework dependencies |
| `crewmind`       | `@crewmind/core`, `commander`, `@clack/prompts` | Commands, Git layer, SQLite store (`node:sqlite`), sync                           |

Shared logic that a future hosted service could reuse (schemas, crypto, ranking, the privacy scanner) belongs in `@crewmind/core`.
