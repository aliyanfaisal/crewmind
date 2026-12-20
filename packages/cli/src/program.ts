import { homedir } from 'node:os';
import { join } from 'node:path';
import { RecordType } from '@crewmind/core';
import { Command, Option } from 'commander';
import pkg from '../package.json' with { type: 'json' };
import { runDecisions, runShow } from './commands/browse.js';
import { runHistory } from './commands/history.js';
import { runInit } from './commands/init.js';
import { runSentLog } from './commands/log.js';
import { type NoteOptions, runNote, runSupersede } from './commands/note.js';
import { runReindex } from './commands/reindex.js';
import { runRetract } from './commands/retract.js';
import { type Prompter, type ReviewResult, runReview } from './commands/review.js';
import { runStatus } from './commands/status.js';
import { runSync } from './commands/sync.js';
import { clean, cleanBlock } from './display.js';
import { findRepoRoot } from './git/repo.js';
import { readRepoConfig } from './project.js';
import { terminalPrompter } from './prompter.js';
import type { DroppedFile } from './store/index-memory.js';

export interface ProgramIO {
  out: (text: string) => void;
  err: (text: string) => void;
  cwd: string;
  /** Crewmind's per-user data folder, normally ~/.crewmind. */
  dataDir: string;
  /** Asks the review questions. Absent without an interactive terminal. */
  prompter?: Prompter;
}

function defaultIO(): ProgramIO {
  return {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    cwd: process.cwd(),
    // CREWMIND_HOME lets one computer act as two machines when testing.
    dataDir: process.env.CREWMIND_HOME ?? join(homedir(), '.crewmind'),
    prompter:
      process.stdin.isTTY && process.stdout.isTTY
        ? terminalPrompter((text) => process.stdout.write(text))
        : undefined,
  };
}

const PLAINTEXT_WARNING =
  '\n⚠ Pre-release: notes are NOT encrypted yet (encryption arrives before the first release).\n' +
  '  Only use Crewmind on a private, throwaway test repository for now.\n';

type NoteFlags = Omit<NoteOptions, 'cwd' | 'dataDir' | 'text'> & { now?: boolean };

function reviewSummary(r: ReviewResult): string {
  const lines: string[] = [];
  if (r.sync) lines.push(`✓ Approved and sent ${r.approved.length}.`);
  else if (r.approved.length > 0) {
    lines.push(`✓ Approved ${r.approved.length}. Shared after your next code push.`);
  }
  if (r.discarded > 0) lines.push(`Discarded ${r.discarded}.`);
  if (r.remaining > 0) lines.push(`${r.remaining} still waiting for review.`);
  return `${lines.join('\n') || 'Nothing to review.'}\n`;
}

/** Builds the CLI. Kept separate from the entry point so tests can run commands in-process. */
export function createProgram(io: ProgramIO = defaultIO()): Command {
  const program = new Command()
    .name('crewmind')
    .description(pkg.description)
    .version(pkg.version, '-v, --version')
    .configureOutput({ writeOut: io.out, writeErr: io.err })
    .showHelpAfterError();

  const warnDropped = (dropped: DroppedFile[]) => {
    if (dropped.length === 0) return;
    const n = `${dropped.length} note${dropped.length === 1 ? '' : 's'}`;
    io.err(`⚠ Ignored ${n} that failed validation:\n`);
    for (const d of dropped) io.err(`  ${clean(d.path)}: ${clean(d.reason)}\n`);
  };

  program
    .command('init')
    .description("Set up Crewmind in this repository (creates or joins the team's memory)")
    .option('--remote <name>', 'git remote that holds the team memory', 'origin')
    .action(async (opts: { remote: string }) => {
      const r = await runInit({ cwd: io.cwd, dataDir: io.dataDir, remote: opts.remote });
      const headline = {
        created: '✓ Created team memory for this repository.',
        joined: "✓ Connected to this repository's existing team memory.",
        already: 'Crewmind is already set up in this repository.',
      }[r.status];
      io.out(
        `${headline}\n  Project: ${r.projectId}\n  Remote:  ${r.remote} (${r.remoteUrl})\n` +
          '  Notes live in refs/crewmind/memory: hidden from branches, clones and CI.\n' +
          PLAINTEXT_WARNING,
      );
    });

  const review = async (opts: { id?: string; now?: boolean }) => {
    const r = await runReview({ ...opts, cwd: io.cwd, dataDir: io.dataDir, prompter: io.prompter });
    io.out(reviewSummary(r));
  };

  const drafted = async (
    { record, excluded, findings, similar }: Awaited<ReturnType<typeof runNote>>,
    now?: boolean,
  ) => {
    // These are the user's own arguments, so they are safe to echo back.
    if (excluded.length > 0) io.err(`⚠ Left out excluded paths: ${excluded.join(', ')}\n`);
    if (findings.length > 0) {
      io.err(`⚠ Possible secrets or personal data: ${findings.join(', ')}\n`);
    }
    for (const s of similar.slice(0, 3)) {
      io.err(`⚠ Similar to ${s.id}: ${clean(s.title)}\n`);
    }
    if (similar.length > 0) io.err('  To replace one instead: crewmind supersede <id> "…"\n');
    io.out(`✓ Drafted ${record.type} ${record.id}\n  ${clean(record.title)}\n`);
    if (now) await review({ id: record.id, now });
    else io.out('  Nothing is shared until you approve it: crewmind review\n');
  };

  /** Options `note` and `supersede` share. */
  const noteFlags = (command: Command) =>
    command
      .option('--title <title>', 'short title (default: the first line)')
      .option('-f, --files <paths...>', 'files or folders this is about')
      .option('--tags <tags...>', 'lowercase tags')
      .option('--now', 'review it now and send it without waiting for your code push');
  const typeFlag = () =>
    new Option('-t, --type <type>', 'kind of note').choices(RecordType.options);

  noteFlags(
    program
      .command('note')
      .description('Draft a note for your team (shared only after you review it)')
      .argument('<text...>', 'what was decided or learned, and why')
      .addOption(typeFlag().default('note'))
      .option('--supersedes <id>', 'id of the note this replaces'),
  ).action(async (text: string[], opts: NoteFlags) => {
    const { now, ...note } = opts;
    const base = { cwd: io.cwd, dataDir: io.dataDir, text: text.join(' ') };
    await drafted(await runNote({ ...note, ...base }), now);
  });

  noteFlags(
    program
      .command('supersede')
      .description('Draft a replacement for a note (keeps its type, files and tags)')
      .argument('<id>', 'id of the note to replace')
      .argument('<text...>', 'what is true now, and why it changed')
      .addOption(typeFlag()),
  ).action(async (id: string, text: string[], opts: NoteFlags) => {
    const { now, ...note } = opts;
    const base = { id, cwd: io.cwd, dataDir: io.dataDir, text: text.join(' ') };
    await drafted(await runSupersede({ ...note, ...base }), now);
  });

  program
    .command('history')
    .description('Show how a note changed: what it replaced and what replaced it')
    .argument('<id>', 'note id, or its first few characters')
    .action(async (id: string) => {
      const { entries } = await runHistory({ cwd: io.cwd, dataDir: io.dataDir, id });
      for (const { record: r, status, reason } of entries) {
        const why = reason ? `: ${clean(reason)}` : '';
        io.out(`${r.id}  ${r.createdAt.slice(0, 10)}  ${clean(r.title)}  (${status}${why})\n`);
      }
    });

  program
    .command('log')
    .description('Show what this machine has published')
    .requiredOption('--sent', 'everything sent to the team memory')
    .action(async () => {
      const entries = await runSentLog({ cwd: io.cwd, dataDir: io.dataDir });
      if (entries.length === 0) io.out('Nothing has been sent from this machine.\n');
      for (const e of entries) {
        io.out(`${e.sentAt.slice(0, 10)}  ${e.kind}  ${e.id}  ${clean(e.title)}\n`);
        if (e.text) io.out(`${cleanBlock(e.text).replace(/^/gm, '    ')}\n`);
      }
    });

  program
    .command('review')
    .description('Approve, edit, redact or discard your drafts')
    .option('--now', 'send what you approve without waiting for your code push')
    .action((opts: { now?: boolean }) => review(opts));

  program
    .command('retract')
    .description('Take back one of your notes')
    .argument('<id>', 'note id, or its first few characters')
    .option('--reason <text>', 'why, shared with your team')
    .option('--now', 'send the retraction right away')
    .action(async (id: string, opts: { reason?: string; now?: boolean }) => {
      const r = await runRetract({ ...opts, id, cwd: io.cwd, dataDir: io.dataDir });
      const next = r.sync ? 'Sent to your team.' : 'Send it with: crewmind sync';
      io.out(
        r.outcome === 'discarded'
          ? `✓ Discarded ${r.id}. It was never shared.\n`
          : `✓ Retracted ${r.id}\n  ${clean(r.title)}\n  ${next}\n` +
              '  It is hidden, not erased: the text stays in the memory ref’s history.\n',
      );
    });

  program
    .command('sync')
    .description('Send queued notes and fetch new ones from your team')
    .option('--now', 'also send notes still waiting for your code push')
    .action(async (opts: { now?: boolean }) => {
      const r = await runSync({ cwd: io.cwd, dataDir: io.dataDir, now: opts.now });
      const plural = (n: number) => `${n} note${n === 1 ? '' : 's'}`;
      if (r.retracted > 0) io.out(`✓ Sent ${r.retracted} retraction(s).\n`);
      io.out(
        r.sent === 0 && r.received === 0
          ? '✓ Up to date.\n'
          : `✓ Sent ${plural(r.sent)}, received ${plural(r.received)}.\n`,
      );
      if (r.held > 0) {
        io.out(`  ${plural(r.held)} waiting for your push (see \`crewmind status\`).\n`);
      }
      warnDropped(r.dropped);
    });

  program
    .command('decisions')
    .description("List your team's active decisions, newest first")
    .option('--all', 'list every note, including other types and superseded ones')
    .action(async (opts: { all?: boolean }) => {
      const r = await runDecisions({ cwd: io.cwd, dataDir: io.dataDir, all: opts.all });
      warnDropped(r.dropped);
      if (r.records.length === 0) {
        io.out(
          r.hidden > 0
            ? `No active decisions. ${r.hidden} other note${r.hidden === 1 ? '' : 's'}: crewmind decisions --all\n`
            : 'No notes yet. Write one: crewmind note --type decision "…"  (run `crewmind sync` to fetch the team\'s)\n',
        );
        return;
      }
      for (const { record: rec, superseded, retracted } of r.records) {
        const kind = opts.all ? `${rec.type.padEnd(10)}  ` : '';
        const marks = [
          rec.branch ? `[${clean(rec.branch)}]` : '',
          superseded ? '(superseded)' : '',
          retracted ? '(retracted)' : '',
        ]
          .filter(Boolean)
          .join(' ');
        io.out(
          `${rec.id}  ${rec.createdAt.slice(0, 10)}  ${kind}${clean(rec.title)}${marks ? `  ${marks}` : ''}\n`,
        );
      }
      if (!opts.all && r.hidden > 0) {
        io.out(`\n${r.hidden} more (other types or superseded): crewmind decisions --all\n`);
      }
    });

  program
    .command('show')
    .description('Show one note in full')
    .argument('<id>', 'note id, or its first few characters')
    .action(async (id: string) => {
      const r = await runShow({ cwd: io.cwd, dataDir: io.dataDir, id });
      warnDropped(r.dropped);
      const rec = r.record;
      const where = rec.scope === 'branch' ? `branch ${clean(rec.branch ?? '?')}` : 'project';
      const lines = [
        `${rec.type} ${rec.id}${r.queued ? '  (queued on this machine, not shared yet)' : ''}${r.retracted ? '  (retracted)' : ''}`,
        clean(rec.title),
        `by ${rec.author} · ${rec.createdAt} · ${where}${rec.commit ? ` · commit ${rec.commit.slice(0, 12)}` : ''}`,
      ];
      if (rec.files.length > 0) lines.push(`files: ${rec.files.map(clean).join(', ')}`);
      if (rec.tags.length > 0) lines.push(`tags: ${rec.tags.join(', ')}`);
      if (rec.supersedes) lines.push(`replaces: ${rec.supersedes}`);
      if (r.supersededBy.length > 0) lines.push(`superseded by: ${r.supersededBy.join(', ')}`);
      io.out(`${lines.join('\n')}\n\n${cleanBlock(rec.body)}\n`);
    });

  program
    .command('reindex')
    .description('Rebuild the local index from the team memory (keeps unsent notes)')
    .action(async () => {
      const r = await runReindex({ cwd: io.cwd, dataDir: io.dataDir });
      if (r.offline) io.err("⚠ Couldn't reach the remote; rebuilt from the local copy.\n");
      warnDropped(r.dropped);
      io.out(`✓ Reindexed ${r.records} note${r.records === 1 ? '' : 's'}.\n`);
    });

  program
    .command('status')
    .description('Show Crewmind status for the current repository')
    .action(async () => {
      const repoRoot = await findRepoRoot(io.cwd);
      if (!repoRoot) {
        io.out('Not inside a git repository.\n');
        return;
      }
      const config = await readRepoConfig(repoRoot);
      if (!config) {
        io.out("Crewmind isn't set up in this repository yet. Run: crewmind init\n");
        return;
      }
      const s = await runStatus({ cwd: io.cwd, dataDir: io.dataDir });
      io.out(
        `Crewmind is set up.\n  Project: ${s.projectId}\n  Remote:  ${s.remote}\n` +
          `  Notes:   ${s.records} indexed\n`,
      );
      if (s.offline) io.out(`  ⚠ Couldn't reach "${s.remote}"; push state unknown.\n`);
      if (s.retractions.length > 0) {
        io.out(`\nRetractions to send (${s.retractions.length}), run \`crewmind sync\`:\n`);
        for (const id of s.retractions) io.out(`  ${id}\n`);
      }
      if (s.drafts.length > 0) {
        io.out(`\nWaiting for your review (${s.drafts.length}), run \`crewmind review\`:\n`);
        for (const n of s.drafts) io.out(`  ${n.id}  ${clean(n.title)}\n`);
      }
      if (s.ready.length > 0) {
        io.out(`\nReady to send (${s.ready.length}), run \`crewmind sync\`:\n`);
        for (const n of s.ready) io.out(`  ${n.id}  ${n.title}\n`);
      }
      if (s.held.length > 0) {
        io.out(`\nWaiting for your push (${s.held.length}):\n`);
        for (const n of s.held) io.out(`  ${n.id}  ${n.title}  [${n.branch ?? 'no branch'}]\n`);
        io.out(
          '  They are shared once the branch has a newer pushed commit. Send now: crewmind sync --now\n',
        );
      }
    });

  return program;
}
