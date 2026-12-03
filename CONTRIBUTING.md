# Contributing

Thanks for your interest in Crewmind. The project is pre-release and its design is still settling, so please open an issue to discuss a change before starting on a pull request.

## Before you start

- Read [guide/ARCHITECTURE.md](guide/ARCHITECTURE.md) for how the pieces fit together.
- Work is planned in milestones (see the roadmap in the [README](README.md#roadmap)). Changes outside the current milestone are unlikely to be merged yet.
- Architectural changes, such as adding a server or changing the storage format, need agreement in an issue first.

## Setup

Requires Node.js 22.13 or later, Git, and pnpm through corepack.

```sh
corepack enable pnpm
pnpm install
```

Dependency install scripts are blocked, except for packages listed under `allowBuilds` in `pnpm-workspace.yaml`.

## Commands

| Command           | What it does                                                   |
| ----------------- | -------------------------------------------------------------- |
| `pnpm check`      | Lint, typecheck, test and build. **Must pass before merging.** |
| `pnpm test`       | Run the Vitest suite once                                      |
| `pnpm test:watch` | Run tests in watch mode                                        |
| `pnpm fix`        | Apply Biome fixes and formatting                               |
| `pnpm build`      | Build both packages with tsup                                  |
| `pnpm changeset`  | Add a changelog entry when a published package changes         |

Run the built CLI with `node packages/cli/dist/index.js <command>`. Set `CREWMIND_HOME` to a temporary folder to keep test data out of `~/.crewmind`.

CI runs `pnpm check` on Linux, macOS and Windows with Node 22 and 24.

## Code conventions

- TypeScript in strict mode with `noUncheckedIndexedAccess`. Relative imports use `.js` extensions.
- Schemas use `.strict()`, so unknown fields are rejected.
- Commands take their IO as parameters, so tests run them in-process.
- Tests live in `packages/*/test/`. Git tests use a real `git` against a local bare repository acting as the remote, with separate data folders standing in for separate developers.
- For sync, authorization, the privacy scanner and ranking, write the tests first, from the milestone's acceptance criteria.
- Throw `CrewmindError` for expected failures, with a message that tells the user what to do next.

## Rules that protect users

- Never modify the user's working tree, branches or `.gitignore`. All Git work happens in the bare cache.
- Run Git with `execFile` only, never through a shell.
- Treat everything read from the remote as untrusted: validate it with Zod and drop it if validation fails.
- Never send diffs, file contents, prompts or transcripts off the machine.
- Never log note bodies, keys or secrets.
- Use only `age-encryption` and `node:crypto` for cryptography.
- Hooks must be fast and must never break the user's AI session. On error, they print nothing and log to `~/.crewmind/logs`.

## Dependencies

Keep them minimal. The planned runtime set is `commander`, `zod`, `age-encryption`, `@napi-rs/keyring`, `@modelcontextprotocol/sdk`, `@clack/prompts` and `ulid`, plus Node's built-in `node:sqlite`. Propose anything else in an issue first.

## Pull requests

- One milestone task per branch (`feat/`, `fix/`, `chore/`), squash-merged into `main`.
- Keep pull requests small, about 400 changed lines or fewer.
- Commit subjects follow [Conventional Commits](https://www.conventionalcommits.org/) on a single line, for example `feat(cli): add decisions and show commands`.
- Update the docs in the same pull request as the behaviour they describe.
