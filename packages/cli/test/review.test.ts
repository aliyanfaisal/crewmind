import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCANNER_VERSION } from '@crewmind/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runInit } from '../src/commands/init.js';
import { runNote } from '../src/commands/note.js';
import { runReview } from '../src/commands/review.js';
import { runStatus } from '../src/commands/status.js';
import { runGit } from '../src/git/exec.js';
import { dbPath, Store } from '../src/store/db.js';
import { scripted } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });

const WHY = 'Use advisory locks for the job queue because the table is tiny and simple.';
const KEY = `AKIA${'Q7W3E9R2T5Y8P4K6'}`;
const LEAKY = `The deploy job uses ${KEY} until we move it to the vault next week.`;

let dir: string;
let pc: { cwd: string; dataDir: string };
let projectId: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crewmind review '));
  const remote = join(dir, 'remote.git');
  const cwd = join(dir, 'work');
  await runGit(['init', '-q', '--bare', '-b', 'main', remote]);
  await runGit(['clone', '-q', remote, cwd]);
  await writeFile(join(cwd, 'a.txt'), 'hi\n');
  await runGit(['add', '.'], { cwd });
  await runGit(['-c', 'user.name=d', '-c', 'user.email=d@invalid', 'commit', '-qm', 'init'], {
    cwd,
  });
  await runGit(['push', '-q', 'origin', 'HEAD:main'], { cwd });
  pc = { cwd, dataDir: join(dir, '.crewmind') };
  projectId = (await runInit(pc)).projectId;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function local() {
  const store = Store.open(dbPath(pc.dataDir, projectId));
  try {
    return { drafts: store.drafts().map((d) => d.record), outbox: store.outbox() };
  } finally {
    store.close();
  }
}

describe('crewmind review', () => {
  it('keeps a new note as a draft until it is approved', async () => {
    const { record } = await runNote({ ...pc, text: WHY, files: ['src/jobs'], tags: ['queue'] });
    expect(local().outbox).toEqual([]);
    expect((await runStatus(pc)).drafts.map((d) => d.id)).toEqual([record.id]);

    const { prompter, shown } = scripted(['approve']);
    const result = await runReview({ ...pc, prompter });

    expect(result.approved).toEqual([record.id]);
    for (const part of [WHY, 'src/jobs', 'queue', record.title]) expect(shown[0]).toContain(part);
    expect(local().drafts).toEqual([]);
    expect(local().outbox[0]?.record.scanner).toBe(SCANNER_VERSION);
    expect(local().outbox[0]?.branch).toBe('main');
  });

  it('will not approve a secret without redaction or an explicit override', async () => {
    const { findings } = await runNote({ ...pc, text: LEAKY });
    expect(findings).toEqual(['aws-access-key']);

    const { prompter, shown, offered } = scripted(['approve', 'override', false, 'skip']);
    const result = await runReview({ ...pc, prompter });

    expect(offered[0]).not.toContain('approve');
    expect(shown.join('\n')).toContain('aws-access-key');
    expect(result.approved).toEqual([]);
    expect(local().outbox).toEqual([]);
  });

  it('redacts, then allows approval', async () => {
    await runNote({ ...pc, text: LEAKY });
    const { prompter, offered } = scripted(['redact', 'approve']);
    await runReview({ ...pc, prompter });

    expect(offered[1]).toContain('approve');
    const sent = JSON.stringify(local().outbox[0]?.record);
    expect(sent).not.toContain(KEY);
    expect(sent).toContain('[redacted:aws-access-key]');
  });

  it('logs an override locally, without the secret', async () => {
    const { record } = await runNote({ ...pc, text: LEAKY });
    await runReview({ ...pc, prompter: scripted(['override', true]).prompter });

    expect(local().outbox).toHaveLength(1);
    const log = await readFile(join(pc.dataDir, 'logs', 'overrides.log'), 'utf8');
    expect(log).toContain(record.id);
    expect(log).toContain('aws-access-key');
    expect(log).not.toContain(KEY);
  });

  it('applies a valid edit and rejects an invalid one', async () => {
    await runNote({ ...pc, text: WHY });
    const edited = { title: 'Locks', body: `${WHY} Edited.` };
    const { prompter, shown } = scripted([
      'edit',
      { title: 'x', body: 'short' },
      'edit',
      edited,
      'skip',
    ]);
    await runReview({ ...pc, prompter });

    expect(shown.join('\n')).toContain('body');
    expect(local().drafts[0]).toMatchObject(edited);
  });

  it('discards, and stops on quit leaving the rest', async () => {
    await runNote({ ...pc, text: WHY });
    const second = await runNote({ ...pc, text: `${WHY} (second)` });
    const result = await runReview({ ...pc, prompter: scripted(['discard', 'quit']).prompter });

    expect(result).toMatchObject({ approved: [], discarded: 1, remaining: 1 });
    expect(local().drafts.map((d) => d.id)).toEqual([second.record.id]);
    expect(local().outbox).toEqual([]);
  });

  it('sends approved notes right away with now', async () => {
    await runNote({ ...pc, text: WHY });
    const result = await runReview({ ...pc, prompter: scripted(['approve']).prompter, now: true });

    expect(result.sync?.sent).toBe(1);
    expect(local().outbox).toEqual([]);
  });

  it('refuses without an interactive terminal when there is something to review', async () => {
    expect((await runReview(pc)).remaining).toBe(0);
    await runNote({ ...pc, text: WHY });
    await expect(runReview(pc)).rejects.toThrow(/interactive terminal/);
  });
});
