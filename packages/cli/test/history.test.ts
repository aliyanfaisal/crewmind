import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDecisions } from '../src/commands/browse.js';
import { runHistory } from '../src/commands/history.js';
import { runInit } from '../src/commands/init.js';
import { runSentLog } from '../src/commands/log.js';
import { runSupersede } from '../src/commands/note.js';
import { runReindex } from '../src/commands/reindex.js';
import { runRetract } from '../src/commands/retract.js';
import { runReview } from '../src/commands/review.js';
import { runSync } from '../src/commands/sync.js';
import { runGit } from '../src/git/exec.js';
import { queueNote, scripted } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });

const WHY = 'Use advisory locks for the job queue because the table is tiny and simple.';
const NEW = 'Use SKIP LOCKED for the job queue because the table has grown a lot since.';

let dir: string;
let pc: { cwd: string; dataDir: string };
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crewmind history '));
  const remote = join(dir, 'remote.git');
  const cwd = join(dir, 'work');
  await runGit(['init', '-q', '--bare', '-b', 'main', remote]);
  await runGit(['clone', '-q', remote, cwd]);
  await writeFile(join(cwd, 'a.txt'), 'hi\n');
  await runGit(['add', '.'], { cwd });
  await runGit(['-c', 'user.name=d', '-c', 'user.email=d@invalid', 'commit', '-qm', 'i'], { cwd });
  await runGit(['push', '-q', 'origin', 'HEAD:main'], { cwd });
  pc = { cwd, dataDir: join(dir, '.crewmind') };
  await runInit(pc);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const first = () =>
  queueNote({
    ...pc,
    text: WHY,
    type: 'decision',
    files: ['src/jobs'],
    tags: ['queue'],
    now: true,
  });

describe('crewmind supersede', () => {
  it('drafts a replacement that keeps the type, files and tags', async () => {
    const { record: old } = await first();
    const { record } = await runSupersede({ ...pc, id: old.id.slice(0, 12), text: NEW });

    expect(record).toMatchObject({
      type: 'decision',
      supersedes: old.id,
      files: ['src/jobs'],
      tags: ['queue'],
    });
    // Still a draft: the old decision stands until the new one is approved.
    expect((await runDecisions(pc)).records.map((r) => r.record.id)).toEqual([old.id]);
  });

  it('lets the given options win over the inherited ones', async () => {
    const { record: old } = await first();
    const { record } = await runSupersede({ ...pc, id: old.id, text: NEW, tags: ['db'] });
    expect(record.tags).toEqual(['db']);
  });

  it('refuses a draft, an unknown note and a retracted one', async () => {
    const { record: old } = await first();
    const { record: draft } = await runSupersede({ ...pc, id: old.id, text: NEW });
    await expect(runSupersede({ ...pc, id: draft.id, text: NEW })).rejects.toThrow(/draft/);
    await expect(runSupersede({ ...pc, id: 'ZZZZ', text: NEW })).rejects.toThrow(/No note/);
    await runRetract({ ...pc, id: old.id });
    await expect(runSupersede({ ...pc, id: old.id, text: NEW })).rejects.toThrow(/retracted/);
  });
});

describe('crewmind history', () => {
  it('shows the whole chain oldest first, from any link in it', async () => {
    const { record: a } = await first();
    const b = await runSupersede({ ...pc, id: a.id, text: NEW });
    await runReview({ ...pc, prompter: scripted(['approve']).prompter });
    const c = await runSupersede({ ...pc, id: b.record.id, text: `${NEW} Again.` });
    await runReview({ ...pc, prompter: scripted(['approve']).prompter, now: true });
    await runRetract({ ...pc, id: c.record.id, reason: 'Too early' });

    for (const id of [a.id, b.record.id, c.record.id]) {
      const { entries } = await runHistory({ ...pc, id });
      expect(entries.map((e) => [e.record.id, e.status])).toEqual([
        [a.id, 'replaced'],
        [b.record.id, 'current'],
        [c.record.id, 'retracted'],
      ]);
      expect(entries[2]?.reason).toBe('Too early');
    }
  });
});

describe('crewmind log --sent', () => {
  it('lists what this machine published, and survives reindex', async () => {
    expect(await runSentLog(pc)).toEqual([]);
    const { record } = await first();
    await queueNote({ ...pc, text: `${WHY} (still queued)` });
    await runRetract({ ...pc, id: record.id });
    await runSync(pc);
    await runReindex(pc);

    const sent = await runSentLog(pc);
    expect(sent.map((s) => [s.kind, s.title])).toEqual([
      ['note', record.title],
      ['retraction', record.title],
    ]);
    expect(sent[0]?.text).toContain(WHY);
  });
});
