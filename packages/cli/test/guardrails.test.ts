import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runInit } from '../src/commands/init.js';
import { runNote } from '../src/commands/note.js';
import { runReview } from '../src/commands/review.js';
import { runGit } from '../src/git/exec.js';
import { queueNote, scripted } from './helpers.js';

vi.setConfig({ testTimeout: 60_000 });

const WHY = 'Use advisory locks for the job queue because the table is tiny and simple.';
const NO_WHY = 'Use advisory locks for the job queue in every service from now on.';

let dir: string;
let pc: { cwd: string; dataDir: string };
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'crewmind guard '));
  const remote = join(dir, 'remote.git');
  const cwd = join(dir, 'work');
  await runGit(['init', '-q', '--bare', '-b', 'main', remote]);
  await runGit(['clone', '-q', remote, cwd]);
  pc = { cwd, dataDir: join(dir, '.crewmind') };
  await runInit(pc);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('capture guardrails', () => {
  it('wants a why from a decision, but not from other notes', async () => {
    await expect(runNote({ ...pc, text: NO_WHY, type: 'decision' })).rejects.toThrow(/why/);
    await expect(runNote({ ...pc, text: NO_WHY, type: 'note' })).resolves.toBeDefined();
  });

  it('keeps the why when a decision is edited in review', async () => {
    await runNote({ ...pc, text: WHY, type: 'decision' });
    const { prompter, shown } = scripted(['edit', { title: 'Locks', body: NO_WHY }, 'skip']);
    await runReview({ ...pc, prompter });
    expect(shown.join('\n')).toMatch(/Not changed.*why/);
  });

  it('allows five drafts per session, and approving one frees no slot', async () => {
    const note = (session?: string) => runNote({ ...pc, text: WHY, session });
    for (let i = 0; i < 5; i++) await note('s1');
    await runReview({ ...pc, prompter: scripted(['approve', 'quit']).prompter });

    await expect(note('s1')).rejects.toThrow(/5 drafts/);
    await expect(note('s2')).resolves.toBeDefined();
    await expect(note()).resolves.toBeDefined();
  });

  it('points at a near-duplicate, when drafting and in review', async () => {
    const { record: old } = await queueNote({ ...pc, text: WHY, now: true });
    const { similar } = await runNote({ ...pc, text: `${WHY} Agreed.` });
    expect(similar.map((s) => s.id)).toEqual([old.id]);

    const { prompter, shown } = scripted(['skip']);
    await runReview({ ...pc, prompter });
    expect(shown[0]).toContain(old.id);
  });

  it('says nothing about the note being replaced, or an unrelated one', async () => {
    const { record: old } = await queueNote({ ...pc, text: WHY, now: true });
    const replacing = await runNote({ ...pc, text: `${WHY} Still.`, supersedes: old.id });
    expect(replacing.similar).toEqual([]);
    const other = 'Deploys happen on Fridays now, because the client reviews on Mondays.';
    expect((await runNote({ ...pc, text: other })).similar).toEqual([]);
  });
});
