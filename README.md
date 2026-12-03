# Crewmind

Free, encrypted team memory for AI coding assistants. It catches conflicting decisions before they become conflicting code.

> [!WARNING]
> **Pre-release, under active development (milestone M2 of 8).** Notes are not encrypted yet. Encryption is a release blocker and ships in M6. Until then, only use Crewmind on a private, throwaway test repository.

## Why

GitHub syncs code. Crewmind syncs the _why_: the decisions, constraints and in-flight work behind the code. It hands that context to whichever AI assistant each teammate uses (Claude Code, Cursor, Windsurf and others) when they start a related task, and gives them nothing when the task is unrelated.

- **No server, no account.** Team memory lives in a hidden ref (`refs/crewmind/memory`) inside your project's own Git repository and syncs with your existing Git credentials.
- **Invisible to your normal workflow.** The hidden ref is not a branch. Clones, pulls and CI ignore it, and Crewmind never modifies your working tree, branches or `.gitignore`.
- **Notes travel with your code.** A note is held until the commit it describes has been pushed, so teammates never read about work that isn't on the remote yet.
- **Private by design.** Only short, structured notes that you approve leave your machine. Diffs, file contents, prompts and transcripts never do. From M6, every note is encrypted for your team and signed by its author.
- **Decision Conflict Radar** _(planned, M7)._ It warns you when your AI is about to contradict a teammate's decision, even one still in progress on another branch.

## Quick start

Requires Node.js 22.13 or later and Git. There is no npm release yet, so build from source:

```sh
git clone https://github.com/aliyanfaisal/crewmind.git
cd crewmind
corepack enable pnpm
pnpm install
pnpm build
alias crewmind="node $PWD/packages/cli/dist/index.js"
```

Then, inside a test repository that has a remote:

```sh
crewmind init                     # create or join the team memory for this repo
crewmind note --type decision \
  "Use advisory locks for the job queue because the table is tiny and SKIP LOCKED adds noise."
git push                          # notes are shared after your next code push
crewmind sync                     # send released notes and fetch your team's
crewmind decisions                # list active decisions
crewmind show 01JD                # read one note in full (id or prefix)
crewmind status                   # see what is queued or waiting for a push
```

The [usage guide](guide/USAGE.md) covers every command.

## Documentation

| Document                              | Contents                                                     |
| ------------------------------------- | ------------------------------------------------------------ |
| [Usage guide](guide/USAGE.md)         | Commands, options, note types and the sharing workflow       |
| [Architecture](guide/ARCHITECTURE.md) | How storage, sync, the publish gate and the local index work |
| [Contributing](CONTRIBUTING.md)       | Development setup, checks, conventions and commit rules      |

## Roadmap

| Milestone | Scope                                                        | Status      |
| --------- | ------------------------------------------------------------ | ----------- |
| M1        | Foundation: workspace, schemas, CLI skeleton, CI             | Done        |
| M2        | Git storage and sync through the hidden ref                  | In progress |
| M3        | Capture and privacy: drafts, secret scanner, review          | Planned     |
| M4        | Local retrieval and ranking                                  | Planned     |
| M5        | MCP server and AI assistant hooks                            | Planned     |
| M6        | Encryption, signatures and team membership (release blocker) | Planned     |
| M7        | Activity beacons and Decision Conflict Radar                 | Planned     |
| M8        | Hardening and first public release                           | Planned     |

## Repository layout

| Path                             | Package          | Purpose                                                                |
| -------------------------------- | ---------------- | ---------------------------------------------------------------------- |
| [`packages/core`](packages/core) | `@crewmind/core` | Record schemas, canonical JSON and IDs; later crypto, ranking, scanner |
| [`packages/cli`](packages/cli)   | `crewmind`       | The command-line tool; later the MCP server and assistant hooks        |

## License

[MIT](packages/cli/LICENSE).
